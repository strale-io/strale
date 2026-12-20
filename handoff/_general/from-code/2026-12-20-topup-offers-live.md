Intent: switch on the top-up bonus and auto top-up after Petter approved the terms wording, with card-dispute handling.

Date: 2026-12-20. Session: https://claude.ai/code/session_01CR5YPsyHpCgqVKcS7bGmQt

## Approval

Petter was shown the three clauses verbatim (bonus, auto top-up, closure refund minus bonus) with the numbers filled in, and the plan to add dispute handling in the same change. He answered "Approved, switch them on".

The dispute wording was added in this change and sent to him for a second approval before merge:
- bonus clause: "If the payment that earned it is disputed, whatever is left of that bonus in your balance is taken back.";
- auto top-up clause: "If a charge is declined, or you dispute a card payment to us, auto top-up switches itself off and the saved card is removed."

He answered "yes" on 2026-12-20 (about 16:50 Stockholm time), approving both sentences.

## What changed

- `TOPUP_OFFERS_LIVE = 1` (`apps/api/src/lib/pricing-constants.ts`). The bonus is credited, `POST /v1/wallet/topup` accepts `auto_topup`, the auto top-up job starts on boot, and the site shows the offers and the terms clauses.
- Terms `LAST_UPDATED` is now 20 December 2026.
- **Card disputes** (`lib/stripe-dispute.ts`, webhook `charge.dispute.created`):
  - finds the disputed top-up from the ledger (auto top-up: PaymentIntent id; Checkout: the session looked up at Stripe from the PaymentIntent);
  - takes back the bonus that payment earned, capped at the available balance, at most once per bonus (new ledger type `bonus_reversal`, keyed `<payment ref>:bonus:reversed`, so a second dispute on the same payment cannot take it twice);
  - switches auto top-up off and detaches the card;
  - pages critical once per dispute, with the balance left and whether the card detach worked. The paid amount itself is not touched: contesting is a person's call in Stripe.
- **Stripe event check** (`lib/stripe-webhook-events.ts`): when the auto top-up job starts, it lists the Stripe webhook endpoints and pages if the `/webhooks/stripe` endpoint does not receive the two checkout events, `payment_intent.succeeded` and `charge.dispute.created`. Unit test `stripe-webhook-events.test.ts`.
- A bonus row now carries `<payment ref>:bonus` in `stripe_session_id`, so the dispute can find it. No bonus rows existed before this change (the switch was 0).
- `wallet-service.debit` accepts type `bonus_reversal` and an optional `stripeSessionId`.
- The three `/v1/wallet/auto-topup` routes are documented in `openapi.ts`, and their exclusion is removed. The top-up description states the bonus tiers, derived from the constants.

## Review

An independent read-only review (fresh agent) returned FAIL on one item: `routes/agent-surfaces.test.ts` mocked `pricing-constants` with one export, and `openapi.ts` now loads `topup-bonus.ts`, which reads the tier constants; fixed with a partial mock. Also fixed from that review:
- the reversal is keyed per bonus, not per dispute;
- the alert reports the balance and the card detach result;
- the Stripe event check described above;
- the terms wording on disputes;
- the closure data-export reason text now names `pi_`, `:bonus` and reversal refs;
- apps/web labels `bonus_reversal` "Bonus taken back";
- stale comments.

Left as a policy question: a disputed top-up's paid amount stays spendable. That is Petter's call; the alert carries the balance.

Follow-up, not fixed here: `metrics/commercial.ts` counts calls paid with bonus credit as cash revenue. That overstates cash by up to 15/115 once bonuses exist.

## Tests

- New `lib/stripe-dispute.integration.test.ts` (real Postgres, CI only):
  - auto top-up dispute reverses the €75 bonus once across a redelivery and turns auto top-up off;
  - a Checkout dispute is found through the session and never goes below zero;
  - no bonus or no top-up reverses nothing.
- `auto-topup.integration.test.ts` now expects the bonus row's link.
- Local checks: tsc clean; apps/web functional-pages 21/0, editorial 11/0, campaign 3/0.

## Stripe webhook events

Done before merge, 2026-12-20: Petter's browser agent added the missing events to the api.strale.io destination (fascinating-voyage). It now lists `charge.dispute.created`, `checkout.session.async_payment_succeeded`, `checkout.session.completed` and `payment_intent.succeeded`, the four in `REQUIRED_WEBHOOK_EVENTS`. The boot check alerts if one goes missing.

CI fixes after the first push: the top-up browser test mocks now answer `GET /v1/wallet/auto-topup` (the page reads it once offers are on), and `lib/stripe-dispute.ts` is exempt in the billability rail guard (it reverses a bonus, never charges for a call).

## Next

- After deploy, verify production `/health` shows the merge commit, `GET /v1/wallet/auto-topup` reports `offers.available: true`, and strale.io/terms shows the clauses.
- strale-mcp release for `strale_execute_batch` (distribution pre-flight).
