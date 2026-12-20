Intent: ship audit approvals #2 (refunds and disputes take back the credit a top-up added) and #11 (clear the account link when a transaction's 3-year audit retention ends).

Approved by Petter in session on 2026-12-21: "yes on the refund Terms wording (#2) and on the 3-year period (#11)". Record: docs/strategy/2026-12-20-audit-founder-approvals.md rows 2 and 11.

What changed
- lib/stripe-dispute.ts: one take-back path for disputes (whole top-up) and refunds (the refunded share; amount_refunded is cumulative). Bonus first, then credit, capped at the available balance; earlier take-backs counted, so a later dispute or a second partial refund takes only the difference. A redelivery of an event that already wrote a row takes nothing and leaves auto top-up alone.
- A dispute switches auto top-up off and removes the card; a refund pauses it and keeps the card (the customer can switch it back on).
- routes/webhook.ts: new charge.refunded branch with an info alert (warning on a shortfall); the dispute alert now lists what was taken back.
- charge.refunded is a required webhook event. Petter added it to the live endpoint on 2026-12-21; Stripe lists 5 events.
- Terms section 4 gains the approved "Refunds and disputed payments" bullet; Terms version 2026-12-21.
- Cash metric: credit_reversal and bonus_reversal reduce cash first (cash_reversal).
- lib/data-retention.ts purgeTransactions: at the 3-year purge also clears user_id, client_ip_hash and client_meta (legal hold rows untouched). The 7-year billing record stays in wallet_transactions.

Known residuals (reviewed, accepted)
- If the first delivery of an event took nothing (empty balance), a redelivery may take from newer funds.
- A won dispute or a failed refund does not restore the credit by itself; the alert says to give it back by hand.
- A dispute on an auto top-up whose charge was never credited leaves auto top-up as it is (same as before).

Tests: stripe-dispute.integration.test.ts (7), data-retention.integration.test.ts (1), data-retention, cash-vs-trial, stripe-webhook-events and terms-version unit tests (43). Fail-before verified for the 3-year clearing and the two review fixes.
