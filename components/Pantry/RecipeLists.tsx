import RecipeItemCard from "./RecipeItemCard";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, ActivityIndicator, type LayoutChangeEvent } from "react-native";
import { useRecipeStore } from "~/store/RecipeContext";
import { H4, P } from "~/components/ui/typography";
import { CURVES } from "~/constants/curves";
import {
  CompositeFilterStrategy,
  CategoryFilter,
  CompositeRankingStrategy,
  ReadinessStrategy,
  createHistoryAwareRankingStrategy,
  DietaryFilter,
} from "~/hooks/recommendation";
import RecyclingList, { type VisibleRange } from "~/components/Shared/RecyclingList";
import Animated, { useSharedValue, useAnimatedStyle, withTiming } from "react-native-reanimated";
import {
  useRecipeRecommendations,
  type RecipeWithCompletion,
} from "~/hooks/queries/useRecipeQueries";
import { useImagePreloader } from "~/hooks/useImagePreloader";
import ExpiringRecipesSection from "./ExpiringRecipesSection";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFoldableLayout } from "~/hooks/useFoldableLayout";

const PRELOAD_WINDOW_SIZE = 6;
const SCROLL_PREFETCH_THROTTLE_MS = 200;
const INITIAL_RECIPE_LIMIT = 30;
const LOAD_MORE_THRESHOLD = 10; // Load more when 10 items from bottom

