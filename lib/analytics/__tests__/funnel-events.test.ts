import * as Sentry from "@sentry/react-native";
import type { CustomerInfo } from "react-native-purchases";
import { PAYWALL_RESULT } from "react-native-purchases-ui";
import { storage } from "~/data";
import { arePaywallsEnabled } from "~/utils/paywall-flags";

jest.mock("~/utils/paywall-flags", () => ({ arePaywallsEnabled: jest.fn(() => true) }));

import {
  buildFunnelEvent,
  customerScope,
  diffCustomerInfo,
  observeCustomerInfo,
  emitFunnelEvent,
  emitPaywallPresented,
  emitExpiringNudgeShown,
  emitExpiringNudgeEngaged,
  emitExpiringNudgeDismissed,
  isDay0Cancel,
  paywallResultToEvent,
  resetFunnelEventStateForTesting,
  DAY0_WINDOW_MS,
  type FunnelEventType,
} from "../funnel-events";

// --- Mocks ---------------------------------------------------------------

// Mock the install anchor so the funnel-events test does not drag in the real
// ~/data storage chain (MMKV) which is not transformable in the node env.
// The factory is hoisted above const declarations, so inline the fixture.
jest.mock("~/lib/install-anchor", () => ({
  getInstallAnchor: () => ({ installId: "install-abc", installAnchorTs: 1_000_000 }),
}));

jest.mock("~/data", () => ({ storage: { get: jest.fn(), set: jest.fn() } }));
let mockUser: { id: string; isAnonymous: boolean } | null = null;
jest.mock("~/auth/AuthStore", () => ({ useAuthStore: { getState: () => ({ user: mockUser }) } }));
jest.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "sha256" },
  digestStringAsync: async (algorithm: string, input: string) =>
    jest.requireActual("node:crypto").createHash(algorithm).update(input).digest("hex"),
}));

// Purchases default export must expose setAttributes for the RevenueCat fan-out
// path. The dynamic import() in funnel-events resolves this mock.
jest.mock("react-native-purchases", () => {
  const setAttributes = jest.fn();
  return {
    __esModule: true,
    default: { setAttributes },
    setAttributes,
  };
});

// Purchases-UI only needs the PAYWALL_RESULT constant for mapping tests.
jest.mock("react-native-purchases-ui", () => ({
  __esModule: true,
  PAYWALL_RESULT: {
    NOT_PRESENTED: "NOT_PRESENTED",
    ERROR: "ERROR",
    CANCELLED: "CANCELLED",
    PURCHASED: "PURCHASED",
    RESTORED: "RESTORED",
  },
}));

// The Sentry manual mock exports no-op functions; spy on them.
const addBreadcrumbSpy = jest.spyOn(Sentry, "addBreadcrumb");
const captureMessageSpy = jest.spyOn(Sentry, "captureMessage");

// Re-import the mocked default so we can assert setAttributes calls.
import Purchases from "react-native-purchases";
const setAttributesMock = (Purchases as unknown as { setAttributes: jest.Mock }).setAttributes;

// --- Fixtures -------------------------------------------------------------

