# Cookkit roadmap verification

The changes are contained in [PR #1323](https://github.com/Cookkit2/recipe-rn/pull/1323). This is a review checklist for the branch. Production rollout and results from real users are separate.

## Feature coverage

| Area | Implemented in this branch | What to check before rollout |
| --- | --- | --- |
| First cook and home (#720, #731) | New users can resume pantry setup and skip or start a recipe. Two optional experiments compare the current home to a complete pantry match or Pantry, Discover and Plan tabs. See the proposed protocol below. | On a new install, add three ingredients across launches. Compare first-cook starts and completions with control. The experiment is off by default. |
| Planning (#727, #746) | The week planner offers servings, daily targets and optional tailoring. It preserves filled slots and shows how many original recipes were retained. Projections use original nutrition data. | Check a partially filled week against the shopping list. Try airplane mode, then a signed-in provider request. |
| Cooking and reminders (#726, #729) | Previous and next actions, voice help, labeled Cook buttons, serving-aware stock deductions and opt-in reminders for planning, inactivity, streaks, challenges and expiry. | Test notification delivery, denial, cancellation, grouped expiry and timezone changes on device. Timers remain removed. |
| Offline assistant (#736) | All three recipe starters, pantry and dietary queries use local data. Quick dinners use a 30-minute limit including recorded prep. Expiring soon covers today through the next three calendar days. The optional Apple classifier is read-only. Unknown or write requests keep the existing authorization flow. | With a downloaded catalog, ask “What can I cook?” in airplane mode. Check latency and classification on supported and unsupported phones. No local model is required for the three basic queries. |
| Households (#735, #737) | Membership restoration, reconnect retries, conflict notices with [guarded Undo](adr/004-sync-conflict-resolution.md#recovering-an-edit), a member-only cookbook and explicit sharing of later pantry additions. | Use two test accounts in staging. Edit the same quantity offline, reconnect, verify Undo, then repeat with a later edit and confirm Undo is refused. Leave and rejoin. Confirm a third account cannot see private recipes. |
| Duo and accessibility (#732) | Fold-aware layout, featured recipe, labeled controls, scalable text and improved contrast. The expanded recipe keeps the photo and title left, and actions right. | Test live fold, rotation, edge gestures, VoiceOver, TalkBack and largest text on home, planner, recipe, cooking, preferences, sign-in and household screens. |
| Performance (#733, #734) | Readiness includes native startup where available, data readiness and two animation frames. iOS image cache tiers use physical memory when available. Expo Network reports native connectivity to React Query. Pending image batches stop offline. | Compare release builds on real devices. Collect cold-start percentiles and check scrolling and memory pressure. The readiness signal is a proxy for responsiveness. |
| Pricing (#723–725) | Stable assignment, offer validation, fallback and event handling. | Billing is disabled. Follow the [sandbox runbook](paywall-annual-default.md) before considering any rollout. |

## Proposed Home experiment protocol (#731)

These are planning assumptions for review. No cohort has run and the defaults remain unchanged.

1. Run one comparison at a time. Enable only `home_cook_tonight` for the ranked full-match card, or only `home_tabs` for Pantry, Discover and Plan. Stable install assignment splits each comparison evenly with its own control group. The keys are `home_731` and `home_tabs_731`. Missing, conflicting or loading flags, expanded layouts and E2E builds show the original home. Set both flags to false to roll back on the next flag fetch. A cached value may survive until the next query or relaunch.
2. Include new installs with a Day 0 `home:open` event. Count each anonymous install once per comparison, including those without a matching recipe. Exclude staff and test builds. Use Day 0 first cook starts divided by eligible installs as the primary endpoint. Day 0 is the first 24 hours from the install anchor. Group the Sentry logs by trial and variant and deduplicate first milestones by install. Define D1 and D7 retention by another foreground home visit during hours 24–48 and 168–192 respectively.
3. Assuming a 20% control rate and a target increase to 23%, a two-sided two-proportion test at 5% significance and 80% power needs approximately 2,944 installs per arm. Recruit at least 3,000 per arm over at least 14 days for each comparison. Wait eight full days after the last enrollment. Treat each comparison as a separate decision and do not select a winner by comparing the two point estimates. Verify event delivery, sample balance and measurement coverage before interpreting results.
4. Stop for data loss, a broken core flow, a cold-start p95 regression over 10% on matched devices, or an absolute D1 or D7 retention drop over two percentage points in mature cohorts. Check safety daily. Assess efficacy once at the end. Require an increase of at least three percentage points with a 95% confidence interval excluding zero and no guardrail breach before considering adoption.
5. Report completion rate, dwell per foreground visit, taps to first recipe view or plan addition, and Day 0 trial and paid rates as secondary measures. Taps approximate short React Native touches and can miss native toolbar and modal interactions. No coordinates are sent. Paid metrics are unavailable while billing is paused. Validate consent, logging coverage and the assumptions above before enrollment.

## Backend and product boundaries

- Review and apply [the household migration](../supabase/migrations/202612120001_household_cookbook.sql) in staging first. It relies on existing household tables and membership policies. The isolated SQL test uses a minimal schema, simulated users and real PostgreSQL row-level security.
- Existing flag values survive migration. Weekly planning and first cook default on when absent. Home, on-device classification and the three pricing tests default off.
- The shopping action copies outstanding items and opens GrabMart. The user imports the list and confirms purchases in Grab. There is no partner cart or checkout integration. Foodpanda remains hidden.
- Recipe imports depend on the source making captions or media available. Fixtures cannot establish that every live social post works. Public store copy, paid experiments and the deferred lifetime plan are outside this rollout.

## Native and sync checks

- The cooking regression suite covers scaled servings, repeated items, different stock units, simultaneous Finish actions, failed history writes, partial pantry writes and reminder refresh with no stock. A cook is saved before pantry deductions. A later pantry failure shows a warning and keeps the saved meal. Incompatible units are left unchanged.
- The native network tests simulate late snapshots, foreground changes, offline cancellation and recovery. They do not measure a physical radio handoff. Both native apps need a rebuild for Expo Network.

- On the Android 16 ARM64 emulator, the Pantry toolbar originally obscured filters and the keyboard covered Search. After the fixes the title and filters occupied separate rows and the input stayed visible while typing. With local providers, Ask Cookkit added six eggs and the pantry retained them after a force-stop and relaunch. The fixture has no photo or complete catalog.
- The household reconnect suite uses two independent WatermelonDB databases and a simulated remote service. It covers an offline write, reconnect, service restart, Undo, duplicate realtime delivery, stale writes, private stock, cancellation and log cleanup. A separate request test checks the conditional PostgREST update including sub-millisecond precision. Live account testing remains open.

## Reproduce checks

Run `bun install --frozen-lockfile`, `bun run lint`, `bun run test -- --runInBand --watchman=false` and `bun run audit:dependencies`. The full test suite needs local loopback sockets. Use `psql -X -v ON_ERROR_STOP=1 -f scripts/test-household-cookbook.sql` only in an empty disposable PostgreSQL database. For the fixture-driven native flow follow [the Detox instructions](../e2e/README.md). Use separate simulator data for the scenario because it asserts an exact starting pantry count.

## December 13 verification on the roadmap branch

- The offline integration test writes rice to the fridge, stores an egg rice recipe, changes dinner to four servings, reopens the database, and lists four missing eggs. Once purchased, the list is empty. Cooking leaves 0.8 kg of rice and one history record after another database reopen and reconnection. It uses the production repositories and calculation functions. Native screen interaction and cloud sync are separate checks.
- Recorded inputs and mocked provider responses cover translated Malay instructions, stated and estimated quantities, and selected frames for TikTok, Instagram and YouTube. Concurrent imports of the same recognized post reuse the local record and can fill a missing cover without replacing edits. Different TikTok short codes cannot be equated without a resolved video ID. Sharing from live provider apps through to production model results still needs checking.
- An isolated iOS 27 host used the system share sheet with the built Cookkit extension. The callback and app group payload contained the fixture link and caption. Three additional native tests covered plain text, combined providers and separate URL and text providers. Android 16 instrumentation covered cold and warm share intents and passing HTML captions to Expo. See [billing checks](paywall-annual-default.md) for the separate RevenueCat Test Store and Xcode StoreKit exercises.
- The 10,000-item grid and image tests use synthetic rows, simulated visible ranges and a mocked image loader. They check the last item, repeated page requests, fast scrolling, concurrency, cancellation and retry. Production recommendations still request at most 200 results. These tests do not measure native frame rate or actual decoded image memory.
- On a disposable iPhone Duo simulator running iOS 27.1, the closed display rotated from 466 × 678 to 678 × 466 and back at default and maximum text size. The short empty Pantry now reserves the action area and caps its helper text at twice normal size. Unit tests cover expanded, offset and tabletop fold geometry. Live hinge movement still needs a manual check.
- A temporary simulator harness ran the app notification service. Immediate and three-second expiry alerts arrived. A cancelled request disappeared and did not fire. After denial, kitchen reminders left zero pending requests. The reminder, lifecycle and cohort tests also passed under Asia/Kuala_Lumpur, America/New_York and Pacific/Auckland.
- On the simulator, the native Apple classifier returned pantry, recipes and diet for three read-only questions. An add request bypassed the model. A one-word answer with a final period is now accepted. These results do not establish physical-device latency. The rollout flag remains off.
- Run `node scripts/test-household-stack.mjs` with Docker to repeat the three-account test. It uses disposable PostgreSQL, Supabase Auth and PostgREST instances on loopback, fixture membership and stock policies, and the actual cookbook migration. It checks access, invalid snapshots, duplicates, stale quantity writes, late offline removals, leaving, rejoining and unpublishing. The linked project was inactive. No hosted migration ran.

### iPhone and offline regression checks

- On an isolated iPhone 17 Pro simulator, Detox added six eggs through Ask Cookkit, scaled Egg rice from two to three servings and saved it for dinner. After a relaunch, Groceries listed 150 g of rice and omitted eggs. Opening the recipe from Groceries restored three servings. Finishing the recipe left three eggs after another relaunch. This used the embedded debug bundle, a clean simulator with a single initial launch, local HTTP fixtures and the real on-device database. See [the iOS test instructions](../e2e/README.md).
- A separate iOS URL launch caught a stale missing-ingredient list when the recipe loaded before pantry data. Reopening the link with eggs in stock showed only rice missing. If a grocery chip represents meals with different serving counts, it opens the recipe without guessing a planned portion.
- A temporary XCTest harness drove VoiceOver through Pantry and recipe details. It announced pantry filters and quantities, toolbar actions, time, duration, difficulty with the star count, serving count and controls, ingredients, and the cooking action. Remaining screens and TalkBack still need walkthroughs.
- Automated tests cover fractional display measurements and a short landscape window that loses space to the header. The Pantry drawer, filter chips and bottom padding now use the same available space.
- Household tests cover clearing cached access, separate private purchases after shared depletion, preserving private reminders on sign-out, and rebuilding expiry groups after membership changes. Use Soon and expiry suggestions match food names and synonyms across the pantry and recipe catalogs. Alerts without a recipe match lead to Pantry.
- When a TikTok short link resolves to a known video, repeated imports can reuse that recipe and preserve local edits. These tests use recorded metadata and simulated redirects. Unresolved links with different codes remain distinct.

### Measure Home from a log export

Filter out staff and test traffic first. Keep the export local. Pass the observation cutoff as an ISO timestamp and supply one JSON object per line. Each event needs a `timestamp`, a Home event name, and the fields `trial`, `variant`, `installId` and `day`. The report accepts three formats.

- **Normalized events** use `message`, an ISO timestamp and fields inside `attributes`. Use numbers for day, taps and dwell time.
- **Sentry SDK logs** use `body`, Unix seconds and typed attributes such as `{"type":"integer","value":0}`. Supply individual log items or a decoded log container with an `items` array.
- **Flattened exports** use `message` or `body` and top-level fields such as `trial` or `attributes.trial`. Timestamps can be ISO strings or numeric Unix seconds or milliseconds. The report also accepts whole-number strings for day, taps and dwell time in flattened columns.

Include `home:open`, `home:first_cook_started`, `home:cook_completed`, `home:visit` with `dwellMs`, and `home:recipe_viewed` and `home:plan_added` with `taps`. For a cohort that had billing enabled, also include `home:trial_started` and `home:paid_converted` and append `--billing-active` after the timestamp. By default both billing metrics are unavailable.

```sh
node scripts/home-cohorts.cjs 2026-12-13T00:00:00Z < home.ndjson
```

The command writes only aggregate JSON to standard output. It reports skipped entries on standard error. Invalid JSON, a bad cutoff or an export with no valid Home events stops the command with exit code 1. A warning about missing Day 0 opens means the input was readable but no install qualified by the cutoff.

D1 and D7 count observed Home opens. A cold launch without resolved experiment flags can miss a return visit, as can incomplete log delivery. Check coverage for both arms before interpreting retention.

For conversion and retention rates, divide `count` by `eligible`. A zero denominator means no estimate. Day 0 completion after starting is measured per install and cannot confirm that the same recipe was finished. Dwell and first-action taps report the sample count and mean. Missing visits and missing tap counts are excluded. The report deduplicates installs, excludes conflicting assignments and waits for complete observation windows measured conservatively from the first Day 0 home visit. Only aggregate results are printed. Synthetic data validated the calculations. No production cohort was enrolled.
