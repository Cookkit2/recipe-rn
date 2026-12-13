import * as Sentry from "@sentry/react-native";
import type { GestureResponderEvent } from "react-native";
import type { HomeTrial, HomeVariant } from "~/lib/experiments/home";
import { getInstallAnchor } from "~/lib/install-anchor";

type Milestone =
  | "recipe_viewed"
  | "plan_added"
  | "first_cook_started"
  | "cook_completed"
  | "trial_started"
  | "paid_converted";
type Cohort = {
  trial: HomeTrial;
  variant: HomeVariant;
  taps: number;
  reached: Set<Milestone>;
};
let cohort: Cohort | undefined;
let touch: { x: number; y: number; time: number } | undefined;

// Only send an anonymous install, bucket, and aggregate counts. Never include
// touch coordinates, recipe identifiers, ingredient names, or search text.
function record(
  current: Cohort,
  name: string,
  values: Record<string, number> = {},
  occurredAt = Date.now()
) {
  try {
    const { installId, installAnchorTs } = getInstallAnchor();
    Sentry.logger.info("home:" + name, {
      installId,
      trial: current.trial,
      variant: current.variant,
      day: Math.floor((occurredAt - installAnchorTs) / 86_400_000),
      ...values,
    });
  } catch {
    // Telemetry must never interrupt navigation or an offline write.
  }
}

/** Keep assignment across route changes, but count dwell only while Home is foregrounded. */
export function beginHomeVisit(trial: HomeTrial | null, variant: HomeVariant) {
  touch = undefined;
  if (!trial) {
    cohort = undefined;
    return () => {};
  }
  if (!cohort || cohort.trial !== trial || cohort.variant !== variant) {
    cohort = { trial, variant, taps: 0, reached: new Set() };
  }
  const current = cohort;
  const started = Date.now();
  record(current, "open");
  return () => record(current, "visit", { dwellMs: Math.max(0, Date.now() - started) });
}

export function homeTouchStart({ nativeEvent }: GestureResponderEvent) {
  if (!cohort || (cohort.reached.has("recipe_viewed") && cohort.reached.has("plan_added"))) return;
  touch = { x: nativeEvent.pageX, y: nativeEvent.pageY, time: Date.now() };
}
export function homeTouchEnd({ nativeEvent }: GestureResponderEvent) {
  const start = touch;
  touch = undefined;
  if (
    cohort &&
    start &&
    Date.now() - start.time < 500 &&
    Math.hypot(nativeEvent.pageX - start.x, nativeEvent.pageY - start.y) <= 10
  )
    cohort.taps++;
}
export function homeMilestone(name: Milestone, occurredAt = Date.now()) {
  if (!cohort || cohort.reached.has(name)) return;
  cohort.reached.add(name);
  record(cohort, name, { taps: cohort.taps }, occurredAt);
}
