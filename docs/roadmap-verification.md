# Cookkit roadmap verification

The changes are contained in [PR #1323](https://github.com/Cookkit2/recipe-rn/pull/1323). This is a review checklist for the branch. Production rollout and results from real users are separate.

## Feature coverage

| Area | Implemented in this branch | What to check before rollout |
| --- | --- | --- |
| First cook and home (#720, #731) | New users can resume pantry setup and skip or start a recipe. The optional Cook tonight experiment uses a stable install assignment and a full pantry match. | On a new install, add three ingredients across launches. Compare first-cook starts and completions with control. The experiment is off by default. |
| Planning (#727, #746) | The week planner offers servings, daily targets and optional tailoring. It preserves filled slots and shows how many original recipes were retained. Projections use original nutrition data. | Check a partially filled week against the shopping list. Try airplane mode, then a signed-in provider request. |
| Cooking and reminders (#726, #729) | Previous and next actions, voice help, labeled Cook buttons and opt-in reminders for planning, inactivity, streaks, challenges and expiry. | Test notification delivery, denial, cancellation, grouped expiry and timezone changes on device. Timers remain removed. |
| Offline assistant (#736) | All three recipe starters, pantry and dietary queries use local data. Quick dinners use a 30-minute limit including recorded prep. Expiring soon covers today through the next three calendar days. The optional Apple classifier is read-only. Unknown or write requests keep the existing authorization flow. | With a downloaded catalog, ask “What can I cook?” in airplane mode. Check latency and classification on supported and unsupported phones. No local model is required for the three basic queries. |
| Households (#735, #737) | Membership restoration, reconnect retries, conflict notices with [guarded Undo](adr/004-sync-conflict-resolution.md#recovering-an-edit), a member-only cookbook and explicit sharing of later pantry additions. | Use two test accounts in staging. Edit the same quantity offline, reconnect, verify Undo, then repeat with a later edit and confirm Undo is refused. Leave and rejoin. Confirm a third account cannot see private recipes. |
| Duo and accessibility (#732) | Fold-aware layout, featured recipe, labeled controls, scalable text and improved contrast. The expanded recipe keeps the photo and title left, and actions right. | Test live fold, rotation, edge gestures, VoiceOver, TalkBack and largest text on home, planner, recipe, cooking, preferences, sign-in and household screens. |
| Performance (#733, #734) | Readiness includes native startup where available, data readiness and two animation frames. iOS image cache tiers use physical memory when available. | Compare release builds on real devices. Collect cold-start percentiles and check scrolling and memory pressure. The readiness signal is a proxy for responsiveness. |
| Pricing (#723–725) | Stable assignment, offer validation, fallback and event handling. | Billing is disabled. Follow the [sandbox runbook](paywall-annual-default.md) before considering any rollout. |

## Backend and product boundaries

- Review and apply [the household migration](../supabase/migrations/202612120001_household_cookbook.sql) in staging first. It relies on existing household tables and membership policies. The isolated SQL test uses a minimal schema, simulated users and real PostgreSQL row-level security.
- Existing flag values survive migration. Weekly planning and first cook default on when absent. Home, on-device classification and the three pricing tests default off.
- The shopping action copies outstanding items and opens GrabMart. The user imports the list and confirms purchases in Grab. There is no partner cart or checkout integration. Foodpanda remains hidden.
- Recipe imports depend on the source making captions or media available. Fixtures cannot establish that every live social post works. Public store copy, paid experiments and the deferred lifetime plan are outside this rollout.

## Native and sync checks

- On the Android 16 ARM64 emulator, the Pantry toolbar originally obscured filters and the keyboard covered Search. After the fixes the title and filters occupied separate rows and the input stayed visible while typing. With local providers, Ask Cookkit added six eggs and the pantry retained them after a force-stop and relaunch. The fixture has no photo or complete catalog.
- The household reconnect suite uses two independent WatermelonDB databases and a simulated remote service. It covers an offline write, reconnect, service restart, Undo, duplicate realtime delivery, stale writes, private stock, cancellation and log cleanup. A separate request test checks the conditional PostgREST update including sub-millisecond precision. Live account testing remains open.

## Reproduce checks

Run `bun install --frozen-lockfile`, `bun run lint`, `bun run test -- --runInBand --watchman=false` and `bun run audit:dependencies`. The full test suite needs local loopback sockets. Use `psql -X -v ON_ERROR_STOP=1 -f scripts/test-household-cookbook.sql` only in an empty disposable PostgreSQL database. For the fixture-driven native flow follow [the Detox instructions](../e2e/README.md). Use separate simulator data for the scenario because it asserts an exact starting pantry count.
