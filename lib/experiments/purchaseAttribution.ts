import { storage } from "~/data";
import type { OfferingChoice } from "./paywallOffering";

type Exposure = {
  experimentKey: string;
  variant: string;
  offeringId: string;
};
type Presentation = {
  products: string[];
  exposure: Exposure;
  startedAt: number;
};

const pending = new Map<string, Presentation | null>();
const key = (scope: string) => "analytics:purchase:v1:" + scope;

// RevenueCat can update CustomerInfo while the native sheet is still on screen.
// Keep a tentative match in memory. Only a new purchase replaces the saved one.
export function beginOfferPresentation(scope: string, choice: OfferingChoice | null) {
  const presentation = choice
    ? {
        products: choice.offering.availablePackages.map((item) => item.product.identifier),
        exposure: {
          experimentKey: choice.key,
          variant: choice.variant,
          offeringId: choice.offering.identifier,
        },
        startedAt: Date.now(),
      }
    : null;
  pending.set(scope, presentation);
  return (purchased: boolean) => {
    if (pending.get(scope) !== presentation) return;
    pending.delete(scope);
    if (!purchased) return;
    try {
      if (presentation) storage.set(key(scope), presentation);
      else storage.delete(key(scope));
    } catch {
      // Reporting must never change purchase or restore results.
    }
  };
}

export function lookupPurchase(productId: string, scope: string): Exposure | undefined {
  const match = pending.has(scope) ? pending.get(scope) : storage.get<Presentation>(key(scope));
  if (!match || !Array.isArray(match.products) || !match.products.includes(productId)) return;
  const age = Date.now() - match.startedAt;
  if (age >= 0 && age <= 90 * 86_400_000) return match.exposure;
}
