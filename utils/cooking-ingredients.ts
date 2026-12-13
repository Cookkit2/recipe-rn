import type { RecipeIngredient } from "~/types/Recipe";
import type { PantryItem } from "~/types/PantryItem";
import { matchesRecipeIngredient } from "./recipe-ingredient-match";
import { scaleIngredientQuantity } from "./recipe-scaling";
import {
  areDimensionsCompatible,
  convertToBaseUnit,
  roundToReasonablePrecision,
} from "./unit-converter";

// Preserve existing checklists for unique IDs. A recipe can use salt twice,
// and imported rows sometimes have no catalog ID at all.
export function checklistIds(ingredients: RecipeIngredient[]) {
  const used = new Set<string>();
  return ingredients.map(({ relatedIngredientId }, index) => {
    const id =
      relatedIngredientId && !used.has(relatedIngredientId)
        ? relatedIngredientId
        : "row:" + index + ":" + relatedIngredientId;
    used.add(id);
    return id;
  });
}

/** One write per stock. Sum repeated lines, consuming only quantities we can convert. */
export function cookingDeductions(
  ingredients: RecipeIngredient[],
  originalServings: number,
  servings: number,
  pantry: PantryItem[]
) {
  const available = new Map<PantryItem, number>();
  for (const ingredient of ingredients) {
    let remaining = scaleIngredientQuantity(ingredient.quantity, originalServings, servings);
    if (!Number.isFinite(remaining) || remaining <= 0) continue;
    for (const item of pantry) {
      const quantity = available.get(item) ?? item.quantity;
      if (
        !Number.isFinite(quantity) ||
        quantity <= 0 ||
        !matchesRecipeIngredient(item.name, ingredient.name, item.synonyms)
      )
        continue;
      const from = ingredient.unit.trim().toLowerCase();
      const to = item.unit.trim().toLowerCase();
      if (from !== to && !areDimensionsCompatible(from, to)) continue;
      const factor = convertToBaseUnit(1, from) / convertToBaseUnit(1, to);
      if (!Number.isFinite(factor) || factor <= 0) continue;
      const take = Math.min(quantity, remaining * factor);
      available.set(item, quantity - take);
      remaining -= take / factor;
      if (remaining <= 0) break;
    }
  }
  return Array.from(available, ([item, left]) => ({
    item,
    quantity: roundToReasonablePrecision(left),
  })).filter(({ item, quantity }) => quantity < item.quantity);
}
