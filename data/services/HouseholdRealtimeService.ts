import { useHouseholdStore } from "~/store/HouseholdStore";
import { supabase } from "~/lib/supabase/supabase-client";
import { database } from "~/data/db/database";
import { Q } from "@nozbe/watermelondb";
import { useAuthStore } from "~/auth/AuthStore";
import { log } from "~/utils/logger";
import { shouldApplyRemoteUpdate } from "./householdSyncResolver";

type RealtimeChannel = import("@supabase/supabase-js").RealtimeChannel;

export class HouseholdRealtimeService {
  private channel: RealtimeChannel | null = null;
  private householdSupabaseId: string | null = null;

  onReconnect?: () => void;
  onChange?: () => void;

  subscribe(householdSupabaseId: string): void {
    if (!supabase) {
      log.warn("HouseholdRealtimeService: Supabase not available, skipping subscription");
      return;
    }

    // Avoid duplicate subscriptions
    if (this.householdSupabaseId === householdSupabaseId && this.channel) {
      return;
    }

    // Unsubscribe from previous household
    this.unsubscribe();

    this.householdSupabaseId = householdSupabaseId;
    const userId = useAuthStore.getState().user?.id;

    this.channel = supabase
      .channel(`household-stock:${householdSupabaseId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "stock",
          filter: `household_id=eq.${householdSupabaseId}`,
        },
        (payload) => {
          const { eventType, new: newRecord, old: oldRecord } = payload;

          // The original contributor isn't necessarily the last editor.
          if (
            this.householdSupabaseId !== householdSupabaseId ||
            useAuthStore.getState().user?.id !== userId
          )
            return;
          switch (eventType) {
            case "INSERT":
              this.handleInsert(newRecord as any);
              break;
            case "UPDATE":
              this.handleUpdate(newRecord as any);
              break;
            case "DELETE":
              this.handleDelete(oldRecord as any);
              break;
          }
        }
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED" && this.householdSupabaseId === householdSupabaseId)
          this.onReconnect?.();
        log.info(`HouseholdRealtime: ${status} for household ${householdSupabaseId}`);
      });

    log.info(`HouseholdRealtime: subscribed to household ${householdSupabaseId}`);
  }

  unsubscribe(): void {
    if (this.channel) {
      supabase?.removeChannel(this.channel);
      this.channel = null;
      this.householdSupabaseId = null;
      log.info("HouseholdRealtime: unsubscribed");
    }
  }

  private async handleInsert(record: {
    id: string;
    name: string;
    base_ingredient_id?: string | null;
    quantity: number | null;
    unit: string | null;
    expiry_date: string | null;
    image_url: string | null;
    x: number | null;
    y: number | null;
    scale: number | null;
    household_id: string | null;
    added_by_user_id: string | null;
  }): Promise<void> {
    try {
      const stockCollection = database.collections.get("stock");

      // ⚡ Bolt Performance Optimization: Use targeted DB query instead of fetching all records
      const existingRecords = await stockCollection
        .query(Q.where("supabase_id", record.id))
        .fetch();
      if (existingRecords.length > 0) return;

      await database.write(async () => {
        await (stockCollection as any).create((r: any) => {
          r.supabaseId = record.id;
          r.name = record.name;
          if ("updated_at" in record && typeof record.updated_at === "string")
            r.updatedAt = new Date(record.updated_at);
          if (record.base_ingredient_id !== undefined) {
            r.baseIngredientId = record.base_ingredient_id;
          }
          r.quantity = record.quantity ?? 0;
          r.unit = record.unit ?? "";
          r._expiryDate = record.expiry_date ? new Date(record.expiry_date).getTime() : undefined;
          r.imageUrl = record.image_url ?? undefined;
          r.x = record.x ?? undefined;
          r.y = record.y ?? undefined;
          r.scale = record.scale ?? undefined;
          r.householdId = record.household_id ?? undefined;
          r.addedByUserId = record.added_by_user_id ?? undefined;
        });
      });

      this.onChange?.();
      log.info(`HouseholdRealtime: inserted stock item ${record.id}`);
    } catch (error) {
      log.error("HouseholdRealtime: failed to handle INSERT", error);
    }
  }

  private async handleUpdate(record: {
    id: string;
    name: string;
    base_ingredient_id?: string | null;
    quantity: number | null;
    unit: string | null;
    expiry_date: string | null;
    image_url: string | null;
    x: number | null;
    y: number | null;
    scale: number | null;
    household_id: string | null;
    added_by_user_id: string | null;
    updated_at: string;
  }): Promise<void> {
    try {
      const stockCollection = database.collections.get("stock");

      // ⚡ Bolt Performance Optimization: Use targeted DB query instead of fetching all records
      const existingRecords = await stockCollection
        .query(Q.where("supabase_id", record.id))
        .fetch();
      const existing = existingRecords[0];

      if (!existing) {
        await this.handleInsert(record);
        return;
      }

      // Last-writer-wins: compare timestamps via the shared resolver
      const remoteUpdatedAt = new Date(record.updated_at).getTime();
      const localUpdatedAt = (existing as any).updatedAt
        ? new Date((existing as any).updatedAt).getTime()
        : 0;

      if (!shouldApplyRemoteUpdate(remoteUpdatedAt, localUpdatedAt)) {
        return;
      }

      const state = useHouseholdStore.getState();
      if (
        state.lastSyncedAt &&
        localUpdatedAt > state.lastSyncedAt &&
        (existing as any).quantity !== record.quantity
      ) {
        state.setConflict(
          "A newer household edit replaced your change to " + (existing as any).name + "."
        );
      }
      await database.write(async () => {
        await (existing as any).update((r: any) => {
          r.name = record.name;
          r.updatedAt = new Date(remoteUpdatedAt);
          if (record.base_ingredient_id !== undefined) {
            r.baseIngredientId = record.base_ingredient_id;
          }
          r.quantity = record.quantity ?? 0;
          r.unit = record.unit ?? "";
          r._expiryDate = record.expiry_date ? new Date(record.expiry_date).getTime() : undefined;
          r.imageUrl = record.image_url ?? undefined;
          r.x = record.x ?? undefined;
          r.y = record.y ?? undefined;
          r.scale = record.scale ?? undefined;
          r.householdId = record.household_id ?? undefined;
          r.addedByUserId = record.added_by_user_id ?? undefined;
        });
      });

      this.onChange?.();
      log.info(`HouseholdRealtime: updated stock item ${record.id}`);
    } catch (error) {
      log.error("HouseholdRealtime: failed to handle UPDATE", error);
    }
  }

  private async handleDelete(record: { id: string }): Promise<void> {
    try {
      const stockCollection = database.collections.get("stock");

      // ⚡ Bolt Performance Optimization: Use targeted DB query instead of fetching all records
      const existingRecords = await stockCollection
        .query(Q.where("supabase_id", record.id))
        .fetch();
      const existing = existingRecords[0];

      if (!existing) return;

      // Soft delete instead of destroyPermanently() (audit defect #2, HIGH):
      // the `stock` table has no soft-delete columns, so destroyPermanently()
      // is an irreversible wipe — a racing or accidental cross-device DELETE
      // would permanently destroy the local row including any unsynced local
      // edit, with no tombstone and no undo. markAsDeleted() hides the row
      // from queries (so the pantry UI stops showing it, matching the intent
      // of the realtime DELETE event) while keeping it recoverable in the DB.
      // destroyPermanently() is reserved for local-only teardown (e.g.
      // leaveHousehold) in data/api/householdApi.ts.
      await database.write(async () => {
        await (existing as any).markAsDeleted();
      });

      this.onChange?.();
      log.info(`HouseholdRealtime: soft-deleted stock item ${record.id}`);
    } catch (error) {
      log.error("HouseholdRealtime: failed to handle DELETE", error);
    }
  }
}

export const householdRealtimeService = new HouseholdRealtimeService();
