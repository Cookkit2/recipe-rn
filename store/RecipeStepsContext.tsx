import { toast } from "sonner-native";
import React, { createContext, useContext, useCallback, useState, useRef, useMemo } from "react";
import type { Model } from "@nozbe/watermelondb";
import { useRouter } from "expo-router";
import { useAnimatedReaction, useSharedValue, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { CarouselRef } from "react-native-reanimated-carousel";
import type { TextLoopRef } from "~/components/ui/TextLoop";
import type { Recipe, RecipeIngredient } from "~/types/Recipe";
import type { PantryItem } from "~/types/PantryItem";
import type { StepPageData } from "~/types/Recipe";
import { storage, database } from "~/data";
import {
  RECIPE_COOKED_KEY,
  INGREDIENTS_USED_BEFORE_EXPIRY_KEY,
  USED_INGREDIENTS_PREFIX,
} from "~/constants/storage-keys";
import { achievementService } from "~/data/services/AchievementService";
import {
  usePantryItemsByType,
  useUpdatePantryItem,
  useDeletePantryItem,
} from "~/hooks/queries/usePantryQueries";
import { matchesRecipeIngredient } from "~/utils/recipe-ingredient-match";
import {
  areDimensionsCompatible,
  convertToBaseUnit,
  roundToReasonablePrecision,
} from "~/utils/unit-converter";
import { queryClient } from "./QueryProvider";
import { recipeQueryKeys } from "~/hooks/queries/recipeQueryKeys";
import { cookingHistoryQueryKeys } from "~/hooks/queries/useCookingHistoryQueries";
import { log } from "~/utils/logger";

interface RecipeStepsContextType {
  currentStep: number;
  setCurrentStep: (value: number) => void;
  goToNextStep: (servings: number) => void;
  goToPreviousStep: () => void;
  carouselRef: React.RefObject<CarouselRef | null>;
  stepPages: StepPageData[];
  progress: SharedValue<number>;
  recipe: Recipe;
  duration: number | null;
  loopRef: React.RefObject<TextLoopRef | null>;
  showRatingModal: boolean;
  closeRatingModal: () => void;
  saveRatingAndComplete: (rating: number | undefined, notes: string) => void;
  skipRatingAndComplete: () => void;
  isCompletingRecipe: boolean;
  // Ingredient tick-off for the active cook session
  usedIngredientIds: Set<string>;
  toggleIngredient: (id: string) => void;
  allIngredientsUsed: boolean;
}

const RecipeStepsContext = createContext<RecipeStepsContextType | null>(null);

export function RecipeStepsProvider({
  recipe,
  baseRecipeId,
  stepPages,
  children,
}: {
  recipe: Recipe;
  baseRecipeId: string;
  stepPages: StepPageData[];
  children: React.ReactNode;
}) {
  const loopRef = useRef<TextLoopRef | null>(null);

  const router = useRouter();
  const [currentStep, setCurrentStep] = useState<number>(0);
  const carouselRef = useRef<CarouselRef | null>(null);
  const progress = useSharedValue<number>(0);

  // Get pantry items and mutations for ingredient removal
  const { data: pantryItems = [] } = usePantryItemsByType("all");
  const updatePantryItemMutation = useUpdatePantryItem();
  const deletePantryItemMutation = useDeletePantryItem();

  // Timer state
  const startTime = useRef(Date.now());
  const [endTime, setEndTime] = useState<number | null>(null);
  const duration = endTime ? endTime - startTime.current : null;

  // Rating modal state
  const [showRatingModal, setShowRatingModal] = useState(false);
  const [isCompletingRecipe, setIsCompletingRecipe] = useState(false);
  const pendingServings = useRef<number>(0);

  // Ingredient tick-off state for the active cook session.
  // Persisted to MMKV per-recipe (keyed by baseRecipeId) so it survives step
  // navigation within a single cook; resets on a fresh entry via the recipe's
  // own key namespace. Values are JSON arrays of relatedIngredientId strings.
  const usedIngredientsStorageKey = `${USED_INGREDIENTS_PREFIX}${baseRecipeId}`;
  const [usedIngredientIds, setUsedIngredientIds] = useState<Set<string>>(() => {
    try {
      const stored = storage.get<string[]>(usedIngredientsStorageKey);
      if (Array.isArray(stored)) {
        return new Set(stored);
      }
    } catch {
      // Ignore malformed/missing stored state — start fresh.
    }
    return new Set<string>();
  });

  const persistUsedIngredientIds = useCallback(
    (next: Set<string>) => {
      try {
        storage.set(usedIngredientsStorageKey, Array.from(next));
      } catch {
        // Persistence is best-effort; do not crash the cook if MMKV fails.
      }
    },
    [usedIngredientsStorageKey]
  );

  const toggleIngredient = useCallback(
    (id: string) => {
      setUsedIngredientIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
        persistUsedIngredientIds(next);
        return next;
      });
    },
    [persistUsedIngredientIds]
  );

  // Count ingredient-related step pages to derive the "all ticked" condition.
  // Ingredient ids on the recipe are stable via relatedIngredientId.
  const ingredientIds = useMemo(
    () => recipe.ingredients.map((ing) => ing.relatedIngredientId).filter(Boolean) as string[],
    [recipe.ingredients]
  );
  const allIngredientsUsed =
    ingredientIds.length > 0 && ingredientIds.every((id) => usedIngredientIds.has(id));

  const animateLoopToIndex = useCallback((index: number) => {
    loopRef.current?.animateToIndex(index);
  }, []);

  const updateEndTime = useCallback(() => {
    setEndTime(Date.now());
    storage.set(RECIPE_COOKED_KEY, true);
  }, []);

  const showCompletionToast = useCallback(() => {
    const toastId = toast.success("Meal finished", {
      duration: 6000,
      styles: {
        toast: { paddingVertical: 8 },
        textContainer: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          columnGap: 8,
        },
        buttons: { marginTop: 0 },
      },
      actionButtonStyle: {
        backgroundColor: "transparent",
        borderWidth: 0,
        paddingHorizontal: 4,
        minHeight: 44,
        justifyContent: "center",
      },
      action: {
        label: "Save leftovers",
        onClick: () => {
          toast.dismiss(toastId);
          router.push({
            pathname: "/leftovers",
            params: { add: "1", recipeId: baseRecipeId, recipeName: recipe.title },
          });
        },
      },
    });
  }, [baseRecipeId, recipe.title, router]);

  const handleRecipeCompletion = useCallback(
    async (servings: number, rating?: number, notes?: string) => {
      // Record the cooking in the database
      try {
        await database.recordCooking(baseRecipeId, {
          rating,
          notes: notes || `Cooked ${servings} serving${servings !== 1 ? "s" : ""}`,
          servingsMade: servings,
        });

        // Try to record consumption of ingredients
        try {
          // Get ingredients for this recipe
          const recipe = await database.getRecipeById(baseRecipeId);
          if (recipe) {
            const ingredients = await recipe.ingredients.fetch();
            const ingredientNames = ingredients.map((i) => i.name);

            const now = Date.now();

            // ⚡ Bolt Performance Optimization:
            // Use Promise.all to fetch all matching stocks concurrently instead of a sequential for...of loop.
            // This prevents an N+1 query bottleneck. Database writes are kept in a sequential loop below
            // to avoid lock contention.
            const stockMatches = await Promise.all(
              ingredients.map(async (ingredient) => {
                const matchingStocks = await database.getStockByIngredient(ingredient.name);
                return {
                  ingredient,
                  exactMatch: matchingStocks.length > 0 ? matchingStocks[0] : null,
                };
              })
            );

            const batchOperations: Model[] = [];

            for (const { ingredient, exactMatch } of stockMatches) {
              if (exactMatch && exactMatch.quantity > 0 && exactMatch.expiryDate) {
                // Only track if it hasn't expired yet
                if (now <= exactMatch.expiryDate.getTime()) {
                  batchOperations.push(
                    database.prepareRecordConsumption(
                      exactMatch.id,
                      Math.min(ingredient.quantity, exactMatch.quantity),
                      {
                        recipeId: baseRecipeId,
                        consumedDate: now,
                        isBeforeExpiry: true,
                      }
                    )
                  );
                }
              }
            }

            if (batchOperations.length > 0) {
              await database.batch(batchOperations);
            }
          }
        } catch (error) {
          log.error("Failed to record ingredient consumption:", error);
        }

        // Check for achievements after recording cooking
        // This will trigger achievement checks and unlock any newly achieved milestones
        await achievementService.checkAchievements();
      } catch {
        // Continue even if recording fails
      }

      // Find matching pantry items
      const matches: Array<{
        pantryItem: PantryItem;
        recipeIngredient: RecipeIngredient;
      }> = [];

      recipe.ingredients.forEach((recipeIngredient) => {
        const matchingPantryItem = pantryItems.find((pantryItem) =>
          matchesRecipeIngredient(pantryItem.name, recipeIngredient.name, pantryItem.synonyms || [])
        );
        if (matchingPantryItem) {
          matches.push({ pantryItem: matchingPantryItem, recipeIngredient });
        }
      });

      // If no matches found, just navigate away
      if (matches.length === 0) {
        router.dismissTo("/");
        showCompletionToast();
        return;
      }

      // Automatically deduct ingredients without showing alerts
      try {
        let ingredientsUsedBeforeExpiryCount = 0;

        const updatePromises = matches.map(async ({ pantryItem, recipeIngredient }) => {
          let reductionInPantryUnits: number;

          // Check if ingredient is used before expiry
          if (pantryItem.expiry_date) {
            const expiryDate = new Date(pantryItem.expiry_date);
            const now = new Date();
            // Reset times to compare just the dates
            expiryDate.setHours(0, 0, 0, 0);
            now.setHours(0, 0, 0, 0);

            if (expiryDate >= now) {
              ingredientsUsedBeforeExpiryCount++;
            }
          }

          // Check if dimensions are compatible (both weight, both volume, etc.)
          if (areDimensionsCompatible(pantryItem.unit, recipeIngredient.unit)) {
            // Convert both to base units for accurate comparison
            const recipeInBase = convertToBaseUnit(
              recipeIngredient.quantity,
              recipeIngredient.unit
            );
            const pantryInBase = convertToBaseUnit(pantryItem.quantity, pantryItem.unit);

            if (pantryInBase > 0) {
              // Calculate reduction as a proportion of pantry quantity
              // E.g., if recipe needs 50ml and pantry has 1L (1000ml), reduce by 50/1000 * 1 = 0.05L
              reductionInPantryUnits = (recipeInBase / pantryInBase) * pantryItem.quantity;
            } else {
              reductionInPantryUnits = 0;
            }
          } else {
            // Incompatible dimensions or unknown units
            // If both units normalize to the same string, assume they're compatible
            const normalizedPantryUnit = pantryItem.unit.toLowerCase().trim();
            const normalizedRecipeUnit = recipeIngredient.unit.toLowerCase().trim();

            if (normalizedPantryUnit === normalizedRecipeUnit) {
              // Same unit (case-insensitive), deduct recipe quantity
              reductionInPantryUnits = recipeIngredient.quantity;
            } else {
              // Different unknown units, fall back to deducting 1 unit
              reductionInPantryUnits = 1;
            }
          }

          // Multiply by servings to get total reduction amount
          const totalReductionAmount = reductionInPantryUnits * servings;
          const newQuantity = roundToReasonablePrecision(
            Math.max(0, pantryItem.quantity - totalReductionAmount)
          );

          if (newQuantity <= 0) {
            return deletePantryItemMutation.mutateAsync(pantryItem.id);
          } else {
            return updatePantryItemMutation.mutateAsync({
              id: pantryItem.id,
              updates: { quantity: newQuantity },
            });
          }
        });

        await Promise.all(updatePromises);

        // Update the achievements tracker if any unexpired ingredients were used
        if (ingredientsUsedBeforeExpiryCount > 0) {
          const currentCount = Number(storage.get(INGREDIENTS_USED_BEFORE_EXPIRY_KEY)) || 0;
          storage.set(
            INGREDIENTS_USED_BEFORE_EXPIRY_KEY,
            (currentCount + ingredientsUsedBeforeExpiryCount).toString()
          );

          // Trigger achievement check again to pick up the new metric
          await achievementService.checkAchievements();
        }
      } catch {
        // Silent error handling - errors are handled gracefully
      }

      void import("~/lib/notifications/kitchen-reminders")
        .then(({ syncKitchenReminders }) => syncKitchenReminders())
        .catch(() => log.warn("Reminder refresh unavailable"));
      queryClient.invalidateQueries({
        queryKey: recipeQueryKeys.recommendations(),
      });
      queryClient.invalidateQueries({
        queryKey: cookingHistoryQueryKeys.all,
      });
      queryClient.invalidateQueries({
        queryKey: cookingHistoryQueryKeys.recipeCookCount(baseRecipeId),
      });

      // Navigate away after processing
      router.dismissTo("/");
      showCompletionToast();
    },
    [
      baseRecipeId,
      recipe.ingredients,
      pantryItems,
      router,
      showCompletionToast,
      updatePantryItemMutation,
      deletePantryItemMutation,
    ]
  );

  const saveRatingAndComplete = useCallback(
    async (rating: number | undefined, notes: string) => {
      setIsCompletingRecipe(true);
      try {
        await handleRecipeCompletion(pendingServings.current, rating, notes);
      } finally {
        setIsCompletingRecipe(false);
        setShowRatingModal(false);
      }
    },
    [handleRecipeCompletion]
  );

  const closeRatingModal = useCallback(() => {
    setShowRatingModal(false);
  }, []);

  const skipRatingAndComplete = useCallback(async () => {
    setIsCompletingRecipe(true);
    try {
      await handleRecipeCompletion(pendingServings.current);
    } finally {
      setIsCompletingRecipe(false);
      setShowRatingModal(false);
    }
  }, [handleRecipeCompletion]);

  useAnimatedReaction(
    () => progress.value,
    (progressValue) => {
      if (progressValue >= stepPages.length - 1) {
        scheduleOnRN(updateEndTime);
        scheduleOnRN(animateLoopToIndex, 1);
      } else {
        scheduleOnRN(animateLoopToIndex, 0);
      }
    },
    []
  );

  const goToNextStep = useCallback(
    (servings: number) => {
      log.info("\n═══════════════════════════════════════════════════════════");
      log.info("[RecipeStepsContext] goToNextStep called");
      log.info("[RecipeStepsContext] Current step:", currentStep);
      log.info("[RecipeStepsContext] Total steps:", stepPages.length);
      log.info("[RecipeStepsContext] Servings:", servings);

      if (isCompletingRecipe) {
        log.info("[RecipeStepsContext] Completion already in progress");
        log.info("═══════════════════════════════════════════════════════════\n");
        return;
      }

      if (currentStep < stepPages.length - 1) {
        const nextIndex = currentStep + 1;
        log.info("[RecipeStepsContext] ✅ Moving to next step");
        log.info("[RecipeStepsContext] Next index:", nextIndex);
        log.info("[RecipeStepsContext] About to call setCurrentStep to", nextIndex);
        setCurrentStep(nextIndex);
        log.info("[RecipeStepsContext] setCurrentStep called");

        log.info("[RecipeStepsContext] Carousel ref exists?", !!carouselRef.current);
        log.info("[RecipeStepsContext] About to call carousel.scrollTo");
        carouselRef.current?.scrollTo({ index: nextIndex, animated: true });
        log.info("[RecipeStepsContext] carousel.scrollTo called");
      } else {
        log.info("[RecipeStepsContext] ✅ At end, completing recipe");
        pendingServings.current = servings;
        void skipRatingAndComplete();
      }
      log.info("═══════════════════════════════════════════════════════════\n");
    },
    [currentStep, stepPages.length, isCompletingRecipe, skipRatingAndComplete]
  );

  const goToPreviousStep = useCallback(() => {
    log.info("\n═══════════════════════════════════════════════════════════");
    log.info("[RecipeStepsContext] goToPreviousStep called");
    log.info("[RecipeStepsContext] Current step:", currentStep);

    if (currentStep > 0) {
      const prevIndex = currentStep - 1;
      log.info("[RecipeStepsContext] ✅ Moving to previous step");
      log.info("[RecipeStepsContext] Previous index:", prevIndex);
      setCurrentStep(prevIndex);
      log.info("[RecipeStepsContext] About to call carousel.scrollTo");
      carouselRef.current?.scrollTo({ index: prevIndex, animated: true });
      log.info("[RecipeStepsContext] carousel.scrollTo called");
      log.info("[RecipeStepsContext] About to animate loop to index 0");
      loopRef.current?.animateToIndex(0);
      log.info("[RecipeStepsContext] Loop animated");
    } else {
      log.info("[RecipeStepsContext] ⚠️ Already at first step, can't go back");
    }
    log.info("═══════════════════════════════════════════════════════════\n");
  }, [currentStep]);

  // Cleanup on unmount to prevent memory leaks
  React.useEffect(() => {
    return () => {
      // Reset SharedValue to prevent memory leaks
      progress.value = 0;

      // Clear refs to prevent memory leaks
      startTime.current = 0;
      pendingServings.current = 0;

      // Clear carousel ref
      if (carouselRef.current) {
        carouselRef.current = null;
      }

      // Clear loop ref
      if (loopRef.current) {
        loopRef.current = null;
      }

      log.info("[RecipeStepsContext] Cleaned up resources");
    };
  }, [progress]);

  return (
    <RecipeStepsContext.Provider
      value={{
        currentStep,
        setCurrentStep,
        goToNextStep,
        goToPreviousStep,
        carouselRef,
        stepPages,
        progress,
        recipe,
        duration,
        loopRef,
        showRatingModal,
        closeRatingModal,
        saveRatingAndComplete,
        skipRatingAndComplete,
        isCompletingRecipe,
        usedIngredientIds,
        toggleIngredient,
        allIngredientsUsed,
      }}
    >
      {children}
    </RecipeStepsContext.Provider>
  );
}

export const useRecipeSteps = () => {
  const context = useContext(RecipeStepsContext);
  if (!context) {
    throw new Error("useRecipeSteps must be used within a RecipeStepsProvider");
  }
  return context;
};
