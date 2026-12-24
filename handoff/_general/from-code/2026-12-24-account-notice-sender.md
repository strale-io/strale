Intent: have the email about the monthly limit on free calls ready to send, so that it can be out by 1 January 2027. Nothing has been sent. Petter has approved neither the text nor the sending.

Branch `claude/pricing-notice-sender`. Steps for Petter, limits and recovery: `docs/operations/account-notice.md`.

## Decided here

- **It runs in the API, started from GitHub.** The mail key and the database are only reachable there. No key is moved.
- **The count is replaced by a code.** GitHub's inputs and logs are public, so the expected number of accounts cannot be typed in. The test email gives Petter the number and a random code. The server keeps its hash with the number, the text and the date, for seven days. No secret in GitHub can produce a code.
- **Two new tables, `account_notices` and `account_notice_codes`.** No existing one fits: `health_monitor_events` is served publicly and deleted after 180 days, and the others are keyed by day, job or call.
- **An approval of its own.** `production-onboarding` shows no recorded approval on any of its latest 26 runs, and their jobs started within seconds. It probably has no required reviewer. The script therefore asks GitHub whether this run was approved in `account-notice`, and stops if not.

- **Nobody can block the others.** Unclear answers are tried first and do not count towards the stop. Refused addresses are tried last.
- **The closure answer mentions the notice only to those we tried to write to.** The wording is a statement about personal data, so it is Petter's to approve.

## Not done

- The text, Petter's approval of it, and the two settings in GitHub.
- Not proven: that the server's Resend key works for this, which plan we have, and the approval step itself. `test` proves all three without writing to anyone but Petter.
- The approval note in `2026-12-23-monitors-trial.md` step 5 assumes a click that `production-onboarding` probably does not ask for.

## After it has been sent

Commit the sent text, delete the secret, and remove the workflow, the script, the route and `lib/account-notice.ts`. Keep the table: it is the proof.

Tests: `archive/receipts/2026-12-24-test-run-account-notice-round-2.json` and `archive/receipts/2026-12-24-test-run-account-notice-workflow-round-2.json`.
