import { storageFacade } from "~/data/storage";
import { contentFingerprint } from "~/utils/content-fingerprint";
import { notifyRecipeCatalogChanged } from "~/data/recipe-catalog-events";

import { Q } from "@nozbe/watermelondb";
import { normalizeVideoPostUrl } from "~/lib/recipe-scrapper/shared/video-source";
import {
  canonicalTikTokPost,
  type ResolvedTikTokPost,
} from "~/lib/recipe-scrapper/shared/tiktok-metadata";
import Recipe, { RecipeType, type RecipeData } from "../models/Recipe";
import RecipeStep, { type RecipeStepData } from "../models/RecipeStep";
import RecipeIngredient, { type RecipeIngredientData } from "../models/RecipeIngredient";
import { BaseRepository, type SearchOptions } from "./BaseRepository";
import { database } from "../database";
import { recipeApi, type SupabaseRecipeWithDetails } from "~/data/supabase-api/RecipeApi";
import type { Tables } from "~/lib/supabase/supabase-types";
import { log } from "~/utils/logger";
import { sanitizeSearchTerm } from "~/utils/input-sanitization";
import type { NutritionSource, DietaryTag } from "~/types/Nutrition";

// Restrict matching to recognized posts. A shared Cookkit snapshot has its own
// explicit ID, and two unrelated recipes can have the same title.
type PostKey = { platform: "youtube" | "instagram" | "tiktok"; id: string; short?: string };

function postKey(source?: string): PostKey | undefined {
  if (!source) return;
  const normalized = normalizeVideoPostUrl(source);
  if (!normalized) return;
  const url = new URL(normalized);
  if (url.hostname === "www.youtube.com")
    return { platform: "youtube", id: url.searchParams.get("v")! };
  const id = url.pathname.split("/").filter(Boolean).pop();
  if (!id) return;
  if (url.hostname.endsWith("instagram.com")) return { platform: "instagram", id };
  if (url.pathname.startsWith("/@")) return { platform: "tiktok", id };
  const host = url.pathname.startsWith("/t/") ? "tiktok.com/t" : url.hostname;
  return { platform: "tiktok", id, short: contentFingerprint([host, id]) };
}

// Remember only fingerprints of short codes and the verified public video ID.
// This also covers mobile pages that publish an ID but omit the author's handle.
const TIKTOK_ALIASES_KEY = "recipe-tiktok-aliases-v1";
function tikTokAliases(short: string | undefined, post?: ResolvedTikTokPost) {
  let aliases: Record<string, string> = {};
  try {
    const stored = storageFacade.get<Record<string, string>>(TIKTOK_ALIASES_KEY) ?? {};
    aliases = Object.fromEntries(
      Object.entries(stored).filter(
        ([key, id]) => /^[a-f0-9]{16}$/.test(key) && typeof id === "string" && /^\d{5,25}$/.test(id)
      )
    );
  } catch {
    // Ignore malformed optional storage.
  }
  try {
    if (short && post && /^\d{5,25}$/.test(post.id)) {
      delete aliases[short];
      aliases[short] = post.id;
      storageFacade.set(
        TIKTOK_ALIASES_KEY,
        Object.fromEntries(Object.entries(aliases).slice(-256))
      );
    }
  } catch {
    // Cache failures must not prevent a recipe from being saved.
  }
  return aliases;
}

const CATALOG_SYNC_KEY = "recipe-catalog-sync-v2";
const CATALOG_FRESH_MS = 15 * 60 * 1000;
type CatalogSyncState = { syncedAt: number; limit: number; fingerprints: Record<string, string> };

export interface RecipeSearchOptions extends SearchOptions {
  tags?: string[];
  maxPrepTime?: number;
  maxCookTime?: number;
  minTotalTime?: number;
  maxTotalTime?: number;
  difficulty?: number;
  minServings?: number;
  maxServings?: number;
  dietaryTags?: DietaryTag[];
}

export interface CreateRecipeWithDetailsData {
  recipe: RecipeData & { id?: string; resolvedTikTokPost?: ResolvedTikTokPost };
  steps?: RecipeStepData[];
  ingredients?: RecipeIngredientData[];
}

export class RecipeRepository extends BaseRepository<Recipe> {
  private isInitialized = false;
  private initialization: Promise<void> | undefined;
  private syncPromise: Promise<void> | undefined;

  constructor() {
    super("recipe"); // Updated from "recipes" to "recipe"
  }

  // Initialize repository and sync recipes from Supabase
  async initialize(): Promise<void> {
    if (this.isInitialized) return;
    this.initialization ??= (async () => {
      try {
        const state = storageFacade.get<CatalogSyncState>(CATALOG_SYNC_KEY);
        const fresh =
          state?.limit === 1000 &&
          Date.now() >= state.syncedAt &&
          Date.now() - state.syncedAt < CATALOG_FRESH_MS;
        if (!fresh || (await this.count()) === 0) await this.syncFromSupabase(1000);
        this.isInitialized = true;
      } catch (error) {
        log.warn("Recipe refresh deferred; using the local catalog", error);
      } finally {
        this.initialization = undefined;
      }
    })();
    return this.initialization;
  }

