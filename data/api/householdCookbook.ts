import { supabase } from "~/lib/supabase/supabase-client";
import type { Json } from "~/lib/supabase/supabase-types";
import { recipeApi } from "./recipeApi";
import { databaseFacade } from "~/data/db/DatabaseFacade";
import { resolveSharedRecipe } from "~/lib/resolve-shared-recipe";
import { findMatchingSharedRecipe } from "~/lib/find-matching-shared-recipe";
import { getResolvedRecipeShareId, rememberResolvedRecipeShareId } from "~/lib/recipe-share-cache";
import { buildRecipeShareSnapshot, parseRecipeShareSnapshot } from "~/utils/recipe-share-snapshot";
import { isCurrentMember } from "~/data/services/householdScope";

function requireMember(householdId: string, userId: string) {
  if (!isCurrentMember(householdId, userId)) throw new Error("Household membership changed.");
}

function cookbook() {
  if (!supabase) throw new Error("Connect to your household to use its cookbook.");
  return supabase.from("household_recipes");
}

export async function listHouseholdRecipes(householdId: string) {
  const { data, error } = await cookbook()
    .select("id,author_id,title:snapshot->>title")
    .eq("household_id", householdId)
    .order("created_at", { ascending: false });
  if (error) throw new Error("Couldn’t load the household cookbook.");
  return data;
}
export async function publishToHousehold(householdId: string, authorId: string, recipeId: string) {
  requireMember(householdId, authorId);
  const recipe = await recipeApi.getRecipeById(recipeId);
  requireMember(householdId, authorId);
  if (!recipe) throw new Error("This recipe is no longer available.");
  const snapshot = buildRecipeShareSnapshot(recipe);
  const { error } = await cookbook().insert({
    household_id: householdId,
    author_id: authorId,
    source_key: recipeId,
    snapshot: JSON.parse(JSON.stringify(snapshot)) as Json,
  });
  if (error)
    throw new Error(
      error.code === "23505"
        ? "This recipe is already in your cookbook."
        : "Couldn’t share this recipe with your household."
    );
}
export async function removeFromHousehold(householdId: string, userId: string, id: string) {
  requireMember(householdId, userId);
  const { error } = await cookbook()
    .delete()
    .eq("household_id", householdId)
    .eq("id", id)
    .select("id")
    .single();
  if (error) throw new Error("Couldn’t remove this recipe.");
}
export async function saveHouseholdRecipe(householdId: string, userId: string, id: string) {
  requireMember(householdId, userId);
  // Recheck current membership via RLS on every save, even for a previously seen ID.
  const { data, error } = await cookbook()
    .select("snapshot")
    .eq("household_id", householdId)
    .eq("id", id)
    .single();
  if (error || !data) throw new Error("This household recipe is no longer available.");
  requireMember(householdId, userId);
  const snapshot = parseRecipeShareSnapshot(data.snapshot);
  return resolveSharedRecipe(id, {
    getRecipeById: (key) => databaseFacade.getRecipeById(key),
    fetchSnapshot: async () => snapshot,
    findMatchingRecipe: (value) => findMatchingSharedRecipe(value, databaseFacade),
    getResolvedRecipeId: getResolvedRecipeShareId,
    rememberResolvedRecipeId: (token, recipeId) => {
      requireMember(householdId, userId);
      rememberResolvedRecipeShareId(token, recipeId);
    },
    createRecipe: (value) => {
      // The shared resolver serializes imports, so we may have waited for other saves.
      requireMember(householdId, userId);
      return databaseFacade.createRecipe(value);
    },
  });
}
