import { Database } from "@nozbe/watermelondb";
import LokiJSAdapter from "@nozbe/watermelondb/adapters/lokijs";
import schema from "~/data/db/schema";
import migrations from "~/data/db/migrations";
import { modelClasses } from "~/data/db/models";
import type Stock from "~/data/db/models/Stock";
import { useHouseholdStore } from "~/store/HouseholdStore";
import { HouseholdSyncService } from "../HouseholdSyncService";
import { HouseholdRealtimeService } from "../HouseholdRealtimeService";
import { SyncWriteQueue } from "../SyncWriteQueue";
import { loadConflict, resolveConflict } from "../householdConflicts";
import type { SharedStockWrite } from "../householdStockPayload";
import { householdApi } from "~/data/supabase-api/HouseholdApi";
import { captureMessage } from "@sentry/react-native";

const LokiMemoryAdapter = require("lokijs").LokiMemoryAdapter;
let mockDatabase: Database;
let mockUser = "a";
let mockStorage = new Map<string, string>();
const memory = {
  getString: (key: string) => mockStorage.get(key) ?? null,
  setString: (key: string, value: string) => {
    mockStorage.set(key, value);
  },
};
jest.mock("~/data/db/database", () => ({
  get database() {
    return mockDatabase;
  },
}));
jest.mock("~/data/storage/storage-factory", () => ({
  StorageFactory: {
    getInstance: () => ({
      getString: (key: string) => mockStorage.get(key) ?? null,
      setString: (key: string, value: string) => mockStorage.set(key, value),
    }),
  },
}));
jest.mock("~/auth/AuthStore", () => ({
  useAuthStore: { getState: () => ({ user: { id: mockUser } }) },
}));
jest.mock("~/utils/logger", () => ({
  log: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock("@sentry/react-native", () => ({ captureMessage: jest.fn() }));
jest.mock("~/lib/supabase/supabase-client", () => ({ supabase: null }));
jest.mock("~/data/supabase-api/HouseholdApi", () => ({
  householdApi: {
    getSharedStock: jest.fn(),
    upsertSharedStock: jest.fn(),
    getMembershipForUser: jest.fn(),
    restoreSharedStock: jest.fn(),
  },
}));

function device(user: string) {
  const storage = new Map<string, string>();
  const db = new Database({
    adapter: new LokiJSAdapter({
      schema,
      migrations,
      useWebWorker: false,
      useIncrementalIndexedDB: false,
      _testLokiAdapter: new LokiMemoryAdapter(),
      extraLokiOptions: { autosave: false },
    }),
    modelClasses,
  });
  return () => {
    mockUser = user;
    mockDatabase = db;
    mockStorage = storage;
    useHouseholdStore.getState().reset();
    return new HouseholdSyncService(new SyncWriteQueue(memory));
  };
}
const hh = "family";
const iso = (ms: number) => new Date(ms).toISOString();
const initial = {
  id: "milk",
  household_id: hh,
  name: "Milk",
  quantity: 1,
  unit: "cup",
  updated_at: iso(100),
};
const stocks = () => mockDatabase.get<Stock>("stock").query().fetch();
const current = async () => (await stocks()).find((row) => row.supabaseId === "milk")!;
const change = async (q: number, ms: number) => {
  const milk = await current();
  await mockDatabase.write(() =>
    milk.update((row) => {
      row.quantity = q;
      row.updatedAt = new Date(ms);
    })
  );
};
let server: SharedStockWrite;
let now = 200;
beforeEach(() => {
  jest.resetAllMocks();
  now = 200;
  jest.spyOn(Date, "now").mockImplementation(() => now);
  server = { ...initial };
  (householdApi.getSharedStock as jest.Mock).mockImplementation(async (id, since) =>
    id === hh && (!since || Date.parse(server.updated_at!) > Date.parse(since))
      ? [{ ...server }]
      : []
  );
  (householdApi.upsertSharedStock as jest.Mock).mockImplementation(async ([next]) => {
    server = { ...next };
  });
  (householdApi.getMembershipForUser as jest.Mock).mockResolvedValue({ household_id: hh });
  (householdApi.restoreSharedStock as jest.Mock).mockImplementation(async (entry, values) => {
    if (server.updated_at !== entry.winner) return null;
    server = { ...server, ...values };
    return { ...server };
  });
});
afterEach(() => jest.restoreAllMocks());

it("keeps a failed offline edit through reconnect, restart and Undo across two independent pantries", async () => {
  const a = device("a"),
    b = device("b");
  const first = a();
  await first.syncHousehold(hh);
  await mockDatabase.write(() =>
    mockDatabase.get<Stock>("stock").create((r) => {
      r.name = "Private";
      r.quantity = 1;
    })
  );
  await b().syncHousehold(hh);
  now = 300;
  a();
  await change(4, now);
  (householdApi.upsertSharedStock as jest.Mock).mockRejectedValueOnce(new Error("offline"));
  await expect(first.syncOrThrow(hh)).rejects.toThrow("offline");
  expect(useHouseholdStore.getState().syncError).toBeTruthy();
  expect(new SyncWriteQueue(memory).pendingFor(hh)).toHaveLength(1);
  now = 400;
  const second = b();
  await change(2, now);
  await second.syncHousehold(hh);
  expect(server.quantity).toBe(2);
  now = 500;
  await a().syncHousehold(hh);
  expect((await current()).quantity).toBe(2);
  expect(new SyncWriteQueue(memory).pendingFor(hh)).toHaveLength(0);
  expect((await stocks()).map((r) => r.name).sort()).toEqual(["Milk", "Private"]);
  expect(captureMessage).toHaveBeenCalledWith(
    "Household stock conflict",
    expect.objectContaining({ extra: { count: 1, table: "stock", resolution: "remote_newer" } })
  );
  expect(JSON.stringify((captureMessage as jest.Mock).mock.calls)).not.toMatch(/Milk|family/);
  a();
  await loadConflict(hh);
  const entry = useHouseholdStore.getState().conflict!;
  expect(entry.before.quantity).toBe(4);
  b();
  await loadConflict(hh);
  expect(useHouseholdStore.getState().conflict).toBeNull();
  await expect(resolveConflict(entry, "undo")).rejects.toThrow();
  now = 600;
  a();
  await resolveConflict(entry, "undo");
  expect((await current()).quantity).toBe(4);
  expect(useHouseholdStore.getState().conflict).toBeNull();
  await b().syncHousehold(hh);
  expect((await current()).quantity).toBe(4);
  expect((await stocks()).length).toBe(1);
});
it("refuses stale Undo after another edit, deletion or loss of membership", async () => {
  const client = device("a")();
  await client.syncHousehold(hh);
  await change(4, 300);
  server = { ...server, quantity: 2, updated_at: iso(400) };
  now = 500;
  await client.syncHousehold(hh);
  const entry = useHouseholdStore.getState().conflict!;
  (householdApi.getMembershipForUser as jest.Mock).mockResolvedValueOnce(null);
  await expect(resolveConflict(entry, "undo")).rejects.toThrow();
  expect(householdApi.restoreSharedStock).not.toHaveBeenCalled();
  server = { ...server, quantity: 8, updated_at: iso(550) };
  await expect(resolveConflict(entry, "undo")).rejects.toThrow();
  expect(server.quantity).toBe(8);
  await change(9, 700);
  await expect(resolveConflict(entry, "undo")).rejects.toThrow();
  expect(householdApi.restoreSharedStock).toHaveBeenCalledTimes(1);
  await resolveConflict(entry, "dismiss");
  await loadConflict(hh);
  expect(useHouseholdStore.getState().conflict).toBeNull();
});
it("keeps a leave during an outstanding pull from recreating shared data", async () => {
  const client = device("a")();
  let release!: (rows: unknown[]) => void;
  (householdApi.getSharedStock as jest.Mock).mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    })
  );
  const run = client.syncHousehold(hh);
  await client.forgetHousehold(hh);
  release([initial]);
  await run;
  expect(await stocks()).toEqual([]);
  expect(useHouseholdStore.getState().lastSyncedAt).toBeNull();
});
it("serializes duplicate realtime deliveries and records expiry-only conflicts", async () => {
  device("a")();
  const realtime = new HouseholdRealtimeService() as any;
  await Promise.all([realtime.handleInsert(initial), realtime.handleInsert(initial)]);
  expect(await stocks()).toHaveLength(1);
  useHouseholdStore.getState().setLastSyncedAt(200);
  await change(1, 300);
  const next = { ...initial, expiry_date: iso(800000), updated_at: iso(400) };
  await Promise.all([realtime.handleUpdate(next), realtime.handleUpdate(next)]);
  expect((await current())._expiryDate).toBe(800000);
  expect(useHouseholdStore.getState().conflict?.before.expiry_date).toBeNull();
  expect(captureMessage).toHaveBeenCalledTimes(1);
});