  // Search recipes with advanced filters
  async searchRecipes(options: RecipeSearchOptions = {}): Promise<Recipe[]> {
    let query = this.collection.query();

    // Text search
    if (options.searchTerm) {
      query = this.buildSearchQuery(query, options.searchTerm, ["title", "description"]);
    }

    // Filter by tags
    if (options.tags && options.tags.length > 0) {
      const tagConditions = options.tags.map((tag) =>
        Q.where("tags", Q.like(sanitizeSearchTerm(`"${tag}"`, { allowSpecialChars: false })))
      );
      query = query.extend(Q.or(...tagConditions));
    }

    // Filter by prep time
    if (options.maxPrepTime) {
      query = query.extend(Q.where("prep_minutes", Q.lte(options.maxPrepTime)));
    }

    // Filter by cook time
    if (options.maxCookTime) {
      query = query.extend(Q.where("cook_minutes", Q.lte(options.maxCookTime)));
    }

    // Filter by difficulty
    if (options.difficulty) {
      query = query.extend(Q.where("difficulty_stars", Q.eq(options.difficulty)));
    }

    // Preliminary time filters to narrow down results before in-memory total time filtering
    if (options.maxTotalTime) {
      query = query.extend(Q.where("prep_minutes", Q.lte(options.maxTotalTime)));
      query = query.extend(Q.where("cook_minutes", Q.lte(options.maxTotalTime)));
    }

    // Filter by servings
    if (options.minServings) {
      query = query.extend(Q.where("servings", Q.gte(options.minServings)));
    }
    if (options.maxServings) {
      query = query.extend(Q.where("servings", Q.lte(options.maxServings)));
    }

    // Apply sorting and pagination
    query = this.applySortAndPaginate(
      query,
      options.sortBy || "created_at",
      options.sortOrder,
      options
    );

    let results = await query.fetch();

    if (options.minTotalTime !== undefined || options.maxTotalTime !== undefined) {
      results = results.filter((r) => {
        const totalTime = r.prepMinutes + r.cookMinutes;
        if (options.minTotalTime !== undefined && totalTime < options.minTotalTime) return false;
        if (options.maxTotalTime !== undefined && totalTime > options.maxTotalTime) return false;
        return true;
      });
    }

    // Apply dietary tag filters (post-query, since WatermelonDB doesn't support computed column filters)
    if (options.dietaryTags && options.dietaryTags.length > 0) {
      results = results.filter((recipe) => {
        const nutrition = {
          calories: recipe.calories ?? 0,
          protein: recipe.protein ?? 0,
          carbs: recipe.carbs ?? 0,
          fat: recipe.fat ?? 0,
          fiber: recipe.fiber ?? 0,
        };
        const allergens = recipe.allergens ?? [];

        return options.dietaryTags!.every((tag) => {
          switch (tag) {
            case "keto":
              return nutrition.carbs < 10 && (nutrition.fat * 9) / (nutrition.calories || 1) > 0.7;
            case "low-carb":
              return nutrition.carbs < 20;
            case "high-protein":
              return nutrition.protein > 25;
            case "gluten-free":
              return !allergens.includes("wheat");
            case "dairy-free":
              return !allergens.includes("milk");
            default:
              return true;
          }
        });
      });
    }

    return results;
  }

  // Get favorite recipes
  async getFavoriteRecipes(options: SearchOptions = {}): Promise<Recipe[]> {
    let query = this.collection.query(Q.where("is_favorite", true));

    // Apply sorting and pagination
    query = this.applySortAndPaginate(
      query,
      options.sortBy || "title",
      options.sortOrder || "asc",
      options
    );

    return await query.fetch();
  }

  // Toggle recipe favorite status
  async toggleFavorite(recipeId: string): Promise<Recipe | null> {
    const recipe = await this.findById(recipeId);
    if (!recipe) return null;

    await recipe.toggleFavorite();
    return recipe;
  }

  // Set recipe favorite status
  async setFavorite(recipeId: string, isFavorite: boolean): Promise<Recipe | null> {
    const recipe = await this.findById(recipeId);
    if (!recipe) return null;

    await database.write(async () => {
      await recipe.update((r) => {
        r.isFavorite = isFavorite;
      });
    });

    return recipe;
  }

  /**
   * Find recipes with pagination (non-blocking)
   * Uses Q.take and Q.skip to limit fetched records
   * @param offset - Number of recipes to skip
   * @param limit - Number of recipes to fetch
   * @returns Array of recipes
   */
  async findPaginated(offset: number, limit: number): Promise<Recipe[]> {
    return await this.findAll({ offset, limit });
  }

