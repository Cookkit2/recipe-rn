import type MealPlan from "../models/MealPlan";
import { Q } from "@nozbe/watermelondb";
import TailoredRecipeMapping from "../models/TailoredRecipeMapping";
import Recipe, { RecipeType } from "../models/Recipe";
import RecipeStep from "../models/RecipeStep";
import RecipeIngredient from "../models/RecipeIngredient";
import { BaseRepository } from "./BaseRepository";
import { database } from "../database";

export interface CreateTailoredRecipeWithDetailsData {
  recipe: {
    baseRecipeId: string;
    pantryHash: string;
    title: string;
    description: string;
    imageUrl?: string;
    prepMinutes: number;
    cookMinutes: number;
    difficultyStars: number;
    servings: number;
    calories?: number;
    tags?: string[];
  };
  steps?: Array<{
    step: number;
    title: string;
    description: string;
  }>;
  ingredients?: Array<{
    name: string;
    quantity: number;
    unit: string;
    notes?: string;
  }>;
  expiryDays?: number; // Default 7 days
}

export class TailoredRecipeMappingRepository extends BaseRepository<TailoredRecipeMapping> {
  constructor() {
    super("tailored_recipe_mapping");
  }

  /**
   * Find a cached tailored recipe by base recipe ID and pantry hash
   */
  async findByBaseAndHash(
    baseRecipeId: string,
    pantryHash: string
  ): Promise<{
    mapping: TailoredRecipeMapping;
    recipe: Recipe;
    steps: RecipeStep[];
    ingredients: RecipeIngredient[];
  } | null> {
    try {
      // Find mapping by hash that hasn't expired
      const mappings = await this.collection
        .query(Q.where("hash", pantryHash), Q.where("expiry_datetime", Q.gt(Date.now())))
        .fetch();

      if (!mappings.length) return null;

      // Get the recipes and verify they are linked to the base recipe
      const recipeCollection = database.collections.get<Recipe>("recipe");

      const recipeIds = mappings.map((m) => m.recipeId);
      const recipes = await recipeCollection.query(Q.where("id", Q.oneOf(recipeIds))).fetch();

      // ⚡ Bolt Performance Optimization:
      // Converting the recipes array to a Map outside the loop eliminates
      // the O(N^2) bottleneck from calling .find() inside the loop.
      const recipeLookupMap = new Map(recipes.map((r) => [r.id, r]));

      // ⚡ Bolt Performance Optimization:
      // Prevent sequential database querying inside loops. Instead of fetching steps
      // and ingredients inside the for...of loop iteratively (O(N)), we fetch all relevant
      // associated entities for the matched recipes simultaneously using Q.oneOf(),
      // group them in memory, and look them up synchronously (O(1)).
      const stepsCollection = database.collections.get<RecipeStep>("recipe_step");
      const ingredientsCollection = database.collections.get<RecipeIngredient>("recipe_ingredient");

      const validRecipeIds = recipes
        .filter((r) => r.type === RecipeType.TAILORED && r.sourceUrl === baseRecipeId)
        .map((r) => r.id);

      if (validRecipeIds.length === 0) return null;

      const [allSteps, allIngredients] = await Promise.all([
        stepsCollection.query(Q.where("recipe_id", Q.oneOf(validRecipeIds))).fetch(),
        ingredientsCollection.query(Q.where("recipe_id", Q.oneOf(validRecipeIds))).fetch(),
      ]);

      const stepsMap = new Map<string, RecipeStep[]>();
      for (const step of allSteps) {
        if (!stepsMap.has(step.recipeId)) stepsMap.set(step.recipeId, []);
        stepsMap.get(step.recipeId)!.push(step);
      }

      const ingredientsMap = new Map<string, RecipeIngredient[]>();
      for (const ingredient of allIngredients) {
        if (!ingredientsMap.has(ingredient.recipeId)) ingredientsMap.set(ingredient.recipeId, []);
        ingredientsMap.get(ingredient.recipeId)!.push(ingredient);
      }

      for (const mapping of mappings) {
        try {
          const recipe = recipeLookupMap.get(mapping.recipeId);

          // Check if this recipe is a tailored version of the base recipe
          // We store baseRecipeId in the recipe's sourceUrl field for tailored recipes
          if (recipe && recipe.type === RecipeType.TAILORED && recipe.sourceUrl === baseRecipeId) {
            const steps = stepsMap.get(recipe.id) || [];
            const ingredients = ingredientsMap.get(recipe.id) || [];

            return {
              mapping,
              recipe,
              steps: steps.sort((a, b) => a.step - b.step),
              ingredients,
            };
          }
        } catch {
          // Continue to next mapping
          continue;
        }
      }

      return null;
    } catch {
      return null;
    }
  }

