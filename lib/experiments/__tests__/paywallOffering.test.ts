import Purchases, { type PurchasesOfferings } from "react-native-purchases";
import { reviewApi } from "~/data/supabase-api/ReviewApi";
import { storage } from "~/data";
import { useAuthStore } from "~/auth/AuthStore";
import { arePaywallsEnabled } from "~/utils/paywall-flags";
import { assignExperiment } from "../assignExperiment";
import { refreshOfferings, resolveOffering } from "../paywallOffering";
jest.mock("~/data", () => ({ storage: { get: jest.fn() } }));
jest.mock("~/auth/AuthStore", () => ({ useAuthStore: { getState: jest.fn() } }));
jest.mock("~/utils/paywall-flags", () => ({ arePaywallsEnabled: jest.fn() }));
jest.mock("~/data/supabase-api/ReviewApi", () => ({ reviewApi: { fetchFeatureFlag: jest.fn() } }));
jest.mock("react-native-purchases", () => ({ getOfferings: jest.fn() }));

function config(flags: string[], days = 14) {
  const offer = (identifier: string) => {
    const annual = {
      identifier: "annual",
      product: {
        identifier: identifier + "-annual",
        currencyCode: "MYR",
        price: 20,
        introPrice: {
          periodNumberOfUnits: identifier === "current" ? 7 : days,
          periodUnit: "DAY",
          cycles: 1,
          price: 0,
        },
      },
    };
    const monthly = {
      identifier: "monthly",
      product: { identifier: "monthly", currencyCode: "MYR", price: 4 },
    };
    return { identifier, annual, monthly, availablePackages: [annual, monthly] };
  };
  const all = Object.fromEntries(flags.map((k) => [k, offer(k)]));
  const offers = { current: offer("current"), all };
  jest
    .mocked(reviewApi.fetchFeatureFlag)
    .mockImplementation(async (key) => ({ enabled: flags.includes(key), isAvailable: true }));
  jest.mocked(Purchases.getOfferings).mockResolvedValue(offers as unknown as PurchasesOfferings);
  return offers;
}
function account(id?: string) {
  (useAuthStore.getState as jest.Mock).mockReturnValue({
    user: id ? { id, isAnonymous: false } : null,
  });
}
function memberFor(key: string, variant = key) {
  for (let i = 0; i < 100; i++) {
    const id = "account-" + i;
    if (assignExperiment("cookkit:" + id, key, ["control", key]) === variant) return id;
  }
  throw Error("Could not select a fixture");
}
beforeEach(async () => {
  jest.resetAllMocks();
  await refreshOfferings();
  jest.mocked(arePaywallsEnabled).mockReturnValue(true);
  account();
});
it("does not fetch flags or offers with paused billing", async () => {
  config(["annual_default"]);
  jest.mocked(arePaywallsEnabled).mockReturnValue(false);
  await refreshOfferings();
  expect(resolveOffering("customer")).toBeNull();
  expect(reviewApi.fetchFeatureFlag).not.toHaveBeenCalled();
  expect(Purchases.getOfferings).not.toHaveBeenCalled();
});
it("uses the normal path when switches conflict, are unavailable, or the catalog fails", async () => {
  config([]);
  await refreshOfferings();
  expect(resolveOffering("customer")).toBeNull();
  config(["long_trial", "harder_paywall"]);
  await refreshOfferings();
  expect(resolveOffering("customer")).toBeNull();
  config(["long_trial"]);
  jest
    .mocked(reviewApi.fetchFeatureFlag)
    .mockResolvedValueOnce({ enabled: false, isAvailable: false });
  await refreshOfferings();
  expect(resolveOffering("customer")).toBeNull();
  expect(Purchases.getOfferings).not.toHaveBeenCalled();
  config(["annual_default"]);
  jest.mocked(Purchases.getOfferings).mockRejectedValueOnce(Error("offline"));
  await refreshOfferings();
  expect(resolveOffering("customer")).toBeNull();
});
it("keeps the current account's bucket across fresh installs and rolls back on refresh", async () => {
  config(["long_trial"]);
  const id = memberFor("long_trial");
  account(id);
  await refreshOfferings();
  expect(resolveOffering("$RCAnonymousID:old")?.variant).toBe("long_trial");
  await refreshOfferings();
  expect(resolveOffering("$RCAnonymousID:reinstalled")?.variant).toBe("long_trial");
  account(memberFor("long_trial", "control"));
  expect(resolveOffering("$RCAnonymousID:old")?.offering.identifier).toBe("current");
  account();
  expect(resolveOffering("$RCAnonymousID:old")).toBeNull();
  expect(resolveOffering("stable-rc-account")?.key).toBe("long_trial");
  config([]);
  await refreshOfferings();
  expect(resolveOffering("stable-rc-account")).toBeNull();
});
it("requires the annual offer to be first and keeps a monthly alternative", async () => {
  account(memberFor("annual_default"));
  const treatment = config(["annual_default"]).all.annual_default!;
  await refreshOfferings();
  expect(resolveOffering("customer")?.variant).toBe("annual_default");
  treatment.availablePackages.reverse();
  await refreshOfferings();
  expect(resolveOffering("customer")).toBeNull();
  treatment.availablePackages.shift();
  await refreshOfferings();
  expect(resolveOffering("customer")).toBeNull();
});
it("checks the first cook at presentation even if it happened after prefetch", async () => {
  account(memberFor("harder_paywall"));
  config(["harder_paywall"]);
  await refreshOfferings();
  expect(resolveOffering("customer")).toBeNull();
  (storage.get as jest.Mock).mockReturnValue(true);
  expect(resolveOffering("customer")?.variant).toBe("harder_paywall");
});
it.each([7, 14, 21, 28])(
  "only selects a longer free introductory offer of 14 to 21 days (%i)",
  async (days) => {
    account(memberFor("long_trial"));
    const offers = config(["long_trial"], days);
    await refreshOfferings();
    expect(resolveOffering("customer")?.variant).toBe(
      days === 14 || days === 21 ? "long_trial" : undefined
    );
    offers.current.annual.product.introPrice.periodNumberOfUnits = days;
    await refreshOfferings();
    expect(resolveOffering("customer")).toBeNull();
  }
);
it("reads Android's selected free phase and verifies the actual renewal price", async () => {
  account(memberFor("long_trial"));
  const offers = config(["long_trial"]);
  const product = offers.all.long_trial!.annual.product;
  const option = {
    freePhase: {
      billingPeriod: { unit: "WEEK", value: 2 },
      billingCycleCount: 1,
      price: { amountMicros: 0 },
    },
    fullPricePhase: { price: { amountMicros: 20000000, currencyCode: "MYR" } },
  };
  Object.assign(product, { introPrice: null, defaultOption: option });
  await refreshOfferings();
  expect(resolveOffering("customer")?.variant).toBe("long_trial");
  option.fullPricePhase.price.amountMicros = 29000000;
  await refreshOfferings();
  expect(resolveOffering("customer")).toBeNull();
});
it("never waits at presentation, expires old settings and ignores late responses", async () => {
  jest.useFakeTimers();
  try {
    config(["annual_default"]);
    await refreshOfferings();
    expect(resolveOffering("customer")).not.toBeNull();
    jest.advanceTimersByTime(5 * 60_000);
    expect(resolveOffering("customer")).toBeNull();
    let finish!: (value: { enabled: boolean; isAvailable: boolean }) => void;
    jest.mocked(reviewApi.fetchFeatureFlag).mockReturnValueOnce(
      new Promise((r) => {
        finish = r;
      })
    );
    const old = refreshOfferings();
    expect(resolveOffering("customer")).toBeNull();
    config([]);
    await refreshOfferings();
    finish({ enabled: true, isAvailable: true });
    await old;
    expect(resolveOffering("customer")).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});