  // Get recipe with all related data
  async getRecipeWithDetails(id: string): Promise<{
    recipe: Recipe;
    steps: RecipeStep[];
    ingredients: RecipeIngredient[];
  } | null> {
    try {
      const recipe = await this.findById(id);
      if (!recipe) return null;

      // Add defensive checks to ensure the recipe has the expected properties
      if (!recipe.steps || typeof recipe.steps.fetch !== "function") {
        // Fallback: query collections directly
        return await this.getRecipeWithDetailsDirectQuery(id);
      }

      if (!recipe.ingredients || typeof recipe.ingredients.fetch !== "function") {
        // Fallback: query collections directly
        return await this.getRecipeWithDetailsDirectQuery(id);
      }

      const [steps, ingredients] = await Promise.all([
        recipe.steps.fetch(),
        recipe.ingredients.fetch(),
      ]);

      return {
        recipe,
        steps: steps.sort((a, b) => a.step - b.step),
        ingredients,
      };
    } catch (error) {
      // Fallback: try direct query approach
      return await this.getRecipeWithDetailsDirectQuery(id);
    }
  }

  /**
   * Get multiple recipes with their details in a single batch query.
   *
   * **Performance Benefit:** This method uses Q.oneOf() to fetch all recipes, steps,
   * and ingredients in just 3 database queries total, regardless of how many recipes
   * are requested. Compare this to calling getRecipeWithDetails() in a loop, which
   * would result in 3 queries per recipe (N+1 problem).
   *
   * **When to use:** Use this method when you need to fetch details for multiple recipes
   * at once, such as in recipe lists, search results, or recommendation features.
   *
   * **When NOT to use:** For fetching a single recipe's details, use getRecipeWithDetails() instead.
   *
   * @param recipeIds - Array of recipe IDs to fetch details for
   * @returns Map<recipeId, RecipeWithDetails> where each entry contains the recipe with its steps and ingredients
   *
   * @example
   * // ✅ GOOD: Batch fetch for multiple recipes
   * const recipeIds = dbRecipes.map(r => r.id);
   * const detailsMap = await recipeRepository.getRecipesWithDetails(recipeIds);
   *
   * @example
   * // ❌ BAD: Using this for a single recipe (use getRecipeWithDetails instead)
   * const details = await recipeRepository.getRecipesWithDetails([singleId]);
   * const singleRecipe = details.get(singleId);
   */
  async getRecipesWithDetails(
    recipeIds: string[],
    options?: { includeSteps?: boolean; recipes?: Recipe[] }
  ): Promise<
    Map<
      string,
      {
        recipe: Recipe;
        steps: RecipeStep[];
        ingredients: RecipeIngredient[];
      }
    >
  > {
    // Handle empty input
    if (recipeIds.length === 0) {
      return new Map();
    }

    try {
      // Batch fetch all recipes using Q.oneOf
      const recipes =
        options?.recipes ??
        (await this.collection.query(Q.where("id", Q.oneOf(recipeIds))).fetch());

      if (recipes.length === 0) {
        return new Map();
      }

      const stepsCollection = database.collections.get<RecipeStep>("recipe_step");
      const ingredientsCollection = database.collections.get<RecipeIngredient>("recipe_ingredient");
      const [allSteps, allIngredients] = await Promise.all([
        options?.includeSteps === false
          ? Promise.resolve([] as RecipeStep[])
          : stepsCollection.query(Q.where("recipe_id", Q.oneOf(recipeIds))).fetch(),
        ingredientsCollection.query(Q.where("recipe_id", Q.oneOf(recipeIds))).fetch(),
      ]);

      // Build the result Map
      const resultMap = new Map<
        string,
        {
          recipe: Recipe;
          steps: RecipeStep[];
          ingredients: RecipeIngredient[];
        }
      >();

      // Initialize map with recipes
      recipes.forEach((recipe) => {
        resultMap.set(recipe.id, {
          recipe,
          steps: [],
          ingredients: [],
        });
      });

      // Group steps by recipe_id and sort by step number
      allSteps.forEach((step) => {
        const entry = resultMap.get(step.recipeId);
        if (entry) {
          entry.steps.push(step);
        }
      });

      // Group ingredients by recipe_id
      allIngredients.forEach((ingredient) => {
        const entry = resultMap.get(ingredient.recipeId);
        if (entry) {
          entry.ingredients.push(ingredient);
        }
      });

      // Sort steps by step number for each recipe
      resultMap.forEach((entry) => {
        entry.steps.sort((a, b) => a.step - b.step);
      });

      return resultMap;
    } catch (error) {
      log.error("Error in getRecipesWithDetails:", error);
      return new Map();
    }
  }

