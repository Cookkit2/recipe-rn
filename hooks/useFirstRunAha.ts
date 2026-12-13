// Only new installs that finished the tutorial are enrolled. Undefined means a returning user.
import { useCallback } from "react";
import { storage } from "~/data";
import { AHA_SCREEN_SEEN_KEY } from "~/constants/storage-keys";
import { useFeatureFlag } from "~/hooks/queries/useFeatureFlags";

export interface FirstRunAhaState {
  /** True only when the flag is enabled AND the surface has not been seen. */
  shouldShow: boolean;
  /** Flag still resolving (treat as "do not show" while true — safe default). */
  isLoading: boolean;
  /** Mark the aha surface as seen for this install (idempotent). */
  markSeen: () => void;
}

/** Feature-flag key gating the first-session aha surface. */
export const AHA_FEATURE_FLAG_KEY = "onboarding_aha";

export function useFirstRunAha(): FirstRunAhaState {
  const { enabled, isLoading } = useFeatureFlag(AHA_FEATURE_FLAG_KEY);

  const seen = storage.get<boolean>(AHA_SCREEN_SEEN_KEY);
  // Safe-by-default: while the flag is loading, `enabled` is false, so the
  // surface never flashes on a cold start.
  const shouldShow = enabled && seen === false;

  const markSeen = useCallback(() => {
    storage.set(AHA_SCREEN_SEEN_KEY, true);
  }, []);

  return { shouldShow, isLoading, markSeen };
}
