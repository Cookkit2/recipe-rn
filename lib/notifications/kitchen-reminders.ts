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
  EXPIRY_REENGAGEMENT_NOTIFICATION_ID,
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
      items.map(({ id, name, expiryDate, quantity }) => ({
        id,
        name,
        quantity,
        expiry_date: expiryDate ?? undefined,
      }))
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

// Pending requests outlive a session. Remove only expiry groups that include an
// item the current pantry no longer has, preserving reminders for the rest.
async function reconcileHouseholdExpiry() {
  const requests = (await getScheduledNotifications()).filter(
    ({ identifier, content }) =>
      identifier !== EXPIRY_REENGAGEMENT_NOTIFICATION_ID &&
      (content.data?.type === "ingredient_expiry" || identifier.startsWith("expiry-"))
  );
  const settings = notificationSettingsService.getSettings();
  const enabled = settings.enabled && settings.ingredientExpiry;
  if (requests.length) {
    const visible = enabled ? await databaseFacade.getAllStock() : [];
    const current = new Set(
      visible.filter((item) => item.expiryDate && item.quantity !== 0).map((item) => item.id)
    );
    const rebuild = new Set<string>();
    for (const request of requests) {
      const ids = request.content.data?.ingredientIds;
      // Older iOS requests may retain just the expiry-<stockId> identifier.
      const group =
        Array.isArray(ids) && ids.length
          ? ids.filter((id): id is string => typeof id === "string")
          : [request.identifier.slice("expiry-".length)];
      if (group.length && group.every((id) => current.has(id))) continue;
      await cancelNotification(request.identifier);
      for (const id of group) if (current.has(id)) rebuild.add(id);
    }
    if (rebuild.size) {
      const { scheduleExpiryNotifications } =
        await import("./expiry-notifications/expiry-notifications");
      await scheduleExpiryNotifications(
        visible
          .filter((item) => rebuild.has(item.id))
          .map(({ id, name, expiryDate, quantity }) => ({
            id,
            name,
            quantity,
            expiry_date: expiryDate ?? undefined,
          }))
      );
    }
  }
  if (enabled && settings.useSoon) await scheduleExpiryReengagementNotification();
  else await cancelExpiryReengagementNotification();
}

// Serialize foreground, membership and settings changes so an older task cannot undo an opt-out.
let pending = Promise.resolve();
let householdQueued = false;
export function syncHouseholdExpiryReminders() {
  if (Platform.OS === "web" || householdQueued) return pending;
  householdQueued = true;
  pending = pending
    .then(() => {
      householdQueued = false;
      return reconcileHouseholdExpiry();
    })
    .catch((error) => log.warn("Couldn't refresh household expiry reminders", error));
  return pending;
}

export function syncKitchenReminders(restoreExpiry = false) {
  if (Platform.OS === "web") return pending;
  pending = pending
    .then(() => reconcile(restoreExpiry))
    .catch((error) => log.warn("Couldn't refresh kitchen reminders", error));
  return pending;
}
