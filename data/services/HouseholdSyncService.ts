import { useAuthStore } from "~/auth/AuthStore";
import {
  applyStock,
  clearConflicts,
  saveConflicts,
  showConflicts,
  stockConflict,
  type StockConflict,
} from "./householdConflicts";
import { useHouseholdStore } from "~/store/HouseholdStore";
import type Stock from "~/data/db/models/Stock";
import { catalogReferenceField, type SharedStockWrite } from "./householdStockPayload";
import { Q } from "@nozbe/watermelondb";
import { database } from "~/data/db/database";
import { householdApi } from "~/data/supabase-api/HouseholdApi";
import { log } from "~/utils/logger";
import { StorageFactory } from "~/data/storage/storage-factory";
import { shouldApplyRemoteUpdate } from "./householdSyncResolver";
import { SyncWriteQueue, getSyncWriteQueue } from "./SyncWriteQueue";

const LAST_SYNC_KEY = "household_last_sync_timestamp";

export class HouseholdSyncService {
  // Injected for testability; defaults to the process singleton so production
  // code is unchanged. The queue is MMKV-backed (persists across restarts).
  private writeQueue: SyncWriteQueue;

  constructor(writeQueue: SyncWriteQueue = getSyncWriteQueue()) {
    this.writeQueue = writeQueue;
  }

  private inFlight = new Map<
    string,
    { actor: string | undefined; controller: AbortController; request: Promise<void> }
  >();
  cancel(id: string) {
    this.inFlight.get(id)?.controller.abort();
    this.inFlight.delete(id);
    useHouseholdStore.getState().setSyncing(false);
  }
  async forgetHousehold(id: string, userId?: string) {
    this.cancel(id);
    this.writeQueue.forgetHousehold(id);
    this.setLastSyncTimestamp(id, 0);
    await clearConflicts(id, userId);
  }
  private getLastSyncTimestamp(id: string): number {
    try {
      const storage = StorageFactory.getInstance();
      return Number(storage.getString(`${LAST_SYNC_KEY}:${id}`) ?? "0");
    } catch {
      return 0;
    }
  }

  private setLastSyncTimestamp(id: string, ts: number): void {
    try {
      const storage = StorageFactory.getInstance();
      storage.setString(`${LAST_SYNC_KEY}:${id}`, String(ts));
    } catch {
      // Storage not initialized yet
    }
  }

  // Joining and creating the household have already committed membership. A
  // deferred first sync must not make either action look as if it failed.
  async syncHousehold(id: string) {
    await this.syncOrThrow(id).catch(() => undefined);
  }
  syncOrThrow(id: string): Promise<void> {
    const actor = useAuthStore.getState().user?.id;
    const current = this.inFlight.get(id);
    if (current && current.actor === actor) return current.request;
    current?.controller.abort();
    const controller = new AbortController();
    const active = () => !controller.signal.aborted && useAuthStore.getState().user?.id === actor;
    const request = this.runSync(id, active).finally(() => {
      if (this.inFlight.get(id)?.controller === controller) this.inFlight.delete(id);
    });
    this.inFlight.set(id, { controller, actor, request });
    return request;
  }
  private async runSync(householdSupabaseId: string, active: () => boolean) {
    const state = useHouseholdStore.getState();
    state.setSyncing(true);
    const started = Date.now();
    try {
      const since = this.getLastSyncTimestamp(householdSupabaseId);
      if (since > 0) state.setLastSyncedAt(since);
      const remote = await householdApi.getSharedStock(
        householdSupabaseId,
        since ? new Date(since).toISOString() : undefined
      );
      if (!active()) return;
      const timestamps = new Map(remote.map((r) => [r.id, Date.parse(r.updated_at ?? "")]));
      // Don't replay an offline write over a change another member already made.
      await this.writeQueue.drain(householdSupabaseId, async (rows) => {
        if (!active()) return;
        const fresh = rows.filter((row) => {
          const server = timestamps.get(row.id);
          return !server || Date.parse(row.updated_at ?? "") > server;
        });
        if (fresh.length) await householdApi.upsertSharedStock(fresh);
      });
      if (!active()) return;
      await this.pullRemoteChanges(householdSupabaseId, remote, active);
      if (!active()) return;
      await this.pushLocalChanges(householdSupabaseId, timestamps, active);
      if (!active()) return;
      if (this.writeQueue.pendingFor?.(householdSupabaseId).length)
        throw new Error("Pending household edits");
      this.setLastSyncTimestamp(householdSupabaseId, started);
      state.setLastSyncedAt(started);
      state.setSyncError(null);
    } catch (error) {
      if (!active()) return;
      state.setSyncError("Couldn’t sync. Cookkit will retry automatically.");
      log.warn("Household sync deferred", error);
      throw error;
    } finally {
      if (active()) state.setSyncing(false);
    }
  }

