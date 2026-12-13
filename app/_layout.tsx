import "~/global.css";
import "~/lib/restore-app-theme";
import React, { useEffect, useMemo } from "react";
import { useNavigationContainerRef } from "expo-router";
import { AppState, LogBox, Platform, View } from "react-native";
import { PortalHost } from "@rn-primitives/portal";
import { setAndroidNavigationBar } from "~/lib/android-navigation-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { Toaster } from "sonner-native";
export { ErrorBoundary } from "expo-router";
import { QueryProvider } from "~/store/QueryProvider";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { storage } from "~/data";
import Purchases, {
  LOG_LEVEL,
  type CustomerInfo,
  type CustomerInfoUpdateListener,
} from "react-native-purchases";
import Constants from "expo-constants";
import { StatusBar } from "expo-status-bar";
import { isRunningInExpoGo } from "expo";

import * as Sentry from "@sentry/react-native";
import { lazy as lazyModule, Suspense as LazyBoundary } from "react";
import { useAuthStore } from "~/auth/AuthStore";
import { initImageCache, resolveImageCacheConfig } from "~/lib/image-cache";
import { AuthProvider, MockAuthStrategy, SupabaseAuthStrategy } from "~/auth";
import { TEST_IDS } from "~/constants/test-ids";
import { seedE2ESupabaseSession } from "~/lib/e2e/seed-supabase-session";
import { IS_E2E } from "~/utils/e2e-flags";
import { arePaywallsEnabled } from "~/utils/paywall-flags";
import { invalidateSubscriptionEntitlementsQuery } from "~/lib/subscription-query-sync";
import { AnimatedStack } from "~/components/AnimatedStack";
import { useNativeAppearance } from "~/hooks/useNativeAppearance";
import { NotificationProvider } from "~/lib/notifications";
import { getInstallAnchor } from "~/lib/install-anchor";
import { homeTouchStart, homeTouchEnd } from "~/lib/analytics/home-metrics";
import {
  observeCustomerInfo,
  emitAppFirstOpen,
  emitSessionStart,
} from "~/lib/analytics/funnel-events";

import RecipeLinkHandler from "~/components/Recipe/RecipeLinkHandler";
import LeftoverReminderCoordinator from "~/lib/notifications/LeftoverReminderCoordinator";
import SocialRecipeShareHandler from "~/components/Recipe/SocialRecipeShareHandler";
import { RecipeLoadingGlowProvider } from "~/components/Recipe/Loading/RecipeLoadingGlowProvider";
import { MealPlanCalendarProvider } from "~/store/MealPlanCalendarContext";

// Detox builds have no debugger attached. Any console.warn then becomes the
// fusebox banner "Open debugger to view warnings.", which is absolutely
// positioned over the bottom of the screen and covers the assistant composer.
// Ignore the notifications in E2E; the warnings still print to the device log.
if (IS_E2E) {
  LogBox.ignoreAllLogs();
}

const usePlatformSpecificSetup = Platform.select({
  web: useSetWebBackgroundClassName,
  android: useSetAndroidNavigationBar,
  default: noop,
});

const navigationIntegration = Sentry.reactNavigationIntegration({
  enableTimeToInitialDisplay: !isRunningInExpoGo(),
});

Sentry.init({
  dsn: (process.env.EXPO_PUBLIC_SENTRY_DSN ||
    Constants.expoConfig?.extra?.EXPO_PUBLIC_SENTRY_DSN) as string | undefined,

  // Adds more context data to events (IP address, cookies, user, etc.)
  // For more information, visit: https://docs.sentry.io/platforms/react-native/data-management/data-collected/
  sendDefaultPii:
    (process.env.EXPO_PUBLIC_SENTRY_SEND_PII ||
      Constants.expoConfig?.extra?.EXPO_PUBLIC_SENTRY_SEND_PII) === "true",

  // Enable Logs
  enableLogs: true,

  // Sample production traces to limit overhead while retaining navigation,
  // slow-frame, and JS-stall measurements.
  tracesSampleRate: __DEV__ ? 1 : 0.1,

  // Configure Session Replay
  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1,
  integrations: [
    navigationIntegration,
    Sentry.mobileReplayIntegration(),
    Sentry.feedbackIntegration(),
  ],

  // uncomment the line below to enable Spotlight (https://spotlightjs.com)
  // spotlight: __DEV__,
});

