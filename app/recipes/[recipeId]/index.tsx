import { useAuthState } from "~/auth";
import { homeMilestone } from "~/lib/analytics/home-metrics";
import { Modal as PhotoModal, Pressable as PhotoDismiss } from "react-native";
import { Image as ReviewPhoto } from "expo-image";
import { useRecipeLoadingGlow } from "~/components/Recipe/Loading/RecipeLoadingGlowProvider";
import { Link, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import type { NativeStackNavigationOptions } from "expo-router/native-stack";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from "react";
import { PortalHost } from "@rn-primitives/portal";
import { BlurTargetView } from "expo-blur";
import { View, StyleSheet, ScrollView, Alert, RefreshControl, Platform } from "react-native";
import Animated, {
  Extrapolation,
  FadeIn,
  interpolate,
  useAnimatedStyle,
  useAnimatedRef,
  useScrollOffset,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { H1, H4, P } from "~/components/ui/typography";
import { ShoppingCartIcon } from "lucide-uniwind";
import { Separator } from "~/components/ui/separator";
import TopBar from "~/components/Recipe/Details/TopBar";
import RecipeHeaderActions from "~/components/Recipe/Details/RecipeHeaderActions";
import RecipeServing from "~/components/Recipe/Details/RecipeServing";
import RecipeMeta from "~/components/Recipe/Details/RecipeMeta";
import IngredientList from "~/components/Recipe/Details/IngredientList";
import IngredientVisualPreview from "~/components/Recipe/Details/IngredientVisualPreview";
import MissingIngredients from "~/components/Recipe/Details/MissingIngredients";

import BottomActionBar from "~/components/Recipe/Details/BottomActionBar";
import { Image } from "expo-image";
import { useRecipe } from "~/hooks/queries/useRecipeQueries";
import { useShareRecipe } from "~/hooks/useShareRecipe";
import { usePantryItemsByType } from "~/hooks/queries/usePantryQueries";
import {
  useAddToMealPlan,
  useIsRecipeInPlan,
  useRemoveFromMealPlan,
} from "~/hooks/queries/useMealPlanQueries";
import { useRecipeDetailStore } from "~/store/RecipeDetailContext";
import { setStatusBarStyle } from "expo-status-bar";
import { recipeApi } from "~/data/api/recipeApi";
import type { Recipe } from "~/types/Recipe";
import { RecipeStep } from "~/components/RecipeStep";
import { useUniwind } from "uniwind";
import { Button } from "~/components/ui/button";
import { useIngredientMatcher } from "~/hooks/useIngredientMatcher";
import useRecipeScaling from "~/hooks/useRecipeScaling";
import { buildIngredientPreviewData } from "~/utils/ingredient-preview";
import { titleCase } from "~/utils/text-formatter";
import RatingSummary from "~/components/Recipe/Details/RatingSummary";
import ReviewsList from "~/components/Recipe/Details/ReviewsList";
import WriteReviewModal from "~/components/Recipe/Details/WriteReviewModal";
import TipsList from "~/components/Recipe/Details/TipsList";
import WriteTipModal from "~/components/Recipe/Details/WriteTipModal";
import { useRecipeReviewsAndTips } from "~/hooks/useRecipeReviewsAndTips";
import RecipeDetailsSkeleton from "~/components/Recipe/Details/RecipeDetailsSkeleton";
import { cleanRecipeDescription } from "~/utils/recipe-description";
import { useFoldableLayout } from "~/hooks/useFoldableLayout";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import FoldableLayoutView from "~/components/Shared/FoldableLayoutView";
import { resolvePaneArrangement } from "~/hooks/foldable-geometry";
import ExpandedRecipeLayout from "~/components/Recipe/Details/ExpandedRecipeLayout";

const AnimatedH1 = Animated.createAnimatedComponent(H1);
const AnimatedImage = Animated.createAnimatedComponent(Image);
const RecipeContentView = Platform.OS === "android" ? BlurTargetView : View;

export default function RecipeDetails() {
  return (
    <FoldableLayoutView testID="recipe-detail-screen" className="flex-1 bg-background">
      <RecipeDetailsScreen />
    </FoldableLayoutView>
  );
}

function RecipeDetailsScreen() {
  const { recipeId } = useLocalSearchParams<{ recipeId: string }>();
  const { data: recipe, isLoading, error, refetch, isRefetching } = useRecipe(recipeId);
  useEffect(() => {
    if (recipe && !isLoading && !error) homeMilestone("recipe_viewed");
  }, [recipe, isLoading, error]);

  const handleRefresh = useCallback(() => {
    void refetch();
  }, [refetch]);

  if (isLoading) {
    return <RecipeDetailsSkeleton />;
  }

  if (error) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <P className="text-destructive text-center mb-4">{error.message}</P>
        <Button onPress={handleRefresh}>
          <P className="text-primary-foreground font-urbanist-semibold">Retry</P>
        </Button>
      </View>
    );
  }

  if (!recipe) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <H1 className="text-center">Recipe not found</H1>
        <P className="mt-2 mb-4 text-muted-foreground text-center">
          The recipe you're looking for doesn't exist.
        </P>
        <Button onPress={handleRefresh}>
          <P className="text-primary-foreground font-urbanist-semibold">Retry</P>
        </Button>
      </View>
    );
  }

  return (
    <RecipeDetailsContent
      recipe={recipe}
      recipeId={recipeId}
      isRefetching={isRefetching}
      onRefresh={handleRefresh}
    />
  );
}

