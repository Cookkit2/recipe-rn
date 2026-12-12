import { recipeApi } from "~/data/api/recipeApi";
import { cancelExpiryNotification, scheduleExpiryNotifications } from "../expiry-notifications";
import {
  cancelNotification,
  getScheduledNotifications,
  scheduleNotification,
} from "../../notification-service";

const mockItems = ["Eggs", "Spinach"].map((name, i) => ({
  name,
  id: String(i),
  expiryDate: new Date(2040, 2, 1),
}));
jest.mock("~/data/db/DatabaseFacade", () => ({
  databaseFacade: { getAllStock: async () => mockItems },
}));
jest.mock("~/utils/notification-settings", () => ({
  notificationSettingsService: { getSettings: () => ({ enabled: true, ingredientExpiry: true }) },
}));
jest.mock("~/data/api/recipeApi", () => ({
  recipeApi: { getRecipeRecommendationsForExpiring: jest.fn().mockResolvedValue({ recipes: [] }) },
}));
jest.mock("../../notification-service", () => ({
  cancelNotification: jest.fn(),
  getScheduledNotifications: jest.fn(),
  scheduleNotification: jest.fn(),
}));

it("sends one alert per group and preserves other reminders when the first item is removed", async () => {
  await scheduleExpiryNotifications(
    mockItems.map((item) => ({ ...item, expiry_date: item.expiryDate }))
  );
  expect(scheduleNotification).toHaveBeenCalledTimes(1);
  const group = jest.mocked(scheduleNotification).mock.calls[0]![0];
  expect(group.data).toMatchObject({ ingredientIds: ["0", "1"] });
  (getScheduledNotifications as jest.Mock).mockResolvedValue([
    { identifier: group.id, content: { data: group.data } },
  ]);
  await cancelExpiryNotification("0");
  expect(cancelNotification).toHaveBeenCalledWith("expiry-0");
  expect(scheduleNotification).toHaveBeenLastCalledWith(
    expect.objectContaining({
      id: "expiry-1",
      data: expect.objectContaining({ ingredientIds: ["1"] }),
    })
  );
});

it("schedules a plain expiry reminder offline even if recipe suggestions fail", async () => {
  jest
    .mocked(recipeApi.getRecipeRecommendationsForExpiring)
    .mockRejectedValueOnce(new Error("offline"));
  await scheduleExpiryNotifications([
    { id: "expired-invalid", name: "Bad date", expiry_date: new Date(NaN) },
    { id: "fresh", name: "Kale", expiry_date: new Date(2040, 2, 1) },
  ]);
  expect(scheduleNotification).toHaveBeenLastCalledWith(
    expect.objectContaining({
      id: "expiry-fresh",
      data: { type: "ingredient_expiry", ingredientIds: ["fresh"] },
    })
  );
});

it("attaches only relevant recipe links to each future group from one catalog lookup", async () => {
  jest.clearAllMocks();
  const suggestions = [
    { id: "unrelated", ingredients: [{ name: "Milk powder" }] },
    { id: "omelet", ingredients: [{ name: "Egg" }] },
    { id: "salad", ingredients: [{ name: "Chopped kale" }] },
    { id: "soup", ingredients: [{ name: "Green onions" }] },
  ];
  jest.mocked(recipeApi.getRecipeRecommendationsForExpiring).mockResolvedValueOnce({
    recipes: suggestions.map((recipe) => ({ recipe })),
    expiringIngredientIds: new Set(),
  } as never);
  await scheduleExpiryNotifications([
    { id: "a", name: "Eggs", expiry_date: new Date(2040, 2, 1) },
    { id: "b", name: "Fresh kale", expiry_date: new Date(2040, 2, 9) },
    { id: "c", name: "Milk", expiry_date: new Date(2040, 2, 15) },
    {
      id: "d",
      name: "Scallions",
      expiry_date: new Date(2040, 2, 17),
      synonyms: [{ id: "alias", synonym: "Green onion" }],
    },
    { id: "e", name: "Milk powder", quantity: 0, expiry_date: new Date(2040, 2, 20) },
  ]);
  expect(recipeApi.getRecipeRecommendationsForExpiring).toHaveBeenCalledTimes(1);
  expect(
    jest.mocked(scheduleNotification).mock.calls.map(([request]) => request.data?.recipeIds)
  ).toEqual([["omelet"], ["salad"], undefined, ["soup"]]);
});