  private async pushLocalChanges(
    householdSupabaseId: string,
    remote = new Map<string, number>(),
    active = () => true
  ): Promise<void> {
    const lastSync = this.getLastSyncTimestamp(householdSupabaseId);
    const stockCollection = database.collections.get("stock");

    // Query by household_id + updated_at > lastSync at the DB layer instead of
    // fetching the entire collection and filtering in JS (issue #734 N+1 fix).
    // `household_id` is isIndexed:true in the schema (the indexed leg); the
    // `updated_at` leg is an unindexed post-filter, so on very large pantries
    // the household_id index does the heavy lifting — same shape as the
    // Q.gt(Date.now()) precedent in TailoredRecipeMappingRepository.ts.
    // `updated_at` is a @date column stored as a number (ms), and lastSync is
    // already a ms number, so Q.gt is type-correct.
    const sharedItems = await stockCollection
      .query(Q.where("household_id", householdSupabaseId), Q.where("updated_at", Q.gt(lastSync)))
      .fetch();

    if (sharedItems.length === 0) return;

    const rows: SharedStockWrite[] = (sharedItems as Stock[])
      .filter((item) => {
        const server = remote.get(item.supabaseId || item.id);
        return !server || +item.updatedAt > server;
      })
      .map((item) => ({
        id: item.supabaseId || item.id,
        name: item.name,
        ...catalogReferenceField(item.baseIngredientId, item._raw?._changed ?? ""),
        quantity: item.quantity ?? null,
        unit: item.unit ?? null,
        expiry_date: item._expiryDate ? new Date(item._expiryDate).toISOString() : null,
        category: null,
        image_url: item.imageUrl?.startsWith("https://") ? item.imageUrl : null,
        x: item.x ?? null,
        y: item.y ?? null,
        scale: item.scale ?? null,
        household_id: householdSupabaseId,
        added_by_user_id: item.addedByUserId ?? null,
        created_at: item.createdAt ? new Date(item.createdAt).toISOString() : null,
        updated_at: (item.updatedAt ?? new Date()).toISOString(),
      }));

    if (!rows.length || !active()) return;
    try {
      await householdApi.upsertSharedStock(rows);
    } catch (error) {
      // Queue the payload for retry with backoff instead of dropping it. The
      // queue persists across restarts (MMKV) and drains on the next sync.
      if (active()) this.writeQueue.enqueue(householdSupabaseId, rows);
      throw error;
    }
  }

  private async pullRemoteChanges(
    householdSupabaseId: string,
    snapshot?: Awaited<ReturnType<typeof householdApi.getSharedStock>>,
    active = () => true
  ): Promise<void> {
    const lastSync = this.getLastSyncTimestamp(householdSupabaseId);
    const since = lastSync > 0 ? new Date(lastSync).toISOString() : undefined;

    const remoteItems = snapshot ?? (await householdApi.getSharedStock(householdSupabaseId, since));
    if (remoteItems.length === 0) return;

    const stockCollection = database.collections.get<Stock>("stock");
    await database.write(async () => {
      const items = await stockCollection
        .query(Q.where("household_id", householdSupabaseId))
        .fetch();
      if (!active()) return;
      const byId = new Map(items.map((item) => [item.supabaseId || item.id, item]));
      const conflicts: StockConflict[] = [];
      const winners = remoteItems.filter((row) => {
        if (row.household_id !== householdSupabaseId) return false;
        const item = byId.get(row.id);
        if (!item) return true;
        if (!shouldApplyRemoteUpdate(Date.parse(row.updated_at ?? ""), +item.updatedAt))
          return false;
        const change = stockConflict(item, row, lastSync);
        if (change) conflicts.push(change);
        return true;
      });
      if (!winners.length) return;
      await saveConflicts(conflicts);
      if (!active()) return;
      await database.batch(
        winners.map((row) => {
          const item = byId.get(row.id);
          const apply = (r: Stock) => applyStock(r, row);
          return item ? item.prepareUpdate(apply) : stockCollection.prepareCreate(apply);
        })
      );
      if (active()) showConflicts(conflicts);
    });
  }
}

export const householdSyncService = new HouseholdSyncService();
