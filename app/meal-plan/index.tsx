import { useHorizontalSafeArea } from "~/hooks/useHorizontalSafeArea";
import React, { useCallback, useState } from "react";
import { View, Modal, ScrollView, Switch, Platform, KeyboardAvoidingView } from "react-native";
import { P } from "~/components/ui/typography";
import { Button } from "~/components/ui/button";
import { ChevronLeftIcon } from "lucide-uniwind";
import { Stack, useFocusEffect, useRouter } from "expo-router";
import { useMealPlanCalendar, type MealDropHandler } from "~/store/MealPlanCalendarContext";
import MonthlyCalendar from "~/components/MealPlanCalendar/MonthlyCalendar";
import type { Recipe } from "~/types/Recipe";
import WeeklyCalendar from "~/components/MealPlanCalendar/WeeklyCalendar";
import MealPlanDragOverlay from "~/components/MealPlanCalendar/MealPlanDragOverlay";
import { MacroTargetPanel } from "~/components/MealPlanCalendar/MacroTargetPanel";
import { useRecipes } from "~/hooks/queries/useRecipeQueries";
import { useAddToMealPlan } from "~/hooks/queries/useMealPlanQueries";
import { useMealPlanEntry } from "~/hooks/queries/useMealPlanEntry";
import { useMealPlanGeneration, DEFAULT_PLAN_SLOTS } from "~/hooks/queries/useMealPlanGeneration";
import { useFeatureFlag } from "~/hooks/queries/useFeatureFlags";
import type { MealSlot } from "~/types/MealPlan";
import type { MacroTarget, NutritionSummary } from "~/types/Nutrition";
import { WeekNavigationHeader, RecipeSelectionSheet, MealPlanHeaderRight } from "./components";
import useColors from "~/hooks/useColor";
import { log } from "~/utils/logger";
import { toast } from "sonner-native";

export default function MealPlanPage() {
  return <MealPlanContent />;
}

