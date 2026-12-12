import React from "react";
import { Dimensions, Platform, Pressable, StyleSheet, View } from "react-native";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import PantryWrapper from "../PantryWrapper";
import { TEST_IDS } from "~/constants/test-ids";

const push = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push }) }));
let mockHeaderHeight = 116;
jest.mock("expo-router/react-navigation", () => ({ useHeaderHeight: () => mockHeaderHeight }));
const mockPullSearch = {
  phase: "closed",
  focusEnabled: false,
  searchOffset: { value: 0 },
  progress: { value: 0 },
  dismiss: jest.fn(),
  homeStyle: { opacity: 1 },
};
jest.mock("~/hooks/usePantryPullSearch", () => ({ usePantryPullSearch: () => mockPullSearch }));
const mockSearchContent = jest.fn((_props: unknown) => null);
const mockSearchMount = jest.fn();
const mockSearchUnmount = jest.fn();
jest.mock("~/components/Search/SearchContent", () => ({
  SearchContent: (props: unknown) => {
    require("react").useEffect(() => {
      mockSearchMount();
      return mockSearchUnmount;
    }, []);
    return mockSearchContent(props);
  },
}));
const mockWarmups: Array<() => void> = [];
const mockCancelWarmup = jest.fn();
jest.mock("~/lib/schedule-after-render", () => ({
  scheduleAfterInitialRender: (task: () => void) => {
    mockWarmups.push(task);
    return mockCancelWarmup;
  },
}));
jest.mock("~/components/Search/SearchPreview", () => ({ SearchPreview: () => null }));
jest.mock("lucide-uniwind", () => ({
  SoupIcon: () => null,
  IceCreamConeIcon: () => null,
  MartiniIcon: () => null,
}));
jest.mock("~/components/ui/button", () => ({
  Button: (props: object) => <Pressable {...props} />,
}));

const pantry = {
  isRecipeOpen: true,
  updateRecipeOpen: jest.fn(),
  snapToExpanded: jest.fn(),
  translateY: { value: 0 },
  context: { value: { y: 0 } },
  isGestureActive: { value: false },
  collapsedHeight: 86,
  expandedHeight: Dimensions.get("window").height * 0.75,
};

