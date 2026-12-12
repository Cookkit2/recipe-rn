import { scheduleExpiryNotifications } from "../expiry-notifications/expiry-notifications";
import {
  nextKitchenReminders,
  syncKitchenReminders,
  syncHouseholdExpiryReminders,
} from "../kitchen-reminders";
import { scheduleExpiryReengagementNotification } from "../expiry-notifications/expiry-reengagement";
import {
  getScheduledNotifications,
  scheduleNotification,
  cancelNotification,
} from "../notification-service";
import { notificationSettingsService } from "~/utils/notification-settings";

jest.mock("../expiry-notifications/expiry-notifications", () => ({
  scheduleExpiryNotifications: jest.fn(),
}));
jest.mock("../notification-service", () => ({
  getScheduledNotifications: jest.fn(async () => []),
  scheduleNotification: jest.fn(),
  cancelNotification: jest.fn(),
  getNotificationPermissions: async () => ({ granted: true }),
}));
jest.mock("~/data/db/DatabaseFacade", () => ({
  databaseFacade: {
    getCookingHistory: async () => [],
    getAllStock: async () => [
      { id: "x", name: "Tea", expiryDate: new Date(2030, 1, 1) },
      { id: "private", name: "Rice", expiryDate: new Date(2030, 3, 1) },
    ],
  },
}));
jest.mock("../expiry-notifications/expiry-reengagement", () => ({
  EXPIRY_REENGAGEMENT_NOTIFICATION_ID: "expiry-reengagement",
  cancelExpiryReengagementNotification: jest.fn(),
  scheduleExpiryReengagementNotification: jest.fn(),
}));
jest.mock("~/utils/notification-settings", () => ({
  notificationSettingsService: { getSettings: jest.fn() },
}));

it("uses local calendar dates and never reminds for a stale streak", () => {
  const now = new Date(2026, 11, 29, 20);
  expect(nextKitchenReminders(now, +now, +new Date(2027, 0, 2))).toEqual({
    inactive: new Date(2027, 0, 5, 17),
    streak: new Date(2026, 11, 30, 17),
    challenge: new Date(2027, 0, 1, 10),
  });
  expect(nextKitchenReminders(now, +new Date(2026, 11, 26)).streak).toBeNull();
});
it("keeps reminders opt-in, reschedules on return, and cancels only managed requests", async () => {
  const defaults = {
    enabled: true,
    ingredientExpiry: true,
    leftoverReminders: true,
    challenges: true,
    achievements: true,
  };
  jest.mocked(notificationSettingsService.getSettings).mockReturnValue(defaults);
  await syncKitchenReminders();
  expect(scheduleNotification).not.toHaveBeenCalled();
  jest
    .mocked(notificationSettingsService.getSettings)
    .mockReturnValue({ ...defaults, weeklyPlan: true, inactivity: true });
  await syncKitchenReminders();
  expect(scheduleNotification).toHaveBeenCalledTimes(2);
  jest.mocked(getScheduledNotifications).mockResolvedValue(
    ["plan_week", "another_feature"].map((identifier) => ({
      identifier,
      content: { data: { type: identifier } },
    })) as unknown as Awaited<ReturnType<typeof getScheduledNotifications>>
  );
  jest
    .mocked(notificationSettingsService.getSettings)
    .mockReturnValue({ ...defaults, enabled: false });
  await syncKitchenReminders();
  expect(cancelNotification).toHaveBeenCalledTimes(1);
  expect(cancelNotification).toHaveBeenCalledWith("plan_week");
});

it("restores expiry alerts for existing stock when re-enabled", async () => {
  jest.mocked(notificationSettingsService.getSettings).mockReturnValue({
    enabled: true,
    ingredientExpiry: true,
    achievements: false,
    challenges: false,
    leftoverReminders: false,
  });
  await syncKitchenReminders(true);
  expect(scheduleExpiryNotifications).toHaveBeenCalledWith([
    { id: "x", name: "Tea", expiry_date: new Date(2030, 1, 1) },
    { id: "private", name: "Rice", expiry_date: new Date(2030, 3, 1) },
  ]);
});

it("drops departed stock, rebuilds mixed groups and leaves private and unrelated reminders alone", async () => {
  jest.clearAllMocks();
  jest.mocked(notificationSettingsService.getSettings).mockReturnValue({
    enabled: true,
    ingredientExpiry: true,
    useSoon: true,
    achievements: false,
    challenges: false,
    leftoverReminders: false,
  });
  const alert = (id: string, ingredientIds: string[]) => ({
    identifier: "expiry-" + id,
    content: { data: { type: "ingredient_expiry", ingredientIds } },
  });
  jest
    .mocked(getScheduledNotifications)
    .mockResolvedValue([
      alert("removed", ["removed"]),
      alert("shared", ["shared", "x"]),
      alert("private", ["private"]),
      { identifier: "expiry-legacy", content: {} },
      { identifier: "plan_week", content: {} },
      { identifier: "expiry-reengagement", content: { data: { type: "ingredient_expiry" } } },
    ] as never);
  await syncHouseholdExpiryReminders();
  expect(
    jest
      .mocked(cancelNotification)
      .mock.calls.map(([id]) => id)
      .sort()
  ).toEqual(["expiry-legacy", "expiry-removed", "expiry-shared"]);
  expect(scheduleExpiryNotifications).toHaveBeenCalledTimes(1);
  expect(scheduleExpiryNotifications).toHaveBeenCalledWith([
    { id: "x", name: "Tea", expiry_date: new Date(2030, 1, 1) },
  ]);
  expect(scheduleExpiryReengagementNotification).toHaveBeenCalledTimes(1);
  expect(scheduleNotification).not.toHaveBeenCalled();
});

it("does not schedule a deadline reminder after a challenge ends earlier that morning", () => {
  const now = new Date(2026, 11, 30, 9);
  expect(nextKitchenReminders(now, undefined, +new Date(2026, 11, 31, 8)).challenge).toBeNull();
});
it("cleans up managed identifiers even when the system omits data from pending requests", async () => {
  jest.clearAllMocks();
  jest.mocked(notificationSettingsService.getSettings).mockReturnValue({ enabled: false } as never);
  jest.mocked(getScheduledNotifications).mockResolvedValue([
    { identifier: "cook_again", content: {} },
    { identifier: "unmanaged", content: {} },
  ] as never);
  await syncKitchenReminders();
  expect(cancelNotification).toHaveBeenCalledWith("cook_again");
  expect(cancelNotification).not.toHaveBeenCalledWith("unmanaged");
});
it("keeps 5pm local time across daylight-saving changes", () => {
  for (const start of [new Date(2026, 2, 7, 20), new Date(2026, 9, 31, 20)]) {
    const { streak, inactive } = nextKitchenReminders(start, +start);
    expect(streak?.getHours()).toBe(17);
    expect(inactive.getHours()).toBe(17);
    expect(streak?.getDay()).toBe((start.getDay() + 1) % 7);
    expect(inactive.getDay()).toBe(start.getDay());
  }
});
