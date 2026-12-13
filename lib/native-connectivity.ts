import { onlineManager } from "@tanstack/react-query";
import type { NetworkState } from "expo-network";
import { AppState, Platform } from "react-native";

/** React Query's browser events don't run on native. Use one listener for the whole app. */
export function watchNativeConnectivity() {
  if (Platform.OS === "web") return () => {};
  let stopped = false;
  let revision = 0;
  let subscription: { remove(): void } | undefined;
  let foreground: { remove(): void } | undefined;
  function update(state: NetworkState) {
    if (stopped) return;
    const online =
      state.isConnected === false ? false : (state.isInternetReachable ?? state.isConnected);
    if (online === undefined) return;
    revision++;
    onlineManager.setOnline(online);
  }

  // Load after mount. A binary predating Expo Network can still use the
  // existing foreground retries and realtime reconnect handler.
  void import("expo-network")
    .then((network) => {
      if (stopped) return;
      const refresh = async () => {
        const current = ++revision;
        try {
          const snapshot = await network.getNetworkStateAsync();
          if (current === revision) update(snapshot);
        } catch {
          // Keep the last known state until the next native event.
        }
      };
      subscription = network.addNetworkStateListener(update);
      foreground = AppState.addEventListener("change", (state) => {
        if (state === "active") void refresh();
      });
      void refresh();
    })
    .catch(() => {});
  return () => {
    stopped = true;
    foreground?.remove();
    subscription?.remove();
  };
}
