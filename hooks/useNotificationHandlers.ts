import { useEffect } from "react";
import { useRouter } from "expo-router";
import {
  registerNotificationHandler,
  unregisterNotificationHandler,
  extractNotificationData,
  ACHIEVEMENT_UNLOCKED_TYPE,
  CHALLENGE_COMPLETED_TYPE,
  INGREDIENT_EXPIRY_TYPE,
} from "~/lib/notifications";
import { emitExpiringNudgeEngaged } from "~/lib/analytics/funnel-events";

export function useNotificationHandlers() {
  const router = useRouter();

  useEffect(() => {
    registerNotificationHandler("plan_week", () => router.push("/meal-plan"));
    registerNotificationHandler("return_to_pantry", () => router.push("/"));
    registerNotificationHandler("cook_again", () => router.push("/"));
    registerNotificationHandler("challenge_deadline", () => router.push("/profile/achievements"));
    registerNotificationHandler("leftover_reminder", () => router.push("/leftovers"));
    return () => {
      for (const type of [
        "leftover_reminder",
        "plan_week",
        "return_to_pantry",
        "cook_again",
        "challenge_deadline",
      ])
        unregisterNotificationHandler(type);
    };
  }, [router]);

  // Single handler for ingredient_expiry: deep link to first recipe or pantry
  useEffect(() => {
    registerNotificationHandler(INGREDIENT_EXPIRY_TYPE, (response) => {
      const data = extractNotificationData(response);
      const recipeIds = data?.recipeIds as string[] | undefined;
      // Attribute engagement to the recurring re-engagement notification vs.
      // the per-ingredient expiry push (#726/#718).
      if (data?.surface === "reengagement_notification") {
        emitExpiringNudgeEngaged("reengagement_notification", {
          recipeId: recipeIds?.[0],
          recipeIds,
        });
      }
      if (recipeIds && recipeIds.length > 0) {
        router.push(`/recipes/${recipeIds[0]}`);
      } else {
        router.push("/");
      }
    });

    return () => {
      unregisterNotificationHandler(INGREDIENT_EXPIRY_TYPE);
    };
  }, [router]);

  useEffect(() => {
    registerNotificationHandler(ACHIEVEMENT_UNLOCKED_TYPE, () => {
      router.push("/profile/achievements");
    });

    return () => {
      unregisterNotificationHandler(ACHIEVEMENT_UNLOCKED_TYPE);
    };
  }, [router]);

  useEffect(() => {
    registerNotificationHandler(CHALLENGE_COMPLETED_TYPE, () => {
      router.push("/profile/achievements");
    });

    return () => {
      unregisterNotificationHandler(CHALLENGE_COMPLETED_TYPE);
    };
  }, [router]);
}
