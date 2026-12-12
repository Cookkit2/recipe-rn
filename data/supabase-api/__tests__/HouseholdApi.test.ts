import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { householdApi } from "../HouseholdApi";

const mockFetch = jest.fn();
let mockSupabase: SupabaseClient | null;
jest.mock("~/lib/supabase/supabase-client", () => ({
  get supabase() {
    return mockSupabase;
  },
}));

beforeEach(() => {
  mockFetch.mockReset().mockResolvedValue(new Response(null, { status: 201 }));
  mockSupabase = createClient("https://household.invalid", "public-test", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: mockFetch },
  });
});

it("includes late offline removals in the household delta and sends zero as a quantity", async () => {
  const since = "2026-11-01T00:00:00.000Z";
  mockFetch.mockResolvedValueOnce(new Response("[]", { status: 200 }));
  await householdApi.getSharedStock("h1", since);
  const params = new URL(String(mockFetch.mock.calls[0][0])).searchParams;
  expect(params.get("household_id")).toBe("eq.h1");
  expect(params.get("or")).toBe(`(updated_at.gt.${since},quantity.eq.0)`);
  await householdApi.upsertSharedStock([
    { id: "s1", name: "Milk", household_id: "h1", quantity: 0 },
  ]);
  expect(JSON.parse(mockFetch.mock.calls[1][1].body)[0].quantity).toBe(0);
});

it("continues past the first page of depleted rows to fetch active stock", async () => {
  const page = Array.from({ length: 500 }, (_, index) => ({
    id: String(index).padStart(4, "0"),
    quantity: 0,
  }));
  const active = { id: "1000", quantity: 2 };
  mockFetch
    .mockReset()
    .mockResolvedValueOnce(new Response(JSON.stringify(page)))
    .mockResolvedValueOnce(new Response(JSON.stringify([active])));
  const stock = await householdApi.getSharedStock("h1", "2026-11-01T00:00:00.000Z");
  expect(stock.at(-1)).toEqual(active);
  const next = new URL(String(mockFetch.mock.calls[1][0])).searchParams;
  expect(next.get("id")).toBe("gt.0499");
  expect(next.get("household_id")).toBe("eq.h1");
  expect(next.get("order")).toBe("id.asc");
});

it("partitions mixed identity keys so PostgREST cannot turn omission into a null clear", async () => {
  const catalogId = "12345678-1234-4234-9234-123456789abc";
  const omitted = { id: "s1", name: "Milk", household_id: "h1" };
  const linked = { id: "s2", name: "Egg", household_id: "h1", base_ingredient_id: catalogId };
  const clear = { id: "s3", name: "Salt", household_id: "h1", base_ingredient_id: null };
  await householdApi.upsertSharedStock([omitted, linked, clear]);
  expect(mockFetch).toHaveBeenCalledTimes(2);
  const bodies = mockFetch.mock.calls.map(([, options]) => JSON.parse(options.body));
  expect(bodies).toContainEqual([omitted]);
  expect(bodies).toContainEqual([linked, clear]);
  const urls = mockFetch.mock.calls.map(([url]) => new URL(String(url)));
  const omittedUrl = urls[bodies.findIndex((rows) => rows[0].id === "s1")];
  expect(omittedUrl?.searchParams.get("columns")).not.toContain("base_ingredient_id");
});

it("never uploads a temporary or malformed catalog reference", async () => {
  await householdApi.upsertSharedStock([
    { id: "s1", name: "Milk", household_id: "h1", base_ingredient_id: "temp-milk" },
  ]);
  const body = JSON.parse(mockFetch.mock.calls[0][1].body);
  expect(body[0]).not.toHaveProperty("base_ingredient_id");
});

it("keeps upsert failures visible to the retry queue", async () => {
  mockFetch.mockResolvedValue(
    new Response(JSON.stringify({ message: "network", code: "500" }), { status: 500 })
  );
  await expect(
    householdApi.upsertSharedStock([{ id: "s1", name: "Milk", household_id: "h1" }])
  ).rejects.toMatchObject({ message: "network" });
});

it("scopes a removal to the verified household and reports denied deletes", async () => {
  mockFetch.mockResolvedValueOnce(
    new Response(JSON.stringify({ message: "no membership", code: "PGRST116" }), { status: 406 })
  );
  await expect(householdApi.removeMember("u1", "h1")).rejects.toMatchObject({ code: "PGRST116" });
  const request = new URL(String(mockFetch.mock.calls[0][0]));
  expect(request.searchParams.get("user_id")).toBe("eq.u1");
  expect(request.searchParams.get("household_id")).toBe("eq.h1");
});

it("restores only the exact version of a shared row and never inserts a deleted one", async () => {
  const winner = "2026-11-01T00:00:00.111222Z";
  mockFetch.mockResolvedValueOnce(new Response("[]", { status: 200 }));
  const restored = await householdApi.restoreSharedStock(
    { householdId: "h1", stockId: "s1", winner },
    { quantity: 3, updated_at: "2026-12-01T00:00:00.000Z" }
  );
  expect(restored).toBeNull();
  const [url, options] = mockFetch.mock.calls[0];
  const query = new URL(url).searchParams;
  expect(options.method).toBe("PATCH");
  expect(query.get("id")).toBe("eq.s1");
  expect(query.get("household_id")).toBe("eq.h1");
  expect(query.get("updated_at")).toBe("eq." + winner);
});
