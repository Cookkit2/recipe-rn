import type { Recipe } from "~/types/Recipe";
import { ingredientClarification } from "~/utils/ingredient-identity";
import { normalizeRecipeIngredient } from "~/utils/recipe-ingredient-match";
import type { RecipeRankingStrategy, RankingContext } from "../RecipeRankingStrategy";

// Recipe ingredient rows and stock rows have unrelated IDs. Use the same
// food identities as pantry availability, indexing aliases once per stock set.
export function indexExpiringFoods(
  items: readonly { name: string; synonyms?: readonly (string | { synonym: string })[] }[]
) {
  const foods = new Map<string, string>();
  for (const item of items) {
    if (ingredientClarification(item.name)) continue;
    const food = normalizeRecipeIngredient(item.name);
    for (const alias of item.synonyms ?? []) {
      const synonym = typeof alias === "string" ? alias : alias.synonym;
      if (!ingredientClarification(synonym)) foods.set(normalizeRecipeIngredient(synonym), food);
    }
    foods.set(food, food);
  }
  return foods;
}

export function matchingExpiringFoods(recipe: Recipe, foods: ReadonlyMap<string, string>) {
  const matched = new Set<string>();
  for (const { name } of recipe.ingredients) {
    const food = foods.get(normalizeRecipeIngredient(name));
    if (food && !ingredientClarification(name)) matched.add(food);
  }
  return matched;
}

/**
 * Configuration options for ExpiringIngredientsRankingStrategy
 */
export interface ExpiringIngredientsRankingStrategyOptions {
  /** Base bonus score for each expiring ingredient used (default: 20) */
  baseBonus?: number;
  /** Multiplier bonus for recipes using multiple expiring ingredients (default: 1.5) */
  multipleIngredientMultiplier?: number;
  /** Minimum number of expiring ingredients to trigger multiplier (default: 2) */
  multiplierThreshold?: number;
}

/**
 * Strategy that scores recipes based on how many expiring ingredients they use.
 *
 * Recipes that use more ingredients approaching expiration score higher.
 * This helps reduce food waste by prioritizing recipes that use ingredients
 * that need to be consumed soon.
 *
 * Requires the index of expiring foods in RankingContext.
 */
export class ExpiringIngredientsRankingStrategy implements RecipeRankingStrategy {
  private readonly baseBonus: number;
  private readonly multipleIngredientMultiplier: number;
  private readonly multiplierThreshold: number;

  constructor(options: ExpiringIngredientsRankingStrategyOptions = {}) {
    this.baseBonus = options.baseBonus ?? 20;
    this.multipleIngredientMultiplier = options.multipleIngredientMultiplier ?? 1.5;
    this.multiplierThreshold = options.multiplierThreshold ?? 2;
  }

  score(recipe: Recipe, context?: RankingContext): number {
    if (!context?.expiringIngredients || context.expiringIngredients.size === 0) {
      return 0;
    }

    const expiringCount = matchingExpiringFoods(recipe, context.expiringIngredients).size;

    if (expiringCount === 0) {
      return 0;
    }

    // Base score from expiring ingredients
    let score = expiringCount * this.baseBonus;

    // Apply multiplier bonus for recipes using multiple expiring ingredients
    if (expiringCount >= this.multiplierThreshold) {
      score *= this.multipleIngredientMultiplier;
    }

    return score;
  }
}
