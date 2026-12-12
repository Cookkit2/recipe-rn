import { useHorizontalSafeArea } from "~/hooks/useHorizontalSafeArea";
import { useRouter } from "expo-router";
import {
  UsersIcon,
  BellIcon,
  BookOpenIcon,
  ChartBarIcon,
  CookingPotIcon,
  InfoIcon,
  MailIcon,
  MessageSquareHeartIcon,
  SettingsIcon,
  TrophyIcon,
} from "lucide-uniwind";
import React from "react";
import { View, Platform, Linking, ScrollView } from "react-native";
import * as StoreReview from "expo-store-review";
import Constants from "expo-constants";
import Purchases from "react-native-purchases";
import { arePaywallsEnabled } from "~/utils/paywall-flags";
import { CardContent } from "~/components/ui/card";
import { P } from "~/components/ui/typography";
import ListButton from "~/components/Shared/ListButton";
import { TEST_IDS } from "~/constants/test-ids";
import { toast } from "sonner-native";
import * as WebBrowser from "expo-web-browser";
import SubscriptionCard from "~/components/Profile/SubscriptionCard";
import ActionButtonRow from "~/components/Profile/ActionButtonRow";
import { useFoldableLayout } from "~/hooks/useFoldableLayout";

const appName = Constants.expoConfig?.name ?? "Cookkit";
const appVersion = Constants.expoConfig?.version ?? "unknown";
const osName = Platform.OS;
const osVersion = String(Platform.Version ?? "");

const subject = `${appName} Feedback`;
const email =
  process.env.EXPO_PUBLIC_SUPPORT_EMAIL ||
  Constants.expoConfig?.extra?.EXPO_PUBLIC_SUPPORT_EMAIL ||
  "cookkit01@gmail.com";

const handleContactUs = async () => {
  try {
    const rcId = arePaywallsEnabled() ? await Purchases.getAppUserID() : undefined;

    const lines = [
      `Hi ${appName} Team,`,
      "",
      "I'm having some issues with the app.",
      "",
      "[Describe your issue here]",
      "",
      "",
      "— More Info —",
      `App Name: ${appName}`,
      `Version: ${appVersion}`,
      `System: ${osName} ${osVersion}`,
      rcId ? `RC ID: ${rcId}` : undefined,
      // If you track a CloudKit or custom user id, replace this placeholder
      "CK UserID: N/A",
      "",
      "Sent from my device",
    ].filter(Boolean) as string[];

    // Try with full mailto URL first
    const fullUrl = `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(
      lines.join("\n")
    )}`;

    // Check if we can open mailto URLs
    const canOpenMailto = await Linking.canOpenURL("mailto:");

    if (canOpenMailto) {
      // Try the full URL first
      try {
        await Linking.openURL(fullUrl);
        return;
      } catch {
        // Fallback to simple mailto
        try {
          await Linking.openURL(`mailto:${email}`);
          return;
        } catch {
          // Silent fail, will show toast below
        }
      }
    }

    // If mailto doesn't work, show a toast with the email address
    toast.error(`Please email us at: ${email}`, {
      duration: 5000,
    });
  } catch {
    toast.error(`Please email us at: ${email}`);
  }
};

const handleOpenLink = async (url: string) => {
  try {
    await WebBrowser.openBrowserAsync(url);
  } catch {
    toast.error(`Failed to open the link`);
  }
};

const handleOpenRating = async () => {
  // Directly open the App Store / Play Store listing (configured via app.json)
  try {
    const url = StoreReview.storeUrl();
    if (url) {
      await Linking.openURL(url);
      return;
    }
  } catch {
    toast.error(`Failed to open the rating`);
  }
};