  async clearAllRecipes(): Promise<void> {
    await database.write(async () => {
      const allRecipes = await this.collection.query().fetch();
      await database.batch(allRecipes.map((recipe) => recipe.prepareDestroyPermanently()));

      // Also clear related steps and ingredients
      const stepsCollection = database.collections.get<RecipeStep>("recipe_step");
      const allSteps = await stepsCollection.query().fetch();
      await database.batch(allSteps.map((step) => step.prepareDestroyPermanently()));

      const ingredientsCollection = database.collections.get<RecipeIngredient>("recipe_ingredient");
      const allIngredients = await ingredientsCollection.query().fetch();
      await database.batch(
        allIngredients.map((ingredient) => ingredient.prepareDestroyPermanently())
      );
    });
  }

  // Alternative method using direct collection queries
  private async getRecipeWithDetailsDirectQuery(id: string): Promise<{
    recipe: Recipe;
    steps: RecipeStep[];
    ingredients: RecipeIngredient[];
  } | null> {
    try {
      const recipe = await this.findById(id);
      if (!recipe) return null;

      const stepsCollection = database.collections.get<RecipeStep>("recipe_step");
      const ingredientsCollection = database.collections.get<RecipeIngredient>("recipe_ingredient");

      const [steps, ingredients] = await Promise.all([
        stepsCollection.query(Q.where("recipe_id", id)).fetch(),
        ingredientsCollection.query(Q.where("recipe_id", id)).fetch(),
      ]);

      return {
        recipe,
        steps: steps.sort((a, b) => a.step - b.step),
        ingredients,
      };
    } catch (error) {
      return null;
    }
  }

  // Create recipe with steps and ingredients
  async createRecipeWithDetails(data: CreateRecipeWithDetailsData): Promise<Recipe> {
    return await database.write(async () => {
      const incoming = data.recipe;
      const source =
        !incoming.id && incoming.type === RecipeType.CONVERTED
          ? postKey(incoming.sourceUrl)
          : undefined;
      if (source) {
        // The lookup and insert share one serialized writer, including concurrent share intents.
        const tiktok = source.platform === "tiktok";
        const post = source.short ? incoming.resolvedTikTokPost : undefined;
        const aliases = tiktok ? tikTokAliases(source.short, post) : {};
        const postId = source.short ? aliases[source.short] : source.id;
        const canonical = tiktok
          ? canonicalTikTokPost(post?.url ?? incoming.sourceUrl!)
          : undefined;
        const canonicalUrl = canonical?.id === postId ? canonical?.url : undefined;
        const filters = [
          Q.where("source_url", Q.like("%" + Q.sanitizeLikeString(source.id) + "%")),
        ];
        if (source.short && postId)
          filters.push(Q.where("source_url", Q.like("%/video/" + postId + "%")));
        if (
          postId &&
          Object.entries(aliases).some(([key, id]) => key !== source.short && id === postId)
        ) {
          // Earlier ID-only imports may still use a short source URL.
          for (const prefix of ["vt.tiktok.com/", "vm.tiktok.com/", "tiktok.com/t/"])
            filters.push(Q.where("source_url", Q.like("%" + prefix + "%")));
        }
        const candidates = await this.collection
          .query(
            Q.where("type", RecipeType.CONVERTED),
            filters.length === 1 ? filters[0]! : Q.or(...filters)
          )
          .fetch();
        let existing: Recipe | undefined;
        for (const row of candidates) {
          const key = postKey(row.sourceUrl);
          if (key?.platform !== source.platform) continue;
          if (key.short) {
            if (key.short === source.short || (postId && aliases[key.short] === postId))
              existing ??= row;
          } else if (key.id === postId) {
            existing = row;
            break;
          }
        }
        if (existing) {
          const upgrade = canonicalUrl && postKey(existing.sourceUrl)?.short;
          if (upgrade || (!existing.imageUrl && incoming.imageUrl)) {
            await existing.update((row) => {
              if (upgrade) row.sourceUrl = canonicalUrl;
              if (!row.imageUrl && incoming.imageUrl) row.imageUrl = incoming.imageUrl;
            });
            notifyRecipeCatalogChanged();
          }
          return existing;
        }
        if (tiktok)
          return this.createRecipeWithDetailsRaw({
            ...data,
            recipe: {
              ...incoming,
              sourceUrl: canonicalUrl ?? normalizeVideoPostUrl(incoming.sourceUrl!),
            },
          });
      }
      return await this.createRecipeWithDetailsRaw(data);
    });
  }

  // Get recipes by tag
  async getRecipesByTag(tag: string, options: SearchOptions = {}): Promise<Recipe[]> {
    let query = this.collection.query(
      Q.where("tags", Q.like(sanitizeSearchTerm(`"${tag}"`, { allowSpecialChars: false })))
    );

    query = this.applySorting(query, options.sortBy || "created_at", options.sortOrder);
    query = this.applyPagination(query, options);

    return await query.fetch();
  }

  // Get all unique tags
  async getAllTags(): Promise<string[]> {
    const recipes = await this.collection.query().fetch();
    const tagSet = new Set<string>();

    recipes.forEach((recipe) => {
      recipe.tags.forEach((tag) => tagSet.add(tag));
    });

    return Array.from(tagSet).sort();
  }

