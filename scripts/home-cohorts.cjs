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

// Retain only report fields. Sentry SDK log items carry typed attributes and a
// Unix timestamp in seconds. Exported tables can flatten those same columns.
function normalizeHomeEvent(row) {
  const message = row?.message ?? row?.body;
  if (!signals.has(message)) return;
  const raw = row.timestamp;
  const timestamp =
    typeof raw === "number"
      ? Math.round(raw < 1e12 ? raw * 1000 : raw)
      : typeof raw === "string"
        ? Date.parse(raw)
        : NaN;
  if (!Number.isFinite(timestamp)) return;
  const field = (key) => {
    const value = row.attributes?.[key] ?? row["attributes." + key] ?? row[key];
    return value && typeof value === "object" ? value.value : value;
  };
  const metric = (key) => {
    const value = field(key);
    return row.attributes?.[key] === undefined && typeof value === "string" && /^\d+$/.test(value)
      ? Number(value)
      : value;
  };
  const trial = field("trial");
  const variant = field("variant");
  const installId = field("installId");
  const day = metric("day");
  if (
    (trial !== "tabs" && trial !== "tonight") ||
    (variant !== "control" && variant !== trial) ||
    typeof installId !== "string" ||
    !installId.trim() ||
    !Number.isSafeInteger(day) ||
    day < 0
  )
    return;
  return {
    message,
    timestamp,
    attributes: {
      trial,
      variant,
      installId,
      day,
      taps: metric("taps"),
      dwellMs: metric("dwellMs"),
    },
  };
}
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
function summarizeHome(events, asOf, { billingActive = false, diagnostics } = {}) {
  if (!Number.isFinite(asOf)) throw Error("Set the observation cutoff to a valid ISO timestamp");
  const result = {};
  const valid = [];
  let skipped = 0;
  for (const row of events) {
    for (const item of Array.isArray(row?.items) ? row.items : [row]) {
      const event = normalizeHomeEvent(item);
      if (event) valid.push(event);
      else skipped++;
    }
  }
  diagnostics?.({ valid: valid.length, skipped });
  for (const trial of ["tabs", "tonight"]) {
    const people = new Map();
    const groups = { control: arm(billingActive), treatment: arm(billingActive) };
    result[trial] = groups;
    for (const event of valid) {
      const { variant, installId, day, trial: experiment } = event.attributes;
      const timestamp = event.timestamp;
      if (experiment !== trial || timestamp > asOf) continue;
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
function main() {
  const events = [];
  for (const [index, line] of readFileSync(0, "utf8").split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      throw Error("Invalid JSON on line " + (index + 1));
    }
  }
  const report = summarizeHome(events, Date.parse(process.argv[2]), {
    billingActive: process.argv.slice(3).includes("--billing-active"),
    diagnostics({ valid, skipped }) {
      if (!valid) throw Error("No valid Home events. Check the export shape and required columns.");
      if (skipped) console.error(`Skipped ${skipped} invalid or unrelated log entries.`);
    },
  });
  if (
    !Object.values(report).some(({ control, treatment }) => control.enrolled || treatment.enrolled)
  )
    console.error("No eligible Day 0 Home opens. Check the cutoff, assignments and export window.");
  console.log(JSON.stringify(report, null, 2));
}
if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
