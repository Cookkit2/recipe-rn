import type { StockConflict } from "~/data/services/householdConflicts";
import { create } from "zustand";
import type Household from "~/data/db/models/Household";
import type HouseholdMember from "~/data/db/models/HouseholdMember";

interface HouseholdState {
  currentHousehold: Household | null;
  memberUserId: string | null;
  members: HouseholdMember[];
  isLoading: boolean;
  isSyncing: boolean;
  lastSyncedAt: number | null;
  syncError: string | null;
  conflict: StockConflict | null;
  setConflict: (message: StockConflict | null) => void;
  realtimeConnected: boolean;

  setCurrentHousehold: (household: Household, userId: string) => void;
  setMembers: (members: HouseholdMember[]) => void;
  setLoading: (loading: boolean) => void;
  setSyncing: (syncing: boolean) => void;
  setLastSyncedAt: (timestamp: number | null) => void;
  setSyncError: (error: string | null) => void;
  setRealtimeConnected: (connected: boolean) => void;
  reset: () => void;
}

export const useHouseholdStore = create<HouseholdState>((set) => ({
  currentHousehold: null,
  memberUserId: null,
  members: [],
  isLoading: false,
  isSyncing: false,
  lastSyncedAt: null,
  syncError: null,
  conflict: null,
  setConflict: (conflict) => set({ conflict }),
  realtimeConnected: false,

  setCurrentHousehold: (currentHousehold, memberUserId) => set({ currentHousehold, memberUserId }),
  setMembers: (members) => set({ members }),
  setLoading: (isLoading) => set({ isLoading }),
  setSyncing: (isSyncing) => set({ isSyncing }),
  setLastSyncedAt: (lastSyncedAt) => set({ lastSyncedAt }),
  setSyncError: (syncError) => set({ syncError }),
  setRealtimeConnected: (realtimeConnected) => set({ realtimeConnected }),
  reset: () =>
    set({
      currentHousehold: null,
      memberUserId: null,
      members: [],
      isLoading: false,
      isSyncing: false,
      lastSyncedAt: null,
      syncError: null,
      conflict: null,
      realtimeConnected: false,
    }),
}));