jest.mock("~/store/PantryContext", () => ({ usePantryStore: () => pantry }));
const defaultInsets = { top: 62, bottom: 34, left: 0, right: 0 };
let mockInsets = defaultInsets;
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => mockInsets }));
jest.mock("~/hooks/useDeviceCornerRadius", () => ({ __esModule: true, default: () => 64 }));
jest.mock("expo-status-bar", () => ({ setStatusBarStyle: jest.fn() }));
jest.mock("~/constants/curves", () => ({ CURVES: { "expressive.default.spatial": {} } }));
jest.mock("react-native-worklets", () => ({ scheduleOnRN: jest.fn() }));
jest.mock("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
  Gesture: {
    Pan: () => {
      const gesture = {
        activeOffsetY: jest.fn(),
        onStart: jest.fn(),
        onUpdate: jest.fn(),
        onEnd: jest.fn(),
      };
      Object.values(gesture).forEach((handler) => handler.mockReturnValue(gesture));
      return gesture;
    },
  },
}));
jest.mock("react-native-reanimated", () => ({
  __esModule: true,
  default: {
    View: require("react-native").View,
    FlatList: require("react-native").FlatList,
    createAnimatedComponent: (component: unknown) => component,
  },
  LinearTransition: {
    springify: jest.fn().mockReturnThis(),
    damping: jest.fn().mockReturnThis(),
    mass: jest.fn().mockReturnThis(),
    stiffness: jest.fn().mockReturnThis(),
    overshootClamping: jest.fn().mockReturnThis(),
  },
  useAnimatedStyle: (callback: () => unknown) => callback(),
  useDerivedValue: (callback: () => unknown) => ({ value: callback() }),
  withSpring: (value: number) => value,
  withTiming: (value: number) => value,
}));
jest.mock("../RecipeButton", () => ({ __esModule: true, default: () => null }));
const mockUpdateTag = jest.fn();
jest.mock("~/store/RecipeContext", () => ({
  useRecipeStore: () => ({ selectedRecipeTags: [], updateRecipeTag: mockUpdateTag }),
}));
jest.mock("~/hooks/useColor", () => ({ useLightColors: () => ({}) }));
jest.mock("~/hooks/queries/useRecipeQueries", () => ({}));
jest.mock("sonner-native", () => ({}));
jest.mock("../ImportRecipeDialog", () => () => null);
jest.mock("~/components/ui/separator", () => ({ Separator: () => null }));
jest.mock("~/utils/perf-budget-check", () => ({ markScreenReady: jest.fn() }));
jest.mock("../IngredientItemCard", () => () => null);
jest.mock("../IngredientCategoryButtonGroup", () => () => null);
jest.mock("~/hooks/queries/usePantryCardQueries", () => ({
  usePantryCardsByType: () => ({ data: [{ id: "tomato" }], isFetched: false }),
}));
jest.mock("~/components/Shared/GeometryObserver", () => ({
  __esModule: true,
  default: (props: object) => <View {...props} testID="native-geometry" />,
}));
const mockRecipeList = jest.fn((_props: unknown) => null);
jest.mock("../RecipeLists", () => ({
  __esModule: true,
  default: (props: unknown) => mockRecipeList(props),
}));
jest.mock("~/app/meal-plan", () => ({
  MealPlanContent: ({ embedded }: { embedded: boolean }) =>
    embedded ? <View testID="plan-calendar" /> : null,
}));
const mockIngredientMount = jest.fn();
let mockOnPantryReady: (() => void) | undefined;
jest.mock("../IngredientLists", () => ({
  __esModule: true,
  default: (props: { onReady?: () => void }) => {
    mockOnPantryReady = props.onReady;
    require("react").useEffect(mockIngredientMount, []);
    const List = jest.requireActual("../IngredientLists").default;
    return <List {...props} />;
  },
}));

it("switches the tab treatment between the existing roots and rolls back to the drawer", async () => {
  pantry.isRecipeOpen = false;
  mockPullSearch.phase = "closed";
  mockIngredientMount.mockClear();
  mockRecipeList.mockClear();
  const onSelect = jest.fn();
  const page = (tab?: "Pantry" | "Discover" | "Plan") => (
    <PantryWrapper pullSearch={mockPullSearch as never} tab={tab} onSelectTab={onSelect} />
  );
  const ui = await render(page("Pantry"));
  expect(mockRecipeList).not.toHaveBeenCalled();
  expect(ui.queryByTestId(TEST_IDS.home.recipeSheet, { includeHiddenElements: true })).toBeNull();
  await fireEvent.press(ui.getByRole("tab", { name: "Discover" }));
  expect(onSelect).toHaveBeenCalledWith("Discover");
  await ui.rerender(page("Discover"));
  await waitFor(() =>
    expect(mockRecipeList).toHaveBeenCalledWith(
      expect.objectContaining({ active: true, presentation: "discover" })
    )
  );
  await ui.rerender(page("Plan"));
  expect(await ui.findByTestId("plan-calendar")).toBeTruthy();
  expect(ui.getByRole("tab", { name: "Plan", selected: true })).toBeTruthy();
  await ui.rerender(page());
  expect(ui.queryByRole("tab")).toBeNull();
  expect(ui.queryByTestId(TEST_IDS.home.recipeSheet)).toBeNull();
  expect(ui.getByTestId(TEST_IDS.home.recipeSheet, { includeHiddenElements: true })).toBeTruthy();
  expect(mockIngredientMount).toHaveBeenCalledTimes(1);
});