  // Get popular recipes (most recently created for now, could be enhanced with rating/view count)
  async getPopularRecipes(limit: number = 10): Promise<Recipe[]> {
    return await this.collection
      .query()
      .extend(Q.sortBy("created_at", Q.desc))
      .extend(Q.take(limit))
      .fetch();
  }

  // Get quick recipes (under 30 minutes total time)
  async getQuickRecipes(maxTotalMinutes: number = 30): Promise<Recipe[]> {
    // Note: WatermelonDB doesn't support computed columns in queries directly
    // So we'll fetch and filter in JavaScript
    const recipes = await this.collection.query().fetch();
    return recipes.filter((recipe) => recipe.prepMinutes + recipe.cookMinutes <= maxTotalMinutes);
  }

  // Sync recipes from Supabase
  async syncFromSupabase(limit: number = 1000): Promise<void> {
    this.syncPromise ??= this.syncCatalog(limit).finally(() => {
      this.syncPromise = undefined;
    });
    return this.syncPromise;
  }

  private async syncCatalog(limit: number): Promise<void> {
    const remote = await recipeApi.getRecipesWithDetailsSupabase(limit);
    if (!remote.length) return;
    const previous = storageFacade.get<CatalogSyncState>(CATALOG_SYNC_KEY);
    const existing = await this.collection.query().fetch();
    const byId = new Map(existing.map((recipe) => [recipe.id, recipe]));
    const fingerprints = { ...previous?.fingerprints };
    const changed = remote.filter((item) => {
      const signature = contentFingerprint([
        this.transformSupabaseRecipe(item.recipe),
        item.steps.map((step) => this.transformSupabaseStep(step)).sort((a, b) => a.step - b.step),
        item.ingredients
          .map((ingredient) => this.transformSupabaseIngredient(ingredient))
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      ]);
      const differs = !byId.has(item.recipe.id) || fingerprints[item.recipe.id] !== signature;
      fingerprints[item.recipe.id] = signature;
      return differs;
    });
    if (changed.length) {
      const ids = changed.map((item) => item.recipe.id);
      const stepsCollection = database.collections.get<RecipeStep>("recipe_step");
      const ingredientsCollection = database.collections.get<RecipeIngredient>("recipe_ingredient");
      const [steps, ingredients] = ids.length
        ? await Promise.all([
            stepsCollection.query(Q.where("recipe_id", Q.oneOf(ids))).fetch(),
            ingredientsCollection.query(Q.where("recipe_id", Q.oneOf(ids))).fetch(),
          ])
        : [[], []];
      const stepsById = new Map<string, RecipeStep[]>();
      const ingredientsById = new Map<string, RecipeIngredient[]>();
      for (const step of steps) {
        const group = stepsById.get(step.recipeId) ?? [];
        group.push(step);
        stepsById.set(step.recipeId, group);
      }
      for (const ingredient of ingredients) {
        const group = ingredientsById.get(ingredient.recipeId) ?? [];
        group.push(ingredient);
        ingredientsById.set(ingredient.recipeId, group);
      }
      await database.write(async () => {
        const operations: import("@nozbe/watermelondb").Model[] = [];
        for (const item of changed) {
          const local = byId.get(item.recipe.id);
          if (!local) {
            // Repair child rows left by an older parent-only deletion before recreating it.
            for (const step of stepsById.get(item.recipe.id) ?? [])
              operations.push(step.prepareDestroyPermanently());
            for (const ingredient of ingredientsById.get(item.recipe.id) ?? [])
              operations.push(ingredient.prepareDestroyPermanently());
          }
          operations.push(
            ...(local
              ? this.prepareUpdateExistingRecipe(
                  item,
                  local,
                  stepsById.get(local.id) ?? [],
                  ingredientsById.get(local.id) ?? []
                )
              : this.prepareSyncSingleRecipe(item))
          );
        }
        for (let i = 0; i < operations.length; i += 500) {
          await database.batch(operations.slice(i, i + 500));
        }
      });
    }
    try {
      storageFacade.set(CATALOG_SYNC_KEY, { syncedAt: Date.now(), limit, fingerprints });
    } finally {
      // Successful database writes must reach mounted queries even if persisting the marker fails.
      if (changed.length) notifyRecipeCatalogChanged();
    }
  }

