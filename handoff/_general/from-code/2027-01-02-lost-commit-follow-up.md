# Lost answers: the smaller points from the review

Follows the change that confirms how a call ended when the database connection breaks.

- A call that finished and whose answer is kept now always says whether it was charged, and that reading the answer costs nothing.
- A batch item whose answer is never saved, and whose end is only confirmed afterwards, still reaches the customer. The answer waits in memory until the batch is sent.
- A failure that arrives for a call already on record as finished is logged as `late-call-failure-not-written`, no longer as a dropped result.
- When an x402 payment turns out to have its transaction, the reconciler also closes an open refund entry for it (`already_recorded`). Left open, it asks a person to refund a call that was delivered.
- Confirming a bundle waits at most 5 seconds for the row, as the other routes do.

Checked: 124 tests in the six files that cover this, on real PostgreSQL. Five of them fail on the old code.
Left: a customer run on top of main, independent review, merge. In production, look for refund entries with `already_recorded`.
