import { Database } from "@nozbe/watermelondb";
import LokiJSAdapter from "@nozbe/watermelondb/adapters/lokijs";
import { onlineManager } from "@tanstack/react-query";
import schema from "~/data/db/schema";
import migrations from "~/data/db/migrations";
import { modelClasses } from "~/data/db/models";
import { RecipeRepository } from "~/data/db/repositories/RecipeRepository";
import { StockRepository } from "~/data/db/repositories/StockRepository";
import { MealPlanRepository } from "~/data/db/repositories/MealPlanRepository";
import { CookingHistoryRepository } from "~/data/db/repositories/CookingHistoryRepository";
import { RecipeType } from "~/data/db/models/Recipe";
import type Stock from "~/data/db/models/Stock";
import { buildMealPlanItem, buildRecipeDataFromDetails } from "~/data/api/mealPlanApi-helpers";
import {
  aggregateRecipeIngredients,
  calculateNeededQuantities,
  groupGroceryItemsIntoSections,
} from "~/utils/grocery-list";
import { cookingDeductions } from "~/utils/cooking-ingredients";
import type { PantryItem } from "~/types/PantryItem";

const LokiMemoryAdapter = require("lokijs").LokiMemoryAdapter;
let mockDatabase: Database;
jest.mock("~/data/storage", () => ({ storageFacade: { get: jest.fn(), set: jest.fn() } }));
jest.mock("~/data/db/DatabaseFacade", () => ({ databaseFacade: {} }));
jest.mock("~/data/db/database", () => ({
  get database() {
    return mockDatabase;
  },
}));
jest.mock("~/data/supabase-api/RecipeApi", () => ({ recipeApi: {} }));
jest.mock("@nozbe/watermelondb/utils/common/logger", () => ({
  __esModule: true,
  default: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock("~/utils/logger", () => ({
  log: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const addStock = (name: string, quantity: number, unit: string) =>
  mockDatabase.write(() =>
    mockDatabase.get<Stock>("stock").create((row) => {
      row.name = name;
      row.quantity = quantity;
      row.unit = unit;
      row.storageType = "fridge";
    })
  );
async function pantry(): Promise<PantryItem[]> {
  return (await new StockRepository().findAll()).map(({ id, name, quantity, unit }) => ({
    id,
    name,
    quantity,
    unit,
    type: "fridge",
    category: "",
    created_at: new Date(),
    updated_at: new Date(),
    image_url: undefined,
    background_color: undefined,
    steps_to_store: [],
  }));
}

it("plans from fridge stock offline, buys the difference and persists one cooked meal through reconnect", async () => {
  const initial = onlineManager.isOnline();
  let adapter = new LokiJSAdapter({
    schema,
    migrations,
    useWebWorker: false,
    useIncrementalIndexedDB: false,
    _testLokiAdapter: new LokiMemoryAdapter(),
    extraLokiOptions: { autosave: true },
  });
  mockDatabase = new Database({ adapter, modelClasses });
  async function reopen(autosave = true) {
    adapter = await adapter.testClone({ schema, migrations, extraLokiOptions: { autosave } });
    mockDatabase = new Database({ adapter, modelClasses });
  }
  try {
    onlineManager.setOnline(false);
    await addStock("Rice", 1, "kg");
    const recipes = new RecipeRepository();
    const { id } = await recipes.createRecipeWithDetails({
      recipe: {
        title: "Egg rice",
        description: "A quick dinner",
        imageUrl: "",
        prepMinutes: 5,
        cookMinutes: 10,
        difficultyStars: 1,
        servings: 2,
        type: RecipeType.CONVERTED,
      },
      steps: [{ recipeId: "", step: 1, title: "Cook", description: "Cook rice with eggs." }],
      ingredients: [
        { recipeId: "", name: "Rice", unit: "g", quantity: 100 },
        { recipeId: "", name: "Egg", unit: "piece", quantity: 2 },
      ],
    });
    const date = new Date(2026, 10, 1, 18);
    const slot = { date, mealSlot: "dinner", recipeId: id, servings: 4 };
    const plans = new MealPlanRepository();
    await plans.upsertSlotRecipe({ ...slot, servings: 2 });
    await plans.upsertSlotRecipe(slot);
    await reopen();
    const plan = await new MealPlanRepository().getByDateRange(date, date);
    expect(plan).toHaveLength(1);
    const details = await new RecipeRepository().getRecipeWithDetails(id);
    if (!details) throw Error("Missing offline recipe");
    expect(details.steps).toHaveLength(1);
    const meal = buildMealPlanItem(plan[0]!, buildRecipeDataFromDetails(details));
    const missing = async () =>
      groupGroceryItemsIntoSections(
        calculateNeededQuantities(aggregateRecipeIngredients([meal]), await pantry(), {})
      ).flatMap((s) => s.items);
    expect(await missing()).toMatchObject([{ name: "Egg", neededQuantity: 4 }]);
    await addStock("Egg", 4, "piece");
    expect(await missing()).toEqual([]);
    const deductions = cookingDeductions(
      details.ingredients.map((i) => ({
        relatedIngredientId: i.id,
        name: i.name,
        quantity: i.quantity,
        unit: i.unit,
      })),
      details.recipe.servings,
      meal.servings,
      await pantry()
    );
    const stock = new StockRepository();
    for (const { item, quantity } of deductions) {
      if (quantity > 0) await stock.updateQuantity(item.id, quantity);
      else await stock.delete(item.id);
    }
    await new CookingHistoryRepository().recordCooking(id, { servingsMade: meal.servings });
    await reopen(false);
    onlineManager.setOnline(true);
    expect(await pantry()).toMatchObject([{ name: "Rice", quantity: 0.8, unit: "kg" }]);
    expect(await new CookingHistoryRepository().getCookingHistory({ recipeId: id })).toMatchObject([
      { recipeId: id, servingsMade: 4 },
    ]);
  } finally {
    onlineManager.setOnline(initial);
  }
});