  /**
   * Create a tailored recipe with its mapping entry
   */
  async createTailoredRecipeWithDetails(
    data: CreateTailoredRecipeWithDetailsData
  ): Promise<Recipe> {
    const expiryDays = data.expiryDays ?? 7;
    const expiryDatetime = Date.now() + expiryDays * 24 * 60 * 60 * 1000;

    return await database.write(async () => {
      const batchOps: import("@nozbe/watermelondb").Model[] = [];

      // Create the recipe with type = 'tailored'
      // Store baseRecipeId in sourceUrl field for reference
      const recipeCollection = database.collections.get<Recipe>("recipe");
      const recipe = recipeCollection.prepareCreate((record) => {
        record.title = data.recipe.title;
        record.description = data.recipe.description;
        record.imageUrl = data.recipe.imageUrl;
        record.prepMinutes = data.recipe.prepMinutes;
        record.cookMinutes = data.recipe.cookMinutes;
        record.difficultyStars = data.recipe.difficultyStars;
        record.servings = data.recipe.servings;
        record.calories = data.recipe.calories;
        record._tags = data.recipe.tags ? JSON.stringify(data.recipe.tags) : undefined;
        record.type = RecipeType.TAILORED;
        record.sourceUrl = data.recipe.baseRecipeId; // Store base recipe ID reference
        record.syncedAt = Date.now();
        record.isFavorite = false;
      });
      batchOps.push(recipe);

      // Create steps
      if (data.steps && data.steps.length > 0) {
        const stepsCollection = database.collections.get<RecipeStep>("recipe_step");
        for (const step of data.steps) {
          batchOps.push(
            stepsCollection.prepareCreate((record) => {
              record.step = step.step;
              record.title = step.title;
              record.description = step.description;
              record.recipeId = recipe.id;
            })
          );
        }
      }

      // Create ingredients
      if (data.ingredients && data.ingredients.length > 0) {
        const ingredientsCollection =
          database.collections.get<RecipeIngredient>("recipe_ingredient");
        for (const ingredient of data.ingredients) {
          batchOps.push(
            ingredientsCollection.prepareCreate((record) => {
              record.recipeId = recipe.id;
              record.name = ingredient.name;
              record.quantity = ingredient.quantity;
              record.unit = ingredient.unit;
              if (ingredient.notes) {
                record.notes = ingredient.notes;
              }
            })
          );
        }
      }

      // Create the mapping entry
      batchOps.push(
        this.collection.prepareCreate((record) => {
          record.hash = data.recipe.pantryHash;
          record.recipeId = recipe.id;
          record.expiryDatetime = expiryDatetime;
        })
      );

      // ⚡ Bolt Performance Optimization:
      // Prevent N+1 transactional overhead by batching all operations together.
      await database.batch(batchOps);

      return recipe;
    });
  }

  // Check under the same writer lock as deletion. A calendar entry owns its
  // recipe even after the pantry cache expires or changes.
  private async plannedIds(ids: string[]) {
    const rows = await database
      .get<MealPlan>("meal_plan")
      .query(Q.where("recipe_id", Q.oneOf(ids)))
      .fetch();
    return new Set(rows.map((row) => row.recipeId));
  }

  /**
   * Delete a tailored recipe and its mapping
   */
  async deleteTailoredRecipe(recipeId: string): Promise<void> {
    await database.write(async () => {
      if ((await this.plannedIds([recipeId])).has(recipeId)) return;
      // Find and delete the mapping
      const mappings = await this.collection.query(Q.where("recipe_id", recipeId)).fetch();

      const batchOps: import("@nozbe/watermelondb").Model[] = [
        ...mappings.map((mapping) => mapping.prepareDestroyPermanently()),
      ];

      // Find and delete the recipe with its steps and ingredients
      const recipeCollection = database.collections.get<Recipe>("recipe");
      const stepsCollection = database.collections.get<RecipeStep>("recipe_step");
      const ingredientsCollection = database.collections.get<RecipeIngredient>("recipe_ingredient");

      try {
        const recipe = await recipeCollection.find(recipeId);

        const [steps, ingredients] = await Promise.all([
          stepsCollection.query(Q.where("recipe_id", recipeId)).fetch(),
          ingredientsCollection.query(Q.where("recipe_id", recipeId)).fetch(),
        ]);

        batchOps.push(
          ...steps.map((step) => step.prepareDestroyPermanently()),
          ...ingredients.map((ingredient) => ingredient.prepareDestroyPermanently()),
          recipe.prepareDestroyPermanently()
        );
      } catch {
        // Recipe already deleted or doesn't exist
      }

      if (batchOps.length > 0) {
        await database.batch(batchOps);
      }
    });
  }

