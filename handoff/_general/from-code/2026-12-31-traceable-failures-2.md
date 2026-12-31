Intent: every failed call leaves its log line, and its answer says honestly whether the same call can work later. Follow-up to `2026-12-31-traceable-failures.md`; stacked on it.

## What changed

- `POST /v1/solutions/:slug/execute` writes the `execution-failed` line (rail `solution_execute`): the bundle broke, it has no steps, or no step gave the caller anything.
- On every rail the line is written before the database hears about the failure, so a database fault cannot hide it. A bundle that breaks on the x402 route is logged too.
- An async job whose result is stored and charged is a delivered job. If the receipt cannot be written afterwards, the log says `async-job-bookkeeping-failed` with `charged`, not `execution-failed`, and the tool's health is not touched.
- `details.retryable` was read from the error text, which knows nothing of what the tool said, so every upstream failure said `true`. It now comes from the error object (`lib/failure-advice.ts`). A failed row keeps `retryable: false` in its audit trail, so a polled job says the same.
- `UpstreamUnavailableError` has a second mark, `laterMayWork`. `retryable: false` alone means the same call fails again. A tool that only wants no second try inside this call (a slow register, a full queue) adds `laterMayWork: true`. `failure-advice.test.ts` fails when the text says "retry" and the mark says it is no use.
- `linkedin-url-validate` and `annual-report-extract` (both switched off) let go of a page they do not read.

## Left alone

- An item in `POST /v1/do/batch` says `retryable: false` for every failure but a timeout, also where a new attempt could work. That is the opposite mistake and changes what batch callers do, so it needs its own decision.
- Failed rows from before this change have no mark and are judged by their text, as before.
