import { formatDietAnalysis } from "../diet-analysis";
import { analyzePantryDiet, EMPTY_DIET_PROFILE, type PantryItem } from "../tools/planning";

const pantry: PantryItem[] = [
  {
    id: "internal-milk-id",
    name: "Milk",
    quantity: 1,
    unit: "liter",
    expiryDate: null,
    householdId: null,
    addedByUserId: null,
  },
  {
    id: "internal-broccoli-id",
    name: "broccoli",
    quantity: 2,
    unit: "piece",
    expiryDate: null,
    householdId: null,
    addedByUserId: null,
  },
];

it("asks for preferences instead of inventing personalized advice", () => {
  expect(formatDietAnalysis(analyzePantryDiet(pantry.slice(1), EMPTY_DIET_PROFILE))).toBe(
    "I checked 1 pantry entry. Set your diet or allergens in Preferences for a personalized check."
  );
});

it("reports conflicts from the actual saved profile without displaying internal IDs", () => {
  const text = formatDietAnalysis(
    analyzePantryDiet(pantry, {
      ...EMPTY_DIET_PROFILE,
      diet: "vegan",
      allergens: ["milk"],
      source: "device",
    })
  );
  expect(text).toContain("2 pantry entries");
  expect(text).toContain("your vegan diet and your saved allergens");
  expect(text).toContain("Milk: may conflict with vegan (milk); matches allergen milk.");
  expect(text).not.toContain("internal-");
  expect(text).not.toContain("broccoli:");
});

it("limits a clean result to ingredient names rather than claiming verified allergen safety", () => {
  const text = formatDietAnalysis(
    analyzePantryDiet(pantry.slice(1), {
      ...EMPTY_DIET_PROFILE,
      diet: "vegetarian",
      source: "device",
    })
  );
  expect(text).toContain("No conflicts found in the ingredient names.");
  expect(text).toContain("Ingredient names alone don't confirm allergens or nutrition.");
});

it("does not invent macro totals when the user has a macro target", () => {
  const text = formatDietAnalysis(
    analyzePantryDiet(pantry, {
      ...EMPTY_DIET_PROFILE,
      macroTarget: { calories: 2000, proteinG: 100 },
      source: "device",
    })
  );
  expect(text).toContain("can't compare calories or macros without nutrition data");
  expect(text).not.toContain("2000");
  expect(text).not.toContain("100");
});

it("distinguishes an empty pantry from a clean dietary check", () => {
  expect(formatDietAnalysis(analyzePantryDiet([], EMPTY_DIET_PROFILE))).toBe(
    "Your pantry is empty. Add ingredients to get a dietary check."
  );
});
