# 2026-12-20: growth bet 1 (batch from MCP, top-up bonus, auto top-up)

Intent: build bet 1 of docs/strategy/2026-12-19-growth-decisions.md, which Petter approved in session ("Build all three now").

## What landed in this branch

- **Batch from MCP:** `strale_execute_batch` (up to 100 calls, existing `POST /v1/do/batch`); not in connector mode. The insufficient-balance message points at https://strale.io/topup. Needs an npm release of strale-mcp to reach package users (distribution pre-flight first).
- **Top-up bonus:** 10% at EUR 100, 15% at EUR 500, a separate `top_up_bonus` ledger row (no cash value). Webhook crediting moved into `lib/stripe-topup-credit.ts`.
- **Auto top-up:** card saved at Checkout (opt-in), charged off-session when the balance falls below the chosen level; at most 3 charges in 24h; switches itself off on a decline. Each attempt has its own key (Stripe idempotency key and PaymentIntent metadata). A key left by a crash is never resent: after the 15-minute lease, the job looks it up with the Stripe search API and settles what it finds, or releases it. Settlements only touch their own attempt. Table `auto_topup_settings` (startup block 0158). Account closure deletes the row and the Stripe customer (cards and email), and pages if a charge was in flight.
- **Launch switch:** `TOPUP_OFFERS_LIVE = 0` in `apps/api/src/lib/pricing-constants.ts`. While 0, no bonus is credited, auto top-up is refused, the job does not start, and the site hides the offers and the draft terms clauses.

## Review

Independent read-only review of 0878d0d2: no blockers with the switch at 0; four should-fix items for when it is on (stale webhook releasing a newer key, card re-save clearing in-flight state, dependence on the `payment_intent.succeeded` subscription, closure races and orphaned cards). All four fixed in the follow-up commit by the per-attempt key design above. Open for Petter before launch: chargebacks are not handled anywhere today, and the bonus widens that gap (a disputed EUR 500 top-up leaves EUR 575 spendable).

Second review of dcf3c2bc: no blockers; four should-fix items, all fixed in the third commit. (1) Recovery used Stripe search, which can lag up to an hour in an incident, so an empty answer could release a key whose charge went through; it now lists the claim's own customer since the claim (strongly consistent), using new columns `charge_customer_id` and `charge_claimed_at` (block 0158 edited before it ever ran; ledger row regenerated). (2) The pre-charge check now renews the lease and re-checks the balance, so a slow charge is not recovered while running and a manual top-up after the claim stops it. (3) A Stripe invalid-request refusal (customer or card deleted) switches auto top-up off instead of retrying every tick. (4) Closure reads the row under a row lock inside its transaction; new integration test covers the Stripe customer delete and the in-flight page. Also: the read-only `strale_verify` role now lists `auto_topup_settings` as withheld (the CI failure on 0878d0d2).

Third review of 71e29d94: no blockers at 0; two launch blockers and two should-fix, all fixed in the fourth commit. (1) Renewing the lease did not fence off a recovery already in flight, so a slow claim could be charged while recovery released the same key, and the row then charged again: the pre-check now also refuses a claim older than one lease (recovery never moves `charge_claimed_at`). (2) A 409 `idempotency_key_in_use` (Stripe still processing the key) was taken as a permanent refusal and released the key; only a 400/404 now switches off. (3) A lookup that sees `requires_confirmation` keeps the key. (4) A recovery lookup failing for over an hour now warns once a day. Nit fixed: closure also deletes the in-flight charge's earlier Stripe customer.

## Not done / next

1. Independent read-only review of the money path (webhook crediting changes even with the switch at 0) before merge.
2. Petter's yes on the draft terms wording in `apps/web/src/pages/terms.astro` (bonus, auto top-up, closure refund minus bonus). Then a flip PR: switch to 1 and move the terms LAST_UPDATED.
3. Before launch: confirm the Stripe webhook endpoint subscribes to `payment_intent.succeeded` (Petter, Stripe dashboard). Recovery no longer depends on it, but it is the fast path and the account-closed alert relies on it.
4. After deploy (DEC-20260504-C): confirm `auto_topup_settings` exists in prod and /health matches main.
5. Measurement: weekly spend per anonymous account cohort after 4 weeks. This session has no prod read access; the ChatGPT setup on Petter's PC has a read-only connection that could run it. Revenue counts spent bonus credit as call revenue; `top_up_bonus` rows separate bonus from cash.
6. From the 2026-12-20 review of the Gemini and ChatGPT advice (proposed to Petter, awaiting his answer): structured candidates on ambiguous company-name matches; low-balance warning by days of spend left; better descriptions for Composio's Strale page; two example pages (website checks after each deploy; supplier registration + VAT); cost recording coverage.

Tests: API vitest files (topup-bonus, auto-topup, auto-topup.integration) run in CI only; the wow-core hook blocks suites in a master container. apps/web functional tests 21/0; `astro check` 0 errors; mcp-server tests 18/0; tsc clean. A screenshot of /topup with the switch on caught a broken "Turn off" button (missing spinner/label spans), fixed.
