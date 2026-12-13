import type { ComponentRef, ReactNode, Ref } from "react";
import { ScrollView, View, type ScrollViewProps } from "react-native";
import Animated from "react-native-reanimated";
import { Image } from "expo-image";
import { Link } from "expo-router";
import { H1 } from "~/components/ui/typography";
import type { Recipe } from "~/types/Recipe";
import type { PaneArrangement } from "~/hooks/foldable-geometry";

/** Independent viewports keep the photo/title together and controls clear of the fold. */
export default function ExpandedRecipeLayout({
  recipe,
  panes,
  badge,
  children,
  actions,
  scrollRef,
  refreshControl,
}: {
  recipe: Pick<Recipe, "title" | "imageUrl">;
  panes: PaneArrangement;
  badge?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  scrollRef?: Ref<ComponentRef<typeof ScrollView>>;
  refreshControl?: ScrollViewProps["refreshControl"];
}) {
  const imageHeight = Math.min(panes.primary.width, Math.max(112, panes.primary.height * 0.56));

  return (
    <>
      <View
        testID="recipe-identity-pane"
        className="overflow-hidden"
        style={{
          position: "absolute",
          left: panes.primary.x,
          top: panes.primary.y,
          width: panes.primary.width,
          height: panes.primary.height,
        }}
      >
        <ScrollView
          testID="recipe-identity-scroll"
          contentInsetAdjustmentBehavior="never"
          showsVerticalScrollIndicator={false}
          style={{ flex: 1 }}
        >
          <Link.AppleZoomTarget>
            <Image
              source={{ uri: recipe.imageUrl }}
              accessibilityLabel={recipe.title}
              style={{
                width: "100%",
                height: imageHeight,
                borderTopRightRadius: 28,
                borderBottomRightRadius: 28,
              }}
              transition={{ duration: 100, skipOnCacheHit: "all" }}
              collapsable={false}
            />
          </Link.AppleZoomTarget>
          <View className="p-6">
            <H1
              className="font-bowlby-one tracking-tight"
              style={{ fontSize: 24, lineHeight: 32, fontWeight: "400" }}
            >
              {recipe.title}
            </H1>
            {badge}
          </View>
        </ScrollView>
      </View>
      <View
        testID="recipe-information-pane"
        className="overflow-hidden"
        style={{
          position: "absolute",
          left: panes.secondary.x,
          top: panes.secondary.y,
          width: panes.secondary.width,
          height: panes.secondary.height,
        }}
      >
        <Animated.ScrollView
          ref={scrollRef}
          testID="recipe-information-scroll"
          contentInsetAdjustmentBehavior="never"
          showsVerticalScrollIndicator={false}
          scrollEventThrottle={16}
          refreshControl={refreshControl}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 24 }}
        >
          {children}
        </Animated.ScrollView>
        {actions && (
          <View testID="recipe-pane-actions" className="bg-background px-3 pt-3 pb-2">
            {actions}
          </View>
        )}
      </View>
    </>
  );
}
