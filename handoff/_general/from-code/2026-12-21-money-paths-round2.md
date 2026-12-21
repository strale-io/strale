Intent: fix six money-path findings from the Google round-2 audit (reports 01, 04, 07 and 08), each re-checked against main before changing it. Branch claude/fix-money-paths-round2, draft PR.

What changed (code only: no migration, no env var, no schema change):
1. x402 `settlement_pending` (report 08, finding 5): `settleX402Payment` now reports it as settlement unknown, with the broadcast hash. The claim and the durable intent stay at `settling`, so the settlement reconciler settles it against the chain; nothing is released and the intent is not marked failed.
2. `/v1/do` and batch (report 01): an `inputs` key named like an envelope field (`task`, ...) is accepted when the capability's `inputSchema.properties` declares it (`lib/do/envelope-keys.ts`). An undeclared one is still refused as `confused_keys`.
3. Wallet `POST /v1/solutions/:slug/execute` (report 07, finding 2): the route validates `inputs` against `solutions.inputSchema` with the same validators x402 uses (`validateDispatchInput`, then `validateX402Input`) before any reservation. A `max_price_cents` that is present but not a finite number > 0 returns 400 `invalid_request`.
4. Rate limits (report 04): in `execution-outcome.ts`, 429, "rate limit" and "too many requests" are retryable and still not billable ("quota" is not retryable). `retry.ts` retries HTTP 500 and honours Retry-After from any error that carries it, as a header or as a field, not only the Anthropic SDK's.
5. Solutions (report 07, finding 1): a step that is servable but has no deployed executor is now `platform_withheld`, so the bundle is not billed without it.
6. Batch and solutions (report 07, finding 3): `assertNoFilesOffAsyncPath` runs on batch items and on bundle steps. A batch item that returns files fails and its hold is released. A bundle step that returns files is withheld, and the refusal is recorded as a platform fault in a new "deliver" phase.

Evidence:
- archive/receipts/2026-12-21-test-run-money-paths-round2-unit.json: 74 related unit files.
- archive/receipts/2026-12-21-test-run-money-paths-round2-integration.json: 6 integration files on a disposable local Postgres.
- archive/receipts/2026-12-21-test-run-money-paths-round2-fail-before.json: the new tests run against main's source files; every new test fails there.

Left open (in the PR body as follow-ups):
- A dispatcher-gate (`assertGuardedAllow`) refusal inside a bundle is still not `platform_withheld`. It is the same finding as 07-1, but it was not in this batch.
- The pending transaction hash is logged and returned in the error, but it is not stored on the settlement intent; storing it needs a column.
- The x402 route response could carry PAYMENT-RESPONSE with the hash when settlement is pending.

Next: an independent reviewer checks the draft PR; the master decides the merge. Deploy check after merge: GET /health/version shows the merge sha. No startup migration was added, so the migration ledger is unchanged.
