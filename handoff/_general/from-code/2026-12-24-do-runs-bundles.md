Intent: an integration that uses the generic run action, `POST /v1/do`, can run a bundled check by its exact slug instead of getting an error that names another endpoint. Branch `claude/do-runs-bundles`, stacked on PR 1315, which has to land first.

## What lands
- **With an API key, `POST /v1/do` runs a bundle** when `capability_slug` is the exact slug of a live one. It calls the solutions route's own function (`runBundle` in `apps/api/src/routes/solution-execute.ts`), so price, account and key limits, wallet hold, refunds and the transaction record are the same code. One `Idempotency-Key` covers both routes: a repeat on either never runs or charges twice.
- **Answer:** the usual `/v1/do` fields. `result.output` holds what the solutions route says: `solution_slug`, `status` (`completed` or `partial`), `steps`, `step_count`, and `errors`, `details` or `gated` when they apply. If no step returned a result: HTTP 500 `execution_failed`, not charged.
- **`max_price_cents` is a hard ceiling** before anything runs. It was rounded, so 149.6 allowed a price of 150; that is fixed on the solutions route too.
- **`dry_run`** quotes a bundle and writes nothing. **`require_fresh: true` and `max_latency_ms`** are refused with a 400, because a bundle cannot honour them.
- **Unchanged:** callers without a key, x402 callers included, get the answer they got before. Words in `task` never pick a bundle. A live tool with the same slug wins.
- **`/a2a` never buys a bundle it guessed** from the words of a message. A bundle named as `skillId`, by its slug or by the id the agent card gives it, runs with an API key and an `Idempotency-Key`, under the fixed 200 cent maximum there.
- **`/a2a` no longer advises a retry when no answer came.** It stops waiting after 90 seconds and used to say "retry with exponential backoff" while the run went on and was charged, so a repeat bought it twice. For a call with an API key it now says that the outcome is unknown (`retryable: false`), how to look the run up, and what a repeat does with and without a key. This covers every tool there. A tool that goes to the background was not affected: it answers at once with its id.
- **Why a bundle needs an `Idempotency-Key` on `/a2a`:** the caller can then always collect the result. The message id was not used as the key: a client that sends the same id every time would get an old answer to a new question. `/a2a` asks `/v1/do` for this with a header, because `/v1/do` already knows which slugs are bundles.
- **A key spent on a bundle** and used again for a free tool gets the 409 that a paid tool gives. It was a 500 that said to retry.

## Time limit
A bundle answers when all its steps are done. `timeout_seconds` does not shorten it, and there is no background run or callback. If the caller stops waiting first, the run goes on and is charged if it succeeds. Repeating the call with the same `Idempotency-Key` returns 409 `request_in_progress` while it runs, then the recorded answer at no charge. Without a key, the result is in `GET /v1/transactions`.

## Known limits
- The answer for callers without a key still says that `/v1/do` runs capabilities only. It was left word for word.
- A repeated key on `/v1/do` returns the status and steps, not the first answer's `errors` or `gated`. PR 1312 stores those (`auditTrail.answer`); once both are on `main`, `replayAsDo` should use it, and `answerStatus`, which this change adds to the stored audit, can go. On the solutions route a replayed partial run still reads "completed" until PR 1312.
- `quoteBundle` has its own copy of the spend-limit message that PR 1325 shares. Whichever lands second should use the shared one.
- A dry run does not look at an additional key's own spend limit, for a bundle or a tool. The run itself does.
- Under a key whose record was deleted, a free tool still answers 500 until PR 1333, which handles it.
- The deliberate indentation of `runBundle` keeps the diff small for the open branches.

## Evidence
- `archive/receipts/2026-12-24-test-run-do-bundles-after-review.json`: the new tests and the related ones, on a local Postgres with stubbed tools, one file at a time as in CI.
- `archive/receipts/2026-12-24-test-run-do-bundles-on-base.json`: the first version of the new tests on the base branch's source. Those that pass check behaviour that must not change.
- `archive/receipts/2026-12-24-test-run-do-bundles-on-reviewed-code.json`: the tests as they are now on the source of the first review (627534a3).
- `archive/receipts/2026-12-24-test-run-do-bundles-planted-breaks.json`: 22 planted breaks, each caught.
- Trial merges with PRs 1333, 1341, 1312 and 1325, one at a time: no conflicts, types clean, the same tests pass.
- Not checked: a real bundle against live sources, and how long one takes in production.