it.each([
  ["android", 116],
  ["ios", 62],
] as const)("keeps the pantry clear of the %s header", async (os, expected) => {
  pantry.isRecipeOpen = false;
  const platform = jest.replaceProperty(Platform, "OS", os);
  try {
    const screen = await render(<PantryWrapper pullSearch={mockPullSearch as never} />);
    expect(
      StyleSheet.flatten(screen.getByTestId("pantry-ingredient-panel").props.style).paddingTop
    ).toBe(expected);
  } finally {
    platform.restore();
  }
});

it("keeps the same search surface through the pull, release and closing fade", async () => {
  mockIngredientMount.mockClear();
  mockSearchContent.mockClear();
  mockSearchMount.mockClear();
  mockSearchUnmount.mockClear();
  pantry.isRecipeOpen = false;
  mockPullSearch.phase = "closed";
  const screen = await render(<PantryWrapper pullSearch={mockPullSearch as never} />);
  mockPullSearch.phase = "pulling";
  await screen.rerender(<PantryWrapper pullSearch={mockPullSearch as never} />);
  expect(mockSearchContent).toHaveBeenLastCalledWith(
    expect.objectContaining({ focusEnabled: false })
  );
  mockPullSearch.phase = "open";
  mockPullSearch.focusEnabled = true;
  await screen.rerender(<PantryWrapper pullSearch={mockPullSearch as never} />);
  expect(mockSearchContent).toHaveBeenLastCalledWith(
    expect.objectContaining({ focusEnabled: true })
  );
  mockPullSearch.phase = "closing";
  mockPullSearch.focusEnabled = false;
  await screen.rerender(<PantryWrapper pullSearch={mockPullSearch as never} />);
  expect(mockSearchContent).toHaveBeenLastCalledWith(
    expect.objectContaining({ focusEnabled: false })
  );
  expect(mockIngredientMount).toHaveBeenCalledTimes(1);
  expect(mockSearchMount).toHaveBeenCalledTimes(1);
  expect(mockSearchUnmount).not.toHaveBeenCalled();
  mockPullSearch.phase = "closed";
  mockPullSearch.focusEnabled = false;
  await screen.rerender(<PantryWrapper pullSearch={mockPullSearch as never} />);
  expect(mockSearchUnmount).toHaveBeenCalledTimes(1);
});

it("keeps the prepared search surface until a canceled pull has faded out", async () => {
  mockSearchMount.mockClear();
  mockSearchUnmount.mockClear();
  mockPullSearch.phase = "pulling";
  const screen = await render(<PantryWrapper pullSearch={mockPullSearch as never} />);
  mockPullSearch.phase = "canceling";
  await screen.rerender(<PantryWrapper pullSearch={mockPullSearch as never} />);
  expect(mockSearchMount).toHaveBeenCalledTimes(1);
  expect(mockSearchUnmount).not.toHaveBeenCalled();
  mockPullSearch.phase = "closed";
  await screen.rerender(<PantryWrapper pullSearch={mockPullSearch as never} />);
  expect(mockSearchUnmount).toHaveBeenCalledTimes(1);
});

