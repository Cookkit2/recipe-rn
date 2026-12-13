import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import { RECIPE_COOKED_KEY, USED_INGREDIENTS_PREFIX } from "~/constants/storage-keys";
import type { Recipe, StepPageData } from "~/types/Recipe";
import { RecipeStepsProvider, useRecipeSteps } from "../RecipeStepsContext";

const mockSave = jest.fn();
const mockSet = jest.fn();
const mockBatch = jest.fn();
const mockConsumption = jest.fn();
const mockUpdate = jest.fn();
const mockDelete = jest.fn();
const mockPantry: {
  id: string;
  name: string;
  unit: string;
  quantity: number;
  expiry_date?: Date;
}[] = [];
const mockDismiss = jest.fn();
const mockError = jest.fn();
const mockReminder = jest.fn();
const mockMilestone = jest.fn();
const mockInvalidate = jest.fn();
jest.mock("~/data", () => ({
  storage: { get: () => undefined, set: (...args: unknown[]) => mockSet(...args) },
  database: {
    recordCooking: (...args: unknown[]) => mockSave(...args),
    prepareRecordConsumption: (...args: unknown[]) => mockConsumption(...args),
    batch: (...args: unknown[]) => mockBatch(...args),
  },
}));
jest.mock("~/hooks/queries/usePantryQueries", () => ({
  usePantryItemsByType: () => ({ data: mockPantry }),
  useUpdatePantryItem: () => ({ mutateAsync: mockUpdate }),
  useDeletePantryItem: () => ({ mutateAsync: mockDelete }),
}));
jest.mock("~/data/services/AchievementService", () => ({
  achievementService: { checkAchievements: jest.fn() },
}));
jest.mock("../QueryProvider", () => ({
  queryClient: { invalidateQueries: (...args: unknown[]) => mockInvalidate(...args) },
}));
jest.mock("~/hooks/queries/useCookingHistoryQueries", () => ({
  cookingHistoryQueryKeys: { all: ["history"], recipeCookCount: (id: string) => ["count", id] },
}));
jest.mock("~/lib/notifications/kitchen-reminders", () => ({
  syncKitchenReminders: () => mockReminder(),
}));
jest.mock("~/lib/analytics/home-metrics", () => ({
  homeMilestone: (name: string) => mockMilestone(name),
}));
jest.mock("react-native-worklets", () => ({ scheduleOnRN: jest.fn() }));
jest.mock("react-native-reanimated", () => ({
  useAnimatedReaction: jest.fn(),
  useSharedValue: (value: number) => jest.requireActual("react").useRef({ value }).current,
}));
jest.mock("expo-router", () => ({ useRouter: () => ({ dismissTo: mockDismiss }) }));
jest.mock("sonner-native", () => ({
  toast: { success: jest.fn(), error: (message: string) => mockError(message) },
}));
jest.mock("~/utils/logger", () => ({
  log: { info: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));

const ingredient = { name: "Rice", unit: "g", quantity: 100, relatedIngredientId: "rice" };
function cook(ingredients = [ingredient]) {
  const recipe = { title: "Rice", servings: 2, ingredients } as Recipe;
  function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <RecipeStepsProvider recipe={recipe} baseRecipeId="test" stepPages={[{} as StepPageData]}>
        {children}
      </RecipeStepsProvider>
    );
  }
  return renderHook(useRecipeSteps, { wrapper: Wrapper });
}
beforeEach(() => {
  jest.clearAllMocks();
  mockPantry.length = 0;
});
it("records a meal and refreshes reminders and history without a pantry match", async () => {
  const { result } = await cook();
  await act(async () => result.current.toggleIngredient("rice"));
  expect(result.current.allIngredientsUsed).toBe(true);
  await act(async () => result.current.goToNextStep(2));
  await waitFor(() => expect(mockReminder).toHaveBeenCalledTimes(1));
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["history"] });
  expect(mockSet).toHaveBeenCalledWith(RECIPE_COOKED_KEY, true);
  expect(mockSet).toHaveBeenCalledWith(USED_INGREDIENTS_PREFIX + "test", []);
  expect(result.current.allIngredientsUsed).toBe(false);
  expect(mockMilestone).toHaveBeenCalledWith("cook_completed");
  expect(mockDismiss).toHaveBeenCalledWith("/");
});
it.each([
  [2, 900],
  [1, 950],
  [4, 800],
])("deducts the displayed quantity once for %i servings", async (servings, remaining) => {
  mockPantry.push({ id: "a", name: "Rice", unit: "g", quantity: 1000 });
  const { result } = await cook();
  await act(async () => {
    result.current.goToNextStep(servings);
    result.current.goToNextStep(servings);
  });
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(mockUpdate).toHaveBeenCalledTimes(1);
  expect(mockUpdate).toHaveBeenCalledWith({ id: "a", updates: { quantity: remaining } });
});
it("combines repeated ingredients after converting to pantry units", async () => {
  mockPantry.push({ id: "a", name: "Rice", unit: "kg", quantity: 1 });
  const { result } = await cook([ingredient, { ...ingredient, quantity: 200 }]);
  await act(async () => result.current.goToNextStep(2));
  expect(mockUpdate).toHaveBeenCalledTimes(1);
  expect(mockUpdate).toHaveBeenCalledWith({ id: "a", updates: { quantity: 0.7 } });
});
it("keeps the checklist and pantry unchanged if history cannot save, and permits retry", async () => {
  mockSave.mockRejectedValueOnce(new Error("write failed"));
  mockPantry.push({ id: "a", name: "Rice", unit: "g", quantity: 100 });
  const { result } = await cook();
  await act(async () => result.current.toggleIngredient("rice"));
  mockSet.mockClear();
  await act(async () => result.current.goToNextStep(2));
  expect(mockSet).not.toHaveBeenCalled();
  expect(mockDelete).not.toHaveBeenCalled();
  expect(mockUpdate).not.toHaveBeenCalled();
  expect(mockDismiss).not.toHaveBeenCalled();
  expect(mockError).toHaveBeenCalled();
  expect(result.current.allIngredientsUsed).toBe(true);
  await act(async () => result.current.goToNextStep(2));
  expect(mockDelete).toHaveBeenCalledTimes(1);
  expect(mockDismiss).toHaveBeenCalledTimes(1);
});

