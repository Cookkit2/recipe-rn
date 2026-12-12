import { useAuthStore } from "~/auth/AuthStore";
import { useHouseholdStore } from "~/store/HouseholdStore";
import type Stock from "~/data/db/models/Stock";

// Check both snapshots. Auth can change before the sync coordinator cleans up the old household.
export function activeHouseholdId() {
  const { user } = useAuthStore.getState();
  const { memberUserId, currentHousehold } = useHouseholdStore.getState();
  return user && !user.isAnonymous && user.id === memberUserId
    ? currentHousehold?.supabaseId
    : undefined;
}

export function canAccessStock(stock: Pick<Stock, "householdId" | "quantity">) {
  return (
    stock.householdId == null || (stock.householdId === activeHouseholdId() && stock.quantity > 0)
  );
}

// Shared rows must remain available to sync and conflict resolution. A zero quantity
// means the batch is depleted. A subsequent purchase starts a new private batch.
export function prepareStockRemoval(row: Stock, privateMode: "delete" | "destroy" = "delete") {
  if (!row.householdId)
    return privateMode === "destroy" ? row.prepareDestroyPermanently() : row.prepareMarkAsDeleted();
  const previous = +row.updatedAt;
  const lastSync = useHouseholdStore.getState().lastSyncedAt ?? 0;
  return row.prepareUpdate((stock) => {
    stock.quantity = 0;
    stock.updatedAt = new Date(Math.max(Date.now(), previous + 1, lastSync + 1));
  });
}

export function isCurrentMember(householdId: string, userId: string) {
  return activeHouseholdId() === householdId && useAuthStore.getState().user?.id === userId;
}
