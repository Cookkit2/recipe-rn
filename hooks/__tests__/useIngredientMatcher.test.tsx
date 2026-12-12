import { useMemo } from "react";
import { renderHook } from "@testing-library/react-native";
import type { PantryItem } from "~/types/PantryItem";
import type { RecipeIngredient } from "~/types/Recipe";
import { useIngredientMatcher } from "../useIngredientMatcher";

it("updates the recipe's cached matches when pantry data arrives or a household changes", async () => {
  const ingredients = [{ name: "Eggs" }, { name: "Rice" }] as RecipeIngredient[];
  const eggs = { id: "eggs", name: "eggs" } as PantryItem;
  const rice = { id: "rice", name: "rice" } as PantryItem;
  const { result, rerender } = await renderHook(
    (pantryItems: PantryItem[]) => {
      const { getMissingIngredients, countMatchingPantryItems } = useIngredientMatcher({
        pantryItems,
      });
      return useMemo(
        () => ({
          missing: getMissingIngredients(ingredients).map(({ name }) => name),
          matched: countMatchingPantryItems(ingredients),
        }),
        [getMissingIngredients, countMatchingPantryItems]
      );
    },
    { initialProps: [] as PantryItem[] }
  );
  expect(result.current).toEqual({ missing: ["Eggs", "Rice"], matched: 0 });
  await rerender([eggs]);
  expect(result.current).toEqual({ missing: ["Rice"], matched: 1 });
  await rerender([rice]);
  expect(result.current).toEqual({ missing: ["Eggs"], matched: 1 });
  await rerender([]);
  expect(result.current).toEqual({ missing: ["Eggs", "Rice"], matched: 0 });
});
