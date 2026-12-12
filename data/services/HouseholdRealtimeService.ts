import { applyStock, saveConflicts, showConflicts, stockConflict } from "./householdConflicts";
import type { Tables } from "~/lib/supabase/supabase-types";
import type Stock from "~/data/db/models/Stock";
import { useHouseholdStore } from "~/store/HouseholdStore";
import { supabase } from "~/lib/supabase/supabase-client";
import { database } from "~/data/db/database";
import { Q } from "@nozbe/watermelondb";
import { useAuthStore } from "~/auth/AuthStore";
import { log } from "~/utils/logger";
import { shouldApplyRemoteUpdate } from "./householdSyncResolver";

type RealtimeChannel = import("@supabase/supabase-js").RealtimeChannel;

export class HouseholdRealtimeService {
  private generation = 0;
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
    const generation = this.generation;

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
            this.generation !== generation ||
            this.householdSupabaseId !== householdSupabaseId ||
            useAuthStore.getState().user?.id !== userId
          )
            return;
          switch (eventType) {
            case "INSERT":
              if ("household_id" in newRecord && newRecord.household_id === householdSupabaseId)
                void this.handleInsert(newRecord as Tables<"stock">);
              break;
            case "UPDATE":
              if ("household_id" in newRecord && newRecord.household_id === householdSupabaseId)
                void this.handleUpdate(newRecord as Tables<"stock">);
              break;
            case "DELETE":
              if ("id" in oldRecord && typeof oldRecord.id === "string")
                void this.handleDelete({ id: oldRecord.id });
              break;
          }
        }
      )
      .subscribe((status) => {
        if (
          status === "SUBSCRIBED" &&
          generation === this.generation &&
          this.householdSupabaseId === householdSupabaseId &&
          useAuthStore.getState().user?.id === userId
        )
          this.onReconnect?.();
        log.info(`HouseholdRealtime: ${status} for household ${householdSupabaseId}`);
      });

    log.info(`HouseholdRealtime: subscribed to household ${householdSupabaseId}`);
  }

  unsubscribe(): void {
    this.generation++;
    if (this.channel) {
      supabase?.removeChannel(this.channel);
      this.channel = null;
      this.householdSupabaseId = null;
      log.info("HouseholdRealtime: unsubscribed");
    }
  }

  private handleInsert(record: Tables<"stock">) {
    return this.handleUpdate(record);
  }

  private async handleUpdate(record: Tables<"stock">) {
    const hh = this.householdSupabaseId;
    if (hh && record.household_id !== hh) return;
    return this.writeEvent(record.id, async (stock, existing) => {
      if (!existing) {
        await stock.create((row) => applyStock(row, record));
        return true;
      }
      if (!shouldApplyRemoteUpdate(Date.parse(record.updated_at ?? ""), +existing.updatedAt))
        return false;
      const change = stockConflict(
        existing,
        record,
        useHouseholdStore.getState().lastSyncedAt ?? 0
      );
      if (change) await saveConflicts([change]);
      await existing.update((row) => applyStock(row, record));
      if (change) showConflicts([change]);
      return true;
    });
  }

  private async handleDelete(record: { id: string }) {
    return this.writeEvent(record.id, async (_, existing) => {
      if (!existing) return false;
      await existing.markAsDeleted();
      return true;
    });
  }

  // Query and mutate in one writer. Duplicate Supabase events and batch pulls
  // can arrive together, and each writer must see the result of the previous one.
  private async writeEvent(
    id: string,
    apply: (
      stock: import("@nozbe/watermelondb").Collection<Stock>,
      existing?: Stock
    ) => Promise<boolean>
  ) {
    const hh = this.householdSupabaseId;
    const generation = this.generation;
    const user = useAuthStore.getState().user?.id;
    const active = () =>
      generation === this.generation && useAuthStore.getState().user?.id === user;
    try {
      const changed = await database.write(async () => {
        const stock = database.collections.get<Stock>("stock");
        const [existing] = await stock
          .query(Q.where("supabase_id", id), ...(hh ? [Q.where("household_id", hh)] : []))
          .fetch();
        if (!active()) return false;
        return apply(stock, existing);
      });
      if (active() && changed) this.onChange?.();
    } catch (error) {
      if (active())
        useHouseholdStore
          .getState()
          .setSyncError("Couldn’t sync. Cookkit will retry automatically.");
      log.warn("Household update deferred", error);
    }
  }
}

export const householdRealtimeService = new HouseholdRealtimeService();
