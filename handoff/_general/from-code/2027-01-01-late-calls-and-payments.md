Intent: a call that ends late, or a payment whose request stalls, must leave a record that agrees with what the buyer got and paid, and a test must fail if any of those guards goes missing.

- An x402 payment: the answer is now written on the claim row before the money moves (`openClaimedX402Intent`). If the request stalls for more than five minutes or the process dies, `jobs/settlement-reconciler.ts` completes the record with that answer, and the same payment sent again returns it. Before, the record said failed with no output, an open orphan row invited a refund, and a repeat got a 502.
- Nobody paid: the held answer is removed when the payment is declined or the claim is let go (`NO_ANSWER` in `lib/x402-payment-claims.ts`).
- If the answer cannot be held, the payment goes on and the log says `x402-answer-not-held`. The record then ends as it did before, in the refund queue.
- Two calls at once with one Idempotency-Key: the second gets the first call's answer or "The original request is still running." (409), never a 500. This covers jobs, paid calls and free calls with a key.
- Tests: `routes/late-calls.integration.test.ts` (key, job, batch, solution), `routes/late-payments.integration.test.ts` (x402 and anonymous), `routes/do.idempotency.integration.test.ts` (two at once). Run them together with `--no-file-parallelism`: they share locks in one database.
