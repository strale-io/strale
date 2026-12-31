# The receipt retry records the steps that ran

A bundle receipt written by the background retry said every step was skipped,
because the retry had no list of the steps that ran. `lib/receipt/settle.ts` now
reads that list from the stored answer when the caller gives none, on both
payment rails. A bundle row with no stored answer gets `unresolved` steps.

Receipts already written are not changed.

Evidence:
`archive/receipts/2026-12-26-test-run-receipt-retry-ran-steps-before.json` and
`archive/receipts/2026-12-26-test-run-receipt-retry-ran-steps-after.json`.
