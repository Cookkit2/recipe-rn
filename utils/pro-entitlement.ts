import type { CustomerInfo } from "react-native-purchases";

export const PRO_ENTITLEMENT_ID = "Cookkit Pro";
export function activePro(info?: CustomerInfo | null) {
  const active = info?.entitlements?.active;
  // The existing RevenueCat Test Store still issues this pre-rename sandbox receipt.
  const testStore = active?.["DoneDish Pro"];
  return (
    active?.[PRO_ENTITLEMENT_ID] ??
    active?.Pro ??
    (testStore?.isSandbox === true ? testStore : null)
  );
}
