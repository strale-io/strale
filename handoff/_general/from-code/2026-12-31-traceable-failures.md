Intent: when a customer's call fails, the logs say which tool failed and why, and a few false or noisy signals stop.

# Failed calls in the logs (31 December 2026)

- **`execution-failed` log line** (`apps/api/src/lib/failed-execution-log.ts`): one per failed run of a tool, with the way it came in, the slug, a category from `transaction-failure-taxonomy.ts`, the HTTP status, the duration and whether it was charged. It never holds the input, the error text or who called. All branches of `/v1/do` write it, and so does the x402 gateway, where a failed tool answers 400 and a failed bundle 502. `POST /v1/solutions/:slug/execute` does not write it yet.
- **Transaction routes:** an id that is not a UUID answers 400, as `/v1/audit/:id` does. It was a 500 from the database.
- **`failure-digest`** returned `failed: <count>`, which `job-run-context.ts` reads as a failed run. The field is now `failed_attempts`. A new job must not call a finding `failed`.
- **Estonian role `DOKH`** (keeper of documents) is a known role that does not represent the company. The answer is the same as before: the person is only counted among the other entries.
- **`broken-link-check`:** its count error starts with "assertion failed", so it counts as our fault.
- **Unhandled TimeoutError:** `safeFetch` reads the start of an HTML page through a copy. If the tool then neither reads nor cancels the original, Node rejects a promise nobody holds when the time limit passes. Twelve tools did that. A tool that answers without reading a page must call `discardBody`. `unread-body-timeout.test.ts` holds each of them to it. `linkedin-url-validate` and `annual-report-extract` have the same gap, but they are switched off.
- **`cz-unreliable-vat-payer`** is unchanged: a network error is already tried twice, on customers' calls and in our tests.
