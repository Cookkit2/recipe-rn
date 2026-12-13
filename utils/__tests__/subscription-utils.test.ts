import { resolveOffering } from "~/lib/experiments/paywallOffering";
import { customerScope, emitFunnelEvent } from "~/lib/analytics/funnel-events";
import { presentPaywall, presentPaywallIfNeeded, readEntitlement } from "../subscription-utils";
import { arePaywallsEnabled } from "../paywall-flags";
import { log } from "../logger";
import { setStatusBarStyle } from "expo-status-bar";
import { invalidateSubscriptionEntitlementsQuery } from "~/lib/subscription-query-sync";
import Purchases from "react-native-purchases";
import RevenueCatUI, { PAYWALL_RESULT } from "react-native-purchases-ui";

jest.mock("~/lib/experiments/paywallOffering", () => ({ resolveOffering: jest.fn() }));
jest.mock("~/lib/experiments/useExperiment", () => ({ trackExperimentExposure: jest.fn() }));
jest.mock("~/lib/experiments/purchaseAttribution", () => ({
  beginOfferPresentation: () => jest.fn(),
}));
jest.mock("~/lib/install-anchor", () => ({ getInstallAnchor: () => ({ installId: "demo" }) }));
jest.mock("../paywall-flags", () => ({ arePaywallsEnabled: jest.fn(() => true) }));

jest.mock("react-native-purchases", () => {
  return {
    getCustomerInfo: jest.fn(),
    getOfferings: jest.fn(),
    default: {
      getCustomerInfo: jest.fn(),
      getOfferings: jest.fn(),
    },
  };
});
jest.mock("react-native-purchases-ui", () => {
  return {
    PAYWALL_RESULT: {
      NOT_PRESENTED: "NOT_PRESENTED",
      ERROR: "ERROR",
      CANCELLED: "CANCELLED",
      PURCHASED: "PURCHASED",
      RESTORED: "RESTORED",
    },
    presentPaywall: jest.fn(),
    presentPaywallIfNeeded: jest.fn(),
    default: {
      presentPaywall: jest.fn(),
      presentPaywallIfNeeded: jest.fn(),
    },
  };
});
jest.mock("../logger");
jest.mock("~/lib/subscription-query-sync", () => ({
  invalidateSubscriptionEntitlementsQuery: jest.fn(),
}));
// Mock the funnel-analytics path so this test (which exercises the paywall
// switch) does not pull in the MMKV storage chain via lib/install-anchor.
jest.mock("~/lib/analytics/funnel-events", () => ({
  customerScope: jest.fn(async () => "test-scope"),
  observeCustomerInfo: jest.fn(async () => {}),
  emitPaywallPresented: jest.fn(),
  emitFunnelEvent: jest.fn(),
  paywallResultToEvent: jest.fn((result) => ({ type: "trial_started", triggerSource: "unknown" })),
}));
jest.mock("expo-status-bar", () => ({
  setStatusBarStyle: jest.fn(),
}));

