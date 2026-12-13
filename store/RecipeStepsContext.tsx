import { toast } from "sonner-native";
import { homeMilestone } from "~/lib/analytics/home-metrics";
import React, { createContext, useContext, useCallback, useState, useRef, useMemo } from "react";
import { useRouter } from "expo-router";
import { useAnimatedReaction, useSharedValue, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { CarouselRef } from "react-native-reanimated-carousel";
import type { TextLoopRef } from "~/components/ui/TextLoop";
import type { Recipe } from "~/types/Recipe";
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
import { roundToReasonablePrecision } from "~/utils/unit-converter";
import { checklistIds, cookingDeductions } from "~/utils/cooking-ingredients";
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
  const finishing = useRef(false);
  const pendingServings = useRef<number>(0);

  // Ingredient tick-off state for the active cook session.
  // Persisted to MMKV per-recipe (keyed by baseRecipeId) so it survives step
  // navigation and interrupted cooks. Clear only once the meal is saved.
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

  const ingredientIds = useMemo(() => checklistIds(recipe.ingredients), [recipe.ingredients]);
  const allIngredientsUsed =
    ingredientIds.length > 0 && ingredientIds.every((id) => usedIngredientIds.has(id));

  const animateLoopToIndex = useCallback((index: number) => {
    loopRef.current?.animateToIndex(index);
  }, []);

  const updateEndTime = useCallback(() => {
    setEndTime(Date.now());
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
      // Voice and touch can finish in the same frame, before React updates the button.
      if (finishing.current) return;
      finishing.current = true;
      try {
        await database.recordCooking(baseRecipeId, {
          rating,
          notes: notes || `Cooked ${servings} serving${servings !== 1 ? "s" : ""}`,
          servingsMade: servings,
        });
      } catch {
        finishing.current = false;
        toast.error("Couldn’t save this meal. Please try again.");
        return;
      }
      homeMilestone("cook_completed");
      persistUsedIngredientIds(new Set());
      setUsedIngredientIds(new Set());
      try {
        storage.set(RECIPE_COOKED_KEY, true);
      } catch {
        log.warn("Could not save first cook progress");
      }

      // Use the active recipe, including tailoring, for both stock and consumption logs.
      const deductions = cookingDeductions(
        recipe.ingredients,
        recipe.servings ?? 1,
        servings,
        pantryItems
      );
      const results = await Promise.allSettled(
        deductions.map(async ({ item, quantity }) => {
          if (quantity <= 0) await deletePantryItemMutation.mutateAsync(item.id);
          else await updatePantryItemMutation.mutateAsync({ id: item.id, updates: { quantity } });
        })
      );
      const now = Date.now();
      const today = new Date(now).setHours(0, 0, 0, 0);
      const usedBeforeExpiry = deductions.filter(
        ({ item }, index) =>
          results[index]?.status === "fulfilled" &&
          item.expiry_date &&
          new Date(item.expiry_date).getTime() >= today
      );
      try {
        if (usedBeforeExpiry.length) {
          await database.batch(
            usedBeforeExpiry.map(({ item, quantity }) =>
              database.prepareRecordConsumption(
                item.id,
                roundToReasonablePrecision(item.quantity - quantity),
                {
                  recipeId: baseRecipeId,
                  consumedDate: now,
                  isBeforeExpiry: true,
                }
              )
            )
          );
          const count = Number(storage.get(INGREDIENTS_USED_BEFORE_EXPIRY_KEY)) || 0;
          storage.set(INGREDIENTS_USED_BEFORE_EXPIRY_KEY, String(count + usedBeforeExpiry.length));
        }
        await achievementService.checkAchievements();
      } catch {
        log.warn("Could not update cooking achievements");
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
      if (results.some((result) => result.status === "rejected")) {
        toast.error("Meal saved. Check your pantry, some quantities couldn’t update.");
      } else {
        showCompletionToast();
      }
    },
    [
      baseRecipeId,
      recipe.ingredients,
      recipe.servings,
      persistUsedIngredientIds,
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
