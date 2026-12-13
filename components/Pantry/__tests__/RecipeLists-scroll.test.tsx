import React from "react";
import { StyleSheet } from "react-native";
import { act, fireEvent, render } from "@testing-library/react-native";
import RecipeLists from "../RecipeLists";

const recommendations = {
  recipes: [1, 2, 3, 4].map((id) => ({ recipe: { id, title: `Dessert ${id}` } })),
  isLoading: false,
  error: null,
};
const prefetch = jest.fn();
const tags = ["dessert"];

jest.mock("~/store/RecipeContext", () => ({
  useRecipeStore: () => ({ selectedRecipeTags: tags }),
}));
jest.mock("~/hooks/queries/useRecipeQueries", () => ({
  useRecipeRecommendations: () => recommendations,
}));
jest.mock("~/hooks/useImagePreloader", () => ({ useImagePreloader: () => ({ prefetch }) }));
jest.mock("~/hooks/recommendation", () => {
  class Strategy {
    addFilter() {
      return this;
    }
    addStrategy() {
      return this;
    }
  }
  return {
    CompositeFilterStrategy: Strategy,
    CategoryFilter: Strategy,
    CompositeRankingStrategy: Strategy,
    ReadinessStrategy: Strategy,
    DietaryFilter: Strategy,
    createHistoryAwareRankingStrategy: () => ({}),
  };
});
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 34 }) }));
jest.mock("~/constants/curves", () => ({ CURVES: { "expressive.fast.effects": {} } }));
jest.mock("react-native-reanimated", () => ({
  __esModule: true,
  default: { View: require("react-native").View },
  useSharedValue: (initial: number) => require("react").useRef({ value: initial }).current,
  useAnimatedStyle: (callback: () => unknown) => callback(),
  withTiming: (value: number) => value,
}));
jest.mock("~/components/Shared/RecyclingList", () => ({
  __esModule: true,
  default: (props: object) =>
    require("react").createElement(require("react-native").View, { ...props, testID: "recipes" }),
}));
jest.mock("../RecipeItemCard", () => ({ __esModule: true, default: () => null }));
jest.mock("../ExpiringRecipesSection", () => ({ __esModule: true, default: () => null }));
jest.mock("~/components/ui/typography", () => ({
  H4: require("react-native").Text,
  P: require("react-native").Text,
}));

it("keeps the list viewport stable while crossing the scroll decoration threshold", async () => {
  const screen = await render(<RecipeLists />);
  const geometry = () => {
    const separator =
      StyleSheet.flatten(screen.getByTestId("recipe-scroll-separator").props.style) ?? {};
    const frame = StyleSheet.flatten(screen.getByTestId("recipe-list-frame").props.style) ?? {};
    return { separatorHeight: separator.height, frameBorder: frame.borderTopWidth };
  };
  const initialGeometry = geometry();
  for (const y of [9, 11, 50, 9, 0]) {
    await fireEvent(screen.getByTestId("recipes"), "scrolledChange", y > 10);
    await screen.rerender(<RecipeLists />);
    expect(geometry()).toEqual(initialGeometry);
  }
});

it("uses safe-area spacing rather than padding that compensates for an offscreen viewport", async () => {
  const screen = await render(<RecipeLists />);
  const padding = screen.getByTestId("recipes").props.contentPadding.bottom;
  expect(padding).toBeGreaterThanOrEqual(34);
  expect(padding).toBeLessThanOrEqual(34 + 32);
});

it("features the first recommendation once and keeps every other recipe in the scrollable suggestions", async () => {
  const screen = await render(<RecipeLists presentation="featured" />);
  const list = screen.getByTestId("recipes");
  const featuredCard = list.props.header.props.children[0];
  expect(featuredCard.props.recipe).toBe(recommendations.recipes[0]!.recipe);
  expect(featuredCard.props.presentation).toBe("featured");
  expect(
    list.props.data.map((item: (typeof recommendations.recipes)[number]) => item.recipe.id)
  ).toEqual([2, 3, 4]);
  expect(list.props.numColumns).toBe(2);
  // Its parent already excludes the local bottom safe area.
  expect(list.props.contentPadding.bottom).toBe(16);
  const card = list.props.renderItem({ item: list.props.data[0], index: 0 });
  expect(card.props.recipe).toBe(recommendations.recipes[1]!.recipe);
  expect(card.props.presentation).toBe("compact");
});

