import { Platform } from "react-native";
import { databaseFacade } from "~/data/db/DatabaseFacade";
import { notificationSettingsService } from "~/utils/notification-settings";
import { log } from "~/utils/logger";
import {
  getNotificationPermissions,
  scheduleNotification,
  cancelNotification,
  getScheduledNotifications,
} from "./notification-service";
import {
  scheduleExpiryReengagementNotification,
  cancelExpiryReengagementNotification,
} from "./expiry-notifications/expiry-reengagement";

const kinds = ["plan_week", "return_to_pantry", "cook_again", "challenge_deadline"] as const;

export function nextKitchenReminders(now: Date, lastCook?: number, deadline?: number) {
  const date = (start: Date, days: number, hour: number) => {
    const at = new Date(start);
    at.setDate(at.getDate() + days);
    at.setHours(hour, 0, 0, 0);
    return at;
  };
  const streak = lastCook ? date(new Date(lastCook), 1, 17) : null;
  const challenge = deadline ? date(new Date(deadline - 1), 0, 10) : null;
  return {
    inactive: date(now, 7, 17),
    streak: streak && streak > now ? streak : null,
    challenge:
      challenge && challenge > now && deadline && challenge.getTime() < deadline ? challenge : null,
  };
}

async function reconcile(restoreExpiry: boolean) {
  const settings = notificationSettingsService.getSettings();
  const granted = settings.enabled && (await getNotificationPermissions()).granted;
  const requests = await getScheduledNotifications();
  for (const request of requests) {
    const type = request.content.data?.type;
    if (typeof type !== "string") continue;
    if (
      kinds.some((k) => request.identifier === k) ||
      (type === "ingredient_expiry" && (!granted || !settings.ingredientExpiry))
    ) {
      await cancelNotification(request.identifier);
    }
  }
  if (!granted) {
    await cancelExpiryReengagementNotification();
    return;
  }
  if (restoreExpiry && settings.ingredientExpiry) {
    const { scheduleExpiryNotifications } =
      await import("./expiry-notifications/expiry-notifications");
    const items = await databaseFacade.getAllStock();
    await scheduleExpiryNotifications(
      items.map(({ id, name, expiryDate }) => ({ id, name, expiry_date: expiryDate ?? undefined }))
    );
  }
  if (settings.weeklyPlan)
    await scheduleNotification({
      id: "plan_week",
      title: "Plan your week",
      body: "Find lunches and dinners using what you have.",
      data: { type: "plan_week" },
      trigger: { weekday: 1, hour: 10, minute: 0, repeats: true },
    });
  const [last] = settings.cookingStreak ? await databaseFacade.getCookingHistory(1) : [];
  let deadline: number | undefined;
  if (settings.challenges && settings.challengeDeadline) {
    const active = new Set(
      (await databaseFacade.getUserActiveChallenges()).map((c) => c.challengeId)
    );
    deadline = (await databaseFacade.getActiveChallenges())
      .filter((c) => active.has(c.id))
      .map((c) => c.endDate)
      .sort((a, b) => a - b)[0];
  }
  const dates = nextKitchenReminders(new Date(), last?.cookedAt, deadline);
  if (settings.inactivity)
    await scheduleNotification({
      id: "return_to_pantry",
      title: "What’s in the fridge?",
      body: "Find a recipe for the ingredients you have.",
      data: { type: "return_to_pantry" },
      trigger: { date: dates.inactive },
    });
  if (dates.streak)
    await scheduleNotification({
      id: "cook_again",
      title: "Cook again today",
      body: "Pick a recipe to keep your cooking streak going.",
      data: { type: "cook_again" },
      trigger: { date: dates.streak },
    });
  if (dates.challenge)
    await scheduleNotification({
      id: "challenge_deadline",
      title: "A challenge ends today",
      body: "Check your progress before it ends.",
      data: { type: "challenge_deadline" },
      trigger: { date: dates.challenge },
    });
  if (settings.useSoon && settings.ingredientExpiry) await scheduleExpiryReengagementNotification();
  else await cancelExpiryReengagementNotification();
}

// Serialize foreground and settings changes so an older task cannot undo an opt-out.
let pending = Promise.resolve();
export function syncKitchenReminders(restoreExpiry = false) {
  if (Platform.OS === "web") return pending;
  pending = pending
    .then(() => reconcile(restoreExpiry))
    .catch((error) => log.warn("Couldn't refresh kitchen reminders", error));
  return pending;
}
