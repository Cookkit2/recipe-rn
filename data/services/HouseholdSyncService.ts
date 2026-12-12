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

  private inFlight = new Map<string, Promise<void>>();
  forgetHousehold(id: string) {
    this.writeQueue.forgetHousehold(id);
    this.setLastSyncTimestamp(id, 0);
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

  syncHousehold(id: string): Promise<void> {
    const current = this.inFlight.get(id);
    if (current) return current;
    const request = this.runSync(id).finally(() => this.inFlight.delete(id));
    this.inFlight.set(id, request);
    return request;
  }
  private async runSync(householdSupabaseId: string): Promise<void> {
    const state = useHouseholdStore.getState();
    state.setSyncing(true);
    const started = Date.now();
    try {
      const since = this.getLastSyncTimestamp(householdSupabaseId);
      const remote = await householdApi.getSharedStock(
        householdSupabaseId,
        since ? new Date(since).toISOString() : undefined
      );
      const timestamps = new Map(remote.map((r) => [r.id, Date.parse(r.updated_at ?? "")]));
      // Don't replay an offline write over a change another member already made.
      await this.writeQueue.drain(householdSupabaseId, async (rows) => {
        const fresh = rows.filter((row) => {
          const server = timestamps.get(row.id);
          return !server || Date.parse(row.updated_at ?? "") > server;
        });
        if (fresh.length) await householdApi.upsertSharedStock(fresh);
      });
      await this.pullRemoteChanges(householdSupabaseId, remote);
      await this.pushLocalChanges(householdSupabaseId, timestamps);
      if (this.writeQueue.pendingFor?.(householdSupabaseId).length)
        throw new Error("Pending household edits");
      this.setLastSyncTimestamp(householdSupabaseId, started);
      state.setLastSyncedAt(started);
      state.setSyncError(null);
    } catch (error) {
      state.setSyncError("Couldn’t sync. Cookkit will retry automatically.");
      log.warn("Household sync deferred", error);
    } finally {
      state.setSyncing(false);
    }
  }

  private async pushLocalChanges(
    householdSupabaseId: string,
    remote = new Map<string, number>()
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

    if (!rows.length) return;
    try {
      await householdApi.upsertSharedStock(rows);
    } catch (error) {
      // Queue the payload for retry with backoff instead of dropping it. The
      // queue persists across restarts (MMKV) and drains on the next sync.
      this.writeQueue.enqueue(householdSupabaseId, rows);
      throw error;
    }
  }

  private async pullRemoteChanges(
    householdSupabaseId: string,
    snapshot?: Awaited<ReturnType<typeof householdApi.getSharedStock>>
  ): Promise<void> {
    const lastSync = this.getLastSyncTimestamp(householdSupabaseId);
    const since = lastSync > 0 ? new Date(lastSync).toISOString() : undefined;

    const remoteItems = snapshot ?? (await householdApi.getSharedStock(householdSupabaseId, since));
    if (remoteItems.length === 0) return;

    const stockCollection = database.collections.get("stock");

    await database.write(async () => {
      const batchOps: import("@nozbe/watermelondb").Model[] = [];

      // ⚡ Bolt Performance Optimization: Fetch all items once and use a Map for O(1) lookups
      // instead of fetching all items from DB inside the loop for every remote item.
      const allItems = await stockCollection
        .query(Q.where("household_id", householdSupabaseId))
        .fetch();
      const itemsMap = new Map();
      for (const item of allItems) {
        itemsMap.set(item.id, item);
        if ((item as any).supabaseId) {
          itemsMap.set((item as any).supabaseId, item);
        }
      }

      for (const remoteItem of remoteItems) {
        const existing = itemsMap.get(remoteItem.id);

        if (existing) {
          // Last-writer-wins guard (audit defect #1, HIGH): do NOT overwrite a
          // local row whose `updated_at` is at least as fresh as the remote one.
          // Without this, an offline local edit followed by a full sync can be
          // silently clobbered by a staler remote row. Mirrors the guard the
          // realtime path already applies (HouseholdRealtimeService.handleUpdate).
          const remoteUpdatedAtMs = remoteItem.updated_at
            ? new Date(remoteItem.updated_at).getTime()
            : 0;
          const localUpdatedAtMs = (existing as any).updatedAt
            ? new Date((existing as any).updatedAt).getTime()
            : 0;

          if (!shouldApplyRemoteUpdate(remoteUpdatedAtMs, localUpdatedAtMs)) {
            // Conflict surfaced (local is newer): preserve the local row. The
            // queued re-push path will reconcile it back to remote on the next
            // sync drain. Logged observably only — no user-facing prompt (P3).
            if (__DEV__) {
              log.info(
                `[household-sync] preserved fresher local edit for ${remoteItem.id} ` +
                  `(local ${localUpdatedAtMs} > remote ${remoteUpdatedAtMs})`
              );
            }
            continue; // preserve the fresher local edit
          }

          if (
            localUpdatedAtMs > lastSync &&
            (existing.quantity !== remoteItem.quantity ||
              existing.name !== remoteItem.name ||
              existing.unit !== remoteItem.unit)
          ) {
            useHouseholdStore
              .getState()
              .setConflict("A newer household edit replaced your change to " + existing.name + ".");
          }
          batchOps.push(
            existing.prepareUpdate((record: any) => {
              record.supabaseId = remoteItem.id;
              if (remoteItem.updated_at) record.updatedAt = new Date(remoteItem.updated_at);
              record.name = remoteItem.name;
              if (remoteItem.base_ingredient_id !== undefined) {
                record.baseIngredientId = remoteItem.base_ingredient_id;
              }
              record.quantity = remoteItem.quantity ?? 0;
              record.unit = remoteItem.unit ?? "";
              record.expiryDate = remoteItem.expiry_date ? new Date(remoteItem.expiry_date) : null;
              record.imageUrl = remoteItem.image_url ?? undefined;
              record.x = remoteItem.x ?? undefined;
              record.y = remoteItem.y ?? undefined;
              record.scale = remoteItem.scale ?? undefined;
              record.householdId = remoteItem.household_id ?? undefined;
              record.addedByUserId = remoteItem.added_by_user_id ?? undefined;
            })
          );
        } else {
          batchOps.push(
            stockCollection.prepareCreate((record: any) => {
              record.supabaseId = remoteItem.id;
              if (remoteItem.updated_at) record.updatedAt = new Date(remoteItem.updated_at);
              record.name = remoteItem.name;
              if (remoteItem.base_ingredient_id !== undefined) {
                record.baseIngredientId = remoteItem.base_ingredient_id;
              }
              record.quantity = remoteItem.quantity ?? 0;
              record.unit = remoteItem.unit ?? "";
              record.expiryDate = remoteItem.expiry_date ? new Date(remoteItem.expiry_date) : null;
              record.imageUrl = remoteItem.image_url ?? undefined;
              record.x = remoteItem.x ?? undefined;
              record.y = remoteItem.y ?? undefined;
              record.scale = remoteItem.scale ?? undefined;
              record.householdId = remoteItem.household_id ?? undefined;
              record.addedByUserId = remoteItem.added_by_user_id ?? undefined;
            })
          );
        }
      }

      if (batchOps.length > 0) {
        await database.batch(batchOps);
      }
    });
  }
}

export const householdSyncService = new HouseholdSyncService();
