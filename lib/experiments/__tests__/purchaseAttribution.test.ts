import { storage } from "~/data";
import type { OfferingChoice } from "../paywallOffering";
import { beginOfferPresentation, lookupPurchase } from "../purchaseAttribution";

jest.mock("~/data", () => {
  const map = new Map<string, unknown>();
  return {
    storage: {
      get: (key: string) => map.get(key),
      set: jest.fn((key, value) => map.set(key, value)),
      delete: (key: string) => map.delete(key),
    },
  };
});

const choice = {
  key: "long_trial",
  variant: "control",
  offering: { identifier: "default", availablePackages: [{ product: { identifier: "annual" } }] },
} as unknown as OfferingChoice;
const expected = { experimentKey: "long_trial", variant: "control", offeringId: "default" };

it("allows the native listener to run before the purchase UI returns and preserves the actual product on relaunch", () => {
  const end = beginOfferPresentation("scope1", choice);
  expect(lookupPurchase("annual", "scope1")).toEqual(expected);
  expect(lookupPurchase("monthly", "scope1")).toBeUndefined();
  expect(lookupPurchase("annual", "scope2")).toBeUndefined();
  end(true);
  expect(lookupPurchase("annual", "scope1")).toEqual(expected);
  expect(storage.set).toHaveBeenCalledTimes(1);
});
it("does not replace a paid attribution with a cancelled or restored paywall", () => {
  beginOfferPresentation("scope3", choice)(true);
  const end = beginOfferPresentation("scope3", { ...choice, variant: "long_trial" });
  end(false);
  expect(lookupPurchase("annual", "scope3")).toEqual(expected);
  beginOfferPresentation("scope4", choice)(false);
  expect(lookupPurchase("annual", "scope4")).toBeUndefined();
  beginOfferPresentation("scope3", null)(true);
  expect(lookupPurchase("annual", "scope3")).toBeUndefined();
});
it("fails safely when storage is unavailable", () => {
  (storage.set as jest.Mock).mockImplementationOnce(() => {
    throw Error("full");
  });
  expect(() => beginOfferPresentation("scope5", choice)(true)).not.toThrow();
  expect(lookupPurchase("annual", "scope5")).toBeUndefined();
});