const HouseholdSync = lazyModule(() => import("~/components/HouseholdSyncCoordinator"));
function SignedInSync() {
  const active = useAuthStore((state) => !!state.user && !state.user.isAnonymous);
  return active && !IS_E2E ? (
    <LazyBoundary fallback={null}>
      <HouseholdSync />
    </LazyBoundary>
  ) : null;
}

export default Sentry.wrap(function RootLayout() {
  usePlatformSpecificSetup();
  useNativeAppearance();

  useEffect(() => {
    if (!IS_E2E) return;
    void seedE2ESupabaseSession();
  }, []);

  const authStrategy = useMemo(
    () =>
      IS_E2E
        ? new MockAuthStrategy({
            delay: 50,
            preloadUsers: [{ email: "e2e@example.com", password: "ValidPassword123!" }],
          })
        : new SupabaseAuthStrategy(),
    []
  );

  // Register the navigation container with Sentry for automatic route tracking
  const ref = useNavigationContainerRef();

  useCoreStartupTasks(ref);

  useRevenueCatSetup();

  return (
    <GestureHandlerRootView className="flex-1 bg-background">
      <View
        testID={TEST_IDS.appRoot}
        collapsable={false}
        style={{ flex: 1 }}
        onTouchStart={homeTouchStart}
        onTouchEnd={homeTouchEnd}
      >
        <SafeAreaProvider>
          <QueryProvider>
            <AuthProvider strategy={authStrategy} autoInitialize={true}>
              <NotificationProvider>
                <KeyboardProvider>
                  <RecipeLoadingGlowProvider>
                    <StatusBar style="auto" />
                    <LeftoverReminderCoordinator />
                    <SignedInSync />
                    <MealPlanCalendarProvider>
                      <RecipeLinkHandler />
                      <SocialRecipeShareHandler />
                      <AnimatedStack />
                    </MealPlanCalendarProvider>
                    <Toaster visibleToasts={2} position="bottom-center" offset={80} />
                    <PortalHost />
                  </RecipeLoadingGlowProvider>
                </KeyboardProvider>
              </NotificationProvider>
            </AuthProvider>
          </QueryProvider>
        </SafeAreaProvider>
      </View>
    </GestureHandlerRootView>
  );
});

const useIsomorphicLayoutEffect =
  Platform.OS === "web" && typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;

function useSetWebBackgroundClassName() {
  useIsomorphicLayoutEffect(() => {
    // Adds the background color to the html element to prevent white background on overscroll.
    document.documentElement.classList.add("bg-background");
  }, []);
}

function useSetAndroidNavigationBar() {
  React.useLayoutEffect(() => {
    setAndroidNavigationBar("light");
  }, []);
}

function noop() {}

