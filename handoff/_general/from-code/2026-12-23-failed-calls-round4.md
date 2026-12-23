Intent: DEC-20261220-B layer 1, round 4. Fewer paid calls should fail for reasons that are ours, starting from the failure digest for 2026-12-15 to 12-21. Branch `claude/failed-calls-round4`.

## What changed
- **dns-lookup** (`capabilities/lib/bounded-dns.ts`, new). One lost answer held the call for about 21 seconds on c-ares defaults, so the `/v1/do` retry had no time left. A round of queries is now cut off at 6.5 seconds and only the unanswered types are asked again, once, on the same system resolver. A domain whose own nameservers are dead is filed as the target's failure; it used to count against the tool, and three in a row opened the circuit breaker for every caller. It is filed that way only when our resolver answers a control query it cannot have cached (a new random label under `.com`; the comment in the file says why that zone); in every other case the failure counts as ours.
- **page-speed-test**: `/v1/do` waits 50 seconds by default instead of 30. Our own 60-second abort now says so and is not retried.
- **screenshot-url**: a viewport sent as text works; zero means the default size; negative or non-numeric sizes and a selector that never appears are refused as input.
- **url-to-text, base64-encode-url**: a site that drops the connection halfway through the page is filed as the site's failure.
- **domain-age-check**: a registry's Retry-After reaches the rail's retry (waits up to 10 seconds, otherwise no retry). When the wait is longer and WHOIS failed only for a moment, WHOIS alone is asked once more.
- **composio-strale** (source only, no version bump or publish): the client waited 30 seconds, less than the server may run, so a call could be charged after the client had given up and charged again on a manual repeat. It now waits 65 seconds and sends an Idempotency-Key; a timeout returns that key so the agent can collect the result. No other client in `packages/` waits less than 50 seconds on `POST /v1/do` without sending `timeout_seconds`.
- **Wording and filing**: "Service temporarily unreachable" for a caller's dead address came from `lib/sanitize.ts`, not from the breaker. It now says what the site did. The digest keeps the reason after "Upstream unavailable: <subject>:", and the taxonomy files dead nameservers and unresolvable hosts as `caller_input`.

## Not changed, on purpose
- Site refusals (most of the url-to-text, meta-extract and link-extract failures) are DEC-20261023-A working.
- "No DNS records found" is still an unbilled refusal. Returning it as an answer would make it billable, so that is a founder decision; the PR body has the case.
- No second DNS provider: it would be a new third party.

## Evidence
- Before the fix: `archive/receipts/2026-12-23-test-run-failed-calls-round4-before-fix.json` (the new tests on origin/main sources: 21 failed).
- After: `archive/receipts/2026-12-23-test-run-failed-calls-round4-after.json` (2615 passed, 0 failed, 63 files).
- Failure replay over every unrecorded network tool: `archive/receipts/2026-12-23-test-run-failed-calls-round4-replay.json` (1220 passed, 0 failed).
- The first push failed two guard suites in CI (refusal advice wording, register of tools that file a target fault); fixed, `archive/receipts/2026-12-23-test-run-failed-calls-round4-guards-after.json` (516 passed, 0 failed, 7 files).
- Review fixes: `archive/receipts/2026-12-23-test-run-failed-calls-round4-review-before-fix.json` (12 failed) and `archive/receipts/2026-12-23-test-run-failed-calls-round4-review-after.json` (0 failed). The composio tests are Python: 4 failed before, 17 passed after; CI runs them.
- Not run here: apps/web's type check and tests (a session hook blocks them); CI runs both.

## Still open
- The other DNS tools (mx-lookup, email-auth-check and similar) still use the c-ares defaults.
- `POST /v1/do/batch` (`do-batch.ts`) keeps 30 seconds per item, so page-speed-test in a batch still stops there.
- The composio change reaches users only with its next release.
- `manifests/screenshot-url.yaml` gained `minimum: 0` on the viewport fields; the database row follows at the next boot (`lib/manifest-text-sync.ts`).
- screenshot-url was tested with a mocked renderer only.
- After deploy: `GET /health` commit, then compare the next weekly digest: dns-lookup "service unavailable" and page-speed-test timeouts should drop.
