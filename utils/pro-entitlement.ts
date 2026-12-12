import type { CustomerInfo } from "react-native-purchases";

export const PRO_ENTITLEMENT_ID = "Cookkit Pro";
export function activePro(info?: CustomerInfo | null) {
  const active = info?.entitlements?.active;
  return active?.[PRO_ENTITLEMENT_ID] ?? active?.Pro ?? null;
}
