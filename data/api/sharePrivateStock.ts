import { randomUUID } from "expo-crypto";
import { Q } from "@nozbe/watermelondb";
import { useAuthStore } from "~/auth/AuthStore";
import { database } from "~/data/db/database";
import type Stock from "~/data/db/models/Stock";
import { householdApi } from "~/data/supabase-api/HouseholdApi";

function requireActor(userId: string) {
  const user = useAuthStore.getState().user;
  if (!user || user.isAnonymous || user.id !== userId)
    throw new Error("Sign in again before sharing.");
}

// Only called after an explicit disclosure. New additions stay private by default.
export async function assignPrivateStock(householdId: string, userId: string) {
  return database.write(async () => {
    requireActor(userId);
    const items = await database
      .get<Stock>("stock")
      .query(Q.where("household_id", null), Q.where("added_by_user_id", null))
      .fetch();
    requireActor(userId);
    if (!items.length) return 0;
    await database.batch(
      items.map((item) =>
        item.prepareUpdate((row) => {
          row.supabaseId = randomUUID();
          row.householdId = householdId;
          row.addedByUserId = userId;
        })
      )
    );
    return items.length;
  });
}

export async function sharePrivateStock(householdId: string, userId: string) {
  requireActor(userId);
  const membership = await householdApi.getMembershipForUser(userId);
  if (!householdId || membership?.household_id !== householdId)
    throw new Error("Household membership changed.");
  return assignPrivateStock(householdId, userId);
}
