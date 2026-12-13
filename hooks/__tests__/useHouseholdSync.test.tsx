import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react-native";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useAuthStore } from "~/auth/AuthStore";
import { discardHouseholdCache, fetchCurrentHousehold } from "~/data/api/householdApi";
import { householdApi } from "~/data/supabase-api/HouseholdApi";
import { householdQueryKeys } from "../queries/householdQueryKeys";
import type Household from "~/data/db/models/Household";
import { activeHouseholdId } from "~/data/services/householdScope";
import { syncHouseholdExpiryReminders } from "~/lib/notifications/kitchen-reminders";
import { householdRealtimeService } from "~/data/services/HouseholdRealtimeService";
import { useHouseholdSync } from "../useHouseholdSync";
import { pantryQueryKeys } from "../queries/pantryQueryKeys";
import { recipeQueryKeys } from "../queries/recipeQueryKeys";

jest.mock("sonner-native", () => ({ toast: jest.fn() }));
jest.mock("~/lib/notifications/kitchen-reminders", () => ({
  syncHouseholdExpiryReminders: jest.fn(async () => {}),
}));
jest.mock("react-native/Libraries/AppState/AppState", () => ({
  __esModule: true,
  default: { currentState: "active", addEventListener: () => ({ remove: jest.fn() }) },
}));
jest.mock("~/data/api/householdApi", () => ({
  fetchCurrentHousehold: jest.fn(),
  discardHouseholdCache: jest.fn(),
}));
jest.mock("~/data/api/sharePrivateStock", () => ({}));
jest.mock("~/data/supabase-api/HouseholdApi", () => ({
  householdApi: { getMembershipForUser: jest.fn() },
}));
jest.mock("~/data/services/householdConflicts", () => ({ loadConflict: async () => {} }));
jest.mock("~/data/services/HouseholdSyncService", () => ({
  householdSyncService: { cancel: jest.fn() },
}));
jest.mock("~/data/services/HouseholdRealtimeService", () => ({
  householdRealtimeService: { unsubscribe: jest.fn() },
}));

const client = new QueryClient({
  defaultOptions: { queries: { retry: false, networkMode: "offlineFirst" } },
});
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
afterEach(async () => {
  await cleanup();
  client.clear();
  onlineManager.setOnline(true);
  useAuthStore.setState({ user: null });
  jest.clearAllMocks();
});

const user = { id: "member", isAnonymous: false, createdAt: new Date(), lastSignIn: new Date() };
const keys = [
  pantryQueryKeys.cards(),
  pantryQueryKeys.item("milk"),
  recipeQueryKeys.availability(),
  recipeQueryKeys.available(),
  recipeQueryKeys.shoppingList("pasta"),
];

async function openOfflinePantry() {
  onlineManager.setOnline(false);
  useAuthStore.setState({ user });
  jest.mocked(fetchCurrentHousehold).mockResolvedValue({ supabaseId: "family" } as Household);
  await renderHook(() => useHouseholdSync(), { wrapper });
  await waitFor(() => expect(activeHouseholdId()).toBe("family"));
  for (const key of keys) client.setQueryData(key, ["shared"]);
}

it("restores offline household access and clears shared pantry results when the user signs out", async () => {
  await openOfflinePantry();
  jest.mocked(syncHouseholdExpiryReminders).mockClear();
  await act(async () => useAuthStore.setState({ user: null }));
  expect(activeHouseholdId()).toBeUndefined();
  await waitFor(() => expect(syncHouseholdExpiryReminders).toHaveBeenCalled());
  for (const key of keys) expect(client.getQueryData(key)).toBeUndefined();
  await act(async () => useAuthStore.setState({ user }));
  await waitFor(() => expect(activeHouseholdId()).toBe("family"));
  expect(discardHouseholdCache).not.toHaveBeenCalled();
});

it("drops a revoked household immediately, even if the next household lookup fails", async () => {
  await openOfflinePantry();
  const key = [...householdQueryKeys.current(), user.id];
  jest.mocked(syncHouseholdExpiryReminders).mockClear();
  let failLookup!: (error: Error) => void;
  const pending = new Promise<never>((_, reject) => {
    failLookup = reject;
  });
  jest.mocked(fetchCurrentHousehold).mockReturnValueOnce(pending);
  jest.mocked(householdApi.getMembershipForUser).mockResolvedValueOnce(null);
  await act(async () => onlineManager.setOnline(true));
  await waitFor(() => expect(client.getQueryState(key)?.fetchStatus).toBe("fetching"));
  expect(discardHouseholdCache).toHaveBeenCalledWith({ supabaseId: "family" }, user.id);
  expect(syncHouseholdExpiryReminders).toHaveBeenCalled();
  expect(activeHouseholdId()).toBeUndefined();
  expect(client.getQueryData(key)).toBeNull();
  for (const key of keys) expect(client.getQueryData(key)).toBeUndefined();
  await act(async () => failLookup(new Error("network disconnected")));
  await waitFor(() => expect(client.getQueryState(key)?.status).toBe("error"));
  expect(activeHouseholdId()).toBeUndefined();
  expect(client.getQueryData(key)).toBeNull();
  for (const key of keys) expect(client.getQueryData(key)).toBeUndefined();
});

it("checks pending expiry alerts after a realtime pantry change", async () => {
  await openOfflinePantry();
  jest.mocked(syncHouseholdExpiryReminders).mockClear();
  await act(async () => householdRealtimeService.onChange?.());
  await waitFor(() => expect(syncHouseholdExpiryReminders).toHaveBeenCalled());
});

it("keeps the signed-in member's cached pantry if membership cannot be checked", async () => {
  await openOfflinePantry();
  jest.mocked(householdApi.getMembershipForUser).mockRejectedValueOnce(new Error("offline"));
  await act(async () => onlineManager.setOnline(true));
  expect(householdApi.getMembershipForUser).toHaveBeenCalledWith(user.id);
  expect(discardHouseholdCache).not.toHaveBeenCalled();
  expect(activeHouseholdId()).toBe("family");
  for (const key of keys) expect(client.getQueryData(key)).toEqual(["shared"]);
});
