Intent: fix uk-gazette-notice-search sitting at 0% on the correctness floor (alert 2026-12-23 03:57 UTC).

## Cause

- The known_answer input is a historical search: Carillion, 2018-01-01 to 2018-12-31.
- While the Gazette answered HTTP 500, `classifyFailure` fell through to `stale_input` (the input holds past dates), and the `stale_date` remediation rewrote the stored input to current-year dates.
- Once the Gazette recovered, the rewritten search returned 0 notices, so `returned_count > 0` failed on every run.
- Evidence, 2026-12-23: live API, manifest input gives 129 notices; a window starting 2026-10-01 gives 0. Running `classifyFailure` and `checkStaleDate` locally on the manifest input reproduces the rewrite, and the executor then returns 0.
- Production logs: `returned_count: expected > 0, got 0` on every run since 2026-12-05; `Unexpected end of JSON input` from 11-29 to 12-04.
- Not verified: the stored suite row itself (no database access), and no remediation log line was found in the retained 30 days. The rewrite is inferred from the above.

The Gazette is not refusing us and the executor parses its response correctly.

## Change

- `checkStaleDate` now only proposes; it never rewrites a test input. `self-heal.ts` no longer reports the failure as resolved.
- Startup block 0179 restores the 2018 window on this slug's stored suites. No `onboard.ts --backfill` is needed.

## Not run

The new tests were never run: a wow-core PreToolUse hook blocked the vitest command (it passed the file names through a shell variable), and the run was not retried. There are no fail-before or pass-after receipts. CI or a check-runner has to run `stale-date-fixture-rewrite.test.ts` and `startup-migration-0179.pglite.test.ts`.

## After merge

- Check the boot log for block 0179 (expected: at least 1 suite restored; 0 means the cause above is wrong for the stored row).
- The known_answer suite runs about once a day; the floor alert clears once the failing runs leave its 12 h window.
- The 404 predates this alert: handoffs since September list the tool as not visible (validating). Nothing to un-quarantine by hand was found. `capability-promotion.ts` lists it again on its own when its gates pass (at least 95% over 40 runs on 5 days, known_answer at least 95% over 5 runs, plus its takedown and x402 checks). Confirm after about a week.

## Open

- Other fixtures with past dates may have been rewritten the same way (business-day-check, age-verify, date-parse, forex-history, country-trade-data, holiday-calendar, public-holiday-lookup). Compare their stored inputs with the manifests.
- `classifyFailure` still returns `stale_input` for an HTTP 500 on a dated input; it now only produces a proposal.
- DECISION-QUEUE DQ-14 item 2 (report the Gazette 500 to them) looks outdated: the API answered 200 on every call.
- nl-housing-price-index was also below the floor on 12-22 (CBS OpenData HTTP 403).
