import { randomUUID } from "expo-crypto";
import { householdApi } from "~/data/supabase-api/HouseholdApi";
import { householdSyncService } from "~/data/services/HouseholdSyncService";
import { householdRealtimeService } from "~/data/services/HouseholdRealtimeService";
import { useAuthStore } from "~/auth/AuthStore";
import { generateInviteCode } from "~/utils/invite-code";
import { arePaywallsEnabled } from "~/utils/paywall-flags";
import { readEntitlement } from "~/utils/subscription-utils";
import { database } from "~/data/db/database";
import { Q } from "@nozbe/watermelondb";
import type Household from "~/data/db/models/Household";
import type HouseholdMember from "~/data/db/models/HouseholdMember";
import type Stock from "~/data/db/models/Stock";
import { log } from "~/utils/logger";

/**
 * Pure API functions for household operations
 * These functions handle database interactions and data transformation
 */
/**
 * Fetch current user's household from local database
 */
export const fetchCurrentHousehold = async (): Promise<Household | null> => {
  const user = useAuthStore.getState().user;
  if (!user || user.isAnonymous) return null;

  const memberCollection = database.collections.get("household_member");
  const members = await memberCollection.query(Q.where("user_id", user.id)).fetch();
  const myMembership = members[0] as HouseholdMember | undefined;

  const households = database.get<Household>("household");
  const local = myMembership
    ? await households.find(myMembership.householdId).catch(() => null)
    : null;
  // Offline access is limited to the current member's own local household.
  const membership = await householdApi.getMembershipForUser(user.id).catch((error) => {
    if (local) return undefined;
    throw error;
  });
  if (useAuthStore.getState().user?.id !== user.id) return null;
  if (membership === undefined) return local;
  if (local && membership?.household_id === local.supabaseId) return local;
  if (local) {
    householdRealtimeService.unsubscribe();
    await discardHouseholdCache(local, user.id);
  }
  // A second device has no local row yet. Restore only a server-confirmed membership.
  if (!membership) return null;
  const remote = await householdApi.getHouseholdById(membership.household_id);
  if (!remote || useAuthStore.getState().user?.id !== user.id) return null;
  return database.write(async () => {
    const existing = await households.query(Q.where("supabase_id", remote.id)).fetch();
    const hh =
      existing[0] ??
      households.prepareCreate((row) => {
        row.supabaseId = remote.id;
        row.name = remote.name;
        row.maxMembers = remote.max_members;
        row.createdByUserId = remote.created_by;
        row.inviteCode = remote.invite_code;
        row.inviteExpiresAt = Date.parse(remote.invite_expires_at);
      });
    const mine = await memberCollection
      .query(Q.where("user_id", user.id), Q.where("household_id", hh.id))
      .fetch();
    if (!mine.length) {
      const member = database.get<HouseholdMember>("household_member").prepareCreate((row) => {
        row.supabaseId = membership.id;
        row.userId = user.id;
        row.householdId = hh.id;
        row.joinedAt = new Date(membership.joined_at ?? Date.now());
      });
      await database.batch(existing.length ? [member] : [hh, member]);
    }
    return hh;
  });
};

/**
 * Fetch members of a household from local database
 */
export const fetchMembers = async (householdId: string) => {
  const local = await database.get<Household>("household").find(householdId);
  const rows = await householdApi.getMembers(local.supabaseId);
  return rows.map((row) => ({
    id: row.id,
    userId: row.user_id,
    displayName: row.display_name,
    joinedAt: row.joined_at,
  }));
};

/**
 * Fetch invite information from Supabase
 */
export const fetchInviteInfo = async (code: string) => {
  const household = await householdApi.getHouseholdByInviteCode(code);
  if (!household) return null;

  const memberCount = await householdApi.getMemberCount(household.id);

  return {
    household,
    memberCount,
  };
};

/**
 * Create a new household
 * - Creates household in Supabase
 * - Adds creator as member in Supabase
 * - Creates household locally in WatermelonDB
 * - Creates member locally in WatermelonDB
 * - Seeds household with all existing user stock items
 */
