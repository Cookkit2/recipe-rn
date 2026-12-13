import type { DietAnalysis } from "./tools/planning";

/** Render only the confirmed local check, without another model/tool-selection round trip. */
export function formatDietAnalysis({ pantryCount, profile, conflicts }: DietAnalysis): string {
  if (!pantryCount) return "Your pantry is empty. Add ingredients to get a dietary check.";
  const entries = `${pantryCount} pantry ${pantryCount === 1 ? "entry" : "entries"}`;
  const diet = profile.diet && profile.diet !== "none" ? profile.diet : undefined;
  const checks = [
    diet && `your ${diet} diet`,
    profile.allergens.length && "your saved allergens",
  ].filter(Boolean);
  const macros = profile.macroTarget
    ? " I can't compare calories or macros without nutrition data for your ingredients."
    : "";
  if (!checks.length)
    return `I checked ${entries}. Set your diet or allergens in Preferences for a personalized check.${macros}`;
  const details = conflicts.length
    ? conflicts.map(({ name, reasons }) => `${name}: ${reasons.join("; ")}.`).join("\n")
    : "No conflicts found in the ingredient names.";
  return `Checked ${entries} against ${checks.join(" and ")}.\n\n${details}\n\nIngredient names alone don't confirm allergens or nutrition.${macros}`;
}
