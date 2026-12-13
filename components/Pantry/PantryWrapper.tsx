import { Platform, Pressable, View, useWindowDimensions } from "react-native";
import { useHeaderHeight } from "expo-router/react-navigation";
import { TEST_IDS } from "~/constants/test-ids";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { P } from "~/components/ui/typography";
import RecipeButton from "~/components/Pantry/RecipeButton";
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { CURVES } from "~/constants/curves";
import useDeviceCornerRadius from "~/hooks/useDeviceCornerRadius";
import { SNAP_THRESHOLD } from "~/constants/pantry";
import { usePantryStore } from "~/store/PantryContext";
import IngredientLists from "~/components/Pantry/IngredientLists";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { setStatusBarStyle } from "expo-status-bar";
import type { usePantryPullSearch } from "~/hooks/usePantryPullSearch";
import { SearchEntrance } from "~/components/Search/SearchEntrance";
import { SearchPreview } from "~/components/Search/SearchPreview";
import { scheduleAfterInitialRender } from "~/lib/schedule-after-render";
import { useFoldableLayout } from "~/hooks/useFoldableLayout";
import { FoldableGeometryContext } from "~/hooks/FoldableGeometryContext";
import FoldableLayoutView from "~/components/Shared/FoldableLayoutView";
import {
  clearLayoutRect,
  resolvePaneArrangement,
  safeContentRect,
} from "~/hooks/foldable-geometry";

const loadRecipeCategories = () => import("./RecipeCategoryButtonGroup");
const loadRecipeLists = () => import("./RecipeLists");
const loadSearchContent = () =>
  import("~/components/Search/SearchContent").then(({ SearchContent }) => ({
    default: SearchContent,
  }));
const RecipeCategoryButtonGroup = lazy(loadRecipeCategories);
const RecipeLists = lazy(loadRecipeLists);
const SearchContent = lazy(loadSearchContent);
const Planner = lazy(() =>
  import("~/app/meal-plan").then(({ MealPlanContent }) => ({ default: MealPlanContent }))
);
const homeTabs = ["Pantry", "Discover", "Plan"] as const;
export type HomeTab = (typeof homeTabs)[number];
type PantryProps = {
  pullSearch: ReturnType<typeof usePantryPullSearch>;
  tab?: HomeTab;
  onSelectTab?: (tab: HomeTab) => void;
  showTonight?: boolean;
};

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

const SPRING_CONFIG = {
  damping: 30,
  mass: 1,
  stiffness: 500,
};

export default function PantryWrapper(props: PantryProps) {
  return (
    <FoldableLayoutView testID={TEST_IDS.home.screen} className="flex-1 bg-background">
      <PantryContent {...props} />
    </FoldableLayoutView>
  );
}