export default function RecipeLists({
  active = true,
  presentation = "grid",
}: {
  active?: boolean;
  presentation?: "grid" | "featured" | "discover";
}) {
  const { bottom } = useSafeAreaInsets();
  const { isDualPane, gridColumns, dualPaneGridColumns } = useFoldableLayout();
  const featured = presentation === "featured";
  const standalone = presentation !== "grid";
  const [featuredViewport, setFeaturedViewport] = useState({ width: 0, height: 0 });
  const measureFeaturedViewport = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setFeaturedViewport((previous) =>
      previous.width === width && previous.height === height ? previous : { width, height }
    );
  }, []);
  // On a tabletop fold the list is wide but short. Keep its featured title
  // visible instead of sizing the image from width alone.
  const featuredImageHeight =
    featuredViewport.width > 0 && featuredViewport.height > 0
      ? Math.min((featuredViewport.width - 48) / 1.6, Math.max(100, featuredViewport.height * 0.5))
      : undefined;
  const numColumns = standalone ? 2 : isDualPane ? dualPaneGridColumns : gridColumns;
  const { selectedRecipeTags } = useRecipeStore();
  const scrollY = useSharedValue(0);
  const { prefetch } = useImagePreloader({ priority: "low", delay: 50, enabled: active });
  const lastPrefetchStartRef = useRef(-1);
  const pendingWindow = useRef<string[]>([]);
  const throttleRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // State for progressive loading
  const [displayLimit, setDisplayLimit] = useState(INITIAL_RECIPE_LIMIT);
  const displayLimitRef = useRef(INITIAL_RECIPE_LIMIT);

  const handleScroll = useCallback(
    (scrolled: boolean) => {
      scrollY.value = scrolled ? 11 : 0;
    },
    [scrollY]
  );

  // Build filter strategy based on selected categories
  // Build filter strategy based on selected categories and dietary preferences
  const dietaryFilter = useMemo(
    () =>
      new DietaryFilter({
        checkDietaryPreferences: true,
        checkAllergens: true,
        checkTagsForAllergens: true,
      }),
    []
  );

  const filterStrategy = useMemo(() => {
    const composite = new CompositeFilterStrategy().addFilter(dietaryFilter);

    if (selectedRecipeTags.length > 0) {
      composite.addFilter(new CategoryFilter({ categories: selectedRecipeTags }));
    }

    return composite;
  }, [selectedRecipeTags, dietaryFilter]);

  // Build ranking strategy
  const rankingStrategy = useMemo(() => {
    return new CompositeRankingStrategy()
      .addStrategy(createHistoryAwareRankingStrategy(), 1)
      .addStrategy(new ReadinessStrategy({ multiplier: 1 }), 1);
  }, []);

  // Fetch recipes with filtering and ranking (fetch more than we display initially)
  const { recipes, isLoading, error } = useRecipeRecommendations({
    enabled: active,
    maxRecommendations: 200, // Fetch up to 200 recipes total
    categories: selectedRecipeTags.length > 0 ? selectedRecipeTags : undefined,
    filterStrategy,
    rankingStrategy,
  });

  // Display only a subset of recipes for performance
  const displayedRecipes = useMemo(() => {
    return recipes.slice(0, displayLimit);
  }, [recipes, displayLimit]);

  // Load more function
  const loadMore = useCallback(() => {
    const next = Math.min(displayLimitRef.current + INITIAL_RECIPE_LIMIT, recipes.length);
    if (next <= displayLimitRef.current) return;
    displayLimitRef.current = next;
    setDisplayLimit(next);
  }, [recipes.length]);

  // Reset display limit when filters change
  useEffect(() => {
    displayLimitRef.current = INITIAL_RECIPE_LIMIT;
    setDisplayLimit(INITIAL_RECIPE_LIMIT);
  }, [selectedRecipeTags]);

  // Create display text for selected categories
  const selectedCategoriesText = useMemo(() => {
    if (selectedRecipeTags.length === 0) return "";

    const categoryLabels = {
      meal: "Meals",
      drink: "Drinks",
      dessert: "Desserts",
    };

    return selectedRecipeTags
      .map((tag) => categoryLabels[tag as keyof typeof categoryLabels] || tag)
      .join(", ");
  }, [selectedRecipeTags]);

  // Keep the viewport fixed while the scroll indicator fades in. Changing its
  // height or the list's border width here causes layout changes during a drag.
  const separatorStyle = useAnimatedStyle(() => ({
    opacity: withTiming(scrollY.value > 10 ? 1 : 0, CURVES["expressive.fast.effects"]),
  }));

  const listData: RecipeWithCompletion[] = isLoading || error ? [] : displayedRecipes;
  const featuredRecipe = featured ? listData[0] : undefined;
  const gridData = useMemo(
    () => (featuredRecipe ? listData.slice(1) : listData),
    [featuredRecipe, listData]
  );
  const hasMoreToLoad = displayLimit < recipes.length;

  // Preload first screen of recipe images when list data is available
  useEffect(() => {
    if (!active || isLoading || error || recipes.length === 0) return;
    const urls = recipes
      .slice(0, PRELOAD_WINDOW_SIZE)
      .map((item) => item.recipe.imageUrl)
      .filter(Boolean);
    if (urls.length > 0) prefetch(urls);
  }, [active, recipes, isLoading, error, prefetch]);

  useEffect(() => {
    lastPrefetchStartRef.current = -1;
    return () => {
      pendingWindow.current = [];
      if (throttleRef.current != null) {
        clearTimeout(throttleRef.current);
        throttleRef.current = null;
      }
    };
  }, [recipes, featured, active, prefetch]);

  // Preload images for visible + next window on scroll (throttled)
  const scheduleScrollPrefetch = useCallback(
    (startIndex: number, data: RecipeWithCompletion[]) => {
      if (data.length === 0 || startIndex < 0 || startIndex >= data.length) return;
      if (startIndex === lastPrefetchStartRef.current) return;
      lastPrefetchStartRef.current = startIndex;
      pendingWindow.current = data
        .slice(startIndex, startIndex + PRELOAD_WINDOW_SIZE)
        .map((item) => item.recipe.imageUrl)
        .filter(Boolean);
      if (throttleRef.current != null) return;
      throttleRef.current = setTimeout(() => {
        throttleRef.current = null;
        const urls = pendingWindow.current;
        pendingWindow.current = [];
        if (urls.length > 0) prefetch(urls);
      }, SCROLL_PREFETCH_THROTTLE_MS);
    },
    [prefetch]
  );

  const handleVisibleRange = useCallback(
    ({ first, last }: VisibleRange) => {
      scheduleScrollPrefetch(first, gridData);
      if (last >= gridData.length - LOAD_MORE_THRESHOLD && hasMoreToLoad) {
        loadMore();
      }
    },
    [gridData, scheduleScrollPrefetch, hasMoreToLoad, loadMore]
  );

  const emptyState = () => {
    if (isLoading) {
      return (
        <View className="py-16 items-center justify-center">
          <ActivityIndicator size="small" />
          <P className="mt-2 text-muted-foreground">
            {selectedRecipeTags.length > 0
              ? `Loading ${selectedCategoriesText.toLowerCase()}...`
              : "Loading recipes..."}
          </P>
        </View>
      );
    }

    if (error) {
      return (
        <View className="py-16 items-center justify-center">
          <P className="text-destructive text-center">{error.message}</P>
        </View>
      );
    }

    return (
      <View className="py-16 items-center justify-center">
        <H4 className="text-muted-foreground font-urbanist-semibold text-center">
          {selectedRecipeTags.length > 0
            ? `No ${selectedCategoriesText.toLowerCase()} available`
            : "No recipes available"}
        </H4>
        <P className="text-muted-foreground font-urbanist-regular text-center text-sm mt-1">
          {selectedRecipeTags.length > 0
            ? `Try adding more ingredients for ${selectedCategoriesText.toLowerCase()} or select different categories`
            : "Try adding more ingredients to your pantry or adjust your dietary preferences"}
        </P>
      </View>
    );
  };

  // Memoized render item to prevent re-creation on each render
  const renderRecipeItem = useCallback(
    ({ item }: { item: RecipeWithCompletion }) => (
      <RecipeItemCard
        recipe={item.recipe}
        completionPercentage={item.completionPercentage}
        matchCategory={item.matchCategory}
        presentation={standalone ? "compact" : "standard"}
      />
    ),
    [standalone]
  );

  const ITEM_HEIGHT = 270;

  // Footer component for loading more indicator
  const ListFooter = useCallback(() => {
    // Don't show footer if we're still loading initial data
    if (isLoading) return null;

    // Show all recipes loaded message if we have recipes but no more to load
    if (!hasMoreToLoad && recipes.length > 0) {
      return (
        <View className="py-6 items-center justify-center">
          <P className="text-muted-foreground text-sm">
            You've seen all {recipes.length} recipe{recipes.length !== 1 ? "s" : ""}
          </P>
        </View>
      );
    }

    return null;
  }, [isLoading, hasMoreToLoad, recipes.length]);

  return (
    <>
      <Animated.View
        testID="recipe-scroll-separator"
        className={
          isDualPane
            ? "bg-border/50 w-full h-px rounded-full self-center z-2"
            : "bg-border/50 w-full h-px rounded-full self-center mt-4 z-2"
        }
        style={separatorStyle}
      />
      <View
        testID="recipe-list-frame"
        className="flex-1"
        onLayout={featured ? measureFeaturedViewport : undefined}
      >
        <RecyclingList
          testID="recipes"
          keyExtractor={(item) => item.recipe.id.toString()}
          numColumns={numColumns}
          contentPadding={{
            left: 12,
            right: 12,
            top: isDualPane ? 0 : 8,
            bottom: standalone ? 16 : bottom + 16,
          }}
          data={gridData}
          renderItem={renderRecipeItem}
          header={
            featured ? (
              <>
                {featuredRecipe && (
                  <RecipeItemCard
                    recipe={featuredRecipe.recipe}
                    completionPercentage={featuredRecipe.completionPercentage}
                    matchCategory={featuredRecipe.matchCategory}
                    presentation="featured"
                    featuredImageHeight={featuredImageHeight}
                  />
                )}
                <ExpiringRecipesSection active={active} />
              </>
            ) : (
              <ExpiringRecipesSection active={active} />
            )
          }
          empty={featuredRecipe ? null : emptyState()}
          footer={<ListFooter />}
          estimatedItemSize={ITEM_HEIGHT}
          onScrolledChange={handleScroll}
          onVisibleRangeChange={handleVisibleRange}
        />
      </View>
    </>
  );
}