const ANCHOR = { installId: "install-abc", installAnchorTs: 1_000_000 };
const firstRequest = Date.parse("2024-01-01T00:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

function customerInfoFixture(
  overrides: {
    active?: boolean;
    periodType?: string;
    unsubscribeDetectedAt?: string | null;
    refundedAt?: string | null;
    productIdentifier?: string;
    customer?: string;
    request?: number;
    purchased?: number;
    original?: number;
    family?: boolean;
  } = {}
): CustomerInfo {
  const active = overrides.active ?? false;
  const purchased = overrides.purchased ?? firstRequest + 1000;
  const original = overrides.original ?? purchased;
  return {
    entitlements: {
      all: {},
      active: active
        ? {
            Pro: {
              identifier: "Pro",
              isActive: true,
              willRenew: true,
              periodType: overrides.periodType ?? "NORMAL",
              latestPurchaseDate: iso(purchased),
              latestPurchaseDateMillis: purchased,
              originalPurchaseDate: iso(original),
              originalPurchaseDateMillis: original,
              expirationDate: null,
              expirationDateMillis: null,
              store: "APP_STORE",
              productIdentifier: overrides.productIdentifier ?? "pro_monthly",
              productPlanIdentifier: null,
              isSandbox: false,
              unsubscribeDetectedAt: overrides.unsubscribeDetectedAt ?? null,
              unsubscribeDetectedAtMillis: null,
              billingIssueDetectedAt: null,
              billingIssueDetectedAtMillis: null,
              ownershipType: overrides.family ? "FAMILY_SHARED" : "PURCHASED",
              verification: "NOT_REQUESTED",
            },
          }
        : {},
      verification: "NOT_REQUESTED",
    },
    activeSubscriptions: active ? ["pro_monthly"] : [],
    allPurchasedProductIdentifiers: active ? ["pro_monthly"] : [],
    latestExpirationDate: null,
    firstSeen: "2024-01-01T00:00:00Z",
    originalAppUserId: overrides.customer ?? "user-1",
    requestDate: iso(overrides.request ?? (active ? firstRequest + 2000 : firstRequest)),
    allExpirationDates: {},
    allPurchaseDates: {},
    originalApplicationVersion: null,
    originalPurchaseDate: null,
    managementURL: null,
    nonSubscriptionTransactions: [],
    subscriptionsByProductIdentifier:
      active || overrides.refundedAt
        ? {
            pro_monthly: {
              productIdentifier: "pro_monthly",
              purchaseDate: "2024-01-01T00:00:00Z",
              originalPurchaseDate: null,
              expiresDate: null,
              store: "APP_STORE",
              unsubscribeDetectedAt: null,
              isSandbox: false,
              billingIssuesDetectedAt: null,
              gracePeriodExpiresDate: null,
              ownershipType: "PURCHASED",
              periodType: "NORMAL",
              refundedAt: overrides.refundedAt ?? null,
              storeTransactionId: null,
              isActive: active,
              willRenew: true,
            },
          }
        : {},
  } as CustomerInfo;
}

// -------------------------------------------------------------------------

describe("funnel-events: pure helpers", () => {
  describe("isDay0Cancel", () => {
    it("classifies a cancel within 24h of install as Day-0", () => {
      expect(
        isDay0Cancel(ANCHOR.installAnchorTs, ANCHOR.installAnchorTs + 2 * 60 * 60 * 1000)
      ).toBe(true);
    });

    it("classifies a cancel beyond 24h of install as NOT Day-0", () => {
      expect(
        isDay0Cancel(ANCHOR.installAnchorTs, ANCHOR.installAnchorTs + 26 * 60 * 60 * 1000)
      ).toBe(false);
    });

    it("treats the exact 24h boundary as Day-0", () => {
      expect(isDay0Cancel(0, DAY0_WINDOW_MS)).toBe(true);
      expect(isDay0Cancel(ANCHOR.installAnchorTs, ANCHOR.installAnchorTs - 1)).toBe(false);
    });
  });

  describe("paywallResultToEvent", () => {
    it.each([
      [PAYWALL_RESULT.PURCHASED, "purchase_completed"],
      [PAYWALL_RESULT.RESTORED, "purchase_restored"],
      [PAYWALL_RESULT.CANCELLED, "paywall_dismissed"],
      [PAYWALL_RESULT.NOT_PRESENTED, "paywall_dismissed"],
      [PAYWALL_RESULT.ERROR, "paywall_error"],
    ] as const)("maps %s to %s", (result, expected) => {
      const mapped = paywallResultToEvent(result, "camera_capture");
      expect(mapped).not.toBeNull();
      expect(mapped?.type).toBe(expected);
      expect(mapped?.triggerSource).toBe("camera_capture");
    });

    it("returns null for an unknown result", () => {
      expect(paywallResultToEvent("BOGUS" as PAYWALL_RESULT, "unknown")).toBeNull();
    });
  });

  describe("diffCustomerInfo", () => {
    it("emits entitlement_changed + paid_converted when Pro goes active", () => {
      const prev = customerInfoFixture({ active: false });
      const next = customerInfoFixture({ active: true });
      const events = diffCustomerInfo(prev, next, ANCHOR).map((e) => e.type);
      expect(events).toContain("entitlement_changed");
      expect(events).toContain("paid_converted");
    });

    it("separates trial activation from trial to paid conversion", () => {
      const trial = customerInfoFixture({ active: true, periodType: "TRIAL" });
      expect(diffCustomerInfo(customerInfoFixture(), trial, ANCHOR).map((e) => e.type)).toEqual([
        "entitlement_changed",
        "trial_started",
      ]);
      expect(
        diffCustomerInfo(
          trial,
          customerInfoFixture({
            active: true,
            purchased: firstRequest + 3000,
            request: firstRequest + 4000,
          }),
          ANCHOR
        )
      ).toEqual([{ type: "paid_converted" }]);
    });

    it("emits subscription_cancelled when Pro goes inactive (Day-0)", () => {
      const prev = customerInfoFixture({ active: true, periodType: "TRIAL" });
      const next = customerInfoFixture({ active: false });
      const events = diffCustomerInfo(prev, next, ANCHOR, {
        now: ANCHOR.installAnchorTs + 2 * 60 * 60 * 1000, // 2h later
      }).map((e) => e.type);
      expect(events).toContain("subscription_cancelled");
      expect(events).toContain("day0_trial_cancelled");
    });

    it("classifies a >24h cancel as NOT Day-0", () => {
      const prev = customerInfoFixture({ active: true });
      const next = customerInfoFixture({ active: false });
      const events = diffCustomerInfo(prev, next, ANCHOR, {
        now: ANCHOR.installAnchorTs + 26 * 60 * 60 * 1000, // 26h later
      }).map((e) => e.type);
      expect(events).toContain("subscription_cancelled");
      expect(events).not.toContain("day0_trial_cancelled");
    });

    it("emits subscription_cancelled when unsubscribeDetectedAt newly appears", () => {
      const prev = customerInfoFixture({ active: true, unsubscribeDetectedAt: null });
      const next = customerInfoFixture({
        active: true,
        unsubscribeDetectedAt: "2024-01-02T00:00:00Z",
      });
      const events = diffCustomerInfo(prev, next, ANCHOR, {
        now: ANCHOR.installAnchorTs + 3 * 60 * 60 * 1000,
      }).map((e) => e.type);
      expect(events).toContain("subscription_cancelled");
      expect(events).not.toContain("day0_trial_cancelled");
    });

    it("emits subscription_refunded when a subscription's refundedAt newly appears", () => {
      const prev = customerInfoFixture({ active: true, refundedAt: null });
      const next = customerInfoFixture({ active: true, refundedAt: "2024-01-03T00:00:00Z" });
      const events = diffCustomerInfo(prev, next, ANCHOR).map((e) => e.type);
      expect(events).toContain("subscription_refunded");
    });

    it("emits nothing when nothing changed", () => {
      const prev = customerInfoFixture({ active: true });
      const next = customerInfoFixture({ active: true });
      expect(diffCustomerInfo(prev, next, ANCHOR)).toEqual([]);
    });

    it("handles null/undefined inputs safely", () => {
      const events = diffCustomerInfo(null, customerInfoFixture({ active: true }), ANCHOR).map(
        (e) => e.type
      );
      expect(events).toEqual([]);
      expect(() => diffCustomerInfo(undefined, undefined, ANCHOR)).not.toThrow();
    });
  });
});

describe("funnel-events: persistent RevenueCat observations", () => {
  const anchor = { ...ANCHOR, installAnchorTs: firstRequest };
  const store = new Map<string, unknown>();
  const exposure = { experimentKey: "pricing", variant: "a", offeringId: "monthly" };
  const lookup = jest.fn(() => ({ ...exposure, unrelated: "sensitive" }));
  const observe = (options: Parameters<typeof customerInfoFixture>[0]) =>
    observeCustomerInfo(customerInfoFixture(options), anchor, lookup);
  const crumbs = () => addBreadcrumbSpy.mock.calls.map(([item]) => item.message);

  beforeEach(() => {
    store.clear();
    mockUser = null;
    jest.clearAllMocks();
    jest.mocked(arePaywallsEnabled).mockReturnValue(true);
    (storage.get as jest.Mock).mockImplementation((key: string) => store.get(key));
    (storage.set as jest.Mock).mockImplementation((key: string, value: unknown) =>
      store.set(key, value)
    );
    resetFunnelEventStateForTesting();
  });

  it("counts a cold trial conversion once at purchase time, without retaining customer or receipt data", async () => {
    await observe({});
    await observe({ active: true, periodType: "TRIAL" });
    expect(crumbs()).toEqual(["funnel:entitlement_changed", "funnel:trial_started"]);
    resetFunnelEventStateForTesting();
    const paid = {
      active: true,
      request: firstRequest + 7000,
      purchased: firstRequest + 4000,
      original: firstRequest + 1000,
    };
    await Promise.all([observe(paid), observe(paid)]);
    resetFunnelEventStateForTesting();
    await observe({ active: true, periodType: "TRIAL" }); // late cached update
    await observe({ ...paid, request: firstRequest + 9000 });
    expect(captureMessageSpy).toHaveBeenCalledTimes(1);
    expect(captureMessageSpy).toHaveBeenCalledWith(
      "funnel:paid_converted",
      expect.objectContaining({
        extra: expect.objectContaining({ ...exposure, eventTs: paid.purchased }),
      })
    );
    const scope = await customerScope(customerInfoFixture(), anchor);
    expect(scope).toMatch(/^[a-f0-9]{64}$/);
    expect(lookup).toHaveBeenCalledWith("pro_monthly", scope);
    expect(JSON.stringify([...store])).not.toMatch(
      /user-1|pro_monthly|entitlements|subscriptionsByProductIdentifier|install-abc/
    );
    expect(JSON.stringify(captureMessageSpy.mock.calls)).not.toContain(scope);
    expect(JSON.stringify(captureMessageSpy.mock.calls)).not.toContain("sensitive");
  });

  it("counts genuine purchases independently when two customers use one install", async () => {
    await observe({});
    await observe({ active: true });
    await observe({ customer: "other" });
    await observe({ customer: "other", active: true });
    await observe({ active: true, request: firstRequest + 4000 });
    expect(captureMessageSpy).toHaveBeenCalledTimes(2);
    expect(crumbs()).toEqual(["funnel:entitlement_changed", "funnel:entitlement_changed"]);
  });

  it("separates signed-in accounts even when the SDK's original customer ID stays the same", async () => {
    const info = customerInfoFixture();
    const guest = await customerScope(info, anchor);
    mockUser = { id: "account-a", isAnonymous: false };
    const alice = await customerScope(info, anchor);
    await observe({ active: true, periodType: "TRIAL" });
    mockUser = { id: "account-b", isAnonymous: false };
    const bob = await customerScope(info, anchor);
    await observe({ active: true, request: firstRequest + 5000, purchased: firstRequest + 4000 });
    expect(new Set([guest, alice, bob]).size).toBe(3);
    expect(captureMessageSpy).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
    expect(store.size).toBe(2);
    expect(JSON.stringify([...store])).not.toMatch(/account-a|account-b/);
    mockUser = null;
    expect(await customerScope(info, anchor)).toBe(guest);
  });

  it("baselines each account and install, leaving restored, shared or undated access out of conversions", async () => {
    await observe({ active: true, periodType: "TRIAL" });
    await observe({ customer: "other", active: true });
    await observe({ customer: "unpaid" });
    expect(crumbs()).toEqual([]);
    expect(captureMessageSpy).not.toHaveBeenCalled();
    const scope = await customerScope(customerInfoFixture(), anchor);
    expect(
      await customerScope(customerInfoFixture(), { ...anchor, installId: "another" })
    ).not.toBe(scope);
    await observe({ customer: "unpaid", active: true, purchased: firstRequest - 2000 });
    await observe({ customer: "renewed" });
    await observe({ customer: "renewed", active: true, original: firstRequest - 1000 });
    await observe({ customer: "shared" });
    await observe({ customer: "shared", active: true, family: true });
    await observe({ customer: "missing" });
    const missing = customerInfoFixture({ active: true, customer: "missing" });
    Object.assign(missing.entitlements.active.Pro!, {
      latestPurchaseDate: "",
      latestPurchaseDateMillis: null,
    });
    await observeCustomerInfo(missing, anchor, lookup);
    expect(captureMessageSpy).not.toHaveBeenCalled();
    expect(crumbs().every((event) => event === "funnel:entitlement_changed")).toBe(true);
    expect(
      diffCustomerInfo(
        customerInfoFixture(),
        customerInfoFixture({ active: true, customer: "other" }),
        anchor
      )
    ).toEqual([]);
  });

  it("uses the unsubscribe time when reopening after Day 0 and skips cancellation on later expiry", async () => {
    const trial = { active: true, periodType: "TRIAL" };
    await observe(trial);
    resetFunnelEventStateForTesting();
    await observe({
      ...trial,
      request: firstRequest + 2 * DAY0_WINDOW_MS,
      unsubscribeDetectedAt: iso(firstRequest + 3600000),
    });
    await observe({ request: firstRequest + 3 * DAY0_WINDOW_MS });
    expect(crumbs()).toEqual(["funnel:subscription_cancelled", "funnel:day0_trial_cancelled"]);
    expect(addBreadcrumbSpy.mock.calls[0]![0].data).toMatchObject({
      ...exposure,
      eventTs: firstRequest + 3600000,
    });
  });

  it("detects a cold refund once even after losing access, without inventing a cancellation", async () => {
    await observe({ active: true });
    resetFunnelEventStateForTesting();
    const refund = { refundedAt: iso(firstRequest + 3000), request: firstRequest + 4000 };
    await observe(refund);
    resetFunnelEventStateForTesting();
    await observe({ ...refund, request: firstRequest + 5000 });
    expect(crumbs()).toEqual([]);
    expect(captureMessageSpy).toHaveBeenCalledTimes(1);
    expect(captureMessageSpy).toHaveBeenCalledWith(
      "funnel:subscription_refunded",
      expect.objectContaining({
        extra: expect.objectContaining({ ...exposure, eventTs: firstRequest + 3000 }),
      })
    );
  });

  it("stays dormant with billing paused and recovers from failed storage without a false purchase", async () => {
    jest.mocked(arePaywallsEnabled).mockReturnValue(false);
    await observe({});
    expect(storage.get).not.toHaveBeenCalled();
    jest.mocked(arePaywallsEnabled).mockReturnValue(true);
    (storage.get as jest.Mock).mockImplementationOnce(() => {
      throw new Error("unavailable");
    });
    await observe({});
    await observe({ active: true });
    expect(store.size).toBe(1);
    expect(captureMessageSpy).not.toHaveBeenCalled();
  });
});

describe("funnel-events: buildFunnelEvent", () => {
  it("stamps install anchor + eventTs + discriminator alias", () => {
    const evt = buildFunnelEvent("trial_started", {
      triggerSource: "camera_capture",
      now: 5_000_000,
    });
    expect(evt.type).toBe("trial_started");
    expect(evt.event).toBe("trial_started");
    expect(evt.installId).toBe(ANCHOR.installId);
    expect(evt.installAnchorTs).toBe(ANCHOR.installAnchorTs);
    expect(evt.eventTs).toBe(5_000_000);
    expect(evt.triggerSource).toBe("camera_capture");
  });

  it("threads detail fields through", () => {
    const evt = buildFunnelEvent("paid_converted", { detail: { productId: "pro_yearly" } });
    expect(evt.productId).toBe("pro_yearly");
  });
});

describe("funnel-events: emitFunnelEvent (fan-out + safety)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(arePaywallsEnabled).mockReturnValue(true);
    resetFunnelEventStateForTesting();
  });

  it("forwards non-terminal events to Sentry as breadcrumbs", () => {
    emitFunnelEvent("paywall_presented", { triggerSource: "camera_capture" });
    expect(addBreadcrumbSpy).toHaveBeenCalledTimes(1);
    expect(captureMessageSpy).not.toHaveBeenCalled();
    const crumb = addBreadcrumbSpy.mock.calls[0]![0];
    expect(crumb.category).toBe("funnel");
    expect(crumb.message).toBe("funnel:paywall_presented");
    expect(crumb.data).toMatchObject({
      type: "paywall_presented",
      triggerSource: "camera_capture",
    });
  });

  it("forwards terminal events to Sentry as captureMessage", () => {
    emitFunnelEvent("paid_converted");
    expect(captureMessageSpy).toHaveBeenCalledTimes(1);
    expect(addBreadcrumbSpy).not.toHaveBeenCalled();
  });

  it("fans out to BOTH Sentry and RevenueCat in a single call", async () => {
    emitFunnelEvent("trial_started", { triggerSource: "recipe_start_cooking" });
    expect(addBreadcrumbSpy).toHaveBeenCalledTimes(1);
    // RevenueCat fan-out is async (dynamic import); flush.
    await Promise.resolve();
    await Promise.resolve();
    expect(setAttributesMock).toHaveBeenCalled();
    const attrs = setAttributesMock.mock.calls[setAttributesMock.mock.calls.length - 1]![0];
    expect(attrs["funnel_trial_started_ts"]).toBeDefined();
  });

  it("skips the RevenueCat sink when paywalls are disabled", async () => {
    jest.mocked(arePaywallsEnabled).mockReturnValue(false);

    emitFunnelEvent("session_start");
    await Promise.resolve();
    await Promise.resolve();

    expect(addBreadcrumbSpy).toHaveBeenCalledTimes(1);
    expect(setAttributesMock).not.toHaveBeenCalled();
  });

  it("is idempotent for terminal events (paid_converted fires once)", () => {
    const first = emitFunnelEvent("paid_converted");
    const second = emitFunnelEvent("paid_converted");
    expect(first).not.toBeNull();
    expect(second).toBeNull();
    expect(captureMessageSpy).toHaveBeenCalledTimes(1);
  });

  it("does not throw when Sentry.addBreadcrumb throws", () => {
    addBreadcrumbSpy.mockImplementation(() => {
      throw new Error("sentry down");
    });
    expect(() => emitFunnelEvent("paywall_dismissed")).not.toThrow();
  });

  it("does not throw when Purchases.setAttributes throws", async () => {
    setAttributesMock.mockImplementation(() => {
      throw new Error("rc down");
    });
    expect(() => emitFunnelEvent("paywall_dismissed")).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
  });

  it("does not leave a rejected Purchases.setAttributes call unhandled", async () => {
    setAttributesMock.mockRejectedValue(
      new Error(
        "There is no singleton instance. Make sure you configure Purchases before trying to get the default instance."
      )
    );
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      emitFunnelEvent("session_start");
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    expect(unhandled).toEqual([]);
    expect(setAttributesMock).toHaveBeenCalled();
  });

  it("emitPaywallPresented emits the presented event with the trigger source", () => {
    emitPaywallPresented("ingredient_confirmation");
    expect(addBreadcrumbSpy).toHaveBeenCalledTimes(1);
    expect(addBreadcrumbSpy.mock.calls[0]![0].data).toMatchObject({
      type: "paywall_presented",
      triggerSource: "ingredient_confirmation",
    });
  });
});