function PantryContent({ pullSearch, tab, onSelectTab, showTonight }: PantryProps) {
  const borderRadius = useDeviceCornerRadius();
  const { height: windowHeight } = useWindowDimensions();
  const layout = useFoldableLayout();
  const { geometry } = layout;
  const { top, left, right, bottom } = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  // A short landscape window can fit two panes only before the toolbar is
  // reserved. Give the lists, cards and filter chips the same usable bounds.
  const contentGeometry = useMemo(() => {
    if (!layout.isDualPane) return geometry;
    const insets = geometry?.insets ?? { top, left, right, bottom };
    return {
      width: layout.width,
      height: layout.height,
      insets: { ...insets, top: Math.max(insets.top, headerHeight + 12) },
      regions: geometry?.regions ?? [],
    };
  }, [layout, geometry, headerHeight, top, left, right, bottom]);
  const panes = contentGeometry && resolvePaneArrangement(contentGeometry);
  const isDualPane = panes !== null;
  const safeBounds = geometry ? safeContentRect(geometry) : null;
  const singleBounds =
    geometry && safeBounds && !isDualPane
      ? clearLayoutRect(
          safeBounds,
          geometry.regions.filter((region) => region.isActive)
        )
      : null;
  const constrainedSinglePane =
    singleBounds &&
    safeBounds &&
    (singleBounds.width !== safeBounds.width || singleBounds.height !== safeBounds.height)
      ? singleBounds
      : null;
  const screenHeight = constrainedSinglePane?.height ?? windowHeight;
  const activeTab = isDualPane || constrainedSinglePane ? undefined : tab;
  const hidePantry = activeTab !== undefined && activeTab !== "Pantry";
  const searching = pullSearch.phase !== "closed";
  // iOS adjusts the list under the transparent native header automatically.
  // Android only reports the status bar in the safe area.
  const contentTop = constrainedSinglePane
    ? 0
    : Platform.OS === "android"
      ? Math.max(top, headerHeight)
      : top;
  const contentLeft = constrainedSinglePane ? 0 : left;
  const contentRight = constrainedSinglePane ? 0 : right;

  const {
    isRecipeOpen,
    updateRecipeOpen,
    translateY,
    context,
    isGestureActive,
    collapsedHeight,
    expandedHeight,
  } = usePantryStore();

  const [recipesMounted, setRecipesMounted] = useState(isRecipeOpen || isDualPane);
  const [pantryReady, setPantryReady] = useState(false);
  const markPantryReady = useCallback(() => setPantryReady(true), []);
  useEffect(() => {
    if (!pantryReady) return;
    let cancelled = false;
    let cancel = () => {};
    const loaders = [loadSearchContent, loadRecipeCategories, loadRecipeLists];
    const warm = (index: number) => {
      cancel = scheduleAfterInitialRender(() => {
        // Evaluate one feature per idle opportunity; never start its queries here.
        void loaders[index]!()
          .then(() => {
            if (!cancelled && index + 1 < loaders.length) warm(index + 1);
          })
          .catch(() => {
            // Opening the feature can retry a failed optional preload.
          });
      });
    };
    warm(0);
    return () => {
      cancelled = true;
      cancel();
    };
  }, [pantryReady]);
  useEffect(() => {
    if (isRecipeOpen || isDualPane) setRecipesMounted(true);
    if (isDualPane) {
      translateY.value = 0;
    }
  }, [isRecipeOpen, isDualPane, translateY]);

  // The Babel plugin tracks the closure; dependency arrays warn on native.
  const entranceOffset = useDerivedValue(() => withSpring(isRecipeOpen ? 1 : 0, SPRING_CONFIG));

  useEffect(() => {
    setStatusBarStyle("auto", true);
  }, []);

  // Pan gesture handler - memoized to avoid recreation on every render
  const panGesture = Gesture.Pan()
    .activeOffsetY([-10, 10])
    .onStart(() => {
      isGestureActive.value = true;
      context.value = { y: translateY.value };
    })
    .onUpdate((event) => {
      // Only allow dragging up (negative values)
      const newTranslateY = context.value.y + event.translationY;
      translateY.value = Math.min(0, Math.max(-expandedHeight + collapsedHeight, newTranslateY));
    })
    .onEnd((event) => {
      isGestureActive.value = false;
      const velocity = event.velocityY;
      const currentPosition = translateY.value;

      // Determine snap target based on velocity and position
      let snapTarget = 0;

      if (velocity < -500) {
        // Fast upward swipe - expand
        snapTarget = -expandedHeight + collapsedHeight;
      } else if (velocity > 500) {
        // Fast downward swipe - collapse
        snapTarget = 0;
      } else {
        // Slow drag - snap to nearest
        if (Math.abs(currentPosition) > SNAP_THRESHOLD) {
          snapTarget = -expandedHeight + collapsedHeight;
        } else {
          snapTarget = 0;
        }
      }

      translateY.value = withSpring(snapTarget, {
        mass: 1,
        damping: 15,
        stiffness: 300,
      });

      // Update selection state based on position
      const isExpanded = snapTarget < 0;
      scheduleOnRN(updateRecipeOpen, isExpanded);
    });

  // Update container style to work with pan gesture
  const containerStyle = useAnimatedStyle(() => {
    if (isDualPane) {
      return {
        borderBottomLeftRadius: 0,
        borderBottomRightRadius: 0,
        borderTopRightRadius: 0,
        borderTopLeftRadius: 0,
        marginHorizontal: 0,
        marginTop: 0,
        marginBottom: 0,
        paddingTop: 0,
        paddingLeft: 0,
        paddingRight: 0,
      };
    }
    return {
      borderBottomLeftRadius: withTiming(
        isRecipeOpen ? borderRadius - 8 : 0,
        CURVES["expressive.default.spatial"]
      ),
      borderBottomRightRadius: withTiming(
        isRecipeOpen ? borderRadius - 8 : 0,
        CURVES["expressive.default.spatial"]
      ),
      borderTopRightRadius: isRecipeOpen ? borderRadius - 8 : 0,
      borderTopLeftRadius: isRecipeOpen ? borderRadius - 8 : 0,
      marginHorizontal: withTiming(isRecipeOpen ? 8 : 0, CURVES["expressive.default.spatial"]),
      marginTop: withSpring(isRecipeOpen ? 8 : 0, SPRING_CONFIG),
      // Keep spacing in sync with the sheet height, but avoid re-starting a spring on every frame
      marginBottom: isRecipeOpen ? collapsedHeight - translateY.value : 0,
      paddingTop: withSpring(isRecipeOpen ? contentTop - 8 : contentTop, SPRING_CONFIG),
      paddingLeft: contentLeft,
      paddingRight: contentRight,
    };
  });

  const closeRecipe = useCallback(() => {
    if (!isDualPane && isRecipeOpen) {
      updateRecipeOpen(false);
      translateY.value = withSpring(0, SPRING_CONFIG);
    }
  }, [isDualPane, isRecipeOpen, updateRecipeOpen, translateY]);

  const recipeGroupStyle = useAnimatedStyle(() => {
    const visibleHeight = collapsedHeight - 8 - translateY.value;
    return {
      opacity: entranceOffset.value,
      top: Math.max(0, screenHeight - entranceOffset.value * visibleHeight),
      // Bound the list to the visible drawer instead of extending it offscreen.
      bottom: 0,
    };
  });

  const content = (
    <View collapsable={false} className="flex-1 bg-background">
      <Animated.View
        testID="pantry-home-content"
        accessibilityElementsHidden={searching}
        importantForAccessibility={searching ? "no-hide-descendants" : "auto"}
        className={
          isDualPane
            ? "relative flex-1 flex-row bg-background rounded-xl"
            : "relative flex-1 bg-black rounded-xl"
        }
        style={[
          pullSearch.homeStyle,
          constrainedSinglePane && {
            position: "absolute",
            left: constrainedSinglePane.x,
            top: constrainedSinglePane.y,
            width: constrainedSinglePane.width,
            height: constrainedSinglePane.height,
          },
        ]}
      >
        <AnimatedPressable
          testID="pantry-ingredient-panel"
          accessible={false}
          accessibilityElementsHidden={hidePantry}
          importantForAccessibility={hidePantry ? "no-hide-descendants" : "auto"}
          className="relative flex-1 min-w-0 bg-background overflow-hidden"
          style={[
            containerStyle,
            hidePantry && { display: "none" },
            isDualPane &&
              panes && {
                position: "absolute",
                left: panes.primary.x,
                top: panes.primary.y,
                width: panes.primary.width,
                height: panes.primary.height,
              },
          ]}
          onPress={closeRecipe}
        >
          <IngredientLists
            pullSearch={pullSearch}
            onReady={markPantryReady}
            showTonight={showTonight}
            tabbed={!!activeTab}
          />
        </AnimatedPressable>

        {isDualPane && panes ? (
          <View
            key="recipe-sheet-dual"
            testID={TEST_IDS.home.recipeSheet}
            className="overflow-hidden bg-card rounded-[28px]"
            style={{
              position: "absolute",
              left: panes.secondary.x,
              top: panes.secondary.y,
              width: panes.secondary.width,
              height: panes.secondary.height,
            }}
          >
            <View className="px-5 pt-5 pb-2">
              <P className="text-foreground font-urbanist-semibold text-lg">Cook next</P>
            </View>
            {recipesMounted && (
              <Suspense fallback={null}>
                <RecipeCategoryButtonGroup />
              </Suspense>
            )}
            {recipesMounted && (
              <Suspense fallback={<View className="flex-1" />}>
                <RecipeLists active={true} presentation="featured" />
              </Suspense>
            )}
          </View>
        ) : activeTab ? (
          <>
            {hidePantry && (
              <View
                className="flex-1 bg-background"
                style={{ paddingTop: Math.max(top, headerHeight) + 8 }}
              >
                <Suspense fallback={<View className="flex-1" />}>
                  {activeTab === "Plan" ? (
                    <Planner embedded />
                  ) : (
                    <View className="flex-1" style={{ marginLeft: left, marginRight: right }}>
                      <RecipeCategoryButtonGroup standalone />
                      <RecipeLists active presentation="discover" />
                    </View>
                  )}
                </Suspense>
              </View>
            )}
            <View
              accessibilityRole="tablist"
              className="flex-row bg-background border-t border-border gap-1 pt-2"
              style={{
                paddingLeft: left + 12,
                paddingRight: right + 12,
                paddingBottom: Math.max(8, bottom),
              }}
            >
              {homeTabs.map((label) => (
                <Pressable
                  key={label}
                  accessibilityRole="tab"
                  accessibilityLabel={label}
                  accessibilityState={{ selected: label === activeTab }}
                  onPress={() => onSelectTab?.(label)}
                  className={
                    label === activeTab
                      ? "flex-1 min-h-12 justify-center rounded-full bg-foreground py-2"
                      : "flex-1 min-h-12 justify-center rounded-full py-2"
                  }
                >
                  <P
                    maxFontSizeMultiplier={1.4}
                    className={
                      label === activeTab
                        ? "text-background text-center font-urbanist-semibold"
                        : "text-foreground text-center font-urbanist-medium"
                    }
                  >
                    {label}
                  </P>
                </Pressable>
              ))}
            </View>
          </>
        ) : (
          <>
            <RecipeButton hidden={pullSearch.phase !== "closed"} />

            <Animated.View
              key="recipe-sheet-single"
              testID={TEST_IDS.home.recipeSheet}
              className="absolute left-0 right-0 overflow-hidden"
              pointerEvents={isRecipeOpen ? "auto" : "none"}
              accessibilityElementsHidden={!isRecipeOpen}
              importantForAccessibility={isRecipeOpen ? "auto" : "no-hide-descendants"}
              style={[recipeGroupStyle]}
            >
              <GestureDetector gesture={panGesture}>
                <View testID="recipe-sheet-drag-handle">
                  <View className="bg-muted/80 h-1 w-16 rounded-full self-center mb-2" />
                  {recipesMounted && (
                    <Suspense fallback={null}>
                      <RecipeCategoryButtonGroup />
                    </Suspense>
                  )}
                </View>
              </GestureDetector>
              {recipesMounted && (
                <Suspense fallback={<View className="flex-1" />}>
                  <RecipeLists active={isRecipeOpen} />
                </Suspense>
              )}
            </Animated.View>
          </>
        )}
      </Animated.View>
      <SearchEntrance
        offset={pullSearch.searchOffset}
        progress={pullSearch.progress}
        interactive={pullSearch.focusEnabled}
      >
        {pullSearch.phase !== "closed" ? (
          <Suspense fallback={<SearchPreview />}>
            <SearchContent
              onDismiss={pullSearch.dismiss}
              focusEnabled={pullSearch.focusEnabled}
              transparent
            />
          </Suspense>
        ) : (
          <SearchPreview />
        )}
      </SearchEntrance>
    </View>
  );

  return (
    <FoldableGeometryContext.Provider value={contentGeometry}>
      {content}
    </FoldableGeometryContext.Provider>
  );
}
