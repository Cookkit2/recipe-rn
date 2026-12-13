import type Household from "~/data/db/models/Household";
import { useHouseholdStore } from "~/store/HouseholdStore";
import { publishToHousehold, removeFromHousehold, saveHouseholdRecipe } from "../householdCookbook";

let mockUser = "a";
const mockSingle = jest.fn();
const mockInsert = jest.fn();
const mockDelete = jest.fn();
const mockCreate = jest.fn();
const mockRemember = jest.fn();
const mockGetRecipe = jest.fn();
const mockMatch = jest.fn();
jest.mock("~/auth/AuthStore", () => ({
  useAuthStore: { getState: () => ({ user: { id: mockUser } }) },
}));
jest.mock("~/lib/supabase/supabase-client", () => ({
  supabase: {
    from: () => ({
      select() {
        return this;
      },
      eq() {
        return this;
      },
      single: mockSingle,
      delete: mockDelete,
      insert: mockInsert,
    }),
  },
}));
jest.mock("../recipeApi", () => ({
  recipeApi: { getRecipeById: (id: string) => mockGetRecipe(id) },
}));
jest.mock("~/data/db/DatabaseFacade", () => ({
  databaseFacade: { getRecipeById: async () => null, createRecipe: () => mockCreate() },
}));
jest.mock("~/lib/find-matching-shared-recipe", () => ({
  findMatchingSharedRecipe: () => mockMatch(),
}));
jest.mock("~/lib/recipe-share-cache", () => ({
  getResolvedRecipeShareId: () => undefined,
  rememberResolvedRecipeShareId: (...args: unknown[]) => mockRemember(...args),
}));

const id = "430138cb-2b17-42c8-a72b-b67e1c5ac927";
const recipe = {
  version: 1,
  title: "Pasta",
  description: "Dinner",
  imageUrl: "",
  tags: [],
  prepMinutes: 0,
  cookMinutes: 10,
  servings: 2,
  difficultyStars: 1,
  ingredients: [{ name: "Pasta", quantity: 200, unit: "g" }],
  instructions: [{ step: 1, title: "Cook", description: "Boil pasta" }],
};
const setMember = (household: string, user: string) => {
  mockUser = user;
  useHouseholdStore.getState().setCurrentHousehold({ supabaseId: household } as Household, user);
};

beforeEach(() => {
  jest.resetAllMocks();
  setMember("family", "a");
  mockSingle.mockResolvedValue({ data: { snapshot: recipe } });
  mockCreate.mockResolvedValue({ id });
  mockGetRecipe.mockResolvedValue(recipe);
  mockInsert.mockResolvedValue({});
});

it("saves a recipe while the original account and membership are current", async () => {
  await expect(saveHouseholdRecipe("family", "a", id)).resolves.toBe(id);
  expect(mockCreate).toHaveBeenCalledTimes(1);
  expect(mockRemember).toHaveBeenCalledWith(id, id);
});

it("ignores an old confirmation when the next account belongs to the same household", async () => {
  setMember("family", "b");
  await expect(removeFromHousehold("family", "a", id)).rejects.toThrow("membership changed");
  expect(mockDelete).not.toHaveBeenCalled();
  await expect(publishToHousehold("family", "a", id)).rejects.toThrow("membership changed");
  expect(mockInsert).not.toHaveBeenCalled();
});

it("stops a pending share when household membership changes during lookup", async () => {
  const pending = publishToHousehold("family", "a", id);
  setMember("other", "a");
  await expect(pending).rejects.toThrow("membership changed");
  expect(mockInsert).not.toHaveBeenCalled();
});

it("stops a queued import after sign-out and before a local recipe is created", async () => {
  mockMatch.mockImplementation(() => useHouseholdStore.getState().reset());
  await expect(saveHouseholdRecipe("family", "a", id)).rejects.toThrow("membership changed");
  expect(mockCreate).not.toHaveBeenCalled();
  expect(mockRemember).not.toHaveBeenCalled();
});
