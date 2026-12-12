import { syncKitchenReminders } from "~/lib/notifications/kitchen-reminders";
import { leftoverApi } from "~/data/api/leftoverApi";
import { syncLeftoverReminder } from "~/lib/notifications/leftover-reminders";
import { log } from "~/utils/logger";
import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import {
  getNotificationPermissions,
  requestNotificationPermissions,
  type NotificationPermissionResult,
} from "~/lib/notifications";
import {
  notificationSettingsService,
  type NotificationSettings,
} from "~/utils/notification-settings";

interface UseNotificationSettingsState {
  settings: NotificationSettings;
  permission: NotificationPermissionResult | null;
  permissionDenied: boolean;
}

export function useNotificationSettings() {
  const [state, setState] = useState<UseNotificationSettingsState>({
    settings: notificationSettingsService.getSettings(),
    permission: null,
    permissionDenied: false,
  });

  const refreshSettings = useCallback(() => {
    setState((prev) => ({
      ...prev,
      settings: notificationSettingsService.getSettings(),
    }));
  }, []);

  const refreshPermissions = useCallback(async () => {
    try {
      const permission = await getNotificationPermissions();
      setState((prev) => ({
        ...prev,
        permission,
        permissionDenied: permission.status === "denied",
      }));
    } catch {
      // If we fail to read permissions, keep previous state.
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      refreshSettings();
      void refreshPermissions();
    }, [refreshSettings, refreshPermissions])
  );

  const updateSettings = useCallback(
    (updates: Partial<NotificationSettings>) => {
      notificationSettingsService.updateSettings(updates);
      refreshSettings();
      void syncKitchenReminders(updates.enabled === true || updates.ingredientExpiry === true);
      void leftoverApi
        .listActive()
        .then((items) => Promise.all(items.map((item) => syncLeftoverReminder(item))))
        .catch((error) => log.warn("Couldn't apply leftover reminder settings", error));
    },
    [refreshSettings]
  );

  const toggleEnabled = useCallback(
    async (forceEnable = false) => {
      const current = notificationSettingsService.getSettings();
      const nextEnabled = forceEnable || !current.enabled;

      if (nextEnabled) {
        // Request permissions before enabling.
        const result = await requestNotificationPermissions();

        setState((prev) => ({
          ...prev,
          permission: result,
          permissionDenied: result.status === "denied",
        }));

        if (!result.granted) {
          // Keep disabled if permission was not granted.
          notificationSettingsService.updateSettings({ enabled: false });
          refreshSettings();
          return;
        }
      }

      updateSettings({ enabled: nextEnabled });
    },
    [refreshSettings, updateSettings]
  );

  const toggleIngredientExpiry = useCallback(() => {
    const current = notificationSettingsService.getSettings();
    updateSettings({ ingredientExpiry: !current.ingredientExpiry });
  }, [updateSettings]);

  const toggleAchievements = useCallback(() => {
    const current = notificationSettingsService.getSettings();
    updateSettings({ achievements: !current.achievements });
  }, [updateSettings]);

  const toggleChallenges = useCallback(() => {
    const current = notificationSettingsService.getSettings();
    updateSettings({ challenges: !current.challenges });
  }, [updateSettings]);

  return {
    settings: state.settings,
    permission: state.permission,
    permissionDenied: state.permissionDenied,
    updateSettings,

    toggleEnabled,
    toggleIngredientExpiry,
    toggleLeftoverReminders: () =>
      updateSettings({
        leftoverReminders: !notificationSettingsService.getSettings().leftoverReminders,
      }),
    toggleAchievements,
    toggleChallenges,
    refreshPermissions,
  };
}