it("logs the scaled amount in pantry units only for successful stock changes", async () => {
  const rice = { name: "Rice", unit: "kg", expiry_date: new Date(Date.now() + 86_400_000) };
  mockPantry.push({ ...rice, id: "a", quantity: 0.05 }, { ...rice, id: "b", quantity: 1 });
  mockUpdate.mockRejectedValueOnce(new Error("offline"));
  mockConsumption.mockReturnValueOnce("prepared");
  const { result } = await cook();
  await act(async () => result.current.goToNextStep(2));
  expect(mockDelete).toHaveBeenCalledWith("a");
  expect(mockUpdate).toHaveBeenCalledWith({ id: "b", updates: { quantity: 0.95 } });
  expect(mockConsumption).toHaveBeenCalledTimes(1);
  expect(mockConsumption).toHaveBeenCalledWith(
    "a",
    0.05,
    expect.objectContaining({ recipeId: "test", isBeforeExpiry: true })
  );
  expect(mockBatch).toHaveBeenCalledWith(["prepared"]);
  expect(mockError).toHaveBeenCalledWith(expect.stringContaining("Meal saved"));
  expect(mockDismiss).toHaveBeenCalledTimes(1);
});
it("does not guess at incompatible units", async () => {
  mockPantry.push({ id: "a", name: "Rice", unit: "bag", quantity: 1 });
  const { result } = await cook();
  await act(async () => result.current.goToNextStep(2));
  expect(mockDelete).not.toHaveBeenCalled();
  expect(mockUpdate).not.toHaveBeenCalled();
  expect(mockDismiss).toHaveBeenCalledTimes(1);
});
