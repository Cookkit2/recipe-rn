import { markScreenReady } from "~/utils/perf-budget-check";
// Resume after an interrupted pantry setup until the first cook or an explicit skip.
import { usePantryCardsByType } from "~/hooks/queries/usePantryCardQueries";
import { DietaryFilter } from "~/hooks/recommendation";
import React, { useEffect, useMemo } from "react";
import { View, ScrollView, StyleSheet, ActivityIndicator } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import { Button } from "~/components/ui/button";
import { H1, H4, P } from "~/components/ui/typography";
import useColors from "~/hooks/useColor";
import RecipeItemCard from "~/components/Pantry/RecipeItemCard";
import { useRecipeRecommendations } from "~/hooks/queries/useRecipeQueries";
import {
  selectCookTonightRecipes,
  type CookTonightRecipe,
} from "~/hooks/recommendation/selectCookTonightRecipes";
import { emitAhaShown, emitAhaRecipeOpened } from "~/lib/analytics/funnel-events";
import { useFirstRunAha } from "~/hooks/useFirstRunAha";
import { useFoldableLayout } from "~/hooks/useFoldableLayout";

export default function AhaScreen() {
  const colors = useColors();
  const router = useRouter();
  const { top, bottom, left, right } = useSafeAreaInsets();
  const { markSeen } = useFirstRunAha();
  const { isDualPane } = useFoldableLayout();

  // Reuse the existing recommendations hook (cached availability + history),
  // then re-select the cook-tonight subset through the pure selector so the
  // selection logic is unit-tested in isolation.
  const pantry = usePantryCardsByType("all");
  const filterStrategy = useMemo(() => new DietaryFilter(), []);
  const { recipes, isLoading } = useRecipeRecommendations({ filterStrategy });
  const count = pantry.data?.length ?? 0;
  const impressed = React.useRef(false);

  const cookTonight: CookTonightRecipe[] = useMemo(() => {
    const completionPercentages = new Map<string, number>();
    for (const r of recipes) {
      completionPercentages.set(r.recipe.id, r.completionPercentage);
    }
    return selectCookTonightRecipes(
      recipes.map((r) => r.recipe),
      { completionPercentages, maxResults: 6 }
    );
  }, [recipes]);

  const topRecipe = cookTonight[0]?.recipe;

  // aha_shown — fire once when the surface actually has something to show.
  // Guarded against empty + loading so the funnel doesn't record an empty
  // climax impression.
  useEffect(() => {
    if (cookTonight.length > 0 && !impressed.current) {
      emitAhaShown(cookTonight.length);
      impressed.current = true;
    }
  }, [cookTonight.length]);

  const startCook = (recipeId: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    markSeen();
    // Same deep-link BottomActionBar uses for the first cook — passes through
    // without a paywall (paywall gates the SECOND cook for cooked users).
    router.push({
      pathname: "/recipes/[recipeId]/steps",
      params: { recipeId },
    });
  };

  const skip = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    markSeen();
    router.replace("/");
  };

  return (
    <View onLayout={() => markScreenReady("firstCook")} className="relative flex-1">
      <LinearGradient colors={[colors.border, colors.muted]} style={[StyleSheet.absoluteFill]} />

      <View
        className="flex flex-1"
        style={{ paddingTop: top, paddingBottom: bottom, paddingLeft: left, paddingRight: right }}
      >
        {isLoading || pantry.isLoading ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator color={colors.foreground} />
          </View>
        ) : cookTonight.length === 0 ? (
          <ScrollView
            contentContainerStyle={{
              flexGrow: 1,
              alignItems: "center",
              justifyContent: "center",
              padding: 24,
              gap: 16,
            }}
          >
            <H1 className="text-center font-urbanist-medium">What’s in your kitchen?</H1>
            <P className="text-center text-muted-foreground">
              {count < 3
                ? `Add a few staples to find tonight’s dinner. ${count} of 3 added.`
                : "No full matches yet. Add more ingredients or explore recipes from Pantry."}
            </P>
            <Button onPress={() => router.push("/ingredient/create")}>
              <P className="text-primary-foreground">Add ingredients</P>
            </Button>
          </ScrollView>
        ) : (
          <ScrollView
            className="flex-1"
            contentContainerClassName="px-6 pb-6"
            showsVerticalScrollIndicator={false}
          >
            <View className="mt-6">
              <H1 className="font-urbanist-medium">You can cook tonight</H1>
              <P className="mt-3 text-foreground/80 font-urbanist-medium">
                {cookTonight.length} {cookTonight.length === 1 ? "recipe" : "recipes"} from what you
                already have. No shopping needed.
              </P>
            </View>

            <View className="mt-6 flex-row flex-wrap">
              {cookTonight.map((item) => (
                <View key={item.recipe.id} className={isDualPane ? "w-1/3" : "w-1/2"}>
                  <RecipeItemCard
                    recipe={item.recipe}
                    completionPercentage={item.completionPercentage}
                    matchCategory={item.matchCategory}
                    onEngage={(id) => emitAhaRecipeOpened(id)}
                  />
                </View>
              ))}
            </View>

            {topRecipe && (
              <Button
                size="lg"
                variant="default"
                onPress={() => startCook(topRecipe.id)}
                className="mt-8 rounded-2xl bg-foreground"
                accessibilityLabel={`Start cooking ${topRecipe.title}`}
                accessibilityHint="Opens the guided cooking screen for this recipe"
              >
                <H4 className="text-background font-urbanist-bold">Cook {topRecipe.title} now</H4>
              </Button>
            )}
          </ScrollView>
        )}

        <View className="px-6" style={{ paddingBottom: 8 }}>
          <Button size="lg" variant="secondary" onPress={skip} className="rounded-2xl">
            <H4 className="text-foreground font-urbanist-bold">Skip for now</H4>
          </Button>
        </View>
      </View>
    </View>
  );
}
