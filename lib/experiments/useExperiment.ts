/**
 * Stable per-install assignment for local experiments. The hook records
 * exposure unless suppressed. Pricing uses account-based resolveOffering
 * and calls trackExperimentExposure only after a confirmed presentation.
 */
import { useEffect, useRef, useState } from "react";
import { emitFunnelEvent } from "~/lib/analytics/funnel-events";
import { getInstallAnchor } from "~/lib/install-anchor";
import { storage } from "~/data";
import { assignExperiment } from "./assignExperiment";

// Raw MMKV namespace for persisted assignments. Kept local (not in
// constants/storage-keys.ts) — these are analytics-only, like the install id.
const ASSIGNMENT_KEY_PREFIX = "experiment:assignment:";

export function trackExperimentExposure(key: string, variant: string, scope?: string) {
  const seen = "experiment:exposed:" + key + (scope ? ":" + scope : "");
  if (storage.get(seen) === variant) return;
  emitFunnelEvent("experiment_exposed", { detail: { experimentKey: key, variant } });
  storage.set(seen, variant);
}

export interface UseExperimentOptions {
  /**
   * Whether to emit an `experiment_exposed` funnel event on the mount that
   * resolves the bucket. Defaults to `true`. Set to `false` for non-gating
   * reads (diagnostics, debug overlays) so they don't pollute conversion math.
   */
  trackExposure?: boolean;
}

export interface UseExperimentResult {
  /** The variant this install is bucketed into for the given experiment key. */
  variant: string;
  /** True once the exposure event has been emitted for this mount. */
  isExposureLogged: boolean;
}

/**
 * Read or save an install assignment without recording exposure.
 */
export function getExperimentAssignment(key: string, variants: readonly string[]): string {
  const storageKey = `${ASSIGNMENT_KEY_PREFIX}${key}`;
  const persisted = storage.get<string>(storageKey);
  if (persisted && variants.includes(persisted)) {
    return persisted;
  }
  const { installId } = getInstallAnchor();
  const variant = assignExperiment(installId, key, variants);
  storage.set(storageKey, variant);
  return variant;
}

/**
 * Overwrite the persisted assignment. TEST ONLY — lets the suite fixture a
 * specific bucket without recomputing the hash.
 */
export function setExperimentAssignmentForTesting(key: string, variant: string): void {
  storage.set(`${ASSIGNMENT_KEY_PREFIX}${key}`, variant);
}

/** Clear a persisted assignment. TEST ONLY. */
export function resetExperimentAssignmentForTesting(key: string): void {
  storage.delete(`${ASSIGNMENT_KEY_PREFIX}${key}`);
}

/**
 * A/B experiment hook.
 *
 * @param key          Stable experiment identifier (e.g. "example_v1").
 * @param variants     Ordered variant labels (e.g. ["control", "treatment"]).
 *                     The order is part of the bucketing contract — do not
 *                     reorder mid-experiment or buckets will shift.
 * @param options      See UseExperimentOptions.
 */
export function useExperiment(
  key: string,
  variants: readonly string[],
  options?: UseExperimentOptions
): UseExperimentResult {
  const trackExposure = options?.trackExposure ?? true;

  // Resolve once (memoized via useState initializer) — the bucket is stable for
  // the install, so we never need to recompute during the component's life.
  const [variant] = useState<string>(() => getExperimentAssignment(key, variants));

  // useRef gate guarantees a single exposure emission per mount, even under
  // React 19 strict-mode double-invocation of effects in dev.
  const loggedRef = useRef(false);
  const [isExposureLogged, setIsExposureLogged] = useState(false);

  useEffect(() => {
    if (!trackExposure) return;
    if (loggedRef.current) return;
    loggedRef.current = true;
    try {
      trackExperimentExposure(key, variant);
      setIsExposureLogged(true);
    } catch {
      // Analytics must never break the surrounding flow (issue #718 risk #2).
      // Exposure logging is best-effort; swallow.
    }
  }, [trackExposure, key, variant]);

  return { variant, isExposureLogged };
}