  // Helper method to transform and sync a single recipe
  private prepareSyncSingleRecipe(
    supabaseRecipe: SupabaseRecipeWithDetails
  ): import("@nozbe/watermelondb").Model[] {
    const ops: import("@nozbe/watermelondb").Model[] = [];
    const stepsCollection = database.collections.get<RecipeStep>("recipe_step");
    const ingredientsCollection = database.collections.get<RecipeIngredient>("recipe_ingredient");

    const recipeData = this.transformSupabaseRecipe(supabaseRecipe.recipe);

    const recipe = this.collection.prepareCreate((r) => {
      const { id, ...fields } = recipeData;
      r._raw.id = id;
      Object.assign(r, fields);
      r.syncedAt = Date.now();
      r.isFavorite = false;
    });
    ops.push(recipe);

    for (const stepData of supabaseRecipe.steps) {
      const transformedStep = this.transformSupabaseStep(stepData);
      ops.push(
        stepsCollection.prepareCreate((step) => {
          step.step = transformedStep.step;
          step.title = transformedStep.title;
          step.description = transformedStep.description;
          step.recipeId = recipe.id;
        })
      );
    }

    for (const ingredientData of supabaseRecipe.ingredients) {
      const transformedIngredient = this.transformSupabaseIngredient(ingredientData);
      ops.push(
        ingredientsCollection.prepareCreate((ingredient) => {
          ingredient.recipeId = recipe.id;
          ingredient.name = transformedIngredient.name;
          ingredient.quantity = transformedIngredient.quantity;
          ingredient.unit = transformedIngredient.unit;
          ingredient.notes = transformedIngredient.notes;
        })
      );
    }

    return ops;
  }

  // Helper method to update an existing recipe with Supabase data
  private prepareUpdateExistingRecipe(
    supabaseRecipe: SupabaseRecipeWithDetails,
    existingRecipe: Recipe,
    existingSteps: RecipeStep[],
    existingIngredients: RecipeIngredient[]
  ): import("@nozbe/watermelondb").Model[] {
    const ops: import("@nozbe/watermelondb").Model[] = [];
    const stepsCollection = database.collections.get<RecipeStep>("recipe_step");
    const ingredientsCollection = database.collections.get<RecipeIngredient>("recipe_ingredient");
    const recipeId = existingRecipe.id;

    ops.push(
      existingRecipe.prepareUpdate((recipe) => {
        const { id: _id, ...fields } = this.transformSupabaseRecipe(supabaseRecipe.recipe);
        Object.assign(recipe, fields);
        recipe.syncedAt = Date.now();
      })
    );

    for (const step of existingSteps) {
      ops.push(step.prepareDestroyPermanently());
    }

    for (const stepData of supabaseRecipe.steps) {
      const transformedStep = this.transformSupabaseStep(stepData);
      ops.push(
        stepsCollection.prepareCreate((step) => {
          step.step = transformedStep.step;
          step.title = transformedStep.title;
          step.description = transformedStep.description;
          step.recipeId = recipeId;
        })
      );
    }

    for (const ingredient of existingIngredients) {
      ops.push(ingredient.prepareDestroyPermanently());
    }

    for (const ingredientData of supabaseRecipe.ingredients) {
      const transformedIngredient = this.transformSupabaseIngredient(ingredientData);
      ops.push(
        ingredientsCollection.prepareCreate((ingredient) => {
          ingredient.recipeId = recipeId;
          ingredient.name = transformedIngredient.name;
          ingredient.quantity = transformedIngredient.quantity;
          ingredient.unit = transformedIngredient.unit;
          ingredient.notes = transformedIngredient.notes;
        })
      );
    }

    return ops;
  }

  // Create recipe with steps and ingredients without database.write wrapper (for use within transactions)
  private async createRecipeWithDetailsRaw(
    data: CreateRecipeWithDetailsData & { recipe: RecipeData & { id?: string } }
  ): Promise<Recipe> {
    const batchOps: import("@nozbe/watermelondb").Model[] = [];

    // Create recipe
    const recipe = this.collection.prepareCreate((r) => {
      if (data.recipe.id) r._raw.id = data.recipe.id;
      r.title = data.recipe.title;
      r.description = data.recipe.description;
      if (data.recipe.imageUrl) r.imageUrl = data.recipe.imageUrl;
      r.prepMinutes = data.recipe.prepMinutes;
      r.cookMinutes = data.recipe.cookMinutes;
      r.difficultyStars = data.recipe.difficultyStars;
      r.servings = data.recipe.servings;
      if (data.recipe.sourceUrl) r.sourceUrl = data.recipe.sourceUrl;
      if (data.recipe.calories) r.calories = data.recipe.calories;
      if (data.recipe.tags) r.tags = data.recipe.tags;
      if (data.recipe.type) r.type = data.recipe.type;
      r.syncedAt = Date.now(); // Set sync time
      r.isFavorite = data.recipe.isFavorite ?? false; // Default to false
    });

    batchOps.push(recipe);

    // Create steps if provided
    if (data.steps && data.steps.length > 0) {
      const stepsCollection = database.collections.get<RecipeStep>("recipe_step");
      data.steps.forEach((stepData) => {
        batchOps.push(
          stepsCollection.prepareCreate((step) => {
            step.step = stepData.step;
            step.title = stepData.title;
            step.description = stepData.description;
            step.recipeId = recipe.id; // Use the new recipe's ID
          })
        );
      });
    }

    // Create ingredients if provided
    if (data.ingredients && data.ingredients.length > 0) {
      const ingredientsCollection = database.collections.get<RecipeIngredient>("recipe_ingredient");
      data.ingredients.forEach((ingredientData) => {
        batchOps.push(
          ingredientsCollection.prepareCreate((ingredient) => {
            ingredient.recipeId = recipe.id; // Use the new recipe's ID
            ingredient.name = ingredientData.name;
            ingredient.quantity = ingredientData.quantity;
            ingredient.unit = ingredientData.unit;
            ingredient.notes = ingredientData.notes;
          })
        );
      });
    }

    await database.batch(batchOps);

    return recipe;
  }