function RecipeDetailsContent({
  recipe,
  recipeId,
  isRefetching,
  onRefresh,
}: {
  recipe: Recipe;
  recipeId: string;
  isRefetching: boolean;
  onRefresh: () => void;
}) {
  const { theme } = useUniwind();
  const isDark = theme === "dark";
  const missingIngredientPalette = isDark
    ? ["#9CA3AF", "#D1D5DB", "#A1A1AA", "#E5E7EB", "#CBD5E1", "#94A3B8"]
    : ["#4B5563", "#6B7280", "#9CA3AF", "#374151", "#525966", "#78818F"];

  const insets = useSafeAreaInsets();
  const { left, right } = insets;
  const layout = useFoldableLayout();
  const { heroMaxHeight, geometry } = layout;
  const panes = resolvePaneArrangement(
    geometry ?? { width: layout.width, height: layout.height, insets, regions: [] }
  );
  const isDualPane = layout.isDualPane && panes !== null;
  const heroHeight = heroMaxHeight;
  const ingredientPortalHost = `recipe-ingredients-${recipeId}`;
  const ingredientBlurTarget = useRef<ComponentRef<typeof View> | null>(null);
  const [ingredientGalleryOpen, setIngredientGalleryOpen] = useState(false);
  const navigation = useNavigation("/");
  const router = useRouter();
  const removeFromMealPlan = useRemoveFromMealPlan();
  const { data: filteredPantryItems = [] } = usePantryItemsByType("all");
  const { servings, updateServings } = useRecipeDetailStore();
  const [tailoredRecipe, setTailoredRecipe] = useState<Recipe | null>(null);
  const [mode, setMode] = useState<"original" | "tailored">("original");
  const [isTailoring, setIsTailoring] = useState(false);
  useRecipeLoadingGlow(isTailoring);
  const { data: isInPlan, isLoading: isCheckingPlan } = useIsRecipeInPlan(recipeId);
  const addToMealPlan = useAddToMealPlan();

  const { user: reviewer } = useAuthState();
  const [reviewPhoto, setReviewPhoto] = useState<string | null>(null);
  // ─── Reviews & Ratings ──────────────────────────────────────────
  const {
    reviewsEnabled,
    reviewSort,
    setReviewSort,
    reviewModalVisible,
    setReviewModalVisible,
    editingReview,
    tipModalVisible,
    setTipModalVisible,
    editingTip,
    reviewSummary,
    hasMoreReviews,
    isFetchingMoreReviews,
    userReview,
    tips,
    allReviews,
    fetchMoreReviews,
    handleOpenWriteReview,
    handleEditReview,
    handleDeleteReview,
    handleSubmitReview,
    handleToggleReviewHelpful,
    handleAddTip,
    handleEditTip,
    handleDeleteTip,
    handleSubmitTip,
    handleToggleTipHelpful,
    isSubmittingReview,
    isSubmittingTip,
  } = useRecipeReviewsAndTips(recipe.isCatalogRecipe ? recipeId : "");

  // Use optimized ingredient matching hook
  const { findMatch, countMatchingPantryItems, getMissingIngredients } = useIngredientMatcher({
    pantryItems: filteredPantryItems,
  });

  const scrollRef = useAnimatedRef<ScrollView>();
  const scrollOffset = useScrollOffset(scrollRef);

  // We manually calculate the parallax style here instead of using strict useHeaderAnimatedStyle
  // because we are moving the image OUTSIDE the ScrollView to prevent scroll-jitter/shaking.
  // The logic is derived from: y_out = y_in - scrollOffset
  const parallaxHeaderStyle = useAnimatedStyle(() => {
    return {
      transform: [
        {
          translateY: interpolate(
            scrollOffset.value,
            [-heroHeight, 0, heroHeight],
            [heroHeight * 0.5, 0, -heroHeight * 0.25],
            Extrapolation.CLAMP
          ),
        },
        {
          scale: interpolate(
            scrollOffset.value,
            [-heroHeight, 0, heroHeight],
            [2, 1, 1],
            Extrapolation.CLAMP
          ),
        },
      ],
    };
  });

  const activeRecipe = useMemo(() => {
    if (!recipe) return null;
    return mode === "tailored" && tailoredRecipe ? tailoredRecipe : recipe;
  }, [mode, tailoredRecipe, recipe]);

  const { scaledIngredients, isScaled } = useRecipeScaling(activeRecipe, servings);

  const totalMinutes = useMemo(() => {
    return (activeRecipe?.prepMinutes ?? 0) + (activeRecipe?.cookMinutes ?? 0);
  }, [activeRecipe]);

  // Separate matched and missing ingredients for visual display
  // Use scaled ingredients to display the correct quantities
  const ingredientPreviewData = useMemo(() => {
    if (!scaledIngredients.length) {
      return { matched: [], missing: [] };
    }

    return buildIngredientPreviewData(scaledIngredients, findMatch);
  }, [scaledIngredients, findMatch]);

  const canTailor = useMemo(() => {
    if (!recipe?.ingredients?.length) return false;
    if (!filteredPantryItems.length) return false;
    const matchingCount = countMatchingPantryItems(recipe.ingredients);
    const completionPercentage = (matchingCount / recipe.ingredients.length) * 100;
    return completionPercentage >= 50;
  }, [recipe?.ingredients, countMatchingPantryItems]);

  const opacityStyle = useAnimatedStyle(() => {
    const opacity = interpolate(
      scrollOffset.value,
      [0, heroHeight * 0.3, heroHeight * 0.7],
      [0, 0, 1],
      Extrapolation.CLAMP
    );

    return { opacity };
  });

  const memoizedMissingIngredients = useMemo(() => {
    const ingredients = activeRecipe?.ingredients ?? [];
    return getMissingIngredients(ingredients)
      .map(({ name }) => titleCase(name))
      .join(", ");
  }, [activeRecipe?.ingredients, getMissingIngredients]);

  const contentOpacity = useSharedValue(1);
  const contentScale = useSharedValue(1);

  const contentAnimatedStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
    transform: [{ scale: contentScale.value }],
  }));

  const animateContentSwap = useCallback(() => {
    contentOpacity.value = 0;
    contentScale.value = 0.98;
    contentOpacity.value = withTiming(1, { duration: 220 });
    contentScale.value = withTiming(1, { duration: 220 });
  }, [contentOpacity, contentScale]);

  const handleTailorRecipe = useCallback(async () => {
    if (!recipe || isTailoring) return;

    if (!filteredPantryItems.length || !canTailor) {
      Alert.alert(
        "Not enough ingredients",
        "You need at least 50% matching ingredients to tailor this recipe."
      );
      return;
    }

    setIsTailoring(true);
    try {
      const tailored = await recipeApi.generateTailoredRecipe(recipe, filteredPantryItems);
      setTailoredRecipe(tailored);
      setMode("tailored");
      animateContentSwap();
    } catch {
      Alert.alert(
        "Tailoring failed",
        "We couldn't tailor this recipe right now. Please try again."
      );
    } finally {
      setIsTailoring(false);
    }
  }, [recipe, filteredPantryItems, isTailoring, animateContentSwap, canTailor]);

  const handleToggleMode = useCallback(() => {
    if (!tailoredRecipe) return;
    setMode((prev) => (prev === "tailored" ? "original" : "tailored"));
    animateContentSwap();
  }, [tailoredRecipe, animateContentSwap]);

  const handleAddMissingToGrocery = useCallback(() => {
    if (!recipe) return;

    addToMealPlan.mutate(
      { recipeId, servings },
      {
        onSuccess: () => {
          Alert.alert(
            "Added to grocery list",
            "Missing ingredients have been added to your grocery list."
          );
        },
        onError: () => {
          Alert.alert("Error", "Failed to add ingredients to grocery list. Please try again.");
        },
      }
    );
  }, [recipe, recipeId, servings, addToMealPlan]);

  const { plannedServings } = useLocalSearchParams<{ plannedServings?: string }>();
  useEffect(() => {
    if (!recipe) return;
    const portions = Number(plannedServings);
    updateServings(
      Number.isSafeInteger(portions) && portions > 0 && portions <= 1000
        ? portions
        : (recipe.servings ?? 1)
    );
    setTailoredRecipe(null);
    setMode("original");
  }, [recipe?.id, recipe?.servings, plannedServings, updateServings]);

  useEffect(() => {
    setStatusBarStyle(isDualPane ? "auto" : "light", true);

    return () => setStatusBarStyle("auto", true);
  }, [isDualPane]);

  const readyByLabel = useMemo(() => {
    if (!activeRecipe) return { label: "Ready by —", time: "" };
    const total = (activeRecipe.prepMinutes ?? 0) + (activeRecipe.cookMinutes ?? 0);
    if (total <= 0) return { label: "Ready by —", time: "" };
    const dt = new Date(Date.now() + total * 60 * 1000);
    const rel = formatRelative(total);
    const crossesMidnight = crossesNextDay(new Date(), dt);
    const dayHint = crossesMidnight ? " (tomorrow)" : "";
    return {
      label: `Ready by ${formatTime(dt)}${dayHint}`,
      time: rel,
    };
  }, [activeRecipe]);

  const displayedRecipe = activeRecipe ?? recipe;
  const displayedDescription = cleanRecipeDescription(displayedRecipe.description);

  // Share the displayed version, including tailoring and serving adjustments.
  const recipeToShare = useMemo(
    () => ({ ...displayedRecipe, servings, ingredients: scaledIngredients }),
    [displayedRecipe, servings, scaledIngredients]
  );
  const handleShare = useShareRecipe(recipeToShare);

  // This route's nested stack hides its header. Install both actions in the
  // visible parent header so native navigation owns their layout and touch areas.
  useLayoutEffect(() => {
    // The gallery belongs to this screen; hide the native bar while it covers
    // the recipe rather than moving its images into a separate UIWindow.
    navigation.setOptions({ headerShown: !ingredientGalleryOpen });
    if (Platform.OS === "ios") {
      // Native bar items use the same automatic SF Symbol weight as Home's toolbar.
      navigation.setOptions({
        headerRight: undefined,
        unstable_headerRightItems: () => [
          {
            type: "button",
            label: "Share recipe",
            accessibilityLabel: "Share recipe",
            icon: { type: "sfSymbol", name: "square.and.arrow.up" },
            onPress: handleShare,
          },
          {
            type: "button",
            label: isInPlan ? "Remove from meal plan" : "Add to meal plan",
            accessibilityLabel: isInPlan ? "Remove from meal plan" : "Add to meal plan",
            icon: {
              type: "sfSymbol",
              name: isInPlan ? "calendar.badge.checkmark" : "calendar.badge.plus",
            },
            disabled: isCheckingPlan || removeFromMealPlan.isPending,
            onPress: () => {
              if (isInPlan) removeFromMealPlan.mutate(recipeId);
              else router.push(`/recipes/${recipeId}/add-to-plan`);
            },
          },
        ],
      } satisfies NativeStackNavigationOptions);
    } else {
      navigation.setOptions({ headerRight: () => <RecipeHeaderActions onShare={handleShare} /> });
    }
    return () => {
      navigation.setOptions({
        headerShown: true,
        unstable_headerRightItems: undefined,
        headerRight: () => <RecipeHeaderActions />,
      });
    };
  }, [
    navigation,
    ingredientGalleryOpen,
    handleShare,
    isInPlan,
    isCheckingPlan,
    removeFromMealPlan,
    recipeId,
    router,
  ]);

  const actions = (
    <BottomActionBar
      placement={isDualPane ? "inline" : "floating"}
      hidden={ingredientGalleryOpen}
      recipe={displayedRecipe}
      baseRecipeId={recipe.id}
      tailoredRecipeId={tailoredRecipe?.id}
      mode={mode}
      hasTailored={!!tailoredRecipe}
      canTailor={canTailor}
      isTailoring={isTailoring}
      onTailor={handleTailorRecipe}
      onToggleMode={handleToggleMode}
    />
  );

  return (
    <RecipeContentView ref={ingredientBlurTarget} className="relative flex-1 bg-background">
      {isDualPane && panes ? (
        <ExpandedRecipeLayout
          recipe={displayedRecipe}
          panes={panes}
          scrollRef={scrollRef}
          refreshControl={
            <RefreshControl refreshing={isRefetching} onRefresh={onRefresh} tintColor="#f97316" />
          }
          badge={
            mode === "tailored" ? (
              <View className="mt-3 self-start px-3 py-1 rounded-full bg-primary/10 border border-primary/30">
                <P className="text-primary font-urbanist-semibold">Tailored</P>
              </View>
            ) : undefined
          }
          actions={actions}
        >
          <Animated.View style={contentAnimatedStyle}>
            <RecipeMeta
              totalMinutes={totalMinutes}
              readyByLabel={readyByLabel}
              difficultyStars={displayedRecipe.difficultyStars ?? 0}
            />
            <RecipeServing />
            {displayedDescription && (
              <P className="mt-6 font-urbanist-regular text-foreground/60">
                {displayedDescription}
              </P>
            )}
            <Separator className="my-6" />
            <IngredientVisualPreview
              ingredientPreviewData={ingredientPreviewData}
              missingIngredientPalette={missingIngredientPalette}
              ingredients={scaledIngredients}
              findMatch={findMatch}
              blurTarget={Platform.OS === "android" ? ingredientBlurTarget : undefined}
              scrollOffset={scrollOffset}
              portalHostName={ingredientPortalHost}
              coordinateSpaceRef={ingredientBlurTarget}
              onOpenChange={setIngredientGalleryOpen}
            />

            <MissingIngredients
              memoizedMissingIngredients={memoizedMissingIngredients}
              isInPlan={!!isInPlan}
              isAddingToPlan={addToMealPlan.isPending}
              onAddToPlan={handleAddMissingToGrocery}
            />

            {reviewsEnabled && (
              <>
                <Separator className="my-6" />
                <RatingSummary
                  summary={reviewSummary}
                  userHasReview={!!userReview}
                  onWriteReview={handleOpenWriteReview}
                  isLoading={false}
                />

                <ReviewsList
                  reviews={allReviews}
                  hasMore={hasMoreReviews ?? false}
                  isLoading={false}
                  isFetchingNextPage={isFetchingMoreReviews}
                  sort={reviewSort}
                  onSortChange={setReviewSort}
                  onLoadMore={() => fetchMoreReviews()}
                  currentUserId={reviewer?.id ?? null}
                  onEditReview={handleEditReview}
                  onDeleteReview={handleDeleteReview}
                  onToggleHelpful={handleToggleReviewHelpful}
                  onPhotoPress={setReviewPhoto}
                />

                <TipsList
                  tips={tips}
                  isLoading={false}
                  currentUserId={reviewer?.id ?? null}
                  onAddTip={handleAddTip}
                  onEditTip={handleEditTip}
                  onDeleteTip={handleDeleteTip}
                  onToggleTipHelpful={handleToggleTipHelpful}
                />
              </>
            )}
          </Animated.View>
        </ExpandedRecipeLayout>
      ) : (
        <>
          {/* Background Parallax Header */}
          <Animated.View
            className="absolute top-0 left-0 right-0 bg-background"
            style={[parallaxHeaderStyle, { height: heroHeight, zIndex: 0 }]}
          >
            <Link.AppleZoomTarget>
              <AnimatedImage
                source={{ uri: displayedRecipe.imageUrl }}
                style={[styles.image, { height: heroHeight }]}
                transition={{ duration: 100, skipOnCacheHit: "all" }}
                collapsable={false}
              />
            </Link.AppleZoomTarget>
            <Animated.View
              style={[opacityStyle, styles.gradient, { height: heroHeight }]}
              className="bg-background"
            />
          </Animated.View>

          {/* Content */}
          <Animated.ScrollView
            ref={scrollRef}
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={16}
            contentContainerStyle={{ paddingTop: heroHeight }}
            style={{ flex: 1 }}
            refreshControl={
              <RefreshControl refreshing={isRefetching} onRefresh={onRefresh} tintColor="#f97316" />
            }
          >
            <Animated.View
              className="flex-1 px-6 py-8 bg-background rounded-t-3xl -mt-8"
              style={[
                contentAnimatedStyle,
                {
                  paddingLeft: 24 + left,
                  paddingRight: 24 + right,
                },
              ]}
            >
              <>
                {/* Title */}
                <AnimatedH1
                  entering={FadeIn}
                  className="font-bowlby-one py-2 text-center tracking-tighter"
                >
                  {displayedRecipe.title}
                </AnimatedH1>

                {mode === "tailored" && (
                  <View className="items-center mb-2">
                    <View className="px-3 py-1 rounded-full bg-primary/10 border border-primary/30">
                      <P className="text-primary font-urbanist-semibold">Tailored</P>
                    </View>
                  </View>
                )}

                {/* Meta */}
                <RecipeMeta
                  totalMinutes={totalMinutes}
                  readyByLabel={readyByLabel}
                  difficultyStars={displayedRecipe.difficultyStars ?? 0}
                />

                <RecipeServing />

                <Separator className="my-8" />

                {/* Ingredient visual preview */}
                <IngredientVisualPreview
                  ingredientPreviewData={ingredientPreviewData}
                  missingIngredientPalette={missingIngredientPalette}
                  ingredients={scaledIngredients}
                  findMatch={findMatch}
                  blurTarget={Platform.OS === "android" ? ingredientBlurTarget : undefined}
                  scrollOffset={scrollOffset}
                  portalHostName={ingredientPortalHost}
                  coordinateSpaceRef={ingredientBlurTarget}
                  onOpenChange={setIngredientGalleryOpen}
                />

                {/* Missing Ingredients */}
                <MissingIngredients
                  memoizedMissingIngredients={memoizedMissingIngredients}
                  isInPlan={!!isInPlan}
                  isAddingToPlan={addToMealPlan.isPending}
                  onAddToPlan={handleAddMissingToGrocery}
                />

                <Separator className="my-8" />
                {/* Description */}
                {displayedDescription && (
                  <P className="font-urbanist-regular text-foreground/60">{displayedDescription}</P>
                )}

                {/* ─── Reviews & Ratings ─────────────────────────────────── */}
                {reviewsEnabled && (
                  <>
                    <RatingSummary
                      summary={reviewSummary}
                      userHasReview={!!userReview}
                      onWriteReview={handleOpenWriteReview}
                      isLoading={false}
                    />

                    <ReviewsList
                      reviews={allReviews}
                      hasMore={hasMoreReviews ?? false}
                      isLoading={false}
                      isFetchingNextPage={isFetchingMoreReviews}
                      sort={reviewSort}
                      onSortChange={setReviewSort}
                      onLoadMore={() => fetchMoreReviews()}
                      currentUserId={reviewer?.id ?? null}
                      onEditReview={handleEditReview}
                      onDeleteReview={handleDeleteReview}
                      onToggleHelpful={handleToggleReviewHelpful}
                      onPhotoPress={setReviewPhoto}
                    />

                    <TipsList
                      tips={tips}
                      isLoading={false}
                      currentUserId={reviewer?.id ?? null}
                      onAddTip={handleAddTip}
                      onEditTip={handleEditTip}
                      onDeleteTip={handleDeleteTip}
                      onToggleTipHelpful={handleToggleTipHelpful}
                    />
                  </>
                )}
              </>

              <View className="h-32" />
            </Animated.View>
          </Animated.ScrollView>
        </>
      )}

      {/* Overlayed title bar - Rendered last to ensure z-index on top */}
      {!isDualPane && <TopBar scrollOffset={scrollOffset} title={displayedRecipe.title} />}

      {/* Bottom action bar */}
      {!isDualPane && actions}

      <PortalHost name={ingredientPortalHost} />

      {/* Review Modal */}
      {reviewPhoto && (
        <PhotoModal onRequestClose={() => setReviewPhoto(null)} animationType="fade" transparent>
          <PhotoDismiss
            accessibilityRole="button"
            accessibilityLabel="Close review photo"
            onPress={() => setReviewPhoto(null)}
            className="flex-1 bg-black/95"
          >
            <ReviewPhoto source={{ uri: reviewPhoto }} contentFit="contain" style={{ flex: 1 }} />
          </PhotoDismiss>
        </PhotoModal>
      )}
      <WriteReviewModal
        visible={reviewModalVisible}
        onClose={() => setReviewModalVisible(false)}
        onSubmit={handleSubmitReview}
        existingReview={editingReview}
        isSubmitting={isSubmittingReview}
      />

      {/* Tip Modal */}
      <WriteTipModal
        visible={tipModalVisible}
        onClose={() => setTipModalVisible(false)}
        onSubmit={handleSubmitTip}
        existingTip={editingTip}
        isSubmitting={isSubmittingTip}
      />
    </RecipeContentView>
  );
}
const styles = StyleSheet.create({
  image: {
    width: "100%",
    position: "absolute",
  },
  gradient: { width: "100%" },
});

const formatTime = (date: Date): string => {
  try {
    return date.toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    // Fallback: HH:MM
    const h = date.getHours();
    const m = date.getMinutes().toString().padStart(2, "0");
    return `${h}:${m}`;
  }
};

const formatRelative = (minutesFromNow: number): string => {
  if (minutesFromNow < 60) return `in ${minutesFromNow}m`;
  const hours = Math.floor(minutesFromNow / 60);
  const mins = minutesFromNow % 60;
  if (mins === 0) return `in ${hours}h`;
  return `in ${hours}h ${mins}m`;
};

const crossesNextDay = (from: Date, to: Date): boolean => {
  return (
    from.getFullYear() !== to.getFullYear() ||
    from.getMonth() !== to.getMonth() ||
    from.getDate() !== to.getDate()
  );
};
