import { reviewApi } from "../ReviewApi";

const mockSingle = jest.fn();
const query = {
  from: jest.fn().mockReturnThis(),
  select: jest.fn().mockReturnThis(),
  eq: jest.fn().mockReturnThis(),
  single: mockSingle,
};
let mockSupabase: typeof query | null;
jest.mock("~/lib/supabase/supabase-client", () => ({
  get supabase() {
    return mockSupabase;
  },
}));
jest.mock("~/utils/logger", () => ({ log: {} }));

beforeEach(() => {
  mockSupabase = query;
  mockSingle.mockReset();
});

it.each([true, false])("recognizes a confirmed flag set to %s", async (enabled) => {
  mockSingle.mockResolvedValue({ data: { key: "home_tabs", enabled }, error: null });
  await expect(reviewApi.fetchFeatureFlag("home_tabs")).resolves.toEqual({
    enabled,
    isAvailable: true,
  });
});

it.each([
  { data: null, error: null },
  { data: null, error: { code: "PGRST116" } },
  { data: { key: "home_cook_tonight", enabled: true }, error: null },
  { data: { key: "home_tabs", enabled: "false" }, error: null },
  { data: { key: "home_tabs", enabled: true }, error: { message: "Failed" } },
])("marks missing, malformed or failed records unavailable", async (result) => {
  mockSingle.mockResolvedValue(result);
  await expect(reviewApi.fetchFeatureFlag("home_tabs")).resolves.toEqual({
    enabled: false,
    isAvailable: false,
  });
});

it.each([
  ["ai_meal_plan", true],
  ["onboarding_aha", true],
  ["ratings_and_reviews", false],
  ["on_device_ai", false],
  ["home_cook_tonight", false],
] as const)("keeps the %s fallback on network and configuration failures", async (key, enabled) => {
  mockSingle.mockRejectedValue(new Error("offline"));
  const fallback = { enabled, isAvailable: false };
  await expect(reviewApi.fetchFeatureFlag(key)).resolves.toEqual(fallback);
  mockSupabase = null;
  await expect(reviewApi.fetchFeatureFlag(key)).resolves.toEqual(fallback);
  expect(mockSingle).toHaveBeenCalledTimes(1);
});
