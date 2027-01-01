Intent: the machinery for monthly plans paid by card, built and switched off. No price, page or product is public.

What it is:
- `apps/api/src/lib/plans/`: levels and limits (`config.ts`), Stripe objects, checkout, recording paid
  invoices, taking a payment back, and what an account may use now (`entitlement.ts`).
- `apps/api/src/routes/plans.ts`: `GET /v1/plans`, `POST /v1/plans/checkout`, `POST /v1/plans/portal`,
  `GET /v1/plans/subscription`. All 404 unless `STRALE_PLANS_ENABLED` opens them.
- Block 0220 (M159): `plan_customers`, `plan_subscriptions`, `plan_invoices`.

Two levels: `sites-25` (25 websites) and `sites-100` (100 websites), both checked every 5 minutes. The key
names what was sold, so another number of websites is another key. Neither includes wallet credit, so
`STRALE_PLAN_PRICES` gives `credit_cents` 0 for both.

Rules worth knowing:
- A paid invoice gives its month once (primary key on the Stripe invoice id). The credit a plan includes is
  ordinary wallet credit, ledger type `plan_credit`.
- Events are hints. Each one reads the object from Stripe and writes that.
- A missed payment keeps the plan for three days, then it pauses and comes back when a payment goes through.
- A full refund or a dispute ends the month at once and takes its credit back, up to the balance. A dispute, or
  a full refund of the latest month, also cancels the subscription at once; the customer can then buy again.
- A plan changed in the portal is charged, and counts, from the next month.
- The webhook does not ask the switch. To stop selling, empty `STRALE_PLAN_PRICES`; switching
  `STRALE_PLANS_ENABLED` off also closes the page where a customer cancels.

Before it can be switched on:
1. Petter approved the two plans and their prices (DEC-20270101-F). Still his: the terms text, the texts of
   the mails, and VAT. Checkout collects no VAT number or address today, and adds no VAT.
2. Change the sentences that say there is no subscription: `apps/web/src/content/positioning.ts`,
   `pages/index.astro`, `pages/pricing.astro`, `pages/terms.astro`, `pages/use-cases/[slug].astro`.
3. Give `/topup?plan=started` and `?plan=cancelled` their own message, and label `plan_credit` and
   `plan_credit_reversal` in `apps/web/src/lib/wallet.ts`.
4. In Stripe: add the five events in `PLAN_WEBHOOK_EVENTS` (`lib/stripe-webhook-events.ts`) to the endpoint,
   choose what happens when retries run out (cancel the subscription), and turn on Stripe's own receipts
   and failed-payment emails.
5. Set `STRALE_PLAN_PRICES`, then `STRALE_PLANS_ENABLED=internal:<account id>`, buy and refund one plan, then
   `true`. Move the routes from `openapi-internal-routes.ts` to the public document.