describe("recipe drawer viewport", () => {
  it("keeps pantry padding and chip expansion when only the header makes landscape compact", async () => {
    const dimensions = jest.spyOn(require("react-native"), "useWindowDimensions");
    const size = { width: 956, height: 440 };
    dimensions.mockReturnValue({ ...size, scale: 3, fontScale: 1 });
    mockInsets = { top: 0, bottom: 21, left: 59, right: 59 };
    mockHeaderHeight = 32;
    pantry.isRecipeOpen = false;
    pantry.snapToExpanded.mockClear();
    try {
      const page = () => <PantryWrapper pullSearch={mockPullSearch as never} />;
      const screen = await render(page());
      await fireEvent(screen.getByTestId(TEST_IDS.home.screen), "layout", {
        nativeEvent: { layout: { x: 0, y: 0, ...size } },
      });
      // 419pt before the toolbar, 375pt afterwards. Only the drawer fits.
      expect(screen.queryByText("Cook next")).toBeNull();
      const list = screen.getByTestId(TEST_IDS.home.pantryList);
      expect(list.props.contentContainerStyle.paddingBottom).toBe(100 + mockInsets.bottom);
      expect(list.props.contentInsetAdjustmentBehavior).toBe("automatic");
      pantry.isRecipeOpen = true;
      await screen.rerender(page());
      await fireEvent.press(await screen.findByLabelText("Meal"));
      expect(mockUpdateTag).toHaveBeenCalledWith("meal");
      expect(pantry.snapToExpanded).toHaveBeenCalledTimes(1);
    } finally {
      dimensions.mockRestore();
      mockInsets = defaultInsets;
      mockHeaderHeight = 116;
    }
  });

  it.each([
    ["collapsed", false, 0],
    ["peek", true, 0],
    ["partially expanded", true, -150],
    ["expanded", true, -pantry.expandedHeight + pantry.collapsedHeight],
  ] as const)("keeps its bottom inside the screen when %s", async (_, open, translation) => {
    pantry.isRecipeOpen = open;
    pantry.translateY.value = translation;
    const screen = await render(<PantryWrapper pullSearch={mockPullSearch as never} />);
    const drawer = screen.getByTestId(TEST_IDS.home.recipeSheet, { includeHiddenElements: true });
    expect(drawer.props.accessibilityElementsHidden).toBe(!open);
    const style = StyleSheet.flatten(drawer.props.style);
    expect(style.top).toBeGreaterThanOrEqual(0);
    expect(style.top).toBeLessThanOrEqual(Dimensions.get("window").height);
    // An offscreen, full-height sheet gives its nested list a false viewport.
    expect(style.bottom).toBe(0);
    expect(style.height).toBeUndefined();
    expect(drawer.props.className.split(/\s+/)).not.toContain("h-full");
  });

  it("recalculates the drawer viewport after the window is resized", async () => {
    const dimensions = jest.spyOn(require("react-native"), "useWindowDimensions");
    dimensions.mockReturnValue({ width: 430, height: 900, scale: 1, fontScale: 1 });
    pantry.isRecipeOpen = true;
    pantry.translateY.value = -200;
    const screen = await render(<PantryWrapper pullSearch={mockPullSearch as never} />);
    const top = () =>
      StyleSheet.flatten(screen.getByTestId(TEST_IDS.home.recipeSheet).props.style).top;
    expect(top()).toBe(900 - 278);
    dimensions.mockReturnValue({ width: 390, height: 600, scale: 1, fontScale: 1 });
    await screen.rerender(<PantryWrapper pullSearch={mockPullSearch as never} />);
    expect(top()).toBe(600 - 278);
    dimensions.mockRestore();
  });
});

it("does not mount recipe queries until first open and preserves the mounted list after closing", async () => {
  mockRecipeList.mockClear();
  pantry.isRecipeOpen = false;
  const screen = await render(<PantryWrapper pullSearch={mockPullSearch as never} />);
  expect(mockRecipeList).not.toHaveBeenCalled();
  pantry.isRecipeOpen = true;
  await screen.rerender(<PantryWrapper pullSearch={mockPullSearch as never} />);
  expect(mockRecipeList).toHaveBeenLastCalledWith({ active: true });
  pantry.isRecipeOpen = false;
  await screen.rerender(<PantryWrapper pullSearch={mockPullSearch as never} />);
  expect(mockRecipeList).toHaveBeenLastCalledWith({ active: false });
});

it("uses Search as the assistant entry instead of a floating pantry button", async () => {
  pantry.isRecipeOpen = false;
  const screen = await render(<PantryWrapper pullSearch={mockPullSearch as never} />);
  expect(screen.queryByLabelText("Assistant")).toBeNull();
});

