import { useRouter } from "expo-router";
import { XIcon } from "lucide-uniwind";
import React, { useContext } from "react";
import { Platform, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated from "react-native-reanimated";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import AllergySection from "~/components/Preferences/AllergySection";
import AppliancesSection from "~/components/Preferences/AppliancesSection";
import DietarySection from "~/components/Preferences/DietarySection";
import { Button } from "~/components/ui/button";
import { H1, H4, P } from "~/components/ui/typography";
import { PREFERENCE_COMPLETED_KEY } from "~/constants/storage-keys";
import { storage } from "~/data";
import FoldableLayoutView from "~/components/Shared/FoldableLayoutView";
import { FoldableGeometryContext } from "~/hooks/FoldableGeometryContext";
import { clearLayoutRect, safeContentRect } from "~/hooks/foldable-geometry";

export default function PreferencePage() {
  // A centered modal has different safe areas from the full Duo window behind it.
  return (
    <SafeAreaProvider>
      <FoldableLayoutView className="flex-1 bg-background">
        <PreferenceForm />
      </FoldableLayoutView>
    </SafeAreaProvider>
  );
}

function PreferenceForm() {
  const { top, bottom, left, right } = useSafeAreaInsets();
  const geometry = useContext(FoldableGeometryContext);
  const safeBounds = geometry ? safeContentRect(geometry) : null;
  const clearBounds =
    geometry && safeBounds
      ? clearLayoutRect(
          safeBounds,
          geometry.regions.filter((region) => region.isActive)
        )
      : null;
  const avoidReservedRegion =
    safeBounds &&
    clearBounds &&
    (safeBounds.width !== clearBounds.width || safeBounds.height !== clearBounds.height);
  const frameStyle =
    avoidReservedRegion && geometry
      ? {
          marginTop: clearBounds.y,
          marginLeft: clearBounds.x,
          marginRight: geometry.width - clearBounds.x - clearBounds.width,
          marginBottom: geometry.height - clearBounds.y - clearBounds.height,
        }
      : { marginTop: top, marginLeft: left, marginRight: right };
  const footerInset = avoidReservedRegion ? 12 : Math.max(bottom, 12);
  const router = useRouter();

  const onComplete = () => {
    storage.set(PREFERENCE_COMPLETED_KEY, true);
    router.back();
  };

  return (
    <KeyboardAvoidingView
      automaticOffset
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View className="flex-1 relative" style={frameStyle}>
        <Animated.ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 24 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          <View className="mt-24 mb-4 px-6">
            <H1 className="font-bowlby-one pt-2">Preferences</H1>
            <P className="font-urbanist-regular text-muted-foreground">
              Choose your preferences to personalize your recipes.
            </P>
          </View>
          <AppliancesSection />
          <DietarySection />
          <AllergySection />
        </Animated.ScrollView>
        <View className="absolute right-6 top-6">
          <Button
            size="icon"
            variant="ghost"
            onPress={() => router.back()}
            accessibilityLabel="Close"
          >
            <XIcon className="text-foreground" size={20} strokeWidth={2.618} />
          </Button>
        </View>
        <View
          className="border-t border-border py-3 px-6 bg-background shadow-md"
          style={{ paddingBottom: footerInset }}
        >
          <View className="flex-row items-center justify-between">
            <Button
              size="lg"
              variant="outline"
              className="rounded-full px-6"
              onPress={() => router.back()}
            >
              <H4 className="font-urbanist-semibold text-foreground">Skip</H4>
            </Button>
            <Button size="lg" className="rounded-full px-6" onPress={onComplete}>
              <H4 className="font-urbanist-semibold text-primary-foreground">Cook</H4>
            </Button>
          </View>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}
