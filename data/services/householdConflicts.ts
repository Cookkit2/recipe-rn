import { Q } from "@nozbe/watermelondb";
import { captureMessage } from "@sentry/react-native";
import { useAuthStore } from "~/auth/AuthStore";
import { database } from "~/data/db/database";
import type Stock from "~/data/db/models/Stock";
import { householdApi } from "~/data/supabase-api/HouseholdApi";
import type { Tables } from "~/lib/supabase/supabase-types";
import { useHouseholdStore } from "~/store/HouseholdStore";
import { catalogReferenceField } from "./householdStockPayload";

type Remote = Tables<"stock">;
type Editable = Pick<Remote, "name" | "quantity" | "unit" | "expiry_date"> & {
  base_ingredient_id?: string | null;
};
export type StockConflict = {
  householdId: string;
  userId: string;
  stockId: string;
  winner: string;
  before: Editable;
};

function actor() {
  const user = useAuthStore.getState().user;
  return user && !user.isAnonymous ? user.id : undefined;
}
function key(hh: string, user: string) {
  return "stock-conflicts:v1:" + user + ":" + hh;
}
async function entries(hh: string, user: string) {
  return (await database.localStorage.get<StockConflict[]>(key(hh, user))) ?? [];
}

export function stockConflict(item: Stock, remote: Remote, lastSync: number): StockConflict | null {
  const userId = actor();
  if (
    !userId ||
    !remote.household_id ||
    item.householdId !== remote.household_id ||
    !remote.updated_at ||
    +item.updatedAt <= lastSync
  )
    return null;
  const before: Editable = {
    name: item.name,
    quantity: item.quantity,
    unit: item.unit,
    expiry_date: item._expiryDate == null ? null : new Date(item._expiryDate).toISOString(),
    ...catalogReferenceField(item.baseIngredientId, item._raw?._changed ?? ""),
  };
  if (
    before.name === remote.name &&
    before.quantity === (remote.quantity ?? 0) &&
    before.unit === (remote.unit ?? "") &&
    (item._expiryDate ?? null) === (remote.expiry_date ? Date.parse(remote.expiry_date) : null) &&
    (before.base_ingredient_id === undefined ||
      remote.base_ingredient_id === undefined ||
      before.base_ingredient_id === remote.base_ingredient_id)
  )
    return null;
  return {
    userId,
    householdId: remote.household_id,
    stockId: remote.id,
    winner: remote.updated_at,
    before,
  };
}

// Serialize with stock writers. Save before overwriting the local record, and only
// show the notice after the stock batch commits. A failed batch can safely retry.
export async function saveConflicts(changes: StockConflict[]) {
  const first = changes[0];
  if (!first) return;
  const { householdId: hh, userId: user } = first;
  const old = await entries(hh, user);
  const ids = new Set(changes.map((row) => row.stockId));
  await database.localStorage.set(
    key(hh, user),
    [...changes, ...old.filter((row) => !ids.has(row.stockId))].slice(0, 20)
  );
}

export function showConflicts(changes: StockConflict[]) {
  const first = changes[0];
  if (!first || first.userId !== actor()) return;
  useHouseholdStore.getState().setConflict(first);
  captureMessage("Household stock conflict", {
    level: "info",
    extra: { count: changes.length, table: "stock", resolution: "remote_newer" },
  });
}

export async function loadConflict(hh: string) {
  const user = actor();
  if (!user) return;
  await database.read(async () => {
    const [first] = await entries(hh, user);
    if (actor() === user) useHouseholdStore.getState().setConflict(first ?? null);
  });
}
export async function clearConflicts(hh: string, user = actor()) {
  if (!user) return;
  await database.write(async () => {
    await database.localStorage.remove(key(hh, user));
    if (useHouseholdStore.getState().conflict?.householdId === hh)
      useHouseholdStore.getState().setConflict(null);
  });
}

export function applyStock(record: Stock, row: Remote) {
  record.supabaseId = row.id;
  if (row.updated_at) record.updatedAt = new Date(row.updated_at);
  record.name = row.name;
  if (row.base_ingredient_id !== undefined) record.baseIngredientId = row.base_ingredient_id;
  record.quantity = row.quantity ?? 0;
  record.unit = row.unit ?? "";
  record.expiryDate = row.expiry_date ? new Date(row.expiry_date) : null;
  record.imageUrl = row.image_url ?? undefined;
  record.x = row.x ?? undefined;
  record.y = row.y ?? undefined;
  record.scale = row.scale ?? undefined;
  record.householdId = row.household_id ?? undefined;
  record.addedByUserId = row.added_by_user_id ?? undefined;
}

export async function resolveConflict(entry: StockConflict, action: "undo" | "dismiss") {
  const { householdId: hh, userId: user, stockId, winner } = entry;
  const stale = () => new Error("This item has changed. Check the latest pantry before editing.");
  const check = async () => {
    const list = await entries(hh, user);
    const current = list.find((row) => row.stockId === stockId && row.winner === winner);
    if (actor() !== user || !current) throw stale();
    return { current, list };
  };
  const local = async (echo?: Remote) => {
    const [item] = await database
      .get<Stock>("stock")
      .query(Q.where("household_id", hh), Q.where("supabase_id", stockId))
      .fetch();
    if (!item || actor() !== user) throw stale();
    // Realtime can deliver the successful PATCH before its HTTP response.
    if (
      echo?.updated_at &&
      +item.updatedAt === Date.parse(echo.updated_at) &&
      item.name === echo.name &&
      item.quantity === (echo.quantity ?? 0) &&
      item.unit === (echo.unit ?? "") &&
      (item._expiryDate ?? null) === (echo.expiry_date ? Date.parse(echo.expiry_date) : null)
    )
      return null;
    if (+item.updatedAt !== Date.parse(winner)) throw stale();
    return item;
  };
  if (actor() !== user) throw stale();
  let restored: Remote | null = null;
  if (action === "undo") {
    const member = await householdApi.getMembershipForUser(user);
    if (member?.household_id !== hh) throw stale();
    const { current } = await check();
    await local();
    // Use the original server timestamp (including microseconds) for the conditional PATCH.
    restored = await householdApi.restoreSharedStock(current, {
      ...current.before,
      updated_at: new Date(Math.max(Date.now(), Date.parse(winner) + 1)).toISOString(),
    });
    if (!restored || restored.id !== stockId || restored.household_id !== hh) throw stale();
  }
  await database.write(async () => {
    const { current, list } = await check();
    if (restored) {
      const remote = restored;
      const item = await local(remote);
      if (item) await item.update((row) => applyStock(row, remote));
    }
    const remaining = list.filter((row) => row !== current);
    await database.localStorage.set(key(hh, user), remaining);
    if (actor() === user) useHouseholdStore.getState().setConflict(remaining[0] ?? null);
  });
}
