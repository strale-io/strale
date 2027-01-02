# Lost answers: the smaller points from the review

Follows the change that confirms how a call ended when the database connection breaks.

- A call that finished and whose answer is kept now always says whether it was charged, and that reading the answer costs nothing.
- A batch item whose answer is never saved, and whose end is only confirmed afterwards, still reaches the customer. The answer waits in memory until the batch is sent.
- A failure that arrives for a call already on record as finished is logged as `late-call-failure-not-written`, no longer as a dropped result.
- When an x402 payment turns out to have its transaction, the reconciler also closes an open refund entry for it (`already_recorded`). Left open, it asks a person to refund a call that was delivered.
- Only for a call that has its answer: a payment whose call failed keeps its refund entry.
- A free call without an account whose record could not be read was answered as a failure of the tool, with our own SQL in the error. It now says that the answer could not be sent and that nothing was charged.
- Confirming a bundle waits at most 5 seconds for the row, as the other routes do.

Checked: the test files that cover this, on real PostgreSQL, and a customer run with real lost commits (wallet and records agree).
The database driver change goes first. With the old driver a new connection can hang for 30 seconds after a break, which makes
`lost-commits.integration.test.ts` fail at random (5 of 6 runs); with the new one it passed 3 of 3, 30 tests each.
Left: merge after the driver change. In production, look for refund entries with `already_recorded`.
