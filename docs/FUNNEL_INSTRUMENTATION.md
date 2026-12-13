# Subscription funnel

[Issue #718](https://github.com/Cookkit2/recipe-rn/issues/718) tracks the path from first launch through trial, paid conversion and refund. Billing is paused in Cookkit. This document describes the signals to validate in a billing-enabled sandbox build.

## Entry points

| Source | Call site | Behavior when billing is enabled |
| --- | --- | --- |
| `camera_capture`, `camera_gallery` | `components/Camera/CameraActionRow.tsx` | After a first cook |
| `recipe_start_cooking` | `hooks/useStartCooking.ts` | After a first cook |
| `ingredient_confirmation` | `app/ingredient/(create)/confirmation.tsx` | Advisory unless the stricter treatment applies after a cook |
| `profile_subscription_card` | `components/Profile/SubscriptionCard.tsx` | User requests a subscription |

Active subscribers skip the paywall. `paywall_presented` records the attempt before the native UI returns. A cancellation or skipped sheet produces `paywall_dismissed`. An error result produces `paywall_error`. For [pricing experiments](paywall-annual-default.md), use confirmed exposures as the denominator.

## What the events measure

| Event | Meaning |
| --- | --- |
| `app_first_open`, `session_start` | Creation of the install anchor and subsequent session tracking |
| `purchase_completed`, `purchase_restored` | The native sheet reported a purchase or restore. Neither outcome alone identifies a new trial or paid conversion. |
| `trial_started` | A new trial activation observed after the customer baseline |
| `paid_converted` | A new paid activation or a trial changing to paid |
| `subscription_cancelled` | A new unsubscribe time or a lapse without a previous cancellation or new refund. A lapse is an estimate of cancellation. |
| `day0_trial_cancelled` | An observed trial cancellation within 24 hours of the install anchor |
| `subscription_refunded` | A newly observed refund timestamp |

The initial customer fetch and listener share a local snapshot. The first observation establishes a baseline, including on restore. Older or repeated observations are ignored. MMKV keys use a SHA-256 digest of the install ID, original RevenueCat ID and signed-in account when present. The snapshot holds subscription state and timestamps. Raw receipts and account IDs are excluded from the snapshot.

While a native sheet is open, a matching product can receive provisional attribution. Only a successful new purchase replaces saved attribution. This separate record includes the offering's product IDs, experiment, variant, offering ID and start time. Lookup expires after 90 days. A restore or cancellation leaves prior attribution intact. Analytics failures must never delay access.

## Interpreting the data

Sentry breadcrumbs provide diagnostic context. Paid conversions and refunds use messages with session deduplication. RevenueCat subscriber attributes hold experiment variants and recent event timestamps. Neither destination provides a complete client event history. Compare transitions with RevenueCat and store records before reporting outcomes. Reinstalls, missing baselines and delayed customer updates can all affect counts.

Run `bun run test -- --runInBand lib/analytics lib/experiments utils/__tests__/subscription-utils.test.ts` for the local checks. Verify real offerings and entitlement changes separately in the sandbox.