describe("subscription-utils", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(arePaywallsEnabled).mockReturnValue(true);
  });

  it("does not read RevenueCat entitlements when paywalls are disabled", async () => {
    jest.mocked(arePaywallsEnabled).mockReturnValue(false);

    expect(await readEntitlement()).toBeNull();
    expect(Purchases.getCustomerInfo).not.toHaveBeenCalled();
  });

  it("returns null without calling getCustomerInfo when Purchases is not configured", async () => {
    const purchases = Purchases as typeof Purchases & { isConfigured?: jest.Mock };
    const previous = purchases.isConfigured;
    purchases.isConfigured = jest.fn().mockResolvedValue(false);

    try {
      expect(await readEntitlement()).toBeNull();
      expect(purchases.isConfigured).toHaveBeenCalled();
      expect(Purchases.getCustomerInfo).not.toHaveBeenCalled();
      expect(log.error).not.toHaveBeenCalled();
    } finally {
      purchases.isConfigured = previous;
    }
  });

  it("reads the Pro entitlement when Purchases is configured", async () => {
    const purchases = Purchases as typeof Purchases & { isConfigured?: jest.Mock };
    const previous = purchases.isConfigured;
    purchases.isConfigured = jest.fn().mockResolvedValue(true);
    const entitlement = { identifier: "Pro" };
    (Purchases.getCustomerInfo as jest.Mock).mockResolvedValueOnce({
      entitlements: { active: { Pro: entitlement } },
    });

    try {
      expect(await readEntitlement()).toEqual(entitlement);
      expect(Purchases.getCustomerInfo).toHaveBeenCalled();
    } finally {
      purchases.isConfigured = previous;
    }
  });

  describe("presentPaywall", () => {
    it("allows the action without presenting or recording a purchase when disabled", async () => {
      jest.mocked(arePaywallsEnabled).mockReturnValue(false);

      expect(await presentPaywall()).toBe(true);
      expect(RevenueCatUI.presentPaywall).not.toHaveBeenCalled();
      expect(invalidateSubscriptionEntitlementsQuery).not.toHaveBeenCalled();
    });

    it("should return false when NOT_PRESENTED", async () => {
      (RevenueCatUI.presentPaywall as jest.Mock).mockResolvedValueOnce(
        PAYWALL_RESULT.NOT_PRESENTED
      );
      const result = await presentPaywall();
      expect(result).toBe(false);
      expect(invalidateSubscriptionEntitlementsQuery).toHaveBeenCalled();
    });

    it("should return false when ERROR", async () => {
      (RevenueCatUI.presentPaywall as jest.Mock).mockResolvedValueOnce(PAYWALL_RESULT.ERROR);
      const result = await presentPaywall();
      expect(result).toBe(false);
      expect(invalidateSubscriptionEntitlementsQuery).not.toHaveBeenCalled();
    });

    it("should return false when CANCELLED", async () => {
      (RevenueCatUI.presentPaywall as jest.Mock).mockResolvedValueOnce(PAYWALL_RESULT.CANCELLED);
      const result = await presentPaywall();
      expect(result).toBe(false);
      expect(invalidateSubscriptionEntitlementsQuery).not.toHaveBeenCalled();
    });

    it("should return true when PURCHASED", async () => {
      (RevenueCatUI.presentPaywall as jest.Mock).mockResolvedValueOnce(PAYWALL_RESULT.PURCHASED);
      const result = await presentPaywall();
      expect(result).toBe(true);
      expect(invalidateSubscriptionEntitlementsQuery).toHaveBeenCalled();
    });

    it("should return true when RESTORED", async () => {
      (RevenueCatUI.presentPaywall as jest.Mock).mockResolvedValueOnce(PAYWALL_RESULT.RESTORED);
      const result = await presentPaywall();
      expect(result).toBe(true);
      expect(invalidateSubscriptionEntitlementsQuery).toHaveBeenCalled();
    });

    it("should return false when unknown result", async () => {
      (RevenueCatUI.presentPaywall as jest.Mock).mockResolvedValueOnce("UNKNOWN_RESULT");
      const result = await presentPaywall();
      expect(result).toBe(false);
    });
  });

  describe("presentPaywallIfNeeded", () => {
    it("allows the action without accessing RevenueCat when disabled", async () => {
      jest.mocked(arePaywallsEnabled).mockReturnValue(false);

      expect(await presentPaywallIfNeeded()).toBe(true);
      expect(Purchases.getCustomerInfo).not.toHaveBeenCalled();
      expect(RevenueCatUI.presentPaywallIfNeeded).not.toHaveBeenCalled();
      expect(setStatusBarStyle).not.toHaveBeenCalled();
    });

    it("should return true when customer already has active subscription", async () => {
      const mockCustomerInfo = {
        entitlements: {
          active: {
            Pro: true,
          },
        },
      };
      (Purchases.getCustomerInfo as jest.Mock).mockResolvedValueOnce(mockCustomerInfo);

      const result = await presentPaywallIfNeeded();

      expect(result).toBe(true);
      expect(log.info).toHaveBeenCalledWith(
        "User already has active subscription, skipping paywall"
      );
      expect(invalidateSubscriptionEntitlementsQuery).toHaveBeenCalled();
      expect(RevenueCatUI.presentPaywallIfNeeded).not.toHaveBeenCalled();
    });

    it.each(["control", "harder_paywall"])(
      "applies the %s decision only after an eligible presentation",
      async (variant) => {
        const offering = { identifier: variant, availablePackages: [] };
        (Purchases.getCustomerInfo as jest.Mock).mockResolvedValueOnce({
          originalAppUserId: "rc-customer",
          entitlements: { active: {} },
        });
        (resolveOffering as jest.Mock).mockReturnValueOnce({
          key: "harder_paywall",
          variant,
          offering,
        });
        (RevenueCatUI.presentPaywallIfNeeded as jest.Mock).mockResolvedValueOnce(
          PAYWALL_RESULT.CANCELLED
        );
        const granted = await presentPaywallIfNeeded({
          advisory: true,
          triggerSource: "ingredient_confirmation",
        });
        expect(granted).toBe(variant === "control");
        expect(resolveOffering).toHaveBeenCalledWith("rc-customer");
        expect(RevenueCatUI.presentPaywallIfNeeded).toHaveBeenCalledWith(
          expect.objectContaining({ offering })
        );
        expect(emitFunnelEvent).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            detail: expect.objectContaining({
              experimentKey: "harder_paywall",
              variant,
              offeringId: variant,
            }),
          })
        );
      }
    );

    it("should return false when paywall is NOT_PRESENTED", async () => {
      const mockCustomerInfo = {
        entitlements: {
          active: {},
        },
      };
      (Purchases.getCustomerInfo as jest.Mock).mockResolvedValueOnce(mockCustomerInfo);
      (RevenueCatUI.presentPaywallIfNeeded as jest.Mock).mockResolvedValueOnce(
        PAYWALL_RESULT.NOT_PRESENTED
      );

      const result = await presentPaywallIfNeeded();

      expect(result).toBe(false);
      expect(log.info).toHaveBeenCalledWith("Paywall not presented");
      expect(invalidateSubscriptionEntitlementsQuery).toHaveBeenCalled();
      expect(setStatusBarStyle).toHaveBeenCalledWith("light", true);
      expect(setStatusBarStyle).toHaveBeenCalledWith("auto", true);
    });

    it("should return false when paywall ERROR", async () => {
      const mockCustomerInfo = {
        entitlements: {
          active: {},
        },
      };
      (Purchases.getCustomerInfo as jest.Mock).mockResolvedValueOnce(mockCustomerInfo);
      (RevenueCatUI.presentPaywallIfNeeded as jest.Mock).mockResolvedValueOnce(
        PAYWALL_RESULT.ERROR
      );

      const result = await presentPaywallIfNeeded();

      expect(result).toBe(false);
      expect(log.error).toHaveBeenCalledWith("Paywall error");
    });

    it("should return false when paywall CANCELLED", async () => {
      const mockCustomerInfo = {
        entitlements: {
          active: {},
        },
      };
      (Purchases.getCustomerInfo as jest.Mock).mockResolvedValueOnce(mockCustomerInfo);
      (RevenueCatUI.presentPaywallIfNeeded as jest.Mock).mockResolvedValueOnce(
        PAYWALL_RESULT.CANCELLED
      );

      const result = await presentPaywallIfNeeded();

      expect(result).toBe(false);
      expect(log.info).toHaveBeenCalledWith("Paywall cancelled by user");
    });

    it("should return true when paywall PURCHASED", async () => {
      const mockCustomerInfo = {
        entitlements: {
          active: {},
        },
      };
      (Purchases.getCustomerInfo as jest.Mock).mockResolvedValueOnce(mockCustomerInfo);
      (RevenueCatUI.presentPaywallIfNeeded as jest.Mock).mockResolvedValueOnce(
        PAYWALL_RESULT.PURCHASED
      );

      const result = await presentPaywallIfNeeded();

      expect(result).toBe(true);
      expect(log.info).toHaveBeenCalledWith("User purchased subscription");
      expect(invalidateSubscriptionEntitlementsQuery).toHaveBeenCalled();
    });

    it("should return true when paywall RESTORED", async () => {
      const mockCustomerInfo = {
        entitlements: {
          active: {},
        },
      };
      (Purchases.getCustomerInfo as jest.Mock).mockResolvedValueOnce(mockCustomerInfo);
      (RevenueCatUI.presentPaywallIfNeeded as jest.Mock).mockResolvedValueOnce(
        PAYWALL_RESULT.RESTORED
      );

      const result = await presentPaywallIfNeeded();

      expect(result).toBe(true);
      expect(log.info).toHaveBeenCalledWith("User restored subscription");
      expect(invalidateSubscriptionEntitlementsQuery).toHaveBeenCalled();
    });

    it("should return false when paywall result is unknown", async () => {
      const mockCustomerInfo = {
        entitlements: {
          active: {},
        },
      };
      (Purchases.getCustomerInfo as jest.Mock).mockResolvedValueOnce(mockCustomerInfo);
      (RevenueCatUI.presentPaywallIfNeeded as jest.Mock).mockResolvedValueOnce("UNKNOWN_RESULT");

      const result = await presentPaywallIfNeeded();

      expect(result).toBe(false);
      expect(log.warn).toHaveBeenCalledWith("Unknown paywall result:", "UNKNOWN_RESULT");
    });

    it("should return false when customer info throws an error", async () => {
      const error = new Error("Mocked error");
      (Purchases.getCustomerInfo as jest.Mock).mockRejectedValueOnce(error);

      const result = await presentPaywallIfNeeded();

      expect(result).toBe(false);
      expect(log.error).toHaveBeenCalledWith("Error in presentPaywallIfNeeded:", error);
    });
  });
});

it("a stalled analytics scope does not delay access to the native paywall", async () => {
  (Purchases.getCustomerInfo as jest.Mock).mockResolvedValueOnce({
    originalAppUserId: "demo",
    entitlements: { active: {} },
  });
  (customerScope as jest.Mock).mockReturnValueOnce(new Promise(() => {}));
  (RevenueCatUI.presentPaywallIfNeeded as jest.Mock).mockResolvedValueOnce(
    PAYWALL_RESULT.PURCHASED
  );
  const result = await Promise.race([
    presentPaywallIfNeeded(),
    new Promise((resolve) => setImmediate(() => resolve("delayed"))),
  ]);
  expect(result).toBe(true);
});
