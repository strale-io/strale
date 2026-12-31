Intent: every failed call leaves its log line, and its answer says honestly whether the same call can work later. Follow-up to `2026-12-31-traceable-failures.md`; stacked on it.

## What changed

- `POST /v1/solutions/:slug/execute` writes the `execution-failed` line (rail `solution_execute`): the bundle broke, it has no steps, or no step gave the caller anything. A gate that answered and stopped the run is no failure and writes no line. A run whose result could not be stored is one, with status 500.
- On every rail the line is written before the database hears about the failure, so a database fault cannot hide it. A bundle that breaks on the x402 route is logged too.
- An async job whose result is stored and charged is a delivered job. If the receipt cannot be written afterwards, the log says `async-job-bookkeeping-failed` with `charged`, not `execution-failed`, and the tool's health is not touched.
- `details.retryable` was read from the error text, which knows nothing of what the tool said, so every upstream failure said `true`. It now comes from the error object (`lib/failure-advice.ts`). A failed row keeps `retryable: false` in its audit trail, so a polled job says the same.
- The default is "it may work later". Only a failure the tool marks `final` on `UpstreamUnavailableError` says no: our key or allowance is used up or refused, the address is gone, the caller's page does not exist. `retryable: false` keeps its old meaning, no second try inside this call, and says nothing to the caller. A forgotten mark therefore gives "yes": a wrong "no" stops a customer's automatic retries.
- One guard at run time, in `finalAdvice` (`lib/failure-advice.ts`), where every rail gets its advice: a message that says to come back wins over a `final` mark. So "try again later" and `retryable: false` never go out together, whatever a tool does.
- When the caller's input is not the cause, the next step says so instead of "Check the input".
- An item in `POST /v1/do/batch` follows the same rule, on a replay too. It said `retryable: false` for every failure but a timeout, also next to "retry shortly".
- `broken-link-check` said "try again later" with `retryable: false` when no link could be checked. It now says yes when a reason that can pass is among them.
- `linkedin-url-validate` and `annual-report-extract` (both switched off) let go of a page they do not read.

## Left alone

- A failed bundle's row says no more than before when it is read back, unless the bundle broke with an error that is final. Rows of bundles whose steps all failed carry no error text, so a poll gives no retry advice for them.
- `broken-link-check` read back from its row, or as a batch replay, is judged by its text and says `retryable: false`, also when the first answer said yes. That text does not say to try later.
- Failed rows from before this change have no mark and are judged by their text, as before.
