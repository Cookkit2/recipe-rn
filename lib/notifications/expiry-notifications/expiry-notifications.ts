import {
  scheduleNotification,
  cancelNotification,
  getScheduledNotifications,
} from "../notification-service";
import type { ExpiryItem } from "../notification-types";
import { notificationSettingsService } from "~/utils/notification-settings";
import { recipeApi } from "~/data/api/recipeApi";
import {
  indexExpiringFoods,
  matchingExpiringFoods,
} from "~/hooks/recommendation/ranking/strategies/ExpiringIngredientsRankingStrategy";
import type { Recipe } from "~/types/Recipe";
import {
  EXPIRY_NOTIFICATION_DAYS_BEFORE,
  EXPIRY_NOTIFICATION_BATCH_WINDOW_MS,
  EXPIRY_NOTIFICATION_HOUR_UTC,
  EXPIRY_NOTIFICATION_TITLE,
  EXPIRY_NOTIFICATION_BODY_SINGLE,
  EXPIRY_NOTIFICATION_BODY_MULTIPLE,
} from "~/constants/notifications";

// ============================================
// Expiry Notification ID Helpers
// ============================================

function getExpiryNotificationId(ingredientId: string): string {
  return `expiry-${ingredientId}`;
}

// ============================================
// Schedule Expiry Notifications
// ============================================

/**
 * Schedule expiry notifications for a batch of ingredients.
 *
 * Features:
 * - Skips items without an expiry_date
 * - Skips items where the notification time is already in the past
 * - Groups items expiring within 6 hours to prevent notification spam
 * - Sends notifications 1 day before expiry at 9 AM UTC
 * - Includes recipe suggestions based on expiring ingredients
 * - Uses `ingredient_expiry` type for handler routing
 */
export async function scheduleExpiryNotifications(items: ExpiryItem[]): Promise<void> {
  const settings = notificationSettingsService.getSettings();

  if (!settings.enabled || !settings.ingredientExpiry) {
    return;
  }

  // Filter to items that have an expiry date
  const itemsWithExpiry = items.filter(
    (item): item is ExpiryItem & { expiry_date: Date } =>
      (item.quantity === undefined || item.quantity > 0) &&
      item.expiry_date != null &&
      Number.isFinite(new Date(item.expiry_date).getTime())
  );

  if (itemsWithExpiry.length === 0) return;

  // Sort by expiry date (earliest first)
  const sorted = [...itemsWithExpiry].sort(
    (a, b) => new Date(a.expiry_date).getTime() - new Date(b.expiry_date).getTime()
  );

  // Group items that expire within BATCH_WINDOW_MS of each other
  type ItemWithExpiry = (typeof sorted)[number];
  const groups: Array<{ items: ItemWithExpiry[]; notificationDate: Date }> = [];
  let currentGroup: ItemWithExpiry[] = [];
  let groupAnchorTime: number | null = null;

  for (const item of sorted) {
    const expiryTime = new Date(item.expiry_date).getTime();

    if (
      groupAnchorTime === null ||
      expiryTime - groupAnchorTime > EXPIRY_NOTIFICATION_BATCH_WINDOW_MS
    ) {
      // Start a new group
      if (currentGroup.length > 0) {
        groups.push({
          items: currentGroup,
          notificationDate: calculateNotificationDate(new Date(currentGroup[0]!.expiry_date)),
        });
      }
      currentGroup = [item];
      groupAnchorTime = expiryTime;
    } else {
      currentGroup.push(item);
    }
  }

  // Push the last group
  if (currentGroup.length > 0) {
    groups.push({
      items: currentGroup,
      notificationDate: calculateNotificationDate(new Date(currentGroup[0]!.expiry_date)),
    });
  }

  const now = new Date();
  const futureGroups = groups.filter((g) => g.notificationDate > now);
  if (futureGroups.length === 0) return;

  let candidates: Recipe[] = [];
  try {
    // Load the catalog once. Today's expiring stock can be completely unrelated
    // to an alert scheduled for next month.
    const { recipes } = await recipeApi.getRecipeRecommendationsForExpiring({
      items: futureGroups.flatMap((group) => group.items),
    });
    candidates = recipes.map(({ recipe }) => recipe);
  } catch {
    // Suggestions are optional. A failed lookup must not suppress expiry alerts.
  }

  for (const group of futureGroups) {
    const foods = indexExpiringFoods(group.items);
    const recipeIds: string[] = [];
    for (const recipe of candidates) {
      if (matchingExpiringFoods(recipe, foods).size > 0) recipeIds.push(recipe.id);
      if (recipeIds.length === 3) break;
    }
    const triggerDate = group.notificationDate;
    const firstItem = group.items[0]!;

    const body =
      group.items.length === 1
        ? EXPIRY_NOTIFICATION_BODY_SINGLE(firstItem.name)
        : EXPIRY_NOTIFICATION_BODY_MULTIPLE(group.items.length);
    const title =
      group.items.length === 1
        ? EXPIRY_NOTIFICATION_TITLE
        : `${group.items.length} ingredients expiring soon`;

    // One request per group. Removing any group member rebuilds the remaining alert below.
    await scheduleNotification({
      id: getExpiryNotificationId(firstItem.id),
      title,
      body,
      data: {
        type: "ingredient_expiry",
        ingredientIds: group.items.map((groupItem) => groupItem.id),
        ...(recipeIds.length > 0 && { recipeIds }),
      },
      trigger: { date: triggerDate },
    });
  }
}

