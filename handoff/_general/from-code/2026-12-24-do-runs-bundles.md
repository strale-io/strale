Intent: an integration that uses the generic run action, `POST /v1/do`, can run a bundled check by its exact slug instead of getting an error that names another endpoint. Branch `claude/do-runs-bundles`, stacked on PR 1315, which has to land first.

## What lands
- **With an API key, `POST /v1/do` runs a bundle** when `capability_slug` is the exact slug of a live one. It calls the solutions route's own function (`runBundle` in `apps/api/src/routes/solution-execute.ts`), so price, account and key limits, wallet hold, refunds and the transaction record are the same code. One `Idempotency-Key` covers both routes: a repeat on either never runs or charges twice.
- **A bundle needs an `Idempotency-Key` here, for every caller.** Clients stop waiting before a long bundle is done, and some then repeat the call without a key, which would buy it twice. Without a key: 400 before any charge or hold, naming the bundle's own endpoint as the alternative. Nobody loses anything, because naming a bundle here gave a 400 before. A dry run needs none. The solutions route is unchanged.
- **Answer:** the usual `/v1/do` fields. `result.output` holds what the solutions route says: `solution_slug`, `status` (`completed` or `partial`), `steps`, `step_count`, and `errors`, `details` or `gated` when they apply. If no step returned a result: HTTP 500 `execution_failed`, not charged.
- **`max_price_cents` is a hard ceiling** before anything runs. It was rounded, so 149.6 allowed a price of 150; that is fixed on the solutions route too.
- **`dry_run`** quotes a bundle and writes nothing. **`require_fresh: true` and `max_latency_ms`** are refused with a 400, because a bundle cannot honour them.
- **Unchanged:** callers without a key, x402 callers included, get the answer they got before. Words in `task` never pick a bundle. A live tool with the same slug wins.
- **`/a2a` never buys a bundle it guessed** from the words of a message. A bundle named as `skillId`, by its slug or by the id the agent card gives it, runs with an API key and an `Idempotency-Key`, under the fixed 200 cent maximum there.
- **`/a2a` no longer advises a retry when no answer came.** It stops waiting after 90 seconds and used to say "retry with exponential backoff" while the run went on and was charged, so a repeat bought it twice. For a call with an API key it now says that the outcome is unknown (`retryable: false`), how to look the run up, and what a repeat does with and without a key. This covers every tool there. A tool that goes to the background was not affected: it answers at once with its id.
- **`/a2a` leaves the key check to `/v1/do`.** The message id is not used as the key: a client that sends the same id every time would get an old answer to a new question.
- **`/a2a` says `failed`, with no artifact, when a caller collects a run that failed**, for bundles and tools. `/v1/do` replays such a run as HTTP 200 with `status: "failed"`, which `/a2a` passed on as `completed`.
- **A key spent on a bundle** and used again for a free tool gets the 409 that a paid tool gives. It was a 500 that said to retry. A tool's key sent with a bundle's slug gets the 409 too, also when the tool's row is from before fingerprints were stored.

## Time limit
A bundle answers when all its steps are done. `timeout_seconds` does not shorten it, and there is no background run or callback. If the caller stops waiting first, the run goes on and is charged if it succeeds. Repeating the call with the same `Idempotency-Key` returns 409 `request_in_progress` while it runs, then the recorded answer at no charge.

## Known limits
- The answer for callers without a key still says that `/v1/do` runs capabilities only. It was left word for word.
- A repeated key on `/v1/do` returns the status and steps, not the first answer's `errors` or `gated`. PR 1312 stores those (`auditTrail.answer`); once both are on `main`, `replayAsDo` should use it, and `answerStatus`, which this change adds to the stored audit, can go. On the solutions route a replayed partial run still reads "completed" until PR 1312.
- A stored result cannot be collected with the same key once the price has risen above the caller's ceiling (402) or the bundle has been paused (404), because both checks come before the key is looked at. `GET /v1/transactions/{id}` still returns it. The solutions route has always worked this way.
- A bundle with no steps is listed in the transactions at its price although it was refunded. Older than this change, and the same on both routes.
- `quoteBundle` has its own copy of the spend-limit message that PR 1325 shares. Whichever lands second should use the shared one.
- A dry run does not look at an additional key's own spend limit, for a bundle or a tool. The run itself does.
- Under a key whose record was deleted, a free tool still answers 500 until PR 1333, which handles it.
- The deliberate indentation of `runBundle` keeps the diff small for the open branches.

## Evidence
- `archive/receipts/2026-12-24-test-run-do-bundles-after-review-2.json`: the new tests and the related ones after the second review, on a local Postgres with stubbed tools, one file at a time as in CI. Three runs: 730 of 730 once, and twice one failure in `bundle-subject.billing.integration.test.ts` (from PR 1315). It is a race in `lib/solution-executor.ts`, older than this change: a step reads its inputs after a database check, so an instant stub in the same parallel group can finish first. The fix belongs there, not in the test.
- `archive/receipts/2026-12-24-test-run-do-bundles-before-review-2.json`: the same new tests on the code of the second review: 5 of 60 fail.
- `archive/receipts/2026-12-24-test-run-do-bundles-planted-breaks-2.json`: 7 planted breaks in the changes after the second review, each caught.
- `archive/receipts/2026-12-24-test-run-do-bundles-after-review.json`: the same tests after the first review.
- `archive/receipts/2026-12-24-test-run-do-bundles-on-base.json`: the first version of the new tests on the base branch's source. Those that pass check behaviour that must not change.
- `archive/receipts/2026-12-24-test-run-do-bundles-on-reviewed-code.json`: the tests as they are now on the source of the first review (627534a3).
- `archive/receipts/2026-12-24-test-run-do-bundles-planted-breaks.json`: 22 planted breaks, each caught.
- Trial merges with PRs 1333, 1341, 1312 and 1325, one at a time: no conflicts, types clean, the same tests pass.
- Not checked: a real bundle against live sources, and how long one takes in production.
