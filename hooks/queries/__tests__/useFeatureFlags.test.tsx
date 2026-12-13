import { act, cleanup, renderHook, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { reviewApi } from "~/data/supabase-api/ReviewApi";
import { useFeatureFlag } from "../useFeatureFlags";

jest.mock("~/data/supabase-api/ReviewApi", () => ({ reviewApi: { fetchFeatureFlag: jest.fn() } }));

let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
beforeEach(() => {
  jest.mocked(reviewApi.fetchFeatureFlag).mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
  await cleanup();
  client.clear();
});

it("does not reuse a cached flag for enrollment after a rejected refresh", async () => {
  const flag = { enabled: true, isAvailable: true };
  jest
    .mocked(reviewApi.fetchFeatureFlag)
    .mockResolvedValueOnce(flag)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(flag);
  const { result } = await renderHook(() => useFeatureFlag("home_tabs"), { wrapper });
  await waitFor(() => expect(result.current.isAvailable).toBe(true));
  await act(async () => client.invalidateQueries());
  await waitFor(() => expect(result.current.isAvailable).toBe(false));
  expect(result.current.enabled).toBe(true);
  await act(async () => client.invalidateQueries());
  await waitFor(() => expect(result.current.isAvailable).toBe(true));
});

it("keeps a successful fallback response distinct from a confirmed flag", async () => {
  jest.mocked(reviewApi.fetchFeatureFlag).mockResolvedValue({ enabled: true, isAvailable: false });
  const { result } = await renderHook(() => useFeatureFlag("onboarding_aha"), { wrapper });
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current).toEqual({ enabled: true, isAvailable: false, isLoading: false });
});