  /**
   * Clean up expired mappings and their associated recipes
   */
  async cleanupExpired(): Promise<number> {
    return database.write(async () => {
      const mappings = await this.collection
        .query(Q.where("expiry_datetime", Q.lt(Date.now())))
        .fetch();

      if (!mappings.length) return 0;
      const planned = await this.plannedIds(mappings.map((m) => m.recipeId));
      const expiredMappings = mappings.filter((m) => !planned.has(m.recipeId));
      if (expiredMappings.length === 0) return 0;

      const recipeIds = Array.from(new Set(expiredMappings.map((m) => m.recipeId)));

      const recipeCollection = database.collections.get<Recipe>("recipe");

      // ⚡ Bolt Performance Optimization:
      // Prevent N+1 query bottlenecks during cleanup. Instead of querying and destroying
      // associated recipes, steps, and ingredients sequentially inside a loop, we extract
      // all unique recipe IDs, fetch the models simultaneously via Q.oneOf(), and destroy them
      // in a single large database.batch() operation. This drastically reduces JS thread blocking
      // and SQLite load compared to N sequential fetches and writes.
      const stepsCollection = database.collections.get<RecipeStep>("recipe_step");
      const ingredientsCollection = database.collections.get<RecipeIngredient>("recipe_ingredient");
      // Batch fetch all related data
      const [recipes, steps, ingredients] = await Promise.all([
        recipeCollection.query(Q.where("id", Q.oneOf(recipeIds))).fetch(),
        stepsCollection.query(Q.where("recipe_id", Q.oneOf(recipeIds))).fetch(),
        ingredientsCollection.query(Q.where("recipe_id", Q.oneOf(recipeIds))).fetch(),
      ]);

      const deletions = [
        ...expiredMappings.map((m) => m.prepareDestroyPermanently()),
        ...recipes.map((r) => r.prepareDestroyPermanently()),
        ...steps.map((s) => s.prepareDestroyPermanently()),
        ...ingredients.map((i) => i.prepareDestroyPermanently()),
      ];

      await database.batch(deletions);
      return expiredMappings.length;
    });
  }

  /**
   * Clear all tailored recipes for a base recipe
   */
  async clearForBaseRecipe(baseRecipeId: string): Promise<void> {
    const recipeCollection = database.collections.get<Recipe>("recipe");

    // Find all tailored recipes that reference this base recipe
    await database.write(async () => {
      const records = await recipeCollection
        .query(Q.where("type", RecipeType.TAILORED), Q.where("source_url", baseRecipeId))
        .fetch();

      if (!records.length) return;
      const planned = await this.plannedIds(records.map((r) => r.id));
      const tailoredRecipes = records.filter((r) => !planned.has(r.id));
      if (tailoredRecipes.length === 0) return;

      const recipeIds = tailoredRecipes.map((r) => r.id);

      const stepsCollection = database.collections.get<RecipeStep>("recipe_step");

      // ⚡ Bolt Performance Optimization:
      // Prevent N+1 database querying bottlenecks when clearing tailored recipes.
      // Instead of querying and destroying mappings, steps, and ingredients sequentially inside
      // a loop for every tailored recipe, we fetch all relevant associated entities simultaneously
      // via Q.oneOf() and destroy them in a single large database.batch() execution.
      const ingredientsCollection = database.collections.get<RecipeIngredient>("recipe_ingredient");
      // Batch fetch related data
      const [mappings, steps, ingredients] = await Promise.all([
        this.collection.query(Q.where("recipe_id", Q.oneOf(recipeIds))).fetch(),
        stepsCollection.query(Q.where("recipe_id", Q.oneOf(recipeIds))).fetch(),
        ingredientsCollection.query(Q.where("recipe_id", Q.oneOf(recipeIds))).fetch(),
      ]);

      const deletions = [
        ...mappings.map((m) => m.prepareDestroyPermanently()),
        ...steps.map((s) => s.prepareDestroyPermanently()),
        ...ingredients.map((i) => i.prepareDestroyPermanently()),
        ...tailoredRecipes.map((r) => r.prepareDestroyPermanently()),
      ];

      await database.batch(deletions);
    });
  }
}