it("accepts a realtime echo delivered before the Undo request resolves", async () => {
  const client = device("a")();
  await client.syncHousehold(hh);
  await change(4, 300);
  server = { ...server, quantity: 2, updated_at: iso(400) };
  now = 500;
  await client.syncHousehold(hh);
  const entry = useHouseholdStore.getState().conflict!;
  const realtime = new HouseholdRealtimeService() as any;
  (householdApi.restoreSharedStock as jest.Mock).mockImplementationOnce(async (_, values) => {
    server = { ...server, ...values };
    await realtime.handleUpdate(server);
    return { ...server };
  });
  now = 600;
  await resolveConflict(entry, "undo");
  expect((await current()).quantity).toBe(4);
  await loadConflict(hh);
  expect(useHouseholdStore.getState().conflict).toBeNull();
});
it("clears the local log when a member leaves and does not restore it on rejoin", async () => {
  const a = device("a");
  const client = a();
  await client.syncHousehold(hh);
  await change(4, 300);
  server = { ...server, quantity: 2, updated_at: iso(400) };
  now = 500;
  await client.syncHousehold(hh);
  const entry = useHouseholdStore.getState().conflict!;
  expect(entry.stockId).toBe("milk");
  await client.forgetHousehold(hh);
  const next = a();
  await next.syncHousehold(hh);
  await loadConflict(hh);
  expect(useHouseholdStore.getState().conflict).toBeNull();
  await expect(resolveConflict(entry, "undo")).rejects.toThrow();
  expect(householdApi.restoreSharedStock).not.toHaveBeenCalled();
});
