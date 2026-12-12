// Process a prefiltered Home log export locally. No event content or install ids are printed.
const { readFileSync } = require("node:fs");
const dayMs = 86400000;
function arm() {
  const metric = () => ({ count: 0, eligible: 0 });
  return { enrolled: 0, firstCook: metric(), d1: metric(), d7: metric() };
}
function summarizeHome(events, asOf) {
  if (!Number.isFinite(asOf)) throw Error("Set the observation cutoff to a valid ISO timestamp");
  const result = {};
  for (const trial of ["tabs", "tonight"]) {
    const people = new Map();
    const groups = { control: arm(), treatment: arm() };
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
      const timestamp = Date.parse(event.timestamp);
      if (!Number.isFinite(timestamp) || timestamp > asOf) continue;
      if (event.message !== "home:open" && event.message !== "home:first_cook_started") continue;
      let user = people.get(installId);
      if (!user) {
        user = { variant, enrolledAt: Infinity, days: new Set(), started: false };
        people.set(installId, user);
      }
      if (user.variant !== variant) user.mixed = true;
      if (event.message === "home:open") {
        user.days.add(day);
        if (day === 0) user.enrolledAt = Math.min(user.enrolledAt, timestamp);
      } else if (day === 0) user.started = true;
    }
    for (const user of people.values()) {
      if (user.mixed || !Number.isFinite(user.enrolledAt)) continue;
      const group = user.variant === "control" ? groups.control : groups.treatment;
      group.enrolled++;
      // A first Home visit can follow install. Use it as a conservative maturity cutoff.
      for (const [key, day] of [
        ["firstCook", 0],
        ["d1", 1],
        ["d7", 7],
      ]) {
        if (asOf - user.enrolledAt < (day + 1) * dayMs) continue;
        group[key].eligible++;
        if (day === 0 ? user.started : user.days.has(day)) group[key].count++;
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
  const report = summarizeHome(events, Date.parse(process.argv[2]));
  console.log(JSON.stringify(report, null, 2));
}