export const createHousehold = async (name: string): Promise<Household> => {
  const user = useAuthStore.getState().user;
  if (!user || user.isAnonymous) throw new Error("Sign in to manage a household.");

  const isPro = !arePaywallsEnabled() || !!(await readEntitlement());
  const maxMembers = isPro ? 6 : 2;

  const inviteCode = generateInviteCode();
  const inviteExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const supabaseHousehold = await householdApi.createHousehold({
    name,
    inviteCode,
    inviteExpiresAt,
    maxMembers,
    createdBy: user.id,
  });

  await householdApi.addMember({
    householdId: supabaseHousehold.id,
    userId: user.id,
  });

  const householdCollection = database.collections.get("household");
  const memberCollection = database.collections.get("household_member");

  const localHousehold = await database.write(async () => {
    const hh = await householdCollection.create((record) => {
      const hh = record as Household;
      hh.supabaseId = supabaseHousehold.id;
      hh.name = name;
      hh.inviteCode = inviteCode;
      hh.inviteExpiresAt = new Date(supabaseHousehold.invite_expires_at).getTime();
      hh.maxMembers = maxMembers;
      hh.createdByUserId = user.id;
    });

    await memberCollection.create((record) => {
      const member = record as HouseholdMember;
      member.supabaseId = supabaseHousehold.id;
      member.householdId = hh.id;
      member.userId = user.id;
      member.joinedAt = new Date();
    });

    return hh as Household;
  });

  // Seed household: assign all existing user stock items to this household
  const stockCollection = database.collections.get("stock");
  const allStock = await stockCollection
    .query(Q.where("household_id", null), Q.where("added_by_user_id", null))
    .fetch();

  if (allStock.length > 0) {
    await database.write(async () => {
      const batchOps = allStock.map((stock) =>
        stock.prepareUpdate((record) => {
          const s = record as Stock;
          s.supabaseId = randomUUID();
          s.householdId = supabaseHousehold.id;
          s.addedByUserId = user.id;
        })
      );
      await database.batch(batchOps);
    });
  }

  // Sync to backfill supabaseId on seeded stock items
  await householdSyncService.syncHousehold(supabaseHousehold.id);
  householdRealtimeService.subscribe(supabaseHousehold.id);

  return localHousehold;
};

/**
 * Join an existing household via invite code
 * - Validates invite code and checks expiration
 * - Checks household capacity
 * - Adds member to Supabase
 * - Creates household and member records locally
 * - Syncs shared stock from Supabase to local DB
 */
export const joinHousehold = async (inviteCode: string): Promise<void> => {
  const user = useAuthStore.getState().user;
  if (!user || user.isAnonymous) throw new Error("Sign in to manage a household.");

  const inviteInfo = await fetchInviteInfo(inviteCode);
  if (!inviteInfo) throw new Error("This invite code isn't valid.");

  const household = inviteInfo.household;

  if (new Date(household.invite_expires_at) < new Date()) {
    throw new Error("This invite has expired. Ask the household admin for a new link.");
  }

  if (inviteInfo.memberCount >= household.max_members) {
    throw new Error(
      `This household is full (${household.max_members}/${household.max_members} members).`
    );
  }

  const existingMembership = await householdApi.getMembershipForUser(user.id);
  if (existingMembership) {
    throw new Error("You're already in a household. Leave your current household first.");
  }

  await householdApi.addMember({
    householdId: household.id,
    userId: user.id,
  });

  const householdCollection = database.collections.get("household");
  const memberCollection = database.collections.get("household_member");

  await database.write(async () => {
    const hh = await householdCollection.create((record) => {
      const h = record as Household;
      h.supabaseId = household.id;
      h.name = household.name;
      h.inviteCode = household.invite_code;
      h.inviteExpiresAt = new Date(household.invite_expires_at).getTime();
      h.maxMembers = household.max_members;
      h.createdByUserId = household.created_by;
    });

    await memberCollection.create((record) => {
      const member = record as HouseholdMember;
      member.supabaseId = household.id;
      member.householdId = hh.id;
      member.userId = user.id;
      member.joinedAt = new Date();
    });
  });

  // Sync shared stock down to local DB
  await householdSyncService.syncHousehold(household.id);
  householdRealtimeService.subscribe(household.id);
};

/**
 * Leave current household
 * - Removes member from Supabase
 * - Removes shared stock items from local DB (they stay in Supabase for other members)
 * - Removes household member and household records from local DB
 */
export const leaveHousehold = async (householdId: string): Promise<void> => {
  const user = useAuthStore.getState().user;
  if (!user || user.isAnonymous) throw new Error("Sign in to manage a household.");

  const local = await database.get<Household>("household").find(householdId);
  const member = await householdApi.getMembershipForUser(user.id);
  if (member?.household_id !== local.supabaseId) throw new Error("Household membership changed.");
  await householdApi.removeMember(user.id, local.supabaseId);
  householdRealtimeService.unsubscribe();
  await discardHouseholdCache(local, user.id);
};

