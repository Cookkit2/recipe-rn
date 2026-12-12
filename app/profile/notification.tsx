import { useHorizontalSafeArea } from "~/hooks/useHorizontalSafeArea";
import React from "react";
import { ScrollView, View, Switch } from "react-native";
import { Card, CardContent } from "~/components/ui/card";
import { H4, P, Small } from "~/components/ui/typography";
import { useNotificationSettings } from "~/hooks/useNotificationSettings";

export default function NotificationScreen() {
  const horizontalInsets = useHorizontalSafeArea();
  const {
    settings,
    permission,
    permissionDenied,

    updateSettings,
    toggleEnabled,
    toggleIngredientExpiry,
    toggleLeftoverReminders,
    toggleAchievements,
    toggleChallenges,
  } = useNotificationSettings();

  const masterDisabled = !settings.enabled || !permission?.granted;

  return (
    <ScrollView
      style={horizontalInsets}
      contentInsetAdjustmentBehavior="automatic"
      className="bg-background"
      showsVerticalScrollIndicator={false}
    >
      <Card className="mx-6 mt-6 border-none shadow-none bg-muted/50 rounded-3xl">
        <CardContent className="py-6">
          <H4 className="font-urbanist-semibold mb-2">Push Notifications</H4>
          <P className="font-urbanist-regular text-muted-foreground mb-4">
            Control which Cookkit notifications you want to receive.
          </P>

          <SettingRow
            title="Enable Notifications"
            description="Allow Cookkit to send notifications."
          >
            <Switch
              accessibilityLabel="Enable notifications"
              value={settings.enabled && permission?.granted === true}
              onValueChange={(next) => void toggleEnabled(next)}
            />
          </SettingRow>

          {permissionDenied && (
            <P className="font-urbanist-regular text-xs text-destructive mt-3">
              System notifications are disabled for Cookkit. Enable them in your device settings to
              receive alerts.
            </P>
          )}
        </CardContent>
      </Card>

      <Card className="mx-6 mt-6 border-none shadow-none bg-muted/50 rounded-3xl">
        <CardContent className="py-6">
          <H4 className="font-urbanist-semibold mb-4">Notification Types</H4>

          <SettingRow
            title="Ingredient expiry alerts"
            description="Get reminders before ingredients go bad."
            disabled={masterDisabled}
          >
            <Switch
              accessibilityLabel="Ingredient expiry alerts"
              value={settings.ingredientExpiry}
              onValueChange={toggleIngredientExpiry}
              disabled={masterDisabled}
            />
          </SettingRow>

          <SettingRow
            title="Leftover reminders"
            description="Remember the cooked food you've saved."
            className="mt-4"
            disabled={masterDisabled}
          >
            <Switch
              accessibilityLabel="Leftover reminders"
              value={settings.leftoverReminders}
              onValueChange={toggleLeftoverReminders}
              disabled={masterDisabled}
            />
          </SettingRow>

          <SettingRow
            title="Achievements & level-ups"
            description="Celebrate milestones and XP gains."
            className="mt-4"
            disabled={masterDisabled}
          >
            <Switch
              accessibilityLabel="Achievements and level-ups"
              value={settings.achievements}
              onValueChange={toggleAchievements}
              disabled={masterDisabled}
            />
          </SettingRow>

          <SettingRow
            title="Challenges"
            description="Challenge updates and completions."
            className="mt-4"
            disabled={masterDisabled}
          >
            <Switch
              accessibilityLabel="Challenges"
              value={settings.challenges}
              onValueChange={toggleChallenges}
              disabled={masterDisabled}
            />
          </SettingRow>
          {(
            [
              ["weeklyPlan", "Meal planning", "Sundays at 10 AM."],
              ["inactivity", "Pantry check-in", "After seven days away."],
              ["cookingStreak", "Cooking streak", "The afternoon after you cook."],
              ["challengeDeadline", "Challenge deadline", "When an active challenge ends today."],
              ["useSoon", "Use soon", "Daily ideas for ingredients nearing expiry."],
            ] as const
          ).map(([key, title, description]) => {
            const disabled =
              masterDisabled ||
              (key === "challengeDeadline" && !settings.challenges) ||
              (key === "useSoon" && !settings.ingredientExpiry);
            return (
              <SettingRow
                key={key}
                title={title}
                description={description}
                className="mt-4"
                disabled={disabled}
              >
                <Switch
                  accessibilityLabel={title}
                  value={!!settings[key]}
                  disabled={disabled}
                  onValueChange={(value) => updateSettings({ [key]: value })}
                />
              </SettingRow>
            );
          })}
        </CardContent>
      </Card>

      <View className="mb-8" />
    </ScrollView>
  );
}

function SettingRow({
  title,
  description,
  children,
  className = "",
  disabled = false,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <View className={`flex-row items-center justify-between ${className}`}>
      <View className="flex-row items-center gap-3 flex-1">
        <View className="flex-1 opacity-100">
          <P
            className={`font-urbanist-medium ${
              disabled ? "text-muted-foreground" : "text-foreground"
            }`}
          >
            {title}
          </P>
          <Small className="font-urbanist-regular text-muted-foreground text-xs">
            {description}
          </Small>
        </View>
      </View>
      <View className="ml-3 opacity-100">{children}</View>
    </View>
  );
}
