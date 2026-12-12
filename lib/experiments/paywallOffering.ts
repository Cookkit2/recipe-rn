import Purchases, { type PurchasesOffering, type PurchasesOfferings } from "react-native-purchases";
import { RECIPE_COOKED_KEY } from "~/constants/storage-keys";
import { storage } from "~/data";
import { reviewApi } from "~/data/supabase-api/ReviewApi";
import { getExperimentAssignment } from "./useExperiment";

const experiments = ["annual_default", "long_trial", "harder_paywall"] as const;
type Experiment = (typeof experiments)[number];
export interface OfferingChoice {
  key: Experiment;
  variant: string;
  offering: PurchasesOffering;
}

function hasLongTrial(offer: PurchasesOffering) {
  const trial = offer.annual?.product.introPrice;
  if (!trial || trial.price !== 0) return false;
  const unit = trial.periodUnit === "WEEK" ? 7 : trial.periodUnit === "DAY" ? 1 : 0;
  const days = unit * trial.periodNumberOfUnits * trial.cycles;
  return days >= 14 && days <= 21;
}

export function chooseOffering(key: Experiment, offers: PurchasesOfferings): OfferingChoice | null {
  const control = offers.current;
  const treatment = offers.all[key];
  if (
    !control ||
    !treatment ||
    treatment.identifier === control.identifier ||
    !treatment.availablePackages.length
  )
    return null;
  if (
    key === "annual_default" &&
    (!treatment.annual ||
      treatment.availablePackages[0]?.identifier !== treatment.annual.identifier)
  )
    return null;
  if (
    key === "long_trial" &&
    (!hasLongTrial(treatment) ||
      !control.annual ||
      control.annual.product.price !== treatment.annual?.product.price ||
      control.annual.product.currencyCode !== treatment.annual.product.currencyCode)
  )
    return null;
  const variant = getExperimentAssignment(key, ["control", key]);
  return { key, variant, offering: variant === key ? treatment : control };
}

// Resolve flags on each presentation so rollback doesn't depend on an app restart.
// An unavailable flag, conflicting experiments or a slow catalog keeps the normal paywall.
export async function resolveOffering(): Promise<OfferingChoice | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const eligible = async () => {
      const flags = await Promise.all(experiments.map((key) => reviewApi.fetchFeatureFlag(key)));
      const enabled = experiments.filter((_, i) => flags[i]?.enabled);
      const key = enabled[0];
      if (
        !key ||
        enabled.length !== 1 ||
        (key === "harder_paywall" && storage.get(RECIPE_COOKED_KEY) !== true)
      )
        return null;
      return chooseOffering(key, await Purchases.getOfferings());
    };
    return await Promise.race([
      eligible(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 900);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
