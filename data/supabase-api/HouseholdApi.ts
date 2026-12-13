import { supabase } from "~/lib/supabase/supabase-client";
import type { Tables } from "~/lib/supabase/supabase-types";
import {
  catalogReferenceField,
  type SharedStockWrite,
} from "~/data/services/householdStockPayload";

function guardSupabase() {
  return supabase !== null;
}

function handleError(error: any) {
  if (error) throw error;
}

function handleNullableError(error: any) {
  if (error) {
    if (error.code === "PGRST116") return true; // not found
    throw error;
  }
  return false;
}

async function createHousehold(params: {
  name: string;
  inviteCode: string;
  inviteExpiresAt: string;
  maxMembers: number;
  createdBy: string;
}): Promise<Tables<"households">> {
  if (!guardSupabase()) throw new Error("Supabase not available");
  const { data, error } = await supabase!
    .from("households")
    .insert({
      name: params.name,
      invite_code: params.inviteCode,
      invite_expires_at: params.inviteExpiresAt,
      max_members: params.maxMembers,
      created_by: params.createdBy,
    })
    .select()
    .single();
  handleError(error);
  if (!data) throw new Error("No data returned");
  return data;
}

async function getHouseholdByInviteCode(code: string): Promise<Tables<"households"> | null> {
  if (!guardSupabase()) return null;
  const { data, error } = await supabase!
    .from("households")
    .select("*")
    .eq("invite_code", code)
    .single();
  if (handleNullableError(error)) return null;
  return data;
}

async function getHouseholdById(id: string): Promise<Tables<"households"> | null> {
  if (!guardSupabase()) return null;
  const { data, error } = await supabase!.from("households").select("*").eq("id", id).single();
  if (handleNullableError(error)) return null;
  return data;
}

async function addMember(params: {
  householdId: string;
  userId: string;
  displayName?: string;
}): Promise<Tables<"household_members">> {
  if (!guardSupabase()) throw new Error("Supabase not available");
  const { data, error } = await supabase!
    .from("household_members")
    .insert({
      household_id: params.householdId,
      user_id: params.userId,
      display_name: params.displayName ?? null,
    })
    .select()
    .single();
  handleError(error);
  if (!data) throw new Error("No data returned");
  return data;
}

async function getMembers(householdId: string): Promise<Tables<"household_members">[]> {
  if (!guardSupabase()) return [];
  const { data, error } = await supabase!
    .from("household_members")
    .select("*")
    .eq("household_id", householdId);
  handleError(error);
  return data || [];
}

async function getMemberCount(householdId: string): Promise<number> {
  if (!guardSupabase()) return 0;
  const { count, error } = await supabase!
    .from("household_members")
    .select("*", { count: "exact", head: true })
    .eq("household_id", householdId);
  handleError(error);
  return count ?? 0;
}

async function removeMember(userId: string, householdId: string): Promise<void> {
  if (!guardSupabase()) throw new Error("Household service unavailable.");
  const { error } = await supabase!
    .from("household_members")
    .delete()
    .eq("user_id", userId)
    .eq("household_id", householdId)
    .select("id")
    .single();
  handleError(error);
}

async function updateHousehold(
  householdId: string,
  updates: { name?: string }
): Promise<Tables<"households">> {
  if (!guardSupabase()) throw new Error("Supabase not available");
  const { data, error } = await supabase!
    .from("households")
    .update(updates)
    .eq("id", householdId)
    .select()
    .single();
  handleError(error);
  if (!data) throw new Error("No data returned");
  return data;
}

async function dissolveHousehold(householdId: string): Promise<void> {
  if (!guardSupabase()) return;
  const { error } = await supabase!.from("households").delete().eq("id", householdId);
  handleError(error);
}

async function regenerateInviteCode(
  householdId: string,
  code: string,
  expiresAt: string
): Promise<Tables<"households">> {
  if (!guardSupabase()) throw new Error("Supabase not available");
  const { data, error } = await supabase!
    .from("households")
    .update({ invite_code: code, invite_expires_at: expiresAt })
    .eq("id", householdId)
    .select()
    .single();
  handleError(error);
  if (!data) throw new Error("No data returned");
  return data;
}

async function getMembershipForUser(userId: string): Promise<Tables<"household_members"> | null> {
  if (!guardSupabase()) throw new Error("Household service unavailable.");
  const { data, error } = await supabase!
    .from("household_members")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  handleError(error);
  return data;
}

async function getSharedStock(householdId: string, since?: string): Promise<Tables<"stock">[]> {
  if (!guardSupabase()) throw new Error("Household service unavailable.");
  // Historical removals can exceed a single PostgREST page. Page by stable ID
  // so they cannot crowd recent purchases out of a successful sync.
  const pageSize = 500;
  const items: Tables<"stock">[] = [];
  let cursor: string | undefined;
  for (;;) {
    let query = supabase!.from("stock").select("*").eq("household_id", householdId);
    // An offline removal may arrive after another member synced past its edit time.
    if (since) query = query.or(`updated_at.gt.${since},quantity.eq.0`);
    if (cursor) query = query.gt("id", cursor);
    const { data, error } = await query.order("id").limit(pageSize);
    handleError(error);
    if (!data?.length) return items;
    items.push(...data);
    if (data.length < pageSize) return items;
    cursor = data[data.length - 1]!.id;
  }
}

async function upsertSharedStock(items: SharedStockWrite[]): Promise<void> {
  if (!items.length) return;
  if (!guardSupabase()) throw new Error("Household service unavailable.");
  const included: SharedStockWrite[] = [];
  const omitted: SharedStockWrite[] = [];
  for (const item of items) {
    const { base_ingredient_id, ...fields } = item;
    const row = { ...fields, ...catalogReferenceField(base_ingredient_id) };
    (row.base_ingredient_id === undefined ? omitted : included).push(row);
  }
  // PostgREST unions keys across bulk rows. Keep omitted identity keys out of
  // requests containing explicit links/clears so omission stays a preservation.
  for (const rows of [omitted, included]) {
    if (rows.length === 0) continue;
    const { error } = await supabase!.from("stock").upsert(rows);
    handleError(error);
  }
}

async function restoreSharedStock(
  { householdId, stockId, winner }: { householdId: string; stockId: string; winner: string },
  values: Partial<
    Pick<Tables<"stock">, "name" | "quantity" | "unit" | "expiry_date" | "base_ingredient_id">
  > & { updated_at: string }
) {
  if (!supabase) throw new Error("Household service unavailable.");
  const { data, error } = await supabase
    .from("stock")
    .update(values)
    .eq("household_id", householdId)
    .eq("id", stockId)
    .eq("updated_at", winner)
    .select("*")
    .maybeSingle();
  handleError(error);
  return data;
}

async function clearHouseholdOnStock(householdId: string, userId: string): Promise<void> {
  if (!guardSupabase()) return;
  const { error } = await supabase!
    .from("stock")
    .update({ household_id: null })
    .eq("household_id", householdId)
    .eq("added_by_user_id", userId);
  handleError(error);
}

export const householdApi = {
  createHousehold,
  getHouseholdByInviteCode,
  getHouseholdById,
  addMember,
  getMembers,
  getMemberCount,
  removeMember,
  updateHousehold,
  dissolveHousehold,
  regenerateInviteCode,
  getMembershipForUser,
  getSharedStock,
  upsertSharedStock,
  restoreSharedStock,
  clearHouseholdOnStock,
};