export default function ProfileScreen() {
  const horizontalInsets = useHorizontalSafeArea();
  const router = useRouter();
  const { isDualPane, hingeGutter } = useFoldableLayout();

  const generalSection = (
    <View className="mt-8">
      <P className="text-foreground/60 font-urbanist-semibold px-6 mb-2">General</P>
      <View className="mx-6 rounded-2xl bg-muted/50 overflow-hidden border-continuous">
        <CardContent className="flex p-0 py-2">
          <ListButton
            title="Leftovers"
            icon={CookingPotIcon}
            onPress={() => router.push("/leftovers")}
          />
          <ListButton
            title="My Recipes"
            icon={BookOpenIcon}
            onPress={() => router.push("/profile/my-recipes")}
          />
          <ListButton
            title="Preferences"
            icon={SettingsIcon}
            onPress={() => router.push("/profile/preferences")}
          />
          <ListButton title="Contact Us" icon={MailIcon} onPress={handleContactUs} />
        </CardContent>
      </View>
    </View>
  );

  const aboutAndTermsSection = (
    <>
      <View className="mt-8">
        <P className="text-muted-foreground font-urbanist-semibold px-6 mb-2">Activity</P>
        <View className="mx-6 rounded-2xl bg-muted/50 overflow-hidden border-continuous">
          <CardContent className="flex p-0 py-2">
            <ListButton
              title="Household"
              icon={UsersIcon}
              onPress={() => router.push("/profile/household")}
            />
            <ListButton
              title="Cooking insights"
              icon={ChartBarIcon}
              onPress={() => router.push("/profile/analytics")}
            />
            <ListButton
              title="Achievements"
              icon={TrophyIcon}
              onPress={() => router.push("/profile/achievements")}
            />
            <ListButton
              title="Notifications"
              icon={BellIcon}
              onPress={() => router.push("/profile/notification")}
            />
          </CardContent>
        </View>
      </View>
      <View className="mt-8">
        <P className="text-foreground/60 font-urbanist-semibold px-6 mb-2">About</P>
        <View className="mx-6 rounded-2xl bg-muted/50 overflow-hidden border-continuous">
          <CardContent className="flex p-0 py-2">
            <ListButton
              title="Do you like Cookkit?"
              icon={MessageSquareHeartIcon}
              onPress={handleOpenRating}
              external
            />
            <ListButton
              title="About"
              icon={InfoIcon}
              onPress={() => handleOpenLink("https://www.cookkit.app/")}
              external
            />
          </CardContent>
        </View>
      </View>

      <View className="mt-8">
        <P className="text-foreground/60 font-urbanist-semibold px-6 mb-2">Terms & Privacy</P>
        <View className="mx-6 rounded-2xl bg-muted/50 overflow-hidden border-continuous">
          <CardContent className="flex p-0 py-2">
            <ListButton
              title="Terms of Service"
              onPress={() =>
                handleOpenLink(
                  "https://recipe-web-mings-projects-6bb85e23.vercel.app/terms-and-conditions"
                )
              }
              external
            />
            <ListButton
              title="Privacy Policy"
              onPress={() =>
                handleOpenLink(
                  "https://recipe-web-mings-projects-6bb85e23.vercel.app/privacy-policy"
                )
              }
              external
            />
          </CardContent>
        </View>
      </View>
    </>
  );

  return (
    <ScrollView
      style={horizontalInsets}
      testID={TEST_IDS.profile.screen}
      contentInsetAdjustmentBehavior="automatic"
      className="flex-1 bg-background"
      showsVerticalScrollIndicator={false}
    >
      <ActionButtonRow />

      {/* <AchievementsCard /> */}

      <SubscriptionCard />

      {isDualPane ? (
        <View className="flex-row items-start">
          <View className="flex-1">{generalSection}</View>
          <View style={{ width: hingeGutter }} />
          <View className="flex-1">{aboutAndTermsSection}</View>
        </View>
      ) : (
        <>
          {generalSection}
          {aboutAndTermsSection}
        </>
      )}

      <View className="mt-24" />
    </ScrollView>
  );
}