it("keeps the featured image inside a short tabletop viewport and resizes it after rotation", async () => {
  const screen = await render(<RecipeLists presentation="featured" />);
  const hero = () => screen.getByTestId("recipes").props.header.props.children[0];
  await fireEvent(screen.getByTestId("recipe-list-frame"), "layout", {
    nativeEvent: { layout: { x: 0, y: 0, width: 645, height: 220 } },
  });
  expect(hero().props.featuredImageHeight).toBeGreaterThan(0);
  expect(hero().props.featuredImageHeight).toBeLessThanOrEqual(110);
  await fireEvent(screen.getByTestId("recipe-list-frame"), "layout", {
    nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 520 } },
  });
  expect(hero().props.featuredImageHeight).toBe(220);
});

it("loads more and prefetches from visible item indices rather than estimated scroll pixels", async () => {
  jest.useFakeTimers();
  const original = recommendations.recipes;
  recommendations.recipes = Array.from({ length: 75 }, (_, id) => ({
    recipe: { id, title: `Recipe ${id}`, imageUrl: `https://example.com/${id}.jpg` },
  }));
  try {
    const screen = await render(<RecipeLists />);
    expect(screen.getByTestId("recipes").props.data).toHaveLength(30);
    await fireEvent(screen.getByTestId("recipes"), "visibleRangeChange", { first: 4, last: 9 });
    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    expect(screen.getByTestId("recipes").props.data).toHaveLength(30);
    expect(prefetch).toHaveBeenLastCalledWith(
      Array.from({ length: 6 }, (_, index) => `https://example.com/${index + 4}.jpg`)
    );
    await fireEvent(screen.getByTestId("recipes"), "visibleRangeChange", { first: 20, last: 25 });
    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    expect(screen.getByTestId("recipes").props.data).toHaveLength(60);
    await screen.unmount();
  } finally {
    recommendations.recipes = original;
    jest.useRealTimers();
  }
});

it("keeps every Discover result in a themed two-column grid with no Duo hero", async () => {
  const screen = await render(<RecipeLists presentation="discover" />);
  const list = screen.getByTestId("recipes");
  expect(
    list.props.data.map((entry: (typeof recommendations.recipes)[number]) => entry.recipe.id)
  ).toEqual([1, 2, 3, 4]);
  expect(list.props.numColumns).toBe(2);
  expect(list.props.renderItem({ item: list.props.data[0], index: 0 }).props.presentation).toBe(
    "compact"
  );
  expect(list.props.contentPadding.bottom).toBe(16);
});

it("reaches the final card of a 10k catalog without requesting the first six images again on every page", async () => {
  jest.useFakeTimers();
  const original = recommendations.recipes;
  const catalog = Array.from({ length: 10000 }, (_, id) => ({
    recipe: { id, title: "Recipe " + id, imageUrl: "https://example.org/" + id },
  }));
  recommendations.recipes = catalog;
  prefetch.mockClear();
  try {
    const screen = await render(<RecipeLists presentation="featured" />);
    const list = () => screen.getByTestId("recipes");
    for (let count = 30; count < catalog.length; count += 30) {
      await fireEvent(list(), "visibleRangeChange", { first: count - 7, last: count - 2 });
    }
    expect(list().props.data).toHaveLength(9999);
    expect(list().props.data.at(-1)).toBe(catalog.at(-1));
    expect(
      prefetch.mock.calls.filter(([urls]) => urls[0] === catalog[0]!.recipe.imageUrl)
    ).toHaveLength(1);
    await screen.unmount();
  } finally {
    recommendations.recipes = original;
    jest.useRealTimers();
  }
});

it("prefetches the most recent visible cards after a fast fling", async () => {
  jest.useFakeTimers();
  const original = recommendations.recipes;
  recommendations.recipes = Array.from({ length: 90 }, (_, id) => ({
    recipe: { id, title: "Recipe " + id, imageUrl: "https://example.org/" + id },
  }));
  try {
    const screen = await render(<RecipeLists />);
    const list = () => screen.getByTestId("recipes");
    await fireEvent(list(), "visibleRangeChange", { first: 7, last: 13 });
    await fireEvent(list(), "visibleRangeChange", { first: 20, last: 26 });
    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    expect(prefetch.mock.calls.at(-1)?.[0][0]).toBe("https://example.org/20");
    await screen.unmount();
  } finally {
    recommendations.recipes = original;
    jest.useRealTimers();
  }
});
