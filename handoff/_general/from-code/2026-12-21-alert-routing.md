Intent: build bus-first alert routing, so alerts reach sessions on the agent bus and only what no session can fix reaches Petter's email.

## What changed
- `sendAlert` posts warning/critical alerts to the bus and waits for the result. Bus ok: no email. Bus off, misconfigured, slow or failing: email, as before.
- A key delivered to the bus that is still firing 4 hours or more after its first bus delivery gets one `[Strale NEEDS YOU]` email. State lives in the existing `health_monitor_events` ledger; no migration.
- `audience: "founder"` alerts go straight to email (vendor balance, Anthropic credit, GDPR dispute, Stripe dispute, closed-account payment). `busOnly: true` alerts never email (customer gone quiet, test-budget thresholds, dependency_health drift).
- One morning email: revenue first, then "Needs you", then outside data sources. The separate outage email is recorded but not sent in bus-first mode.
- Kill switch `ALERT_EMAIL_MODE=all` restores today's behaviour.
- Rule and session procedure: `docs/operations/alert-routing.md`.

## Evidence
- Receipt: `archive/receipts/2026-12-21-test-run-alert-routing.json` (168 tests, including the real-Postgres escalation suite).
- New tests failed before the change (19 failed against the old routing files) and pass after.

## Next
- Petter sets `BUS_GITHUB_TOKEN` and `BUS_REPO` in Railway; until then every alert still emails.
- After deploy: boot log `alert-bus.enabled`; a bus-only alert shows on the channel with no email.
- Open: situation emails in `intelligent-alerts.ts` still go straight to email (not changed).

## Review round 1 fixes
A fresh read-only reviewer found one blocker and four should-fix items; all addressed in the follow-up commit. Fatal-startup page and capability auto-deactivated are now founder-only (always email); bus-only signals retry every 30 min until delivered; the escalation lookup reads the latest escalation separately with no 200-row cap; the outage digest keeps its own email when the morning email cannot send; unknown `ALERT_EMAIL_MODE` values log a warning. Receipt: `archive/receipts/2026-12-21-test-run-alert-routing-review-fixes.json`.

## Round 3 (master's added scope)
- Daily business summary posted to the bus once per report day (`renderBusinessSummaryText`, `scrubForBus`, `bus_posted_at` in the private ledger payload). Bus severity type gained "info".
- "Held for the bus (bus not set up)" list in the morning email; `alertOnce` records `bus_only`.
- Free-tier breaker alert now via `alertOnce` (6 h). Piggyback monitor left as is (process-local window).
- Tests: `business-summary-bus.integration.test.ts`, `held-for-bus.integration.test.ts`. Run integration files with `--no-file-parallelism` (they share one database).
