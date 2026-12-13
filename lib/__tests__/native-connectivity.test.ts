import { onlineManager } from "@tanstack/react-query";
import { watchNativeConnectivity } from "../native-connectivity";
import type { NetworkState } from "expo-network";

let notify: (state: NetworkState) => void;
let resume: (state: string) => void;
const removeNetwork = jest.fn();
const removeForeground = jest.fn();
const snapshot = jest.fn();
jest.mock("expo-network", () => ({
  getNetworkStateAsync: () => snapshot(),
  addNetworkStateListener: (listener: typeof notify) => {
    notify = listener;
    return { remove: removeNetwork };
  },
}));
jest.mock("react-native", () => ({
  Platform: { OS: "ios" },
  AppState: {
    addEventListener: (_: string, listener: typeof resume) => {
      resume = listener;
      return { remove: removeForeground };
    },
  },
}));

afterEach(() => {
  onlineManager.setOnline(true);
  jest.clearAllMocks();
});

it("propagates an offline launch and reconnect once and refreshes on resume", async () => {
  snapshot
    .mockResolvedValueOnce({ isConnected: false })
    .mockResolvedValueOnce({ isConnected: true });
  const changes = jest.fn();
  const unsubscribe = onlineManager.subscribe(changes);
  const stop = watchNativeConnectivity();
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(onlineManager.isOnline()).toBe(false);
  notify({ isConnected: true, isInternetReachable: false });
  notify({});
  notify({ isConnected: true, isInternetReachable: true });
  notify({ isConnected: true });
  notify({ isConnected: false });
  resume("background");
  resume("active");
  await Promise.resolve();
  expect(changes.mock.calls).toEqual([[false], [true], [false], [true]]);
  expect(snapshot).toHaveBeenCalledTimes(2);
  stop();
  unsubscribe();
  expect(removeNetwork).toHaveBeenCalledTimes(1);
  expect(removeForeground).toHaveBeenCalledTimes(1);
});

it("ignores late snapshots after a newer event or unmount", async () => {
  let finish!: (state: NetworkState) => void;
  snapshot.mockImplementation(
    () =>
      new Promise<NetworkState>((resolve) => {
        finish = resolve;
      })
  );
  const stop = watchNativeConnectivity();
  await new Promise<void>((resolve) => setImmediate(resolve));
  notify({ isConnected: false });
  finish({ isConnected: true });
  await Promise.resolve();
  expect(onlineManager.isOnline()).toBe(false);
  resume("active");
  stop();
  finish({ isConnected: true });
  await Promise.resolve();
  expect(onlineManager.isOnline()).toBe(false);
});
