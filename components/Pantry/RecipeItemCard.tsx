import React from "react";
import { StyleSheet, View } from "react-native";
import ScrollAwarePressable from "~/components/Shared/ScrollAwarePressable";
import { Image } from "expo-image";
import { H4, P, Small } from "~/components/ui/typography";
import * as Haptics from "expo-haptics";
import { Link, useRouter } from "expo-router";
import type { Recipe } from "~/types/Recipe";
import type { RecipeMatchCategory } from "~/types/RecipeMatching";
import { RECIPE_MATCH_CATEGORY_LABELS } from "~/types/RecipeMatching";
import useDebounce from "~/hooks/useDebounce";
import Animated from "react-native-reanimated";
import useButtonAnimation from "~/hooks/animation/useButtonAnimations";
import { BookOpenIcon, CheckCircleIcon, HeartIcon } from "lucide-uniwind";
import { useToggleFavorite } from "~/hooks/queries/useFavorites";
import { cn } from "~/lib/utils";
import { useFoldableLayout } from "~/hooks/useFoldableLayout";
import { LinearGradient } from "expo-linear-gradient";

interface RecipeItemCardProps {
  recipe: Recipe;
  completionPercentage?: number;
  matchCategory?: RecipeMatchCategory;
  titleClassName?: string;
  /** Optional engagement callback fired on card press (e.g. for nudge analytics). */
  onEngage?: (recipeId: string) => void;
  presentation?: "standard" | "featured" | "compact";
  featuredImageHeight?: number;
}

