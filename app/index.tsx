import { useFocusEffect } from "expo-router";
import { useCallback, useReducer } from "react";
import { Redirect } from "expo-router";
import { lazy, Suspense } from "react";
import { View } from "react-native";
import { storage } from "~/data";
import { ONBOARDING_COMPLETED_KEY } from "~/constants/storage-keys";
import PantryHome from "~/components/Pantry/PantryHome";
import { PantryProvider } from "~/store/PantryContext";
import { RecipeProvider } from "~/store/RecipeContext";
import { IS_E2E } from "~/utils/e2e-flags";
import { useFirstRunAha } from "~/hooks/useFirstRunAha";
const AhaScreen = lazy(() => import("~/components/Onboarding/AhaScreen"));

export default function PantryPage() {
  const [, refresh] = useReducer((value: number) => value + 1, 0);
  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [])
  );
  const onboardingCompleted = IS_E2E ? true : storage.get<boolean>(ONBOARDING_COMPLETED_KEY);

  // An explicit tutorial marker enrolls new installs. Returning installs keep their Pantry.
  const { shouldShow: shouldShowAha } = useFirstRunAha();

  if (!onboardingCompleted) {
    return <Redirect href="/onboarding" />;
  }

  if (shouldShowAha && !IS_E2E) {
    return (
      <RecipeProvider>
        <Suspense fallback={<View className="flex-1 bg-background" />}>
          <AhaScreen />
        </Suspense>
      </RecipeProvider>
    );
  }

  return (
    <PantryProvider>
      <RecipeProvider>
        <PantryHome />
      </RecipeProvider>
    </PantryProvider>
  );
}
