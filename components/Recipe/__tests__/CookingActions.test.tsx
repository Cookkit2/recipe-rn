import React from "react";
import { Platform, Pressable, Text } from "react-native";
import { fireEvent, render } from "@testing-library/react-native";
import RecipeButton from "~/components/Pantry/RecipeButton";
import BottomActionBar, { type BottomActionBarProps } from "../Details/BottomActionBar";

const mockPush = jest.fn();
const mockUpdateOpen = jest.fn();
const mockPaywall = jest.fn();
let mockRecipeOpen = false;
let mockPreferenceDone = true;
let mockCooked = false;

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush }),
}));
jest.mock("~/data", () => ({
  storage: {
    get: (key: string) => (key === "preference:completed" ? mockPreferenceDone : mockCooked),
  },
}));
jest.mock("~/store/PantryContext", () => ({
  usePantryStore: () => ({ isRecipeOpen: mockRecipeOpen, updateRecipeOpen: mockUpdateOpen }),
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }),
}));
jest.mock("~/utils/subscription-utils", () => ({
  presentPaywallIfNeeded: (...args: unknown[]) => mockPaywall(...args),
}));
jest.mock("~/components/ui/button", () => ({
  Button: (props: object) => <Pressable {...props} accessibilityRole="button" />,
}));
jest.mock("~/components/ui/typography", () => ({ H4: Text }));
jest.mock("lucide-uniwind", () => ({
  ChefHatIcon: () => null,
  UtensilsCrossedIcon: () => null,
  Edit2Icon: () => null,
  HeartIcon: () => null,
}));

const baseProps: BottomActionBarProps = {
  recipe: { id: "recipe-1" } as BottomActionBarProps["recipe"],
  baseRecipeId: "recipe-1",
  mode: "original",
  hasTailored: false,
  canTailor: false,
  isTailoring: false,
  onTailor: jest.fn(),
  onToggleMode: jest.fn(),
};

beforeEach(() => {
  jest.clearAllMocks();
  mockRecipeOpen = false;
  mockPreferenceDone = true;
  mockCooked = false;
  Object.defineProperty(Platform, "OS", { value: "ios", configurable: true });
});

it("opens preferences from the labeled Let's Cook action on first use", async () => {
  mockPreferenceDone = false;
  const screen = await render(<RecipeButton />);
  const button = screen.getByRole("button", { name: "Let's Cook" });
  expect(screen.getByText("Let's Cook")).toBeTruthy();
  await fireEvent.press(button);
  expect(mockPush).toHaveBeenCalledWith("/preferences");
  expect(mockUpdateOpen).not.toHaveBeenCalled();
});

it("opens recommendations and removes the Home action during recipes/search", async () => {
  const screen = await render(<RecipeButton />);
  await fireEvent.press(screen.getByRole("button", { name: "Let's Cook" }));
  expect(mockUpdateOpen).toHaveBeenCalledWith(true);
  expect(mockPush).not.toHaveBeenCalled();
  mockRecipeOpen = true;
  await screen.rerender(<RecipeButton />);
  expect(screen.queryByRole("button")).toBeNull();
  mockRecipeOpen = false;
  await screen.rerender(<RecipeButton hidden />);
  expect(screen.queryByRole("button")).toBeNull();
});

it.each(["original", "tailored"] as const)(
  "starts the %s recipe through the labeled action",
  async (mode) => {
    const screen = await render(
      <BottomActionBar {...baseProps} mode={mode} tailoredRecipeId="tailored-2" />
    );
    await fireEvent.press(screen.getByRole("button", { name: "Start cooking recipe" }));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: "/recipes/[recipeId]/steps",
      params:
        mode === "tailored"
          ? { recipeId: "recipe-1", tailored: "1", tailoredId: "tailored-2" }
          : { recipeId: "recipe-1" },
    });
    expect(mockPaywall).not.toHaveBeenCalled();
  }
);

it.each([false, true])(
  "preserves the existing purchase check after cooking before (allowed: %s)",
  async (allowed) => {
    mockCooked = true;
    mockPaywall.mockResolvedValue(allowed);
    const screen = await render(<BottomActionBar {...baseProps} />);
    await fireEvent.press(screen.getByRole("button", { name: "Start cooking recipe" }));
    expect(mockPaywall).toHaveBeenCalledWith({ triggerSource: "recipe_start_cooking" });
    expect(mockPush).toHaveBeenCalledTimes(allowed ? 1 : 0);
  }
);

it("keeps tailoring and switching versions available, and hides the bar for the ingredient gallery", async () => {
  const screen = await render(<BottomActionBar {...baseProps} canTailor />);
  await fireEvent.press(screen.getByRole("button", { name: "Tailor recipe to ingredients" }));
  expect(baseProps.onTailor).toHaveBeenCalledTimes(1);
  await screen.rerender(<BottomActionBar {...baseProps} hasTailored mode="tailored" />);
  await fireEvent.press(screen.getByRole("button", { name: "View original" }));
  expect(baseProps.onToggleMode).toHaveBeenCalledTimes(1);
  await screen.rerender(<BottomActionBar {...baseProps} hidden />);
  expect(screen.queryByRole("button")).toBeNull();
});

it("keeps the labeled Cook button in the details pane after unfolding", async () => {
  const screen = await render(<BottomActionBar {...baseProps} placement="inline" />);
  expect(screen.getByText("Cook")).toBeTruthy();
  const button = screen.getByRole("button", { name: "Start cooking recipe" });
  await fireEvent.press(button);
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/recipes/[recipeId]/steps",
    params: { recipeId: "recipe-1" },
  });
});
