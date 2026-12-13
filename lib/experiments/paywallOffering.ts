import Purchases, { type PurchasesOffering, type PurchasesOfferings } from "react-native-purchases";
import { useAuthStore } from "~/auth/AuthStore";
import { RECIPE_COOKED_KEY } from "~/constants/storage-keys";
import { storage } from "~/data";
import { reviewApi } from "~/data/supabase-api/ReviewApi";
import { arePaywallsEnabled } from "~/utils/paywall-flags";
import { assignExperiment } from "./assignExperiment";

const experiments = ["annual_default", "long_trial", "harder_paywall"] as const;
type Experiment = (typeof experiments)[number];
export interface OfferingChoice {
  key: Experiment;
  variant: string;
  offering: PurchasesOffering;
}

function freeDays(offer: PurchasesOffering) {
  const product = offer.annual?.product;
  const phase = product?.defaultOption?.freePhase;
  const intro = product?.introPrice;
  const period = phase?.billingPeriod;
  if (
    product?.defaultOption ? !phase || phase.price.amountMicros !== 0 : !intro || intro.price !== 0
  )
    return 0;
  const unit = period?.unit ?? intro?.periodUnit;
  const count = period?.value ?? intro?.periodNumberOfUnits ?? 0;
  const cycles = phase ? (phase.billingCycleCount ?? 1) : (intro?.cycles ?? 0);
  return (unit === "WEEK" ? 7 : unit === "DAY" ? 1 : 0) * count * cycles;
}

function renewal(offer: PurchasesOffering) {
  const product = offer.annual?.product;
  if (!product) return null;
  if (product.defaultOption) return product.defaultOption.fullPricePhase?.price ?? null;
  return {
    amountMicros: Math.round(product.price * 1_000_000),
    currencyCode: product.currencyCode,
  };
}

function validTrial(control: PurchasesOffering, treatment: PurchasesOffering) {
  const days = freeDays(treatment);
  const base = renewal(control);
  const next = renewal(treatment);
  return (
    Number.isInteger(days) &&
    days >= 14 &&
    days <= 21 &&
    days > freeDays(control) &&
    !!base &&
    !!next &&
    base.amountMicros > 0 &&
    base.amountMicros === next.amountMicros &&
    !!base.currencyCode &&
    base.currencyCode === next.currencyCode
  );
}

function eligibleOffers(key: Experiment, offers: PurchasesOfferings) {
  const control = offers.current;
  const treatment = offers.all[key];
  if (
    !control?.availablePackages.length ||
    !treatment?.availablePackages.length ||
    treatment.identifier !== key ||
    treatment.identifier === control.identifier
  )
    return null;
  if (
    key === "annual_default" &&
    (!treatment.annual ||
      !treatment.monthly ||
      treatment.availablePackages[0]?.identifier !== treatment.annual.identifier ||
      !treatment.availablePackages.some((p) => p.identifier === treatment.monthly?.identifier))
  )
    return null;
  if (key === "long_trial" && !validTrial(control, treatment)) return null;
  return { key, control, treatment, receivedAt: Date.now() };
}

const maxAge = 5 * 60_000;
let prepared: ReturnType<typeof eligibleOffers> = null;
let revision = 0;

// A new foreground or rollback always invalidates the previous result, including
// any slower refresh that is still in flight. Nothing here runs on first paint.
export async function refreshOfferings() {
  const request = ++revision;
  prepared = null;
  if (!arePaywallsEnabled()) return;
  try {
    const flags = await Promise.all(experiments.map((key) => reviewApi.fetchFeatureFlag(key)));
    if (request !== revision || flags.some((flag) => !flag.isAvailable)) return;
    const enabled = experiments.filter((_, i) => flags[i]?.enabled);
    const key = enabled[0];
    if (!key || enabled.length !== 1) return;
    const offers = await Purchases.getOfferings();
    if (request === revision) prepared = eligibleOffers(key, offers);
  } catch {
    // No override while the catalog or any of its flags is unavailable.
  }
}

// Keep the native default while configuration loads. Resolve against the current
// identity at presentation time so signing out cannot reuse a previous account.
export function resolveOffering(originalAppUserId?: string): OfferingChoice | null {
  if (!arePaywallsEnabled() || !prepared) return null;
  const { key, receivedAt, control, treatment } = prepared;
  const age = Date.now() - receivedAt;
  if (age < 0 || age >= maxAge) {
    void refreshOfferings();
    return null;
  }
  if (key === "harder_paywall" && storage.get(RECIPE_COOKED_KEY) !== true) return null;
  const user = useAuthStore.getState().user;
  const account =
    user?.id && !user.isAnonymous
      ? "cookkit:" + user.id
      : originalAppUserId?.trim() && !originalAppUserId.startsWith("$RCAnonymousID:")
        ? "rc:" + originalAppUserId
        : undefined;
  if (!account) return null;
  const variant = assignExperiment(account, key, ["control", key]);
  return { key, variant, offering: variant === key ? treatment : control };
}
