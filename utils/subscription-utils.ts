import { setStatusBarStyle } from "expo-status-bar";
import Purchases, { type PurchasesEntitlementInfo } from "react-native-purchases";
import RevenueCatUI, { PAYWALL_RESULT } from "react-native-purchases-ui";
import {
  emitFunnelEvent,
  emitPaywallPresented,
  paywallResultToEvent,
  type FunnelTriggerSource,
} from "~/lib/analytics/funnel-events";
import { invalidateSubscriptionEntitlementsQuery } from "~/lib/subscription-query-sync";
import { log } from "./logger";
import { arePaywallsEnabled } from "./paywall-flags";

import { activePro, PRO_ENTITLEMENT_ID } from "./pro-entitlement";
import type { OfferingChoice } from "~/lib/experiments/paywallOffering";

/**
 * Read the active Pro entitlement from RevenueCat's cached CustomerInfo.
 *
 * This is the READ half of the entitlement story and the sole data source for
 * `useEntitlement`'s queryFn. It returns the entitlement object (truthy) when an
 * active Pro entitlement exists, or `null` when there is none / RevenueCat is not
 * yet configured / the read throws. The paywall PRESENT action lives in
 * `presentPaywallIfNeeded` below.
 */
export async function readEntitlement(): Promise<PurchasesEntitlementInfo | null> {
  if (!arePaywallsEnabled()) return null;

  try {
    // E2E and local builds skip Purchases.configure when no API key is set.
    // getCustomerInfo rejects in that state and the caught error is logged on
    // every cold start. Treat "not configured" as no entitlement.
    if (typeof Purchases.isConfigured === "function" && !(await Purchases.isConfigured())) {
      return null;
    }

    const customerInfo = await Purchases.getCustomerInfo();
    return activePro(customerInfo);
  } catch (e) {
    log.error("Error getting customer info:", e);
    return null;
  }
}

export async function presentPaywall(): Promise<boolean> {
  if (!arePaywallsEnabled()) return true;

  // Present paywall for current offering:
  const paywallResult: PAYWALL_RESULT = await RevenueCatUI.presentPaywall();

  switch (paywallResult) {
    case PAYWALL_RESULT.NOT_PRESENTED:
      invalidateSubscriptionEntitlementsQuery();
      return false;
    case PAYWALL_RESULT.ERROR:
    case PAYWALL_RESULT.CANCELLED:
      return false;
    case PAYWALL_RESULT.PURCHASED:
    case PAYWALL_RESULT.RESTORED:
      invalidateSubscriptionEntitlementsQuery();
      return true;
    default:
      return false;
  }
}

export interface PresentPaywallOptions {
  /**
   * Where the paywall was triggered from. Threads through to the
   * `paywall_presented` / `trial_started` funnel events (issue #718) so each
   * gating surface can be analyzed independently. Defaults to `'unknown'`.
   */
  triggerSource?: FunnelTriggerSource;
  /** Preserve the non-blocking ingredient confirmation except for a deliberate harder offer. */
  advisory?: boolean;
}

export async function presentPaywallIfNeeded(
  options: PresentPaywallOptions = {}
): Promise<boolean> {
  if (!arePaywallsEnabled()) return true;

  const triggerSource: FunnelTriggerSource = options.triggerSource ?? "unknown";
  try {
    // Get fresh customer info from RevenueCat
    const customerInfo = await Purchases.getCustomerInfo();

    // Check if user has active Pro entitlement
    const hasActiveSubscription = activePro(customerInfo);

    if (hasActiveSubscription) {
      // User already has a valid subscription, no need to show paywall
      log.info("User already has active subscription, skipping paywall");
      invalidateSubscriptionEntitlementsQuery();
      return true;
    }

    // No active subscription, show paywall
    log.info("No active subscription, presenting paywall");
    let choice: OfferingChoice | null = null;
    if (typeof Purchases.getOfferings === "function") {
      try {
        const { resolveOffering } = await import("~/lib/experiments/paywallOffering");
        choice = await resolveOffering();
      } catch {
        /* Fall back to the current offering. */
      }
    }
    const advisory = options.advisory && choice?.variant !== "harder_paywall";
    emitPaywallPresented(triggerSource, choice?.offering.identifier);

    setStatusBarStyle("light", true);
    let paywallResult: PAYWALL_RESULT;
    try {
      paywallResult = await RevenueCatUI.presentPaywallIfNeeded({
        requiredEntitlementIdentifier: PRO_ENTITLEMENT_ID,
        ...(choice ? { offering: choice.offering } : {}),
      });
    } finally {
      setStatusBarStyle("auto", true);
    }

    if (
      choice &&
      [PAYWALL_RESULT.PURCHASED, PAYWALL_RESULT.RESTORED, PAYWALL_RESULT.CANCELLED].includes(
        paywallResult
      )
    ) {
      try {
        const { trackExperimentExposure } = await import("~/lib/experiments/useExperiment");
        trackExperimentExposure(choice.key, choice.variant);
      } catch {
        /* Analytics must never affect access. */
      }
    }
    // Emit the funnel event corresponding to the paywall result. Single source
    // of truth for completed or dismissed paywalls. Entitlement changes drive trial metrics.
    const mapped = paywallResultToEvent(paywallResult, triggerSource);
    if (mapped) {
      emitFunnelEvent(mapped.type, { triggerSource: mapped.triggerSource });
    }

    switch (paywallResult) {
      case PAYWALL_RESULT.NOT_PRESENTED:
        log.info("Paywall not presented");
        invalidateSubscriptionEntitlementsQuery();
        return !!options.advisory;
      case PAYWALL_RESULT.ERROR:
        log.error("Paywall error");
        return !!options.advisory;
      case PAYWALL_RESULT.CANCELLED:
        log.info("Paywall cancelled by user");
        return advisory ?? false;
      case PAYWALL_RESULT.PURCHASED:
        log.info("User purchased subscription");
        invalidateSubscriptionEntitlementsQuery();
        return true;
      case PAYWALL_RESULT.RESTORED:
        log.info("User restored subscription");
        invalidateSubscriptionEntitlementsQuery();
        return true;
      default:
        log.warn("Unknown paywall result:", paywallResult);
        return false;
    }
  } catch (e) {
    log.error("Error in presentPaywallIfNeeded:", e);
    return !!options.advisory;
  }
}
