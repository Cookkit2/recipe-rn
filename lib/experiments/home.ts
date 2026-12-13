export type HomeTrial = "tonight" | "tabs";
export type HomeVariant = HomeTrial | "control";
type Flag = { enabled: boolean; isLoading: boolean; isAvailable: boolean };

/** Compare each treatment against a separate control. Ambiguous flags disable both. */
export function resolveHomeTrial(
  tonight: Flag,
  tabs: Flag,
  e2e: boolean,
  dualPane: boolean
): HomeTrial | null {
  if (e2e || dualPane || tonight.isLoading || tabs.isLoading) return null;
  if (!tonight.isAvailable || !tabs.isAvailable || tonight.enabled === tabs.enabled) return null;
  return tabs.enabled ? "tabs" : "tonight";
}
