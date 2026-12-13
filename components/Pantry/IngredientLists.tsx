import { markScreenReady } from "~/utils/perf-budget-check";
import React, { useEffect } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePantryStore } from "~/store/PantryContext";
import IngredientItemCard from "./IngredientItemCard";
import { View, ActivityIndicator, useWindowDimensions } from "react-native";
import { H4, P } from "~/components/ui/typography";
import { usePantryCardsByType } from "~/hooks/queries/usePantryCardQueries";
import Animated, { LinearTransition, useAnimatedStyle, withTiming } from "react-native-reanimated";
import { CURVES } from "~/constants/curves";
import IngredientCategoryButtonGroup from "./IngredientCategoryButtonGroup";
import { lazy, Suspense } from "react";
import { TEST_IDS } from "~/constants/test-ids";
import { GestureDetector } from "react-native-gesture-handler";
import type { usePantryPullSearch } from "~/hooks/usePantryPullSearch";
import { useFoldableLayout } from "~/hooks/useFoldableLayout";

const TonightExperiment = lazy(() => import("./TonightExperiment"));

export default function IngredientLists({
  pullSearch,
  onReady,
  showTonight,
  tabbed,
}: {
  pullSearch: ReturnType<typeof usePantryPullSearch>;
  onReady?: () => void;
  showTonight?: boolean;
  tabbed?: boolean;
}) {
  const { bottom } = useSafeAreaInsets();
  const { fontScale, height } = useWindowDimensions();
  const { isDualPane, gridColumns, dualPaneGridColumns } = useFoldableLayout();
  const numColumns = isDualPane ? dualPaneGridColumns : gridColumns;
  const { selectedItemType, ingredientScrollRef, isRecipeOpen } = usePantryStore();
  const { gesture, onScroll } = pullSearch;
  const { data, isLoading, isFetched, error } = usePantryCardsByType(selectedItemType);
  useEffect(() => {
    if (isFetched) {
      onReady?.();
      markScreenReady("pantry");
    }
  }, [isFetched, onReady]);
  const items = data ?? [];
  // End padding alone still lets tall empty-state text scroll under Let's Cook.
  const reserveAction = !isDualPane && !tabbed && !isRecipeOpen && !items.length;
  const shortViewport = height < 550 && reserveAction;
  const ingredientListStyle = useAnimatedStyle(() => ({
    paddingHorizontal: withTiming(
      !isDualPane && isRecipeOpen ? 4 : 12,
      CURVES["expressive.default.spatial"]
    ),
  }));

  const emptyState = () => {
    if (isLoading) {
      return (
        <View className="py-16 items-center justify-center">
          <ActivityIndicator size="small" />
          <P className="text-muted-foreground text-center font-urbanist-regular text-sm mt-1">
            Loading pantry items...
          </P>
        </View>
      );
    }

    if (error) {
      return (
        <View className="py-16 items-center justify-center">
          <P className="text-muted-foreground text-center font-urbanist-regular text-sm">
            {error.message}
          </P>
        </View>
      );
    }

    return (
      <View
        className="items-center justify-center"
        style={{ paddingVertical: shortViewport ? 8 : fontScale > 1.4 ? 16 : 64 }}
      >
        <H4
          maxFontSizeMultiplier={shortViewport ? 2 : undefined}
          className="text-muted-foreground text-center font-urbanist-semibold"
        >
          Your {selectedItemType === "all" ? "pantry" : selectedItemType} is empty
        </H4>
        <P
          maxFontSizeMultiplier={shortViewport ? 2 : undefined}
          className="text-muted-foreground text-center font-urbanist-regular text-sm mt-1"
        >
          Buy and add some groceries to your{" "}
          {selectedItemType === "all" ? "pantry" : selectedItemType}
        </P>
      </View>
    );
  };

  return (
    <GestureDetector gesture={gesture}>
      <Animated.FlatList
        key={`pantry-grid-${numColumns}`}
        testID={TEST_IDS.home.pantryList}
        contentInsetAdjustmentBehavior={isDualPane ? "never" : "automatic"}
        ref={ingredientScrollRef}
        keyExtractor={(item) => item.id.toString()}
        numColumns={numColumns}
        contentContainerStyle={{
          paddingBottom: reserveAction ? 0 : isDualPane || tabbed ? 24 : 100 + bottom,
          flexGrow: items.length === 0 ? 1 : undefined,
        }}
        showsVerticalScrollIndicator={false}
        data={items}
        style={[ingredientListStyle, reserveAction && { marginBottom: 100 + bottom }]}
        onScroll={onScroll}
        alwaysBounceVertical
        ListHeaderComponent={
          <View className="bg-background pt-2">
            <IngredientCategoryButtonGroup />
            {showTonight &&
              !isDualPane &&
              !isRecipeOpen &&
              isFetched &&
              selectedItemType === "all" &&
              items.length > 0 && (
                <Suspense fallback={null}>
                  <TonightExperiment />
                </Suspense>
              )}
          </View>
        }
        renderItem={({ item, index }) => (
          <IngredientItemCard key={item.id} item={item} index={index} numColumns={numColumns} />
        )}
        ListEmptyComponent={emptyState}
        scrollEventThrottle={16}
        itemLayoutAnimation={LinearTransition.springify()
          .damping(20)
          .mass(1)
          .stiffness(300)
          .overshootClamping(0)}
      />
    </GestureDetector>
  );
}
