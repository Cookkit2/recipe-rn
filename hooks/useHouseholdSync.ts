import { loadConflict } from "~/data/services/householdConflicts";
import { toast } from "sonner-native";
import { useEffect } from "react";
import { AppState } from "react-native";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "~/auth/AuthStore";
import { useHouseholdStore } from "~/store/HouseholdStore";
import { householdRealtimeService as realtime } from "~/data/services/HouseholdRealtimeService";
import { householdSyncService } from "~/data/services/HouseholdSyncService";
import { householdApi } from "~/data/supabase-api/HouseholdApi";
import { householdQueryKeys } from "./queries/householdQueryKeys";
import { useCurrentHousehold, useResolveHouseholdConflict } from "./queries/useHouseholdQueries";
import { pantryQueryKeys } from "./queries/pantryQueryKeys";
import { recipeQueryKeys } from "./queries/recipeQueryKeys";

export function useHouseholdSync() {
  const user = useAuthStore((s) => s.user);
  const { data } = useCurrentHousehold();
  const id = data?.supabaseId;
  const client = useQueryClient();
  const conflict = useHouseholdStore((s) => s.conflict);
  const { mutate: resolve } = useResolveHouseholdConflict();
  useEffect(() => {
    if (!conflict || conflict.householdId !== id || conflict.userId !== user?.id) return;
    const notice = toast(
      "A newer household edit replaced your change to " + conflict.before.name + ".",
      {
        action: { label: "Undo", onClick: () => resolve({ entry: conflict, action: "undo" }) },
      }
    );
    return () => {
      toast.dismiss(notice);
    };
  }, [conflict, id, user?.id, resolve]);
  useEffect(() => {
    if (!user || user.isAnonymous || !id) return;
    let stopped = false;
    const syncKey = [...householdQueryKeys.sharedStock(id), user.id];
    void loadConflict(id).catch(() => {
      if (!stopped) useHouseholdStore.getState().setSyncError("Couldn’t load household changes.");
    });
    let running = false;
    let rerun = false;
    const refresh = () => {
      if (stopped) return;
      void client.invalidateQueries({ queryKey: pantryQueryKeys.all });
      void client.invalidateQueries({ queryKey: recipeQueryKeys.availability() });
    };
    const sync = async () => {
      if (running) {
        rerun = true;
        return;
      }
      if (stopped || AppState.currentState !== "active" || !onlineManager.isOnline()) return;
      running = true;
      try {
        const member = await householdApi.getMembershipForUser(user.id);
        if (stopped) return;
        if (member?.household_id !== id) {
          realtime.unsubscribe();
          client.removeQueries({ queryKey: ["household", "cookbook", user.id] });
          await client.invalidateQueries({ queryKey: householdQueryKeys.current() });
          void client.invalidateQueries({ queryKey: pantryQueryKeys.all });
          return;
        }
        realtime.subscribe(id);
        await client.fetchQuery({
          queryKey: syncKey,
          staleTime: 0,
          retry: false,
          queryFn: async () => {
            await householdSyncService.syncOrThrow(id);
            return Date.now();
          },
        });
        refresh();
      } catch {
        if (!stopped)
          useHouseholdStore
            .getState()
            .setSyncError("Waiting for a connection. Cookkit will retry.");
      } finally {
        running = false;
        if (rerun && !stopped) {
          rerun = false;
          void sync();
        }
      }
    };
    realtime.onReconnect = () => void sync();
    realtime.onChange = refresh;
    const unsubscribe = onlineManager.subscribe((online) => {
      if (online) void sync();
    });
    const foreground = AppState.addEventListener("change", (state) => {
      if (state === "active") void sync();
    });
    const retry = setInterval(() => {
      if (useHouseholdStore.getState().syncError) void sync();
    }, 30000);
    // Coalesce edits and ignore cache refreshes from sync itself.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopEdits = client.getMutationCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "success") return;
      clearTimeout(timer);
      timer = setTimeout(() => void sync(), 1000);
    });
    void sync();
    return () => {
      stopped = true;
      householdSyncService.cancel(id);
      client.removeQueries({ queryKey: syncKey });
      clearTimeout(timer);
      clearInterval(retry);
      stopEdits();
      unsubscribe();
      foreground.remove();
      realtime.onReconnect = undefined;
      realtime.onChange = undefined;
      realtime.unsubscribe();
      useHouseholdStore.getState().reset();
      client.removeQueries({ queryKey: ["household", "cookbook", user.id] });
    };
  }, [client, user?.id, user?.isAnonymous, id]);
}