function RecipeItemCard({
  recipe,
  completionPercentage,
  matchCategory,
  titleClassName,
  onEngage,
  presentation = "standard",
  featuredImageHeight,
}: RecipeItemCardProps) {
  const { animatedStyle, roundedStyle, onPressIn, onPressOut } = useButtonAnimation(true, 24);
  const toggleFavorite = useToggleFavorite();
  const { isDualPane } = useFoldableLayout();

  const canMake = completionPercentage === 100;
  const hasIngredients = completionPercentage !== undefined && completionPercentage > 0;

  // Determine category color
  const getCategoryColor = () => {
    switch (matchCategory) {
      case "can_make_now":
        return isDualPane ? "text-green-600 dark:text-green-400" : "text-green-400";
      case "missing_1_2":
        return isDualPane ? "text-amber-600 dark:text-amber-400" : "text-amber-400";
      case "missing_3_plus":
        return isDualPane ? "text-red-600 dark:text-red-400" : "text-red-400";
      default:
        return "text-muted-foreground";
    }
  };

  const categoryLabel = matchCategory ? RECIPE_MATCH_CATEGORY_LABELS[matchCategory] : undefined;

  if (presentation !== "standard") {
    const featured = presentation === "featured";
    return (
      <Animated.View
        className="p-3"
        style={animatedStyle}
        testID={featured ? "featured-recipe" : "recipe-suggestion"}
      >
        <Link href={`/recipes/${recipe.id}`} asChild>
          <ScrollAwarePressable
            accessibilityRole="button"
            accessibilityLabel={recipe.title}
            accessibilityHint={`View recipe for ${recipe.title}`}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              onEngage?.(recipe.id.toString());
            }}
            onPressIn={onPressIn}
            onPressOut={onPressOut}
          >
            <View
              className={cn("overflow-hidden bg-muted", featured ? "rounded-3xl" : "rounded-2xl")}
              style={
                featured
                  ? featuredImageHeight !== undefined
                    ? { height: featuredImageHeight, width: "100%" }
                    : { aspectRatio: 1.6 }
                  : { height: 92, width: "100%" }
              }
            >
              {recipe.imageUrl ? (
                <Link.AppleZoom>
                  <Image
                    source={{ uri: recipe.imageUrl }}
                    style={styles.image}
                    contentFit="cover"
                    transition={{ duration: 150, effect: "cross-dissolve" }}
                    recyclingKey={recipe.id}
                    collapsable={false}
                    accessibilityLabel={`Image of ${recipe.title}`}
                  />
                </Link.AppleZoom>
              ) : (
                <View className="flex-1 items-center justify-center">
                  <BookOpenIcon size={32} className="text-muted-foreground" />
                </View>
              )}
              {featured && (
                <LinearGradient
                  pointerEvents="none"
                  colors={["transparent", "rgba(0,0,0,0.85)"]}
                  locations={[0.25, 1]}
                  style={StyleSheet.absoluteFill}
                />
              )}
              {featured && (
                <View className="absolute bottom-0 left-0 right-0 p-4" pointerEvents="none">
                  <H4 className="font-urbanist-semibold text-white text-xl" numberOfLines={3}>
                    {recipe.title}
                  </H4>
                  <P className="font-urbanist-medium text-white/80 text-sm mt-1">
                    {(recipe.cookMinutes ?? 0) + (recipe.prepMinutes ?? 0)} min
                    {canMake ? " · Ready to cook" : ""}
                  </P>
                </View>
              )}
            </View>
            {!featured && (
              <View className="pt-2">
                <H4 className="font-urbanist-medium text-foreground text-base" numberOfLines={3}>
                  {recipe.title}
                </H4>
                <P className="text-muted-foreground text-sm mt-1">
                  {(recipe.cookMinutes ?? 0) + (recipe.prepMinutes ?? 0)} min
                </P>
              </View>
            )}
          </ScrollAwarePressable>
        </Link>
      </Animated.View>
    );
  }

  return (
    <Animated.View key={recipe.id} className="p-3 flex-1" style={[animatedStyle]}>
      <Link href={`/recipes/${recipe.id}`} asChild>
        <ScrollAwarePressable
          accessibilityRole="button"
          accessibilityLabel={recipe.title}
          accessibilityHint={`View recipe for ${recipe.title}`}
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onEngage?.(recipe.id.toString());
          }}
          onPressIn={onPressIn}
          onPressOut={onPressOut}
        >
          <Animated.View
            className="w-full relative flex items-center justify-center border-continuous aspect-square overflow-hidden"
            style={[roundedStyle]}
          >
            {recipe.imageUrl ? (
              <Link.AppleZoom>
                <Image
                  source={{ uri: recipe.imageUrl }}
                  style={styles.image}
                  contentFit="cover"
                  recyclingKey={recipe.id}
                  collapsable={false}
                  accessibilityLabel={recipe.title ? `Image of ${recipe.title}` : "Recipe image"}
                />
              </Link.AppleZoom>
            ) : (
              <View className="w-full h-full bg-muted items-center justify-center">
                <BookOpenIcon size={32} className="text-muted-foreground" />
              </View>
            )}
            {/* Completion badge */}
            {canMake && (
              <View className="absolute top-2 right-2 bg-green-500/90 rounded-full p-1.5">
                <CheckCircleIcon size={16} className="text-white" strokeWidth={2.5} />
              </View>
            )}

            {/* Favorite button */}
            {/* <Pressable
              className="absolute top-2 left-2 p-2 rounded-full bg-black/40"
              onPress={(e) => {
                e.stopPropagation();
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                toggleFavorite.mutate(recipe.id);
              }}
            >
              <HeartIcon
                size={18}
                className={recipe.isFavorite ? "text-red-500" : "text-white"}
                fill={recipe.isFavorite ? "currentColor" : "none"}
                strokeWidth={2.5}
              />
            </Pressable> */}

            {/* Completion percentage bar */}
            {/* {hasIngredients && !canMake && (
              <View className="absolute bottom-0 left-0 right-0 h-1.5 bg-black/30">
                <View
                  className="h-full bg-amber-400/90"
                  style={{ width: `${completionPercentage}%` }}
                />
              </View>
            )} */}
          </Animated.View>
          <View className="mt-2">
            <H4
              className={cn(
                isDualPane ? "text-foreground/90" : "text-white/90 opacity-80",
                "mb-[0.5] font-urbanist-regular",
                titleClassName
              )}
            >
              {recipe.title}
            </H4>
            {categoryLabel && (
              <Small className={`${getCategoryColor()} font-urbanist-semibold mb-1`}>
                {categoryLabel}
              </Small>
            )}
            <View className="flex-row items-center">
              <P className="text-muted-foreground font-urbanist-medium">
                {(recipe.cookMinutes ?? 0) + (recipe.prepMinutes ?? 0)} min
              </P>
              <View className="flex-1" />
              {/* {hasIngredients && (
                <P
                  className={`font-urbanist-semibold ${canMake ? "text-green-400" : "text-amber-400/80"}`}
                >
                  {completionPercentage}%
                </P>
              )} */}
            </View>
          </View>
        </ScrollAwarePressable>
      </Link>
    </Animated.View>
  );
}

// Catalog rows retain their identity until their content changes.
export default React.memo(RecipeItemCard);

const styles = StyleSheet.create({
  image: {
    width: "100%",
    height: "100%",
  },
});
