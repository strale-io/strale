# 2026-12-20: growth bet 1 (batch from MCP, top-up bonus, auto top-up)

Intent: build bet 1 of docs/strategy/2026-12-19-growth-decisions.md, which Petter approved in session ("Build all three now").

## What landed in this branch

- **Batch from MCP:** `strale_execute_batch` (up to 100 calls, existing `POST /v1/do/batch`); not in connector mode. The insufficient-balance message points at https://strale.io/topup. Needs an npm release of strale-mcp to reach package users (distribution pre-flight first).
- **Top-up bonus:** 10% at EUR 100, 15% at EUR 500, a separate `top_up_bonus` ledger row (no cash value). Webhook crediting moved into `lib/stripe-topup-credit.ts`.
- **Auto top-up:** card saved at Checkout (opt-in), charged off-session when the balance falls below the chosen level; at most 3 charges in 24h; switches itself off on a decline; a persisted Stripe idempotency key means a crash mid-charge never charges twice. Table `auto_topup_settings` (startup block 0158). Account closure deletes the row and detaches the card.
- **Launch switch:** `TOPUP_OFFERS_LIVE = 0` in `apps/api/src/lib/pricing-constants.ts`. While 0, no bonus is credited, auto top-up is refused, the job does not start, and the site hides the offers and the draft terms clauses.

## Not done / next

1. Independent read-only review of the money path (webhook crediting changes even with the switch at 0) before merge.
2. Petter's yes on the draft terms wording in `apps/web/src/pages/terms.astro` (bonus, auto top-up, closure refund minus bonus). Then a flip PR: switch to 1 and move the terms LAST_UPDATED.
3. Optional for Petter: add `payment_intent.succeeded` to the Stripe webhook endpoint (backup path; the job settles charges without it).
4. After deploy (DEC-20260504-C): confirm `auto_topup_settings` exists in prod and /health matches main.
5. Measurement: weekly spend per anonymous account cohort after 4 weeks. This session has no prod read access; the ChatGPT setup on Petter's PC has a read-only connection that could run it. Revenue counts spent bonus credit as call revenue; `top_up_bonus` rows separate bonus from cash.
6. From the 2026-12-20 review of the Gemini and ChatGPT advice (proposed to Petter, awaiting his answer): structured candidates on ambiguous company-name matches; low-balance warning by days of spend left; better descriptions for Composio's Strale page; two example pages (website checks after each deploy; supplier registration + VAT); cost recording coverage.

Tests: API vitest files (topup-bonus, auto-topup, auto-topup.integration) run in CI only; the wow-core hook blocks suites in a master container. apps/web functional tests 21/0; `astro check` 0 errors; mcp-server tests 18/0; tsc clean. A screenshot of /topup with the switch on caught a broken "Turn off" button (missing spinner/label spans), fixed.
