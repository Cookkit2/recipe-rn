import * as Sentry from "@sentry/react-native";
import { beginHomeVisit, homeMilestone, homeTouchStart, homeTouchEnd } from "../home-metrics";

const log = jest.spyOn(Sentry.logger, "info");
jest.mock("~/lib/install-anchor", () => ({
  getInstallAnchor: () => ({ installId: "anonymous", installAnchorTs: 1_000 }),
}));
beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(1_000);
  log.mockClear();
});
afterEach(() => jest.useRealTimers());

it("excludes scrolls and tracks first successful actions even after leaving home", () => {
  const finish = beginHomeVisit("tabs", "control");
  homeTouchStart({ nativeEvent: { pageX: 2, pageY: 8 } } as never);
  homeTouchEnd({ nativeEvent: { pageX: 2, pageY: 88 } } as never);
  homeTouchStart({ nativeEvent: { pageX: 4, pageY: 9 } } as never);
  homeTouchEnd({ nativeEvent: { pageX: 5, pageY: 9 } } as never);
  jest.advanceTimersByTime(3_000);
  finish();
  homeMilestone("recipe_viewed");
  homeMilestone("recipe_viewed");
  homeMilestone("plan_added");
  expect(log).toHaveBeenCalledWith(
    "home:visit",
    expect.objectContaining({ trial: "tabs", variant: "control", dwellMs: 3_000 })
  );
  expect(log).toHaveBeenCalledWith(
    "home:recipe_viewed",
    expect.objectContaining({ taps: 1, day: 0 })
  );
  expect(log).toHaveBeenCalledWith("home:plan_added", expect.objectContaining({ taps: 1 }));
  expect(log.mock.calls.filter(([name]) => name === "home:recipe_viewed")).toHaveLength(1);
});

it("records foreground retention by day, drops context on rollback and tolerates offline logs", () => {
  jest.setSystemTime(1_000 + 7 * 86_400_000);
  const finish = beginHomeVisit("tonight", "tonight");
  expect(log).toHaveBeenCalledWith(
    "home:open",
    expect.objectContaining({ day: 7, variant: "tonight" })
  );
  log.mockImplementationOnce(() => {
    throw new Error("offline");
  });
  expect(finish).not.toThrow();
  beginHomeVisit(null, "control");
  log.mockClear();
  homeMilestone("trial_started");
  expect(log).not.toHaveBeenCalled();
});

it("uses the store event time when a Day 0 trial is observed after midnight", () => {
  beginHomeVisit("tabs", "tabs");
  jest.setSystemTime(1_000 + 86_400_000);
  homeMilestone("trial_started", 2_000);
  expect(log).toHaveBeenCalledWith("home:trial_started", expect.objectContaining({ day: 0 }));
});
