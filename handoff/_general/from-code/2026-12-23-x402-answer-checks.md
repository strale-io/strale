Intent: answers sold over x402 get the same quality checks as answers sold through the wallet: the answer check, the circuit-breaker signal, and the refusal while a breaker is open.

## What lands
- `apps/api/src/lib/answer-health.ts` is the one place that records what a customer call says about a tool. The four success paths in `lib/do/dispatch.ts`, the batch path in `lib/do/batch.ts` and the x402 gateway all use it.
- `POST /x402/:slug`, after the payment is settled and the call is recorded: one answer check (output schema and guaranteed fields) and one breaker success. Not awaited; a failure is logged and cannot reach the buyer.
- `POST /x402/:slug`, after a failed call is recorded: one breaker failure, only when `shouldCountAgainstCapability` says the tool is at fault. Bad caller input, refusals, and a call past its own time budget do not count, as on the wallet rail.
- An open breaker answers 503 `capability_unavailable` with the retry time, before the payment is verified, claimed or settled. Three exceptions: a request without a payment still gets its 402 quote, a payment that already has a stored call goes to the existing replay path, and an unreadable breaker lets the call through and logs it.
- Not touched: amounts, settlement, refunds, idempotency, and the order verify, execute, settle.

## Bundles
`executeSolution` runs bundle steps for both rails and records an invocation fact per step, which the quality floor reads. Neither rail sends step results to the breaker or the answer check, so the rails already agree and nothing changes here. A test pins the x402 side.

## Known limits
- Each paid x402 call now makes one breaker read before verification, as the wallet path does.
- x402 failures can now open a breaker, which also suspends the tool for wallet callers until the retry time. That is the point, and the thresholds are unchanged.
- x402 answers are now stored in `test_results` like wallet answers, with the same retention. They count in the figures that read those rows.
- The gateway still does not write `transaction_quality` rows (`recordQuality`), and does not start a verification test run after a failure (`triggerOnFailure`), because that can spend money. Both exist on the wallet path.
- `apps/api/scripts/verify-settlement-order-mutations.mjs` cannot find the capability handler any more, because its anchor is out of date. It was already so on main; the settlement-order test itself passes.

## Evidence
- `archive/receipts/2026-12-23-test-run-x402-answer-checks.json`.
- `routes/x402-gateway-v2.answer-health.test.ts` runs the real route, claim, breaker and answer check over the real schema. Nine deliberate breaks of the new code (`scripts/mutation-test.mjs`) each turned a test red.

## Next
After deploy, pick a tool sold over x402 since the deploy and confirm `source_health.last_success_at` and a new `test_results` row on its piggyback suite match the call time.
