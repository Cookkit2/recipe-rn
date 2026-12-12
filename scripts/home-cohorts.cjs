// Process a prefiltered Home log export locally. No event content or install ids are printed.
const { readFileSync } = require("node:fs");
const dayMs = 86400000;
const signals = new Set([
  "home:open",
  "home:visit",
  "home:recipe_viewed",
  "home:plan_added",
  "home:first_cook_started",
  "home:cook_completed",
  "home:trial_started",
  "home:paid_converted",
]);
function arm(billingActive) {
  const metric = () => ({ count: 0, eligible: 0 });
  const average = () => ({ count: 0, mean: null });
  return {
    enrolled: 0,
    firstCook: metric(),
    d1: metric(),
    d7: metric(),
    cookCompleted: metric(),
    completedAfterStart: metric(),
    dwellMs: average(),
    tapsToRecipe: average(),
    tapsToPlan: average(),
    trialStarted: billingActive ? metric() : null,
    paidConverted: billingActive ? metric() : null,
  };
}
function count(metric, reached) {
  metric.eligible++;
  if (reached) metric.count++;
}
function sample(metric, value) {
  if (!Number.isSafeInteger(value) || value < 0) return;
  const mean = metric.mean ?? 0;
  metric.count++;
  metric.mean = mean + (value - mean) / metric.count;
}
function dayZero(group, rows) {
  const first = new Map();
  const visits = new Set();
  for (const { timestamp, message, attributes } of rows) {
    if (attributes.day !== 0) continue;
    if (message === "home:visit") {
      // A visit is emitted on blur or background. Replayed logs have the same
      // end time and duration. A missing end event is not a zero-duration visit.
      const { dwellMs } = attributes;
      if (!Number.isSafeInteger(dwellMs) || dwellMs < 0 || dwellMs > dayMs) continue;
      const key = timestamp + "/" + dwellMs;
      if (!visits.has(key)) sample(group.dwellMs, dwellMs);
      visits.add(key);
    } else if (!first.has(message)) first.set(message, { timestamp, taps: attributes.taps });
  }
  const started = first.get("home:first_cook_started");
  const completed = first.get("home:cook_completed");
  count(group.firstCook, started);
  count(group.cookCompleted, completed);
  if (started) count(group.completedAfterStart, completed?.timestamp >= started.timestamp);
  sample(group.tapsToRecipe, first.get("home:recipe_viewed")?.taps);
  sample(group.tapsToPlan, first.get("home:plan_added")?.taps);
  if (group.trialStarted) count(group.trialStarted, first.has("home:trial_started"));
  if (group.paidConverted) count(group.paidConverted, first.has("home:paid_converted"));
}
function summarizeHome(events, asOf, { billingActive = false } = {}) {
  if (!Number.isFinite(asOf)) throw Error("Set the observation cutoff to a valid ISO timestamp");
  const result = {};
  for (const trial of ["tabs", "tonight"]) {
    const people = new Map();
    const groups = { control: arm(billingActive), treatment: arm(billingActive) };
    result[trial] = groups;
    for (const event of events) {
      const { variant, installId, day, trial: experiment } = event?.attributes ?? {};
      if (
        experiment !== trial ||
        typeof installId !== "string" ||
        !installId.trim() ||
        !Number.isInteger(day) ||
        day < 0
      )
        continue;
      if (variant !== "control" && variant !== trial) continue;
      if (!signals.has(event.message) || typeof event.timestamp !== "string") continue;
      const timestamp = Date.parse(event.timestamp);
      if (!Number.isFinite(timestamp) || timestamp > asOf) continue;
      let user = people.get(installId);
      if (!user) {
        user = { variant, enrolledAt: Infinity, rows: [] };
        people.set(installId, user);
      }
      if (user.variant !== variant) user.mixed = true;
      if (event.message === "home:open" && day === 0)
        user.enrolledAt = Math.min(user.enrolledAt, timestamp);
      if (day === 0 || (event.message === "home:open" && (day === 1 || day === 7)))
        user.rows.push({ timestamp, message: event.message, attributes: event.attributes });
    }
    for (const user of people.values()) {
      if (user.mixed || !Number.isFinite(user.enrolledAt)) continue;
      const group = user.variant === "control" ? groups.control : groups.treatment;
      group.enrolled++;
      // A first Home visit can follow install. Use it as a conservative maturity cutoff.
      const age = asOf - user.enrolledAt;
      if (age < dayMs) continue;
      const rows = user.rows
        .filter((row) => row.timestamp >= user.enrolledAt)
        .sort((a, b) => a.timestamp - b.timestamp);
      dayZero(group, rows);
      for (const day of [1, 7]) {
        if (age < (day + 1) * dayMs) continue;
        count(
          group["d" + day],
          rows.some(
            (row) =>
              row.message === "home:open" &&
              row.attributes.day === day &&
              row.timestamp > user.enrolledAt
          )
        );
      }
    }
  }
  return result;
}
module.exports = { summarizeHome };
if (require.main === module) {
  const events = readFileSync(0, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch {
        throw Error("Invalid JSON on line " + (index + 1));
      }
    });
  const report = summarizeHome(events, Date.parse(process.argv[2]), {
    billingActive: process.argv.slice(3).includes("--billing-active"),
  });
  console.log(JSON.stringify(report, null, 2));
}
