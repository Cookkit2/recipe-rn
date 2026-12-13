import type { CustomerInfo } from "react-native-purchases";
import { activePro, PRO_ENTITLEMENT_ID } from "../pro-entitlement";

const info = (active: Record<string, unknown>) =>
  ({ entitlements: { active } }) as unknown as CustomerInfo;
it("recognizes the annual Test Store receipt after purchase and restore without granting production access for that alias", () => {
  const test = { identifier: "DoneDish Pro", isSandbox: true };
  expect(activePro(info({ "DoneDish Pro": test }))).toBe(test);
  expect(activePro(info({ "DoneDish Pro": { ...test, isSandbox: false } }))).toBeNull();
  expect(activePro(info({ "DoneDish Pro": { identifier: "DoneDish Pro" } }))).toBeNull();
  expect(activePro(info({}))).toBeNull();
  const canonical = { identifier: "Cookkit Pro", isSandbox: false };
  expect(activePro(info({ [PRO_ENTITLEMENT_ID]: canonical, "DoneDish Pro": test }))).toBe(
    canonical
  );
});
