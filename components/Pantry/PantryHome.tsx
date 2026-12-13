import { AppState, Platform } from "react-native";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useFocusEffect } from "expo-router";
import { useFoldableLayout } from "~/hooks/useFoldableLayout";
import { useFeatureFlag } from "~/hooks/queries/useFeatureFlags";
import { resolveHomeTrial } from "~/lib/experiments/home";
import { getExperimentAssignment, trackExperimentExposure } from "~/lib/experiments/useExperiment";
import { beginHomeVisit } from "~/lib/analytics/home-metrics";
import { IS_E2E } from "~/utils/e2e-flags";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePantryPullSearch } from "~/hooks/usePantryPullSearch";
import { usePantryStore } from "~/store/PantryContext";
import PantryHeader from "./PantryHeader";
import PantryWrapper, { type HomeTab } from "./PantryWrapper";

export default function PantryHome() {
  const { isRecipeOpen } = usePantryStore();
  const { isDualPane } = useFoldableLayout();
  const tonight = useFeatureFlag("home_cook_tonight");
  const tabs = useFeatureFlag("home_tabs");
  const trial = resolveHomeTrial(tonight, tabs, IS_E2E, isDualPane);
  const key = trial === "tabs" ? "home_tabs_731" : "home_731";
  const variant = useMemo(() => {
    if (!trial) return "control";
    try {
      return getExperimentAssignment(key, ["control", trial]) === trial ? trial : "control";
    } catch {
      return "control";
    }
  }, [trial, key]);
  const [selection, setSelection] = useState<HomeTab>("Pantry");
  const tab = variant === "tabs" && !isRecipeOpen ? selection : undefined;
  useEffect(() => {
    if (variant !== "tabs") setSelection("Pantry");
  }, [variant]);
  useFocusEffect(
    useCallback(() => {
      if (trial) {
        try {
          trackExperimentExposure(key, variant);
        } catch {
          /* Storage is best effort. */
        }
      }
      let end: (() => void) | undefined;
      const sync = (state: string) => {
        if (state === "active") end ??= beginHomeVisit(trial, variant);
        else {
          end?.();
          end = undefined;
        }
      };
      sync(AppState.currentState ?? "active");
      const listener = AppState.addEventListener("change", sync);
      return () => {
        listener.remove();
        end?.();
      };
    }, [key, trial, variant])
  );
  const { top } = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const pullSearch = usePantryPullSearch(
    !isRecipeOpen,
    Platform.OS === "ios" ? -Math.max(0, headerHeight - top) : 0
  );
  return (
    <>
      <PantryHeader pullSearch={pullSearch} title={tab} />
      <PantryWrapper
        pullSearch={pullSearch}
        tab={tab}
        onSelectTab={setSelection}
        showTonight={variant === "tonight"}
      />
    </>
  );
}
