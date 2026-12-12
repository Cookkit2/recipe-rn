import { Database } from "@nozbe/watermelondb";
import LokiJSAdapter from "@nozbe/watermelondb/adapters/lokijs";
import schema from "~/data/db/schema";
import migrations from "~/data/db/migrations";
import { modelClasses } from "~/data/db/models";
import type Stock from "~/data/db/models/Stock";
import type Household from "~/data/db/models/Household";
import { StockRepository } from "~/data/db/repositories/StockRepository";
import { createAssistantPantryMutator } from "~/data/api/assistant-pantry";
import { sharePrivateStock } from "~/data/api/sharePrivateStock";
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
  useAuthStore: { getState: () => ({ user: mockUser ? { id: mockUser } : null }) },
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
    id === hh &&
    (!since || server.quantity === 0 || Date.parse(server.updated_at!) > Date.parse(since))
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

function openPantry() {
  useHouseholdStore.getState().setCurrentHousehold({ supabaseId: hh } as Household, mockUser);
  return new StockRepository();
}

it("syncs removal after an offline restart, even when another device synced in the meantime", async () => {
  const a = device("a"),
    b = device("b");
  const owner = a();
  await owner.syncOrThrow(hh);
  await b().syncOrThrow(hh);
  now = 300;
  a();
  const repo = openPantry();
  const milk = await current();
  await repo.delete(milk.id);
  expect(await repo.findById(milk.id)).toBeNull();
  expect(await repo.findAll()).toEqual([]);
  expect(await repo.getAllWithSynonyms()).toEqual([]);
  expect((await current()).quantity).toBe(0);
  (householdApi.upsertSharedStock as jest.Mock).mockRejectedValueOnce(new Error("offline"));
  await expect(owner.syncOrThrow(hh)).rejects.toThrow("offline");
  expect(new SyncWriteQueue(memory).pendingFor(hh)[0]?.rows[0]?.quantity).toBe(0);
  now = 400;
  await b().syncOrThrow(hh);
  expect(await openPantry().count()).toBe(1);
  now = 500;
  await a().syncOrThrow(hh);
  expect(server).toMatchObject({ id: "milk", quantity: 0 });
  now = 600;
  await b().syncOrThrow(hh);
  const member = openPantry();
  expect(await member.count()).toBe(0);
  expect(await member.searchStock()).toEqual([]);
  expect(await member.getLowStockItems()).toEqual([]);
  now = 650;
  const result = await createAssistantPantryMutator(mockDatabase)({
    action: "add",
    name: "Milk",
    quantity: 2,
    unit: "cup",
  });
  expect(result).toMatchObject({ ok: true, status: "added" });
  const [newMilk] = await member.findAll();
  expect(newMilk?.quantity).toBe(2);
  expect(newMilk?.householdId).toBeFalsy();
  expect(await sharePrivateStock(hh, "b")).toBe(1);
  now = 700;
  await b().syncOrThrow(hh);
  expect(server.id).not.toBe("milk");
  expect(server.quantity).toBe(2);
  await a().syncOrThrow(hh);
  expect((await openPantry().findAll()).map((item) => item.quantity)).toEqual([2]);
});

it("lets a newer edit win over a failed removal and supports undoing that conflict", async () => {
  const a = device("a"),
    b = device("b");
  const owner = a();
  await owner.syncOrThrow(hh);
  await b().syncOrThrow(hh);
  a();
  openPantry();
  now = 300;
  await createAssistantPantryMutator(mockDatabase)({
    action: "remove",
    stockId: (await current()).id,
  });
  expect((await current()).quantity).toBe(0);
  (householdApi.upsertSharedStock as jest.Mock).mockRejectedValueOnce(new Error("offline"));
  await expect(owner.syncOrThrow(hh)).rejects.toThrow("offline");
  now = 400;
  const member = b();
  await change(3, now);
  await member.syncOrThrow(hh);
  now = 500;
  await a().syncOrThrow(hh);
  const repo = openPantry();
  expect((await repo.findAll()).map((row) => row.quantity)).toEqual([3]);
  const entry = useHouseholdStore.getState().conflict!;
  expect(entry.before.quantity).toBe(0);
  await resolveConflict(entry, "undo");
  expect(server.quantity).toBe(0);
  expect(await repo.count()).toBe(0);
  await b().syncOrThrow(hh);
  expect(await openPantry().count()).toBe(0);
});

it("keeps private delete behavior and shares only the removal of the shared batch item", async () => {
  const owner = device("a")();
  await owner.syncOrThrow(hh);
  const repo = openPantry();
  const privateRow = await repo.create({ name: "Private", quantity: 0 });
  expect(await repo.count()).toBe(2);
  now = 300;
  await repo.deleteMany([privateRow.id, (await current()).id]);
  expect(await repo.count()).toBe(0);
  expect((await stocks()).map((row) => [row.name, row.quantity])).toEqual([["Milk", 0]]);
  await owner.syncOrThrow(hh);
  expect(server).toMatchObject({ id: "milk", quantity: 0 });
});

it("hides cached shared items after sign-out or account changes without deleting offline data", async () => {
  const first = device("a")();
  await first.syncHousehold(hh);
  const milk = await current();
  const repo = new StockRepository();
  await repo.create({ name: "Private", quantity: 1 });
  await repo.create({ name: "Other", quantity: 1, householdId: "other" });
  const family = { supabaseId: hh } as Household;
  useHouseholdStore.getState().setCurrentHousehold(family, "a");
  expect((await repo.findAll()).map((row) => row.name).sort()).toEqual(["Milk", "Private"]);
  expect(await repo.count()).toBe(2);

  // Even before the sync coordinator cleans up, stale membership must not grant access.
  for (mockUser of ["", "b"]) {
    expect((await repo.findAll()).map((row) => row.name)).toEqual(["Private"]);
    expect(await repo.findById(milk.id)).toBeNull();
    expect(await repo.findByNameOrSynonym("Milk")).toEqual([]);
    expect((await repo.searchStock({ limit: 1 }))[0]?.name).toBe("Private");
    expect((await repo.getAllWithSynonyms()).map((row) => row.name)).toEqual(["Private"]);
    await expect(repo.updateQuantity(milk.id, 9)).rejects.toThrow();
    await expect(repo.delete(milk.id)).rejects.toThrow();
  }
  useHouseholdStore.getState().reset();
  mockUser = "a";
  expect(await repo.count()).toBe(1);
  useHouseholdStore.getState().setCurrentHousehold(family, "a");
  expect((await repo.findById(milk.id))?.quantity).toBe(1);
  expect(await stocks()).toHaveLength(3);
});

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
