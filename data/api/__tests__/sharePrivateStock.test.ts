import { sharePrivateStock } from "../sharePrivateStock";
import { householdApi } from "~/data/supabase-api/HouseholdApi";
import { database } from "~/data/db/database";

const mockUser = { id: "author", isAnonymous: false };
const mockFetch = jest.fn();
const mockQuery = jest.fn(() => ({ fetch: mockFetch }));
jest.mock("~/auth/AuthStore", () => ({ useAuthStore: { getState: () => ({ user: mockUser }) } }));
jest.mock("expo-crypto", () => ({ randomUUID: () => "shared-id" }));
jest.mock("@nozbe/watermelondb", () => ({
  Q: { where: (key: string, val: unknown) => [key, val] },
}));
jest.mock("~/data/db/database", () => ({
  database: {
    write: jest.fn((fn: () => unknown) => fn()),
    get: () => ({ query: mockQuery }),
    batch: jest.fn(),
  },
}));
jest.mock("~/data/supabase-api/HouseholdApi", () => ({
  householdApi: { getMembershipForUser: jest.fn() },
}));
const membership = householdApi.getMembershipForUser as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockUser.id = "author";
  mockUser.isAnonymous = false;
  membership.mockResolvedValue({ household_id: "home" });
});
it("moves only personal stock under fresh IDs and makes a repeat a no-op", async () => {
  const item = {
    supabaseId: "personal-id",
    prepareUpdate: jest.fn((update: (row: unknown) => void): unknown => {
      update(item);
      return item;
    }),
  };
  mockFetch.mockResolvedValueOnce([item]).mockResolvedValueOnce([]);
  expect(await sharePrivateStock("home", "author")).toBe(1);
  expect(mockQuery).toHaveBeenCalledWith(["household_id", null], ["added_by_user_id", null]);
  expect(item).toMatchObject({
    supabaseId: "shared-id",
    householdId: "home",
    addedByUserId: "author",
  });
  expect(await sharePrivateStock("home", "author")).toBe(0);
  expect(database.batch).toHaveBeenCalledTimes(1);
});
it("blocks revoked or changed membership before modifying the pantry", async () => {
  membership.mockResolvedValueOnce(null).mockResolvedValueOnce({ household_id: "other" });
  await expect(sharePrivateStock("home", "author")).rejects.toThrow();
  await expect(sharePrivateStock("home", "author")).rejects.toThrow();
  expect(database.write).not.toHaveBeenCalled();
});
it("checks the actor again if the session changes while waiting", async () => {
  membership.mockImplementationOnce(async () => {
    mockUser.id = "different";
    return { household_id: "home" };
  });
  await expect(sharePrivateStock("home", "author")).rejects.toThrow();
  expect(database.batch).not.toHaveBeenCalled();
});
it("never publishes as a guest", async () => {
  mockUser.isAnonymous = true;
  await expect(sharePrivateStock("home", "author")).rejects.toThrow();
  expect(membership).not.toHaveBeenCalled();
});