it("warms feature modules after pantry cards are ready without mounting recipe queries", async () => {
  mockWarmups.length = 0;
  mockRecipeList.mockClear();
  mockSearchContent.mockClear();
  pantry.isRecipeOpen = false;
  const screen = await render(<PantryWrapper pullSearch={mockPullSearch as never} />);
  expect(mockWarmups).toHaveLength(0);
  await act(async () => mockOnPantryReady?.());
  expect(mockWarmups).toHaveLength(1);
  for (let index = 0; index < 3; index++) {
    await act(async () => mockWarmups[index]?.());
    if (index < 2) await waitFor(() => expect(mockWarmups).toHaveLength(index + 2));
  }
  expect(mockRecipeList).not.toHaveBeenCalled();
  expect(mockSearchContent).not.toHaveBeenCalled();
  await screen.unmount();
  expect(mockCancelWarmup).toHaveBeenCalled();
});

it("shows Featured recipes only when expanded and keeps pantry state mounted across folding", async () => {
  const dimensions = jest.spyOn(require("react-native"), "useWindowDimensions");
  dimensions.mockReturnValue({ width: 669, height: 890, scale: 3, fontScale: 1 });
  mockRecipeList.mockClear();
  mockIngredientMount.mockClear();
  pantry.isRecipeOpen = false;

  const screen = await render(<PantryWrapper pullSearch={mockPullSearch as never} />);
  expect(screen.getByText("Cook next")).toBeTruthy();
  expect(screen.queryByText("Recipes")).toBeNull();
  expect(mockRecipeList).toHaveBeenCalledWith({ active: true, presentation: "featured" });
  expect(mockIngredientMount).toHaveBeenCalledTimes(1);

  // Folding back to compact outer display keeps IngredientLists mounted without remounting
  dimensions.mockReturnValue({ width: 466, height: 678, scale: 3, fontScale: 1 });
  await screen.rerender(<PantryWrapper pullSearch={mockPullSearch as never} />);
  expect(screen.queryByText("Cook next")).toBeNull();
  expect(mockIngredientMount).toHaveBeenCalledTimes(1);
  dimensions.mockRestore();
});

it("rearranges around a native fold change without a window resize", async () => {
  const dimensions = jest.spyOn(require("react-native"), "useWindowDimensions");
  dimensions.mockReturnValue({ width: 927, height: 716, scale: 3, fontScale: 1 });
  pantry.isRecipeOpen = false;
  const screen = await render(<PantryWrapper pullSearch={mockPullSearch as never} />);
  await fireEvent(screen.getByTestId(TEST_IDS.home.screen), "layout", {
    nativeEvent: { layout: { x: 0, y: 0, width: 927, height: 716 } },
  });
  const geometry = {
    width: 927,
    height: 716,
    insets: { top: 0, left: 0, right: 84, bottom: 34 },
    regions: [{ kind: "division", isActive: true, x: 0, y: 350, width: 927, height: 32 }],
  };
  await fireEvent(screen.getByTestId("native-geometry"), "geometryChange", {
    nativeEvent: geometry,
  });
  const pane = StyleSheet.flatten(screen.getByTestId(TEST_IDS.home.recipeSheet).props.style);
  expect(pane.top).toBe(382);
  expect(pane.width).toBe(843);
  expect(pane.top + pane.height).toBe(682);
  expect(screen.getByText("Cook next")).toBeTruthy();
  const list = screen.getByTestId(TEST_IDS.home.pantryList);
  expect(list.props.contentContainerStyle.paddingBottom).toBe(24);
  expect(list.props.contentInsetAdjustmentBehavior).toBe("never");
  pantry.snapToExpanded.mockClear();
  await fireEvent.press(await screen.findByLabelText("Dessert"));
  expect(mockUpdateTag).toHaveBeenCalledWith("dessert");
  expect(pantry.snapToExpanded).not.toHaveBeenCalled();
  dimensions.mockRestore();
});