function useCoreStartupTasks(ref: any) {
  useEffect(() => {
    // Register the navigation container with Sentry for automatic route
    // tracking as early as possible (cheap, synchronous).
    if (ref) {
      navigationIntegration.registerNavigationContainer(ref);
    }

    // Materialize the Day-0 install anchor (issue #718). Lazily persists an
    // anonymous installId + installAnchorTs on first launch; no-op after that.
    // E2E runs keep the analytics path but it safely no-ops through the sinks.
    getInstallAnchor();

    // Day-0 funnel signals: first-open fires only on the install that creates
    // the anchor (the E2E/Detox build re-uses a stored anchor so it does not
    // re-emit). session_start fires every cold launch.
    const anchor = getInstallAnchor();
    if (Date.now() - anchor.installAnchorTs < 5_000) {
      emitAppFirstOpen();
    }
    emitSessionStart();

    // --- Issue #733: defer non-critical startup work off the launch path ---
    // Ordering invariant: everything that first paint / true interactivity
    // does NOT depend on is moved behind requestIdleCallback so the JS thread
    // reaches interactive sooner. Mirrors the proven RevenueCat deferral
    // pattern in the effect below.
    //
    //  1. initImageCache(): iOS-only configureCache for expo-image. Not needed
    //     for first paint (images render with default cache limits until this
    //     runs); idempotent and safe from a deferred context.
    //  2. DB warm-up: the WatermelonDB singleton (data/db/database.ts) and the
    //     DatabaseFacade singleton are now lazily constructed. Warming them on
    //     idle AFTER first paint keeps their construction cost off the launch
    //     critical path WITHOUT shifting it onto the first pantry query (the
    //     home screen renders from WatermelonDB), per issue #733 Risks.
    let startupCancelled = false;
    let cancelCatalogMaintenance: (() => void) | undefined;
    const deferredHandle = requestIdleCallback(() => {
      // Device-tier-derived cache config (#734): low-end devices get a smaller,
      // safer cache; high tier keeps the historical 500/100/200 MB defaults.
      initImageCache(resolveImageCacheConfig());

      // Warm the lazy DB singletons so the first pantry query doesn't pay the
      // construction cost. Touching `database.collections` forces the memoized
      // Proxy to construct the SQLiteAdapter + Database; the facade import is
      // a no-op at runtime here but keeps the lazy facade module on the warm
      // path too.
      try {
        // Dynamic import avoids pulling the heavy DB module into the launch
        // import graph (the repo's established pattern for heavy native deps,
        // see CLAUDE.md). The lazy singletons then construct on first access.
        void import("~/data/db").then(({ database }) => {
          // Dereference a collection to force lazy construction.
          void database.collections;
        });
      } catch {
        /* warm-up is best-effort; the first query will lazily construct */
      }

      void import("~/data/services/ingredientCatalogMaintenance")
        .then(({ startIngredientCatalogMaintenance }) => {
          if (!startupCancelled) cancelCatalogMaintenance = startIngredientCatalogMaintenance();
        })
        .catch(() => console.warn("Ingredient catalog maintenance unavailable"));
    });

    return () => {
      startupCancelled = true;
      cancelCatalogMaintenance?.();
      cancelIdleCallback(deferredHandle);
    };
  }, [ref]);
}

function useRevenueCatSetup() {
  // Defer RevenueCat initialization until the JS thread is idle
  useEffect(() => {
    if (!arePaywallsEnabled()) return;

    let customerInfoListener: CustomerInfoUpdateListener | undefined;
    let stopRefresh: (() => void) | undefined;
    let disposed = false;

    const handle = requestIdleCallback(() => {
      const appleApiKey =
        process.env.EXPO_PUBLIC_REVENUECAT_PROJECT_APPLE_API_KEY ||
        Constants.expoConfig?.extra?.EXPO_PUBLIC_REVENUECAT_PROJECT_APPLE_API_KEY;

      const googleApiKey =
        process.env.EXPO_PUBLIC_REVENUECAT_PROJECT_GOOGLE_API_KEY ||
        Constants.expoConfig?.extra?.EXPO_PUBLIC_REVENUECAT_PROJECT_GOOGLE_API_KEY;

      const apiKey =
        Platform.OS === "ios" ? appleApiKey : Platform.OS === "android" ? googleApiKey : undefined;
      if (!apiKey) return;

      Purchases.setLogLevel(LOG_LEVEL.ERROR);
      Purchases.configure({ apiKey });

      // Never put a flag fetch on the first paywall's presentation path.
      const refresh = () => {
        void import("~/lib/experiments/paywallOffering")
          .then(({ refreshOfferings }) => {
            if (!disposed) return refreshOfferings();
          })
          .catch(() => {
            /* The native offering remains available. */
          });
      };
      refresh();
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") refresh();
      });
      stopRefresh = () => subscription.remove();

      const observe = (info: CustomerInfo) => {
        if (disposed) return;
        void import("~/lib/experiments/purchaseAttribution")
          .then(({ lookupPurchase }) => {
            if (!disposed) return observeCustomerInfo(info, getInstallAnchor(), lookupPurchase);
          })
          .catch(() => {
            /* Optional analytics. */
          });
      };
      customerInfoListener = (info) => {
        invalidateSubscriptionEntitlementsQuery();
        observe(info);
      };
      Purchases.addCustomerInfoUpdateListener(customerInfoListener);
      // A listener may first fire only after a purchase. Seed the comparison
      // with the pre-purchase state, ignoring late or duplicate snapshots.
      void Purchases.getCustomerInfo()
        .then(observe)
        .catch(() => {
          /* Offline. */
        });
    });

    return () => {
      disposed = true;
      stopRefresh?.();
      cancelIdleCallback(handle);
      if (customerInfoListener) {
        Purchases.removeCustomerInfoUpdateListener(customerInfoListener);
      }
    };
  }, []);
}
