Intent: finish the engineering before the launch of paid monitors (DEC-20261220-B layer 2), so that only founder decisions remain. Monitors stay off for customers.

Branch `claude/monitors-launch-ready`. Design, with the behaviour of every item: `docs/strategy/2026-12-22-paid-monitors-design.md`.

What landed:

- `STRALE_MONITORS_ENABLED=internal:<account ids>` (`apps/api/src/lib/monitors/config.ts`, `scope.ts`): the scheduler registers; routes answer the same 404 as off to every account not listed, also when the key lookup fails; runs and alerts are claimed only for listed accounts whenever the value is not `true`. `internal` without a valid list is off.
- Changed after the independent review: the account list above replaces the email rule (signup does not verify addresses); delete clears the monitor's name; control characters in `name` and `webhook_url`, and text Postgres cannot store in `inputs`, are a 400 instead of a 500; an alert not sent within 24 hours of its run is dropped; the design doc has rollback steps; the monitors integration suite removes its own rows, because the receipt suite checks the whole `transactions` table. The MCP tools no longer forward a client address: the monitor routes are limited per key and read none.
- Heartbeat: `paid-monitors` in `job-watch-contract.json` (300 s, stale after 15 min). Off marks the job not started, so it reports fresh. `jobFreshness` now gives an off job no age: a success row left by an internal week would otherwise make the production watch reject the whole inventory.
- `PATCH /v1/monitors/:id` (`lib/monitors/update.ts`, `validate.ts`): cap, interval, webhook, name. The agreed price is never written.
- `openapi-monitors.ts`: all monitor routes, in the public document only when the switch is `true` at boot.
- `lib/monitors/mcp-tools.ts`: `strale_monitor_create`, `_list`, `_delete` on the hosted broad `/mcp`, only when `true`. npm package unchanged.
- `keyword-rank-batch` is monitorable (coordinator's addition, 2026-12-23): hourly at the shortest, compared per keyword. Creating a monitor on it is refused until the catalogue serves it.

Tests: pass `archive/receipts/2026-12-23-test-run-paid-monitors-launch-ready.json` and `...-launch-ready-db.json`; fail-before with the guards removed `...-fail-before.json` and `...-db-fail-before.json`, and without the PATCH route `...-db-fail-before-no-patch.json`. After the review: `...-review.json`, `...-review-db.json`, and fail-before `...-review-fail-before.json`, `...-review-gate-fail-before.json`, `...-review-db-fail-before.json`, `...-review-receipt-suite-fail-before.json`. Client address: `...-client-ip.json`, `...-client-ip-fail-before.json`.

Next: Petter or the master sets `STRALE_MONITORS_ENABLED=internal:<account ids>` in Railway, with the `users.id` of the Strale accounts to use, for a week, then the founder questions in the design doc. Check after the restart: the log line `paid-monitors-started` with `mode: internal`, `paid-monitors` ok on `/health/jobs` within two minutes, and 404 on `/v1/monitors` for a key of an account not listed. A `paid-monitors-switch-not-understood` warning means the list did not parse and monitors are off.