async function discardHouseholdCache(local: Household, userId: string) {
  householdSyncService.forgetHousehold(local.supabaseId);
  await database.write(async () => {
    const members = await database
      .get<HouseholdMember>("household_member")
      .query(Q.where("household_id", local.id))
      .fetch();
    const mine = members.filter((row) => row.userId === userId);
    if (!mine.length) return;
    const items = await database
      .get<Stock>("stock")
      .query(Q.where("household_id", local.supabaseId))
      .fetch();
    // Leave personal rows alone and retain recoverable local tombstones for shared items.
    await database.batch([
      ...mine.map((row) => row.prepareDestroyPermanently()),
      ...items.map((row) => row.prepareMarkAsDeleted()),
      ...(members.length === mine.length ? [local.prepareDestroyPermanently()] : []),
    ]);
  });
}

/**
 * Dissolve (delete) current household (admin only)
 * - Reassigns shared stock back to creator in Supabase
 * - Dissolves household in Supabase
 * - Clears household_id on all shared stock locally
 * - Removes all members and household records from local DB
 */
export const dissolveHousehold = async (
  householdId: string,
  householdSupabaseId: string
): Promise<void> => {
  const user = useAuthStore.getState().user;
  if (!user || user.isAnonymous) throw new Error("Sign in to manage a household.");

  householdRealtimeService.unsubscribe();

  // Reassign shared stock back to creator (set household_id null)
  await householdApi.clearHouseholdOnStock(householdSupabaseId, user.id);

  await householdApi.dissolveHousehold(householdSupabaseId);
  householdSyncService.forgetHousehold(householdSupabaseId);

  // Clean up local DB
  const stockCollection = database.collections.get("stock");
  const memberCollection = database.collections.get("household_member");
  const householdCollection = database.collections.get("household");

  await database.write(async () => {
    const batchOps: import("@nozbe/watermelondb").Model[] = [];

    // Clear household_id on all shared stock
    const sharedStock = await stockCollection
      .query(Q.where("household_id", householdSupabaseId))
      .fetch();
    for (const stock of sharedStock) {
      batchOps.push(
        stock.prepareUpdate((record) => {
          (record as Stock).householdId = undefined;
          (record as Stock).addedByUserId = undefined;
        })
      );
    }

    // Remove all members for this household
    const members = await memberCollection.query(Q.where("household_id", householdId)).fetch();
    for (const member of members) {
      batchOps.push(member.prepareDestroyPermanently());
    }

    // Remove household
    try {
      const hh = await householdCollection.find(householdId);
      batchOps.push(hh.prepareDestroyPermanently());
    } catch {}

    if (batchOps.length > 0) {
      await database.batch(batchOps);
    }
  });
};

/**
 * Regenerate invite code for household
 * - Generates new invite code
 * - Updates household in Supabase
 * - Updates local household record
 */
export const regenerateInviteCode = async (
  householdId: string,
  householdSupabaseId: string
): Promise<string> => {
  const newCode = generateInviteCode();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  await householdApi.regenerateInviteCode(householdSupabaseId, newCode, expiresAt);

  const householdCollection = database.collections.get("household");
  await database.write(async () => {
    const hh = await householdCollection.find(householdId);
    await hh.update((record) => {
      (record as Household).inviteCode = newCode;
      (record as Household).inviteExpiresAt = new Date(expiresAt).getTime();
    });
  });

  return newCode;
};

/**
 * Sync shared stock from Supabase to local DB
 */
export const syncSharedStock = async (householdSupabaseId: string): Promise<void> => {
  await householdSyncService.syncHousehold(householdSupabaseId);
};

export const removeMember = async (memberUserId: string): Promise<void> => {
  const user = useAuthStore.getState().user;
  if (!user || user.isAnonymous) throw new Error("Sign in to manage a household.");

  const membership = await householdApi.getMembershipForUser(user.id);
  if (!membership) throw new Error("Household membership changed.");
  await householdApi.removeMember(memberUserId, membership.household_id);

  // Remove local member record
  const memberCollection = database.collections.get("household_member");
  const members = await memberCollection.query(Q.where("user_id", memberUserId)).fetch();
  const targetMember = members[0];

  if (targetMember) {
    await database.write(async () => {
      await targetMember.destroyPermanently();
    });
  }
};

export const updateHouseholdName = async (
  householdId: string,
  householdSupabaseId: string,
  newName: string
): Promise<void> => {
  await householdApi.updateHousehold(householdSupabaseId, { name: newName });

  const householdCollection = database.collections.get("household");
  await database.write(async () => {
    const hh = await householdCollection.find(householdId);
    await hh.update((record) => {
      (record as Household).name = newName;
    });
  });
};
