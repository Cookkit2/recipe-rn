const { summarizeHome } = require("../home-cohorts.cjs");
const start = Date.UTC(2026, 0, 1);
const dayMs = 86400000;
function event(id, day, name = "open", variant = "control", trial = "tabs", enrolledAt = start) {
  return {
    message: "home:" + name,
    timestamp: new Date(enrolledAt + day * dayMs).toISOString(),
    attributes: { installId: id, trial, variant, day },
  };
}
it("deduplicates out-of-order home visits and milestones and excludes immature users from retention", () => {
  const events = [
    event("a", 7),
    event("a", 7),
    event("a", 0),
    event("a", 0),
    event("a", 0, "first_cook_started"),
    event("a", 0, "first_cook_started"),
    event("b", 0),
    event("b", 1),
    event("c", 0, "open", "control", "tabs", start + 7 * dayMs),
    event("d", 1),
    event("e", 0, "open", "tabs"),
    event("e", 1, "first_cook_started", "tabs"),
  ];
  const report = summarizeHome(events, start + 8 * dayMs);
  expect(report.tabs.control).toEqual({
    enrolled: 3,
    firstCook: { count: 1, eligible: 3 },
    d1: { count: 1, eligible: 2 },
    d7: { count: 1, eligible: 2 },
  });
  expect(report.tabs.treatment.firstCook).toEqual({ count: 0, eligible: 1 });
  expect(report.tonight.control.enrolled).toBe(0);
});
it("separates trials and excludes mixed assignments, invalid dates, future events and non-home rows", () => {
  const events = [
    event("hidden-id", 0),
    event("hidden-id", 0, "open", "tabs"),
    event("hidden-id", 0, "open", "tonight", "tonight"),
    event("b", 0, "open", "tonight", "tabs"),
    event("c", 0, "open", "tabs", "tabs", start + 9 * dayMs),
    { ...event("d", 0), timestamp: "bad" },
    { ...event("e", 0), message: "hello" },
    {},
  ];
  const result = summarizeHome(events, start + 8 * dayMs);
  expect(result.tabs.control.enrolled + result.tabs.treatment.enrolled).toBe(0);
  expect(result.tonight.treatment.enrolled).toBe(1);
  expect(JSON.stringify(result)).not.toContain("hidden-id");
});