export function MealPlanContent({ embedded = false }: { embedded?: boolean }) {
  const horizontalInsets = useHorizontalSafeArea();
  const router = useRouter();
  const colors = useColors();
  const {
    selectedWeek,
    changeSelectedWeek,
    isRecipeSheetOpen,
    updateRecipeSheetOpen,
    cancelMealDrag,
    selectSlot,
    selectedSlot,
    selectedDate,
    selectDate,
    viewMode,
    setViewMode,
  } = useMealPlanCalendar();
  const { data: recipes = [], isLoading: isLoadingRecipes } = useRecipes();
  const addToMealPlan = useAddToMealPlan();
  const { update } = useMealPlanEntry();
  const updateMeal = update.mutateAsync;

  useFocusEffect(useCallback(() => cancelMealDrag, [cancelMealDrag]));
  React.useEffect(() => {
    if (embedded) return () => updateRecipeSheetOpen(false);
  }, [embedded, updateRecipeSheetOpen]);

  // "Plan my week" auto-generation (#727, MVP). Dark-launched behind a feature
  // flag so it can be rolled back without a release. Defaults to disabled while
  // the flag is loading so the button never flickers on.
  const { enabled: aiMealPlanEnabled, isLoading: isFlagLoading } = useFeatureFlag("ai_meal_plan");
  const generateWeekPlan = useMealPlanGeneration();

  // Macro/calorie target for target-driven generation (#746). Held in state and
  // persisted by the panel; fed to the planner so picks bias toward the goal.
  // The panel itself is also dark-launched behind ai_meal_plan.
  const [macroTarget, setMacroTarget] = useState<MacroTarget>({});
  const [projectedMacros, setProjectedMacros] = useState<NutritionSummary | null>(null);
  const PLAN_DAYS = 7;
  const [showPlan, setShowPlan] = useState(false);
  const [servings, setServings] = useState(2);
  const [tailor, setTailor] = useState(false);
  const [progress, setProgress] = useState("");
  const [summary, setSummary] = useState("");
  const openPlanner = () => {
    setProgress("");
    setSummary("");
    setProjectedMacros(null);
    setShowPlan(true);
  };

  const handlePlanMyWeek = useCallback(async () => {
    try {
      // Plan the currently-selected week (normalized to its start-of-day).
      const weekStart = new Date(selectedWeek);
      weekStart.setHours(0, 0, 0, 0);
      setProgress("Matching your pantry…");
      setSummary("");
      const result = await generateWeekPlan.mutateAsync({
        targetServings: servings,
        tailor,
        onProgress: (completed, total) =>
          setProgress(`Adapting meal ${completed + 1} of ${total}…`),
        weekStart,
        days: PLAN_DAYS,
        mealSlots: DEFAULT_PLAN_SLOTS,
        macroTarget,
      });
      setProjectedMacros(result.projectedMacros);
      setProgress("");
      setSummary(
        [
          `Added ${result.meals.length} meals.`,
          result.tailored ? `Adapted ${result.tailored} to your pantry.` : "",
          result.fallback
            ? `Kept ${result.fallback} original recipes when tailoring was unavailable.`
            : "",
        ]
          .filter(Boolean)
          .join(" ")
      );
      log.info(`Plan my week: generated ${result.meals.length} meals`);
    } catch (error) {
      log.error("Plan my week failed:", error);
      const message =
        error instanceof Error ? error.message : "Could not generate a plan. Please try again.";
      setProgress(message);
    }
  }, [generateWeekPlan, selectedWeek, macroTarget, servings, tailor]);

  // Handle meal slot press to open recipe selection
  const handleMealSlotPress = (date: Date, mealSlot: MealSlot) => {
    selectSlot({ date, mealSlot });
    updateRecipeSheetOpen(true);
  };

  const handleSelectRecipe = async (recipe: Recipe) => {
    const target = selectedSlot ?? { date: selectedDate, mealSlot: "dinner" as const };
    try {
      await addToMealPlan.mutateAsync({
        recipeId: recipe.id,
        servings: recipe.servings ?? 2,
        ...target,
      });
      updateRecipeSheetOpen(false);
      toast.success("Recipe added to meal plan");
    } catch {
      toast.error("Couldn't add this recipe. Please try again.");
    }
  };

  const handleMealSlotDrop = useCallback<MealDropHandler>(
    async (date, mealSlot, data) => {
      try {
        await updateMeal({ id: data.mealPlanId, date, mealSlot, servings: data.servings });
        toast.success("Meal moved");
      } catch {
        toast.error("Couldn't move this meal. Please try again.");
      }
    },
    [updateMeal]
  );

  return (
    <View className="flex-1 bg-background" style={horizontalInsets}>
      {!embedded && (
        <Stack.Screen
          options={{
            headerShown: true,
            headerTransparent: false,
            headerLargeTitleEnabled: false,
            headerShadowVisible: false,
            headerStyle: { backgroundColor: colors.background },
            contentStyle: { backgroundColor: colors.background },
            headerTintColor: colors.foreground,
            headerTitle: "Meal Plan",
            headerTitleStyle: { fontFamily: "BowlbyOne-Regular" },
            headerLeft: () => (
              <Button
                variant="ghost"
                size="icon"
                accessibilityLabel="Back"
                onPress={() => router.back()}
              >
                <ChevronLeftIcon className="text-foreground" size={24} />
              </Button>
            ),
          }}
        />
      )}

      {embedded ? (
        <View className="flex-row flex-wrap items-center gap-2 px-4 pb-2">
          {(["week", "month"] as const).map((mode) => (
            <Button
              key={mode}
              variant={viewMode === mode ? "secondary" : "ghost"}
              accessibilityLabel={mode === "week" ? "Week" : "Month"}
              accessibilityState={{ selected: viewMode === mode }}
              onPress={() => setViewMode(mode)}
            >
              <P>{mode === "week" ? "Week" : "Month"}</P>
            </Button>
          ))}
          {aiMealPlanEnabled && !isFlagLoading && (
            <Button
              variant="outline"
              accessibilityLabel="Plan my week"
              disabled={generateWeekPlan.isPending}
              onPress={openPlanner}
            >
              <P>Plan my week</P>
            </Button>
          )}
        </View>
      ) : (
        <MealPlanHeaderRight
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          aiMealPlanEnabled={aiMealPlanEnabled}
          isFlagLoading={isFlagLoading}
          isPendingGeneration={generateWeekPlan.isPending}
          onPlanMyWeek={openPlanner}
        />
      )}
      {viewMode === "month" ? (
        <View className="flex-row items-center justify-between px-5 py-3">
          <Button
            variant="ghost"
            accessibilityLabel="Previous month"
            onPress={() =>
              selectDate(new Date(selectedDate.getFullYear(), selectedDate.getMonth() - 1, 1))
            }
          >
            <P>‹</P>
          </Button>
          <P className="font-urbanist-semibold">
            {selectedDate.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
          </P>
          <Button
            variant="ghost"
            accessibilityLabel="Next month"
            onPress={() =>
              selectDate(new Date(selectedDate.getFullYear(), selectedDate.getMonth() + 1, 1))
            }
          >
            <P>›</P>
          </Button>
        </View>
      ) : (
        <WeekNavigationHeader
          selectedWeek={selectedWeek}
          onPreviousWeek={() => {
            const newDate = new Date(selectedWeek);
            newDate.setDate(newDate.getDate() - 7);
            changeSelectedWeek(newDate);
          }}
          onNextWeek={() => {
            const newDate = new Date(selectedWeek);
            newDate.setDate(newDate.getDate() + 7);
            changeSelectedWeek(newDate);
          }}
        />
      )}
      {!embedded && aiMealPlanEnabled && !isFlagLoading && Platform.OS !== "ios" && (
        <Button variant="secondary" onPress={openPlanner}>
          <P>Plan my week</P>
        </Button>
      )}
      {showPlan && (
        <Modal
          transparent
          animationType="fade"
          onRequestClose={() => {
            if (!generateWeekPlan.isPending) setShowPlan(false);
          }}
        >
          <KeyboardAvoidingView
            className="flex-1 justify-center items-center bg-black/50 px-4 py-12"
            behavior={Platform.OS === "ios" ? "padding" : undefined}
          >
            <View
              className="w-full max-w-md rounded-3xl bg-background overflow-hidden"
              style={{ maxHeight: "100%" }}
            >
              <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ padding: 20, gap: 16 }}
              >
                <P className="font-bowlby-one text-xl">Plan my week</P>
                <P>
                  Fill empty lunches and dinners from {selectedWeek.toLocaleDateString()}. Existing
                  meals stay in place.
                </P>
                <View className="flex-row items-center justify-between">
                  <Button
                    variant="secondary"
                    size="icon-lg"
                    accessibilityLabel="Fewer servings"
                    disabled={servings === 1 || !!summary || generateWeekPlan.isPending}
                    onPress={() => setServings(servings - 1)}
                  >
                    <P maxFontSizeMultiplier={1.6}>−</P>
                  </Button>
                  <P className="flex-1 text-center">
                    {servings} {servings === 1 ? "serving" : "servings"}
                  </P>
                  <Button
                    variant="secondary"
                    size="icon-lg"
                    accessibilityLabel="More servings"
                    disabled={servings >= 20 || !!summary || generateWeekPlan.isPending}
                    onPress={() => setServings(servings + 1)}
                  >
                    <P maxFontSizeMultiplier={1.6}>+</P>
                  </Button>
                </View>
                <View pointerEvents={generateWeekPlan.isPending || summary ? "none" : "auto"}>
                  <MacroTargetPanel
                    onTargetChange={setMacroTarget}
                    planDays={PLAN_DAYS}
                    projectedMacros={projectedMacros}
                  />
                </View>
                {summary ? (
                  <>
                    <P accessibilityLiveRegion="polite">{summary}</P>
                    <P className="text-muted-foreground">
                      Estimates use newly added original recipes with available nutrition data.
                      Check substitutions before cooking.
                    </P>
                  </>
                ) : (
                  <>
                    <View className="flex-row items-center gap-4">
                      <P className="flex-1">Adapt missing ingredients with AI</P>
                      <Switch
                        accessibilityLabel="Adapt missing ingredients with AI"
                        value={tailor}
                        disabled={generateWeekPlan.isPending}
                        onValueChange={setTailor}
                      />
                    </View>
                    {tailor && (
                      <P className="text-muted-foreground">
                        Sends recipes, pantry and preferences to Cookkit AI for up to 14 meals.
                        Keeps originals if offline. Review ingredients before cooking.
                      </P>
                    )}
                    {progress && <P accessibilityLiveRegion="polite">{progress}</P>}
                    <Button disabled={generateWeekPlan.isPending} onPress={handlePlanMyWeek}>
                      <P className="text-primary-foreground">
                        {generateWeekPlan.isPending ? "Planning…" : "Add meals"}
                      </P>
                    </Button>
                  </>
                )}
                <Button
                  variant="ghost"
                  disabled={generateWeekPlan.isPending}
                  onPress={() => setShowPlan(false)}
                >
                  <P>{summary ? "Done" : "Cancel"}</P>
                </Button>
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      )}

      {/* Weekly Calendar */}
      {viewMode === "month" ? (
        <MonthlyCalendar
          onMealSlotPress={handleMealSlotPress}
          onMealSlotDrop={handleMealSlotDrop}
        />
      ) : (
        <WeeklyCalendar onMealSlotPress={handleMealSlotPress} onMealSlotDrop={handleMealSlotDrop} />
      )}

      {/* Recipe Selection Panel (Bottom Sheet) */}
      <RecipeSelectionSheet
        isOpen={isRecipeSheetOpen}
        onClose={() => updateRecipeSheetOpen(false)}
        isLoading={isLoadingRecipes}
        recipes={recipes}
        onSelect={handleSelectRecipe}
        targetLabel={`${(selectedSlot?.date ?? selectedDate).toLocaleDateString()} · ${selectedSlot?.mealSlot ?? "dinner"}`}
      />

      <MealPlanDragOverlay />
    </View>
  );
}
