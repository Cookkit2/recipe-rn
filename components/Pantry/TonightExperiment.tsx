import { useMemo } from "react";
import { View } from "react-native";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useFeatureFlag } from "~/hooks/queries/useFeatureFlags";
import { useExperiment } from "~/lib/experiments/useExperiment";
import { useRecipeRecommendations } from "~/hooks/queries/useRecipeQueries";
import { DietaryFilter } from "~/hooks/recommendation";
import { emitFunnelEvent } from "~/lib/analytics/funnel-events";
import { P } from "~/components/ui/typography";
import ScrollAwarePressable from "~/components/Shared/ScrollAwarePressable";

export default function TonightExperiment() {
  const { enabled } = useFeatureFlag("home_cook_tonight");
  return enabled ? <TonightCard /> : null;
}

function TonightCard() {
  const router = useRouter();
  const filterStrategy = useMemo(() => new DietaryFilter(), []);
  const { recipes } = useRecipeRecommendations({ filterStrategy });
  const recipe = recipes.find((r) => r.completionPercentage >= 100)?.recipe;
  const { variant } = useExperiment("home_731", ["control", "tonight"], {
    trackExposure: !!recipe,
  });
  if (!recipe || variant !== "tonight") return null;
  return (
    <ScrollAwarePressable
      accessibilityRole="button"
      accessibilityLabel={`Cook tonight, ${recipe.title}`}
      className="mx-3 my-2 flex-row items-center rounded-3xl bg-foreground overflow-hidden"
      onPress={() => {
        emitFunnelEvent("home_recipe_opened", { detail: { variant } });
        router.push({ pathname: "/recipes/[recipeId]", params: { recipeId: recipe.id } });
      }}
    >
      <Image
        source={recipe.imageUrl}
        accessible={false}
        style={{ width: 100, height: 100 }}
        contentFit="cover"
      />
      <View className="flex-1 px-4 py-3">
        <P className="text-background font-urbanist-medium">Cook tonight</P>
        <P className="text-background font-urbanist-bold text-lg">{recipe.title}</P>
      </View>
    </ScrollAwarePressable>
  );
}
