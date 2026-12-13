import React from "react";
import { render } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import IngredientLists from "../IngredientLists";
import { TEST_IDS } from "~/constants/test-ids";
jest.mock("~/utils/perf-budget-check", () => ({ markScreenReady: jest.fn() }));
jest.mock("~/store/PantryContext", () => ({
  usePantryStore: () => ({ selectedItemType: "all", isRecipeOpen: false }),
}));
jest.mock("../IngredientItemCard", () => () => null);
jest.mock("../IngredientCategoryButtonGroup", () => () => null);
jest.mock("~/hooks/queries/usePantryCardQueries", () => ({
  usePantryCardsByType: () => ({ data: [], isFetched: true }),
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 24 }) }));
jest.mock("~/hooks/useFoldableLayout", () => ({
  useFoldableLayout: () => ({ isDualPane: false, gridColumns: 2 }),
}));
jest.mock("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock("react-native-reanimated", () => {
  const { FlatList } = require("react-native");
  const transition = {
    springify: () => transition,
    damping: () => transition,
    mass: () => transition,
    stiffness: () => transition,
    overshootClamping: () => transition,
  };
  return {
    __esModule: true,
    default: { FlatList },
    LinearTransition: transition,
    useAnimatedStyle: () => ({}),
  };
});
it.each([true, false])(
  "keeps empty-state text clear of the floating action only when it is present (tabs %s)",
  async (tabbed) => {
    const screen = await render(
      <IngredientLists
        tabbed={tabbed}
        pullSearch={{} as React.ComponentProps<typeof IngredientLists>["pullSearch"]}
      />
    );
    const list = screen.getByTestId(TEST_IDS.home.pantryList);
    expect(StyleSheet.flatten(list.props.style)?.marginBottom ?? 0).toBe(tabbed ? 0 : 124);
    expect(screen.getByText("Your pantry is empty")).toBeTruthy();
  }
);
jest.mock("~/constants/curves", () => ({ CURVES: {} }));
