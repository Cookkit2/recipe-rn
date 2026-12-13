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

With billing enabled, Cookkit fetches configuration after RevenueCat starts and on return to the foreground. All three flags must be readable and exactly one enabled. A failed refresh clears the override. Only the latest request can publish a result. At five minutes, an expired selection falls back to the standard offering and starts a background refresh. The sheet never waits for an experiment fetch.

Assignment uses a signed-in Cookkit ID or a stable RevenueCat original ID. Anonymous RevenueCat IDs alone are ineligible. Active subscribers skip the paywall. The annual treatment requires annual first and monthly present. The trial treatment checks the iOS introductory price or Android default option for a longer free period at the same renewal price and currency. The stricter treatment requires a completed cook.

## Proposed decision rules

The following are planning assumptions for separate 1:1 comparisons. Recalculate power from the observed control baseline and register the final plan before enrollment. Approximate targets assume 80% power and a two-sided 5% significance level.

| Experiment | Primary outcome | Baseline and target | Minimum per arm |
| --- | --- | --- | --- |
| #723 | Annual share of new subscriptions | 50% to 55% | 1,600 new subscribers |
| #724 | Trial to paid conversion | 20% to 23% | 3,000 trial starters |
| #725 | Paid conversion among eligible accounts | 10% to 12% | 4,000 eligible accounts |

1. Verify both arms across camera, recipe, ingredient confirmation and profile. Check purchase, restore, customer switching and immediate entitlement refresh. Cross-check events with sandbox receipts. Count returning customers once.
2. Enroll for at least 14 days and reach the selected sample size. Follow each cohort for 30 days beyond the longest trial. Compare Day 0 paid starts, Day 7 and Day 30 cancellations, refunds, Day 90 revenue per eligible account and retention.
3. Stop immediately for unexpected charges or a blocked first cook. Pause if refunds rise by one percentage point or retention falls by more than two points versus control. Adopt only if the primary improvement has a 95% confidence interval above zero and the safety checks pass.
4. Disable the active flag to roll back. Confirm the standard offering after foreground refresh or cache expiry. Keep other experiments disabled until follow-up ends.

Local tests cover selection and event logic. No store products or remote configurations are changed by this repository.

## Test Store check on December 13

A disposable Android 16 harness using RevenueCat SDK 10.27.0 and a Test Store key completed an annual purchase, restore, restore after relaunch, simulated failure and cancellation. The only offering returned was `default` with monthly and annual packages. Its annual receipt contained the pre-rename `DoneDish Pro` entitlement. The app accepts that alias only on an explicitly sandboxed receipt. `Cookkit Pro` remains primary and `Pro` remains supported.

An isolated Xcode StoreKit session also completed a fictional two-week introductory trial, forced renewal and refund. These checks exercised the SDK and StoreKit separately. Cookkit's paywalls remain off. Verify the three experimental offerings and actual entitlement mapping in the target project, then exercise the in-app paywall, renewal and restore in Apple sandbox before any billing rollout.
