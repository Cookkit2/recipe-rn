# Cookkit experiments

A Supabase flag determines whether a comparison is available. Local assignment chooses a variant. Check both before recording an exposure. No experiment should change what an offline user can access when the configuration is unavailable.

## Home

Run one of the two Home comparisons at a time. Both flag reads must succeed and exactly one must be enabled. Expanded two-pane layouts and end-to-end test builds keep their regular Home. See the [Home protocol and cohort report](roadmap-verification.md) for eligibility, observation windows and required fields.

`getExperimentAssignment(key, variants)` uses the anonymous install ID and saves the assignment in MMKV. It survives restarts. Removing app data or reinstalling can create a new assignment. The pure selector hashes the identity and experiment key with 32-bit FNV-1a and mixes the bits before taking the remainder. This avoids correlating two-arm experiments through the lowest hash bit. Existing saved assignments remain in place.

For a new install-level comparison, use a fresh key and keep the variant names, order, count and assignment algorithm fixed throughout the test. Call the hook in a component mounted only for eligible installs.

```tsx
const { variant } = useExperiment("example_v1", ["control", "treatment"] as const);
```

The hook records exposure on mount. Use `{ trackExposure: false }` for diagnostics or the synchronous assignment helper for a read without exposure. The local marker prevents repeat exposure for the same key and variant across mounts.

## Billing

Billing remains disabled. The [pricing protocol](paywall-annual-default.md) uses account-level selection in `resolveOffering`. A signed-in Cookkit account takes precedence over a stable RevenueCat ID. Anonymous RevenueCat IDs alone do not qualify. Reinstalling preserves the calculated bucket only when the same stable identity returns.

For eligible presentations the app records exposure after purchase, restore or dismissal by the user. A skipped or failed presentation does not qualify. The exposure marker is scoped to the installation and customer. Reconcile repeat installs with the store data before counting accounts. See [subscription events](FUNNEL_INSTRUMENTATION.md) for the limits of client telemetry.

## Before rollout

- Test unavailable flags, conflicting flags, both arms, account switches, rollback and offline startup.
- Confirm that the treatment actually renders. Compare exposure counts with eligible traffic and investigate mismatches before interpreting outcomes.
- Disable the relevant flag to end a comparison. Check behavior after a refresh. Cached configurations can outlive the server change.
