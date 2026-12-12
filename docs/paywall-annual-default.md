# Pricing experiments while billing is paused

[Annual plan #723](https://github.com/Cookkit2/recipe-rn/issues/723) · [Trial length #724](https://github.com/Cookkit2/recipe-rn/issues/724) · [Stricter gate #725](https://github.com/Cookkit2/recipe-rn/issues/725)

`utils/paywall-flags.ts` disables billing in every build. Remote flags alone cannot turn billing on. Leave production and TestFlight paused. A separate, approved sandbox build is required for purchase testing.

## Set up one experiment at a time

Keep the current RevenueCat offering as the control. Create a separate offering with the identifier below and a matching Supabase feature flag. Verify the products, entitlement, template and store eligibility in the sandbox before exposing a cohort.

| Flag and offering | Treatment | Check before enabling |
| --- | --- | --- |
| `annual_default` | Annual product first | Set the template to highlight and preselect annual. Keep monthly available. Check both prices and savings in each storefront. |
| `long_trial` | Free 14–21 day annual trial | Keep the annual price and currency identical to control. Test new and previously subscribed accounts. Show the renewal price and date. |
| `harder_paywall` | Enforce the ingredient confirmation gate after a completed cook | Verify the first cook remains accessible. Test dismissal, purchase and restore on the same device. |

`lib/experiments/paywallOffering.ts` checks the catalog at presentation time. No eligible flag, more than one flag, an invalid offering or a 900 ms timeout falls back to normal behavior. A local assignment is stable per install. The primary entitlement is `Cookkit Pro` with legacy `Pro` compatibility. Check that active subscribers skip the paywall.

## Verify and decide

1. Use separate fresh installs to exercise control and treatment. Check all entry points, including camera, ingredient confirmation, recipe and profile. Confirm purchase and restore update the UI without relaunching.
2. Check the recorded exposure, trial start, paid conversion and refund events against sandbox receipts. A restored subscription must not count as a new purchase. Verify the RevenueCat experiment attribute, plus renewal and refund records independently in the dashboard.
3. Agree on cohort size and a decision rule before starting. A proposed minimum is 2,000 eligible installs per arm and 30 days of follow-up beyond the longest trial. Check statistical power against the actual baseline first. Compare revenue per install at day 90, paid conversion, annual share, refunds and retention. Stop for unexpected charges or blocked free first cooks. Investigate any increase in refunds or drop in retention before rollout.
4. Disable the active flag to roll back on the next presentation. Verify the control offering again. Leave the other experiments off until the current one ends.

Local tests cover selection and event logic. No store products or remote configurations are changed by this repository.

## Test Store check on December 13

A disposable Android 16 harness using RevenueCat SDK 10.27.0 and a Test Store key completed an annual purchase, restore, restore after relaunch, simulated failure and cancellation. The only offering returned was `default` with monthly and annual packages. Its annual receipt contained the pre-rename `DoneDish Pro` entitlement. The app accepts that alias only on an explicitly sandboxed receipt. `Cookkit Pro` remains primary and `Pro` remains supported.

This exercised the SDK in isolation. Cookkit's paywalls remain off. Verify the three experimental offerings and actual entitlement mapping in the target project, then exercise the in-app paywall, renewal and restore in Apple sandbox before any billing rollout.