  // Transform Supabase recipe to local format
  private transformSupabaseRecipe(supabaseRecipe: Tables<"recipe">): RecipeData & { id: string } {
    return {
      id: supabaseRecipe.id, // Preserve the Supabase ID
      title: supabaseRecipe.title,
      description: supabaseRecipe.description || "",
      imageUrl: supabaseRecipe.image_url || undefined,
      prepMinutes: supabaseRecipe.prep_minutes || 0,
      cookMinutes: supabaseRecipe.cook_minutes || 0,
      difficultyStars: supabaseRecipe.difficulty_stars || 1,
      servings: supabaseRecipe.servings || 1,
      sourceUrl: supabaseRecipe.source_url || undefined,
      calories: supabaseRecipe.calories || undefined,
      protein: supabaseRecipe.protein || undefined,
      carbs: supabaseRecipe.carbs || undefined,
      fat: supabaseRecipe.fat || undefined,
      fiber: supabaseRecipe.fiber || undefined,
      allergens: supabaseRecipe.allergens || undefined,
      nutritionSource: (supabaseRecipe.nutrition_source as NutritionSource) || undefined,
      tags: supabaseRecipe.tags || [],
    };
  }

  // Transform Supabase recipe step to local format
  private transformSupabaseStep(supabaseStep: Tables<"recipe_step">): RecipeStepData {
    return {
      step: supabaseStep.step,
      title: supabaseStep.title || "",
      description: supabaseStep.description || "",
      recipeId: supabaseStep.recipe_id,
    };
  }

  // Transform Supabase recipe ingredient to local format
  private transformSupabaseIngredient(
    supabaseIngredient: Tables<"pivot_recipe_ingredient">
  ): RecipeIngredientData {
    return {
      recipeId: supabaseIngredient.recipe_id,
      name: supabaseIngredient.name || "",
      quantity: supabaseIngredient.quantity || 1,
      unit: supabaseIngredient.unit || "unit",
      notes: supabaseIngredient.notes || undefined,
    };
  }

  // Update recipe with steps and ingredients
  async updateRecipeWithDetails(
    recipeId: string,
    data: Partial<CreateRecipeWithDetailsData>
  ): Promise<Recipe> {
    return await database.write(async () => {
      const recipe = await this.collection.find(recipeId);
      const batchOps: import("@nozbe/watermelondb").Model[] = [];

      // Update recipe fields
      if (data.recipe) {
        batchOps.push(
          recipe.prepareUpdate((r) => {
            if (data.recipe!.title !== undefined) r.title = data.recipe!.title;
            if (data.recipe!.description !== undefined) r.description = data.recipe!.description;
            if (data.recipe!.imageUrl !== undefined) r.imageUrl = data.recipe!.imageUrl;
            if (data.recipe!.prepMinutes !== undefined) r.prepMinutes = data.recipe!.prepMinutes;
            if (data.recipe!.cookMinutes !== undefined) r.cookMinutes = data.recipe!.cookMinutes;
            if (data.recipe!.difficultyStars !== undefined)
              r.difficultyStars = data.recipe!.difficultyStars;
            if (data.recipe!.servings !== undefined) r.servings = data.recipe!.servings;
            if (data.recipe!.sourceUrl !== undefined) r.sourceUrl = data.recipe!.sourceUrl;
            if (data.recipe!.calories !== undefined) r.calories = data.recipe!.calories;
            if (data.recipe!.tags !== undefined) r.tags = data.recipe!.tags;
            if (data.recipe!.isFavorite !== undefined) r.isFavorite = data.recipe!.isFavorite;
            if (data.recipe!.type !== undefined) r.type = data.recipe!.type;
          })
        );
      }

      // Update steps if provided
      if (data.steps) {
        const stepsCollection = database.collections.get<RecipeStep>("recipe_step");
        const existingSteps = await stepsCollection.query(Q.where("recipe_id", recipeId)).fetch();

        // Delete existing steps
        existingSteps.forEach((step) => {
          batchOps.push(step.prepareDestroyPermanently());
        });

        // Create new steps
        if (data.steps.length > 0) {
          data.steps.forEach((stepData) => {
            batchOps.push(
              stepsCollection.prepareCreate((step) => {
                step.step = stepData.step;
                step.title = stepData.title;
                step.description = stepData.description;
                step.recipeId = recipeId;
              })
            );
          });
        }
      }

      // Update ingredients if provided
      if (data.ingredients) {
        const ingredientsCollection =
          database.collections.get<RecipeIngredient>("recipe_ingredient");
        const existingIngredients = await ingredientsCollection
          .query(Q.where("recipe_id", recipeId))
          .fetch();

        // Delete existing ingredients
        existingIngredients.forEach((ingredient) => {
          batchOps.push(ingredient.prepareDestroyPermanently());
        });

        // Create new ingredients
        if (data.ingredients.length > 0) {
          data.ingredients.forEach((ingredientData) => {
            batchOps.push(
              ingredientsCollection.prepareCreate((ingredient) => {
                ingredient.recipeId = recipeId;
                ingredient.name = ingredientData.name;
                ingredient.quantity = ingredientData.quantity;
                ingredient.unit = ingredientData.unit;
                ingredient.notes = ingredientData.notes;
              })
            );
          });
        }
      }

      if (batchOps.length > 0) {
        await database.batch(batchOps);
      }

      return recipe;
    });
  }

