import Purchases, { type PurchasesOfferings } from "react-native-purchases";
import { reviewApi } from "~/data/supabase-api/ReviewApi";
import { storage } from "~/data";
import { getExperimentAssignment } from "../useExperiment";
import { resolveOffering } from "../paywallOffering";
jest.mock("~/data", () => ({ storage: { get: jest.fn() } }));
jest.mock("../useExperiment", () => ({ getExperimentAssignment: jest.fn() }));
jest.mock("~/data/supabase-api/ReviewApi", () => ({ reviewApi: { fetchFeatureFlag: jest.fn() } }));
jest.mock("react-native-purchases", () => ({ getOfferings: jest.fn() }));

function config(flags: string[], days = 14) {
  const annual = {
    identifier: "annual",
    product: {
      currencyCode: "MYR",
      price: 20,
      introPrice: { periodNumberOfUnits: days, periodUnit: "DAY", cycles: 1, price: 0 },
    },
  };
  const offer = (identifier: string) => ({ identifier, annual, availablePackages: [annual] });
  jest
    .mocked(reviewApi.fetchFeatureFlag)
    .mockImplementation(async (key) => ({ enabled: flags.includes(key) }));
  jest.mocked(getExperimentAssignment).mockImplementation((key) => key);
  jest.mocked(Purchases.getOfferings).mockResolvedValue({
    current: offer("current"),
    all: Object.fromEntries(flags.map((k) => [k, offer(k)])),
  } as unknown as PurchasesOfferings);
}
beforeEach(() => jest.resetAllMocks());
it("uses the current offer if switches conflict, are off, or the catalog fails", async () => {
  config([]);
  expect(await resolveOffering()).toBeNull();
  config(["long_trial", "harder_paywall"]);
  expect(await resolveOffering()).toBeNull();
  expect(Purchases.getOfferings).not.toHaveBeenCalled();
  config(["annual_default"]);
  jest.mocked(Purchases.getOfferings).mockRejectedValueOnce(Error("offline"));
  expect(await resolveOffering()).toBeNull();
});
it("keeps a control bucket and passes the configured annual treatment", async () => {
  config(["annual_default"]);
  jest.mocked(getExperimentAssignment).mockReturnValueOnce("control");
  expect((await resolveOffering())?.offering.identifier).toBe("current");
  expect((await resolveOffering())?.offering.identifier).toBe("annual_default");
});
it("requires a completed cook for a tighter gate", async () => {
  config(["harder_paywall"]);
  expect(await resolveOffering()).toBeNull();
  (storage.get as jest.Mock).mockReturnValue(true);
  expect((await resolveOffering())?.variant).toBe("harder_paywall");
});
it.each([7, 14, 21, 28])("only selects long trials of 14 to 21 days (%i)", async (days) => {
  config(["long_trial"], days);
  expect((await resolveOffering())?.variant).toBe(
    days === 14 || days === 21 ? "long_trial" : undefined
  );
});
it("does not block a paywall on a hanging flag request", async () => {
  jest.useFakeTimers();
  try {
    jest.mocked(reviewApi.fetchFeatureFlag).mockReturnValue(new Promise(() => {}));
    const pending = resolveOffering();
    jest.advanceTimersByTime(1000);
    await expect(pending).resolves.toBeNull();
  } finally {
    jest.useRealTimers();
  }
});
