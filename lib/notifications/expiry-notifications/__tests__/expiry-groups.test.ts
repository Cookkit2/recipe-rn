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
  recipeApi: { getRecipeRecommendationsForExpiring: async () => ({ recipes: [] }) },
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