// ============================================
// Cancel Expiry Notification
// ============================================

/**
 * Cancel an expiry notification for a specific ingredient.
 */
export async function cancelExpiryNotification(ingredientId: string): Promise<void> {
  try {
    const alerts = await getScheduledNotifications();
    const remaining = new Set<string>();
    for (const alert of alerts) {
      const data = alert.content.data;
      if (
        data?.type !== "ingredient_expiry" ||
        !Array.isArray(data.ingredientIds) ||
        !data.ingredientIds.includes(ingredientId)
      )
        continue;
      await cancelNotification(alert.identifier);
      for (const id of data.ingredientIds)
        if (typeof id === "string" && id !== ingredientId) remaining.add(id);
    }
    if (remaining.size) {
      const { databaseFacade } = await import("~/data/db/DatabaseFacade");
      const items = await databaseFacade.getAllStock();
      await scheduleExpiryNotifications(
        items
          .filter((item) => remaining.has(item.id))
          .map(({ id, name, expiryDate, quantity }) => ({
            id,
            name,
            quantity,
            expiry_date: expiryDate ?? undefined,
          }))
      );
    }
  } catch {
    // Notification might not exist; ignore
  }
}

// ============================================
// Reschedule Expiry Notification
// ============================================

/**
 * Cancel an existing expiry notification and schedule a new one.
 * Useful when an ingredient's expiry date is updated.
 */
export async function rescheduleExpiryNotification(item: ExpiryItem): Promise<void> {
  await cancelExpiryNotification(item.id);

  if (item.expiry_date) {
    await scheduleExpiryNotifications([item]);
  }
}

// ============================================
// Helpers
// ============================================

/**
 * Calculate when to send a notification for a given expiry date.
 * Sends EXPIRY_NOTIFICATION_DAYS_BEFORE days before, at EXPIRY_NOTIFICATION_HOUR_UTC.
 */
function calculateNotificationDate(expiryDate: Date): Date {
  const notifDate = new Date(expiryDate);
  notifDate.setUTCDate(notifDate.getUTCDate() - EXPIRY_NOTIFICATION_DAYS_BEFORE);
  notifDate.setUTCHours(EXPIRY_NOTIFICATION_HOUR_UTC, 0, 0, 0);
  return notifDate;
}
