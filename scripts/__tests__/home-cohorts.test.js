const { execFileSync, spawnSync } = require("node:child_process");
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
  expect(report.tabs.control).toMatchObject({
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

function signal(name, ms, attributes = {}) {
  const row = event("a", 0, name, "control", "tabs", start + ms);
  return { ...row, attributes: { ...row.attributes, ...attributes } };
}

it("summarizes Day 0 dwell and first taps from completed visits and out-of-order milestones", () => {
  const events = [
    signal("visit", 3000, { dwellMs: 3000 }),
    signal("recipe_viewed", 3010, { taps: 8 }),
    signal("recipe_viewed", 3005, { taps: 0 }),
    signal("plan_added", 3015, { taps: 3 }),
    signal("plan_added", 3050, { taps: 6 }),
    signal("open", 0),
    signal("open", 4000),
    signal("visit", 5000, { dwellMs: 1000 }),
    signal("visit", 5000, { dwellMs: 1000 }),
    signal("visit", 6000, { dwellMs: -1 }),
    signal("visit", 7000, { dwellMs: "3000" }),
    signal("visit", dayMs + 9000, { dwellMs: 9000, day: 1 }),
    event("b", 0),
    event("c", 0, "open", "control", "tabs", start + 2 * dayMs),
    event("c", 0, "cook_completed", "control", "tabs", start + 2 * dayMs),
  ];
  const group = summarizeHome(events, start + 2 * dayMs).tabs.control;
  expect(group.dwellMs).toEqual({ count: 2, mean: 2000 });
  expect(group.tapsToRecipe).toEqual({ count: 1, mean: 0 });
  expect(group.tapsToPlan).toEqual({ count: 1, mean: 3 });
  expect(group.cookCompleted).toEqual({ count: 0, eligible: 2 });
  expect(group.d1).toEqual({ count: 0, eligible: 2 });
});

it("requires a Day 0 open before milestones and a valid assignment across all Home signals", () => {
  const events = [
    signal("first_cook_started", 20),
    signal("cook_completed", 40),
    signal("cook_completed", 30),
    signal("open", 10),
    signal("recipe_viewed", 15, { taps: -1 }),
    signal("plan_added", 9, { taps: 2 }),
    signal("trial_started", 15),
    signal("trial_started", 16),
    signal("paid_converted", dayMs, { day: 1 }),
    event("b", 0, "first_cook_started"),
    event("b", 0, "open", "control", "tabs", start + 20),
    event("c", 0),
    event("c", 0, "visit", "tabs"),
    event("d", 0, "open", "control", "tabs", start + dayMs),
    event("d", 1),
  ];
  const cutoff = start + 4 * dayMs;
  const group = summarizeHome(events, cutoff).tabs.control;
  expect(group.firstCook).toEqual({ count: 1, eligible: 3 });
  expect(group.cookCompleted).toEqual({ count: 1, eligible: 3 });
  expect(group.completedAfterStart).toEqual({ count: 1, eligible: 1 });
  expect(group.d1).toEqual({ count: 0, eligible: 3 });
  expect(group.tapsToRecipe).toEqual({ count: 0, mean: null });
  expect(group.tapsToPlan).toEqual({ count: 0, mean: null });
  expect(group.trialStarted).toBeNull();
  expect(group.paidConverted).toBeNull();
  const enabled = summarizeHome(events, cutoff, { billingActive: true }).tabs.control;
  expect(enabled.trialStarted).toEqual({ count: 1, eligible: 3 });
  expect(enabled.paidConverted).toEqual({ count: 0, eligible: 3 });
});

it("emits only aggregate NDJSON export results with explicit billing opt-in", () => {
  const rows = [
    event("private-install", 0, "open", "tonight", "tonight"),
    event("private-install", 0, "paid_converted", "tonight", "tonight"),
  ];
  const output = execFileSync(
    process.execPath,
    [require.resolve("../home-cohorts.cjs"), "2026-01-02T00:00:00Z", "--billing-active"],
    { encoding: "utf8", input: rows.map((row) => JSON.stringify(row)).join("\n") }
  );
  expect(JSON.parse(output).tonight.treatment.paidConverted).toEqual({ count: 1, eligible: 1 });
  expect(output).not.toContain("private-install");
});

function serialized(row) {
  return {
    timestamp: Date.parse(row.timestamp) / 1000,
    body: row.message,
    attributes: Object.fromEntries(
      Object.entries(row.attributes).map(([key, value]) => [
        key,
        { type: typeof value === "string" ? "string" : "integer", value },
      ])
    ),
  };
}

it("counts SDK items, Sentry log containers and flattened exports like normalized rows", () => {
  const rows = [
    signal("open", 0),
    signal("first_cook_started", 12),
    signal("visit", 1024, { dwellMs: 1024 }),
    signal("recipe_viewed", 15, { taps: 3 }),
    event("a", 1),
    event("a", 7),
  ];
  const asOf = start + 8 * dayMs;
  const normalized = summarizeHome(rows, asOf);
  const sdk = rows.map(serialized);
  const flat = rows.map(({ timestamp, message, attributes }) => ({
    timestamp,
    message,
    ...attributes,
  }));
  const prefixed = rows.map(({ timestamp, message, attributes }) => ({
    timestamp: Date.parse(timestamp),
    body: message,
    ...Object.fromEntries(
      Object.entries(attributes).map(([key, value]) => ["attributes." + key, String(value)])
    ),
  }));
  for (const events of [
    sdk,
    [{ version: 2, items: sdk }],
    flat,
    prefixed,
    [...sdk, ...rows, ...flat],
  ]) {
    expect(summarizeHome(events, asOf)).toEqual(normalized);
  }
});

function run(input) {
  return spawnSync(
    process.execPath,
    [require.resolve("../home-cohorts.cjs"), "2026-01-02T00:00:00Z"],
    {
      encoding: "utf8",
      input,
    }
  );
}

it("reports unusable and partial exports without echoing identifiers or corrupting stdout", () => {
  const bad = JSON.stringify({
    body: "home:open",
    timestamp: start / 1000,
    installId: "secret-install",
  });
  const rejected = run(bad);
  expect(rejected.status).toBe(1);
  expect(rejected.stderr).toContain("No valid Home events");
  expect(rejected.stdout).toBe("");
  expect(rejected.stderr).not.toContain("secret-install");
  const mixed = run(bad + "\n" + JSON.stringify(serialized(event("secret-install", 0))));
  expect(mixed.status).toBe(0);
  expect(mixed.stderr).toContain("Skipped 1");
  expect(JSON.parse(mixed.stdout).tabs.control.enrolled).toBe(1);
  expect(mixed.stderr + mixed.stdout).not.toContain("secret-install");
  const invalidJson = run("\n\n" + bad + "\n{secret-install");
  expect(invalidJson.status).toBe(1);
  expect(invalidJson.stderr).toContain("Invalid JSON on line 4");
  expect(invalidJson.stderr).not.toContain("secret-install");
});

it("distinguishes valid events without eligible installs from an unsupported input shape", () => {
  const result = run(JSON.stringify(serialized(event("secret-install", 1))));
  expect(result.status).toBe(0);
  expect(result.stderr).toContain("No eligible Day 0");
  expect(JSON.parse(result.stdout).tabs.control.enrolled).toBe(0);
});