  // Duplicate a recipe with optional modifications
  async duplicateRecipe(
    recipeId: string,
    modifications?: Partial<CreateRecipeWithDetailsData>
  ): Promise<Recipe> {
    return await database.write(async () => {
      const originalRecipe = await this.collection.find(recipeId);

      // Fetch original steps and ingredients
      const stepsCollection = database.collections.get<RecipeStep>("recipe_step");
      const ingredientsCollection = database.collections.get<RecipeIngredient>("recipe_ingredient");

      const [originalSteps, originalIngredients] = await Promise.all([
        stepsCollection.query(Q.where("recipe_id", recipeId)).fetch(),
        ingredientsCollection.query(Q.where("recipe_id", recipeId)).fetch(),
      ]);

      // Apply modifications to recipe data
      const recipeData: RecipeData = {
        title: modifications?.recipe?.title
          ? modifications.recipe.title
          : `${originalRecipe.title} (Copy)`,
        description: modifications?.recipe?.description ?? originalRecipe.description,
        imageUrl: modifications?.recipe?.imageUrl ?? originalRecipe.imageUrl,
        prepMinutes: modifications?.recipe?.prepMinutes ?? originalRecipe.prepMinutes,
        cookMinutes: modifications?.recipe?.cookMinutes ?? originalRecipe.cookMinutes,
        difficultyStars: modifications?.recipe?.difficultyStars ?? originalRecipe.difficultyStars,
        servings: modifications?.recipe?.servings ?? originalRecipe.servings,
        sourceUrl: modifications?.recipe?.sourceUrl ?? originalRecipe.sourceUrl,
        calories: modifications?.recipe?.calories ?? originalRecipe.calories,
        tags: modifications?.recipe?.tags ?? originalRecipe.tags,
        type: modifications?.recipe?.type,
        isFavorite: false, // Copies are not favorited by default
      };

      // Use provided steps/ingredients or original ones
      const stepsData = modifications?.steps ?? originalSteps;
      const ingredientsData = modifications?.ingredients ?? originalIngredients;

      // Create the duplicate using createRecipeWithDetailsRaw
      const newRecipe = await this.createRecipeWithDetailsRaw({
        recipe: recipeData,
        steps: stepsData.map((step) => ({
          step: step.step,
          title: step.title,
          description: step.description,
          recipeId: "", // Will be set by createRecipeWithDetailsRaw
        })),
        ingredients: ingredientsData.map((ingredient) => ({
          name: ingredient.name,
          quantity: ingredient.quantity,
          unit: ingredient.unit,
          notes: ingredient.notes,
          recipeId: "", // Will be set by createRecipeWithDetailsRaw
        })),
      });

      return newRecipe;
    });
  }

  // Delegate method to get versions for a recipe
  // This method imports RecipeVersionRepository lazily to avoid circular dependencies
  async getVersionsForRecipe(
    recipeId: string,
    options?: SearchOptions
  ): Promise<import("../models/RecipeVersion").default[]> {
    const { RecipeVersionRepository } = await import("./RecipeVersionRepository");
    const versionRepo = new RecipeVersionRepository();
    return await versionRepo.getVersionsForRecipe(recipeId, options);
  }

  // Delegate method to create a version
  async createRecipeVersion(
    data: import("../models/RecipeVersion").RecipeVersionData
  ): Promise<import("../models/RecipeVersion").default> {
    const { RecipeVersionRepository } = await import("./RecipeVersionRepository");
    const versionRepo = new RecipeVersionRepository();
    return await versionRepo.createVersion(data);
  }

  // Delegate method to get the next version number
  async getNextVersionNumber(recipeId: string): Promise<number> {
    const { RecipeVersionRepository } = await import("./RecipeVersionRepository");
    const versionRepo = new RecipeVersionRepository();
    return await versionRepo.getNextVersionNumber(recipeId);
  }
}
