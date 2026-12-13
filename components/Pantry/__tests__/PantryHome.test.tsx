import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";
import PantryHome from "../PantryHome";
import TonightExperiment from "../TonightExperiment";

const mockFlags: Record<string, boolean> = {};
const mockUnavailable = new Set<string>();
const mockLayout = { isDualPane: false };
const mockBucket = jest.fn();
const mockExposure = jest.fn();
const mockVisit = jest.fn();

const mockBody = jest.fn(
  (_props: { tab?: string; showTonight: boolean; onSelectTab: (tab: string) => void }) => null
);
const mockPush = jest.fn();
const mockRecommendations: {
  completionPercentage: number;
  recipe: { id: string; title: string };
}[] = [];
jest.mock("react-native/Libraries/AppState/AppState", () => ({
  __esModule: true,
  default: { currentState: "active", addEventListener: () => ({ remove: jest.fn() }) },
}));
jest.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void) => jest.requireActual("react").useEffect(effect, [effect]),
  useRouter: () => ({ push: mockPush }),
}));
jest.mock("expo-router/react-navigation", () => ({ useHeaderHeight: () => 80 }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 50 }) }));
jest.mock("~/hooks/useFoldableLayout", () => ({ useFoldableLayout: () => mockLayout }));
jest.mock("~/hooks/usePantryPullSearch", () => ({ usePantryPullSearch: () => ({}) }));
jest.mock("~/hooks/queries/useFeatureFlags", () => ({
  useFeatureFlag: (key: string) => ({
    enabled: !!mockFlags[key],
    isLoading: false,
    isAvailable: !mockUnavailable.has(key),
  }),
}));
jest.mock("~/lib/experiments/useExperiment", () => ({
  getExperimentAssignment: (...args: unknown[]) => mockBucket(...args),
  trackExperimentExposure: (...args: unknown[]) => mockExposure(...args),
}));
jest.mock("~/lib/analytics/home-metrics", () => ({
  beginHomeVisit: (...args: unknown[]) => mockVisit(...args),
}));
jest.mock("~/utils/e2e-flags", () => ({ IS_E2E: false }));
jest.mock("~/store/PantryContext", () => ({ usePantryStore: () => ({ isRecipeOpen: false }) }));
jest.mock("../PantryHeader", () => ({ __esModule: true, default: () => null }));
jest.mock("../PantryWrapper", () => ({
  __esModule: true,
  default: (props: never) => mockBody(props),
}));
jest.mock("~/hooks/queries/useRecipeQueries", () => ({
  useRecipeRecommendations: () => ({ recipes: mockRecommendations }),
}));
jest.mock("~/hooks/recommendation", () => ({ DietaryFilter: class {} }));
jest.mock("~/lib/analytics/funnel-events", () => ({ emitFunnelEvent: jest.fn() }));
jest.mock("~/components/ui/typography", () => ({ P: jest.requireActual("react-native").Text }));
jest.mock("~/components/Shared/ScrollAwarePressable", () => ({
  __esModule: true,
  default: jest.requireActual("react-native").Pressable,
}));
jest.mock("expo-image", () => ({ Image: () => null }));

const body = () => mockBody.mock.calls.at(-1)![0];
beforeEach(() => {
  jest.clearAllMocks();
  mockFlags.home_tabs = false;
  mockFlags.home_cook_tonight = false;
  mockUnavailable.clear();
  mockLayout.isDualPane = false;
});
it("skips enrollment when a flag is missing and leaves the trial on a failed refresh", async () => {
  mockFlags.home_tabs = true;
  mockUnavailable.add("home_cook_tonight");
  mockBucket.mockReturnValue("tabs");
  const screen = await render(<PantryHome />);
  expect(body().tab).toBeUndefined();
  expect(mockBucket).not.toHaveBeenCalled();
  expect(mockExposure).not.toHaveBeenCalled();
  expect(mockVisit).toHaveBeenLastCalledWith(null, "control");

  mockUnavailable.clear();
  await screen.rerender(<PantryHome />);
  await act(async () => body().onSelectTab("Discover"));
  expect(body().tab).toBe("Discover");

  mockUnavailable.add("home_tabs");
  await screen.rerender(<PantryHome />);
  expect(body().tab).toBeUndefined();
  expect(body().showTonight).toBe(false);
  expect(mockVisit).toHaveBeenLastCalledWith(null, "control");
  expect(mockExposure).toHaveBeenCalledTimes(1);
});
it("keeps control unassigned, changes tabs without rebucketing and rolls back cleanly", async () => {
  const screen = await render(<PantryHome />);
  expect(mockBucket).not.toHaveBeenCalled();
  expect(body().tab).toBeUndefined();
  mockFlags.home_tabs = true;
  mockBucket.mockReturnValue("tabs");
  await screen.rerender(<PantryHome />);
  expect(body().tab).toBe("Pantry");
  await act(async () => body().onSelectTab("Discover"));
  expect(body().tab).toBe("Discover");
  expect(mockBucket).toHaveBeenCalledTimes(1);
  expect(mockExposure).toHaveBeenCalledWith("home_tabs_731", "tabs");
  mockFlags.home_tabs = false;
  await screen.rerender(<PantryHome />);
  expect(body().tab).toBeUndefined();
  expect(body().showTonight).toBe(false);
});
it("respects the assigned control and excludes expanded Duo from treatment", async () => {
  mockFlags.home_cook_tonight = true;
  mockBucket.mockReturnValueOnce("control").mockReturnValue("tonight");
  const screen = await render(<PantryHome />);
  expect(body().showTonight).toBe(false);
  expect(mockExposure).toHaveBeenCalledWith("home_731", "control");
  mockLayout.isDualPane = true;
  await screen.rerender(<PantryHome />);
  expect(mockBucket).toHaveBeenCalledTimes(1);
  expect(body().showTonight).toBe(false);
  mockLayout.isDualPane = false;
  await screen.rerender(<PantryHome />);
  expect(body().showTonight).toBe(true);
});
it("offers only the first complete match and opens that recipe directly", async () => {
  mockRecommendations.push({ completionPercentage: 70, recipe: { id: "a", title: "Soup" } });
  const screen = await render(<TonightExperiment />);
  expect(screen.queryByRole("button")).toBeNull();
  mockRecommendations.push(
    { completionPercentage: 100, recipe: { id: "b", title: "Rice" } },
    { completionPercentage: 100, recipe: { id: "c", title: "Pasta" } }
  );
  await screen.rerender(<TonightExperiment />);
  const button = screen.getByRole("button", { name: "Cook tonight, Rice" });
  expect(screen.getAllByRole("button")).toHaveLength(1);
  await fireEvent.press(button);
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/recipes/[recipeId]",
    params: { recipeId: "b" },
  });
});
