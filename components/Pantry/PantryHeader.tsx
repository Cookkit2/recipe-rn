import type { ReactNode } from "react";
import { Stack, useRouter } from "expo-router";
import * as Haptics from "expo-haptics";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { H1 } from "~/components/ui/typography";
import type { usePantryPullSearch } from "~/hooks/usePantryPullSearch";
import PantryHeaderActions from "./PantryHeaderActions";
import { useFoldableLayout } from "~/hooks/useFoldableLayout";
import { Platform, useWindowDimensions } from "react-native";

type PullSearch = ReturnType<typeof usePantryPullSearch>;

function HeaderFade({
  pullSearch,
  children,
  testID,
}: {
  pullSearch: PullSearch;
  children: ReactNode;
  testID: string;
}) {
  const { progress } = pullSearch;
  const style = useAnimatedStyle(() => ({ opacity: 1 - progress.value }));
  return (
    <Animated.View
      testID={testID}
      style={style}
      pointerEvents={pullSearch.phase === "closed" ? "auto" : "none"}
      accessibilityElementsHidden={pullSearch.phase !== "closed"}
    >
      {children}
    </Animated.View>
  );
}

export default function PantryHeader({
  pullSearch,
  title = "Pantry",
}: {
  pullSearch: PullSearch;
  title?: string;
}) {
  const router = useRouter();
  const { width, fontScale } = useWindowDimensions();
  // A native toolbar has a fixed height. Auto-fitting a padded text line can
  // collapse the glyphs even when there is ample horizontal space.
  const compactTitle = fontScale > 1.3 || width < 380 || title === "Discover";
  const { isDualPane } = useFoldableLayout();
  const actions = [
    { label: "Search", icon: "magnifyingglass", onPress: () => pullSearch.open() },
    { label: "Add ingredient", icon: "plus", onPress: () => router.push("/ingredient/create") },
    { label: "Profile", icon: "person", onPress: () => router.push("/profile") },
  ] as const;
  return (
    <>
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.View hidesSharedBackground>
          <HeaderFade pullSearch={pullSearch} testID="pantry-header-title">
            <H1
              numberOfLines={1}
              maxFontSizeMultiplier={1.15}
              className={
                compactTitle ? "font-bowlby-one text-2xl pl-2" : "font-bowlby-one text-4xl pl-2"
              }
            >
              {title}
            </H1>
          </HeaderFade>
        </Stack.Toolbar.View>
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        {isDualPane && Platform.OS === "ios" ? (
          actions.map((action) => (
            <Stack.Toolbar.Button
              key={action.label}
              icon={action.icon}
              accessibilityLabel={action.label}
              disabled={pullSearch.phase !== "closed"}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                action.onPress();
              }}
            >
              {action.label}
            </Stack.Toolbar.Button>
          ))
        ) : (
          <Stack.Toolbar.View hidesSharedBackground>
            <HeaderFade pullSearch={pullSearch} testID="pantry-header-actions">
              <PantryHeaderActions
                disabled={pullSearch.phase !== "closed"}
                onSearch={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                  pullSearch.open();
                }}
                onAdd={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                  router.push("/ingredient/create");
                }}
                onProfile={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                  router.push("/profile");
                }}
              />
            </HeaderFade>
          </Stack.Toolbar.View>
        )}
      </Stack.Toolbar>
    </>
  );
}
