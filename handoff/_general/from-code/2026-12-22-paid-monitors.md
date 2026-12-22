Intent: build paid recurring monitors v1 (DEC-20261220-B layer 2), dark-launched.

Branch `claude/paid-monitors-v1`. Design: `docs/strategy/2026-12-22-paid-monitors-design.md`.

What landed:

- Tables `monitors` and `monitor_runs` (startup-migration block 0175, ledger M115;
  `apps/api/src/db/schema.ts`). Number 0175 leaves room above open PRs (#1155
  claims 0165; main's highest was 0172).
- `apps/api/src/lib/monitors/`: `config.ts` (switch, limits, the seven
  monitorable tools and their watched fields), `dispatch.ts` (a run is a real
  in-process `POST /v1/do`), `runner.ts` (claim → dispatch → finish, recovery,
  the tick), `alerts.ts` (signed webhook on change or pause, reusing the job
  callback plumbing).
- `apps/api/src/routes/monitors.ts` mounted in `app.ts`; `apps/api/src/jobs/paid-monitors.ts`
  started from `index.ts`. Both off unless `STRALE_MONITORS_ENABLED=true`
  (added to `config/env-manifest.yaml`; not set anywhere).

Found while building: an Idempotency-Key in whole seconds let two slots in one
second share a key, so the second run replayed the first run's result and was
recorded as billed. The key now uses microseconds; the alert test pins it.

Tests: `src/lib/monitors/monitors.test.ts` (unit, every lane) and
`src/lib/monitors/monitors.integration.test.ts` (integration-db lane, real
wallet). Fail-before run with the guards removed and pass-after run are
receipted under `archive/receipts/2026-12-22-test-run-paid-monitors-*.json`.

Next (engineering, before launch): heartbeat in `lib/job-watch-contract.json`,
OpenAPI docs, a PATCH route, MCP tools, an internal week with the switch on.
Founder questions (launch and claims, Privacy and Terms wording, email alerts,
monitor pricing, page-speed-test terms, prepaid x402) are listed at the end of
the design doc.

## CI fixes (2026-12-22, second push)

- Block 0175 is declared `every_boot` in `apps/api/src/startup-migrations/run-policy.ts`: it creates the UNIQUE (monitor_id, scheduled_for) index that keeps one run, and so one debit, per slot, and schema validation does not check unique indexes, so a re-run is what restores a dropped one (same rule as 0135 and 0096). No test count changed; the integration test derives its count from the policy. Added to the money-path list in `startup-migrations/applied.test.ts`.
- Account closure (`apps/api/src/lib/account-closure.ts`): every monitor is set to `deleted` and its inputs, name, webhook URL and last snapshot cleared; runs are retained as billing records like `transactions` and `batch_orders`, with pending alerts cancelled and `alert_last_error` cleared. Test: "closure stops every paid monitor..." in `routes/account-lifecycle.integration.test.ts`; fail-before `archive/receipts/2026-12-22-test-run-paid-monitors-closure-fail-before.json`, pass `archive/receipts/2026-12-22-test-run-paid-monitors-ci-fixes.json`.
- `scripts/provision-verify-role.mjs`: `monitors` and `monitor_runs` excluded from the verify role.