describe("funnel-events: no-op safety without anchor", () => {
  // Cover the case where the anchor cannot be materialized — getInstallAnchor
  // should still produce an anchor from the (mocked) storage, so this is the
  // happy path; the throw-guard lives in emitFunnelEvent's try/catch.
  it("returns null from emitFunnelEvent if a terminal event already fired", () => {
    resetFunnelEventStateForTesting();
    emitFunnelEvent("subscription_refunded");
    expect(emitFunnelEvent("subscription_refunded")).toBeNull();
  });
});

// Compile-time guard that FunnelEventType is the closed set the issue requires.
const _EXPECTED_EVENT_TYPES: FunnelEventType[] = [
  "app_first_open",
  "session_start",
  "paywall_presented",
  "paywall_dismissed",
  "paywall_error",
  "trial_started",
  "paid_converted",
  "day0_trial_cancelled",
  "subscription_cancelled",
  "subscription_refunded",
  "entitlement_changed",
  "expiring_nudge_shown",
  "expiring_nudge_engaged",
  "expiring_nudge_dismissed",
];
void _EXPECTED_EVENT_TYPES;

describe("funnel-events: expiring-ingredient nudge lifecycle (#726)", () => {
  beforeEach(() => {
    addBreadcrumbSpy.mockClear();
    captureMessageSpy.mockClear();
  });

  it("emitExpiringNudgeShown emits a breadcrumb with surface + expiringCount", () => {
    emitExpiringNudgeShown("in_app_section", 3);
    expect(addBreadcrumbSpy).toHaveBeenCalledTimes(1);
    expect(addBreadcrumbSpy.mock.calls[0]![0].data).toMatchObject({
      type: "expiring_nudge_shown",
      surface: "in_app_section",
      expiringCount: 3,
    });
  });

  it("emitExpiringNudgeEngaged includes recipeId detail when provided", () => {
    emitExpiringNudgeEngaged("reengagement_notification", { recipeId: "r-42" });
    expect(addBreadcrumbSpy).toHaveBeenCalledTimes(1);
    expect(addBreadcrumbSpy.mock.calls[0]![0].data).toMatchObject({
      type: "expiring_nudge_engaged",
      surface: "reengagement_notification",
      recipeId: "r-42",
    });
  });

  it("emitExpiringNudgeDismissed fires once per surface (no dedup — non-terminal)", () => {
    emitExpiringNudgeDismissed("in_app_section");
    emitExpiringNudgeDismissed("in_app_section");
    // Non-terminal: every occurrence is a data point.
    expect(addBreadcrumbSpy).toHaveBeenCalledTimes(2);
    expect(addBreadcrumbSpy.mock.calls[1]![0].data).toMatchObject({
      type: "expiring_nudge_dismissed",
      surface: "in_app_section",
    });
  });

  it("does not captureMessage for nudge events (breadcrumbs only, not terminal)", () => {
    emitExpiringNudgeShown("in_app_section", 1);
    emitExpiringNudgeEngaged("in_app_section");
    emitExpiringNudgeDismissed("in_app_section");
    expect(captureMessageSpy).not.toHaveBeenCalled();
  });
});
