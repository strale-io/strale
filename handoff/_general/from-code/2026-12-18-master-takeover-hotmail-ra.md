Intent: master of strale-io/strale for the wow-core takeover (session_01CR5YPqZiBfZcu7N2fVfgN5) on the hotmail-ra account; run /resume, sync wow-core comms, and record where the work stands.

Session: session_01CR5YPsyHpCgqVKcS7bGmQt, branch claude/trusting-goldberg-cjgehu, base 8f11aaa (origin/main = production `/health` commit 8f11aaa14ea3).

## Lease and attachments
- moonlighter-ab/agent-bus and moonlighter-ab/wow-core attached (wow-core read-only, cloned shallow at 7902e0d).
- First check (lease of 2026-12-18 22:16Z, wow-core entry only) ran with `--parent` the takeover session: active. The takeover then posted a lease at 22:38Z naming `strale:session_01CR5YPsyHpCgqVKcS7bGmQt`; the check without `--parent` is active.
- Account hotmail-ra: seven-day window resets Thu 2026-12-24 03:00 Swedish time.

## wow-core comms sync: done, 8df82dc -> 7902e0d
- `sync-to-project.ps1 -Profile comms` ran in place (last sync was 2026-12-01; due since 2026-12-08). Changed: `bus.mjs` (session ids may be Codex `codex_<thread>`), `wow-hook.mjs`, `docs/COMMS_CORE.md`, `docs/FOUNDER_PROFILE.md` (Codex builds, Claude reviews), and the two marker files. `settings.json` unchanged: the dispatcher was already wired.
- All seven payload files are byte-identical to wow-core 7902e0d. wow-core's `wow-hook.test.mjs` 346/346 and `test-bus.ps1` 68/68 pass there; `node --check` passes on the synced copies, and the lease check works with the new `bus.mjs`.

## Verified in production
- `/health` ok at 8f11aaa, so #1123 (2026-12-18 revenue reliability fixes) is live.
- json-repair big-integer fix is live: `{"order_id":1234567890123456789,}` returns `parsed.order_id` as the exact string `"1234567890123456789"` and says so in `fixes_applied` (transaction 93e67714-9a14-4475-bca5-7e0e11d12397). GDPR Art. 22 dispute 3797b511 can now be closed as "corrected"; that needs a session with database access (not done here).

## State
- Open PRs: only draft #730 (waits on DEC-20261024-A items 2 and 5, bus ask #6876167899).
- Bus: `strale-planning` has nothing new since 2026-11-06; no `strale-master` channel exists (the alert-to-bus token, ask #6491949026, is still open), so no hourly health check was created: it would read an empty channel. No scheduled task created on this account.
- Founder asks: the strale list is unchanged from 2026-12-06 (19 open).
- Production watch fails on every run, only on `ingest-ee-directors` (issue #856, count 148): the known Estonian open-data 403 since 2026-10-30, waiting on RIK (OUTBOX rik-open-data-403). Not new. Other scheduled runs on main are green (Published MCP contract, M3 digest shadow, Website daily rebuild, CI and deploy verify on 8f11aaa).

## Recurring work: not run here
`daily-run` (last 2026-12-05), `inbox-and-outbox` (2026-12-13), `budget-ledger` (2026-11-30) and the three weekly rows (2026-11-10) are overdue. This container has no database URL (the read-only `STRALE_RAILWAY_DB_VERIFY_URL` lives in the PC-only Bitwarden project), no `BWS_SERVER_URL`/`bws`, and no mail connector, so `last_run` is left as is. The PC "Strale checkin morning" session, or any session with production read access, runs them.
Reference-data source checks (harm A, due 2026-12-15) are also outstanding.

## Next session
1. A session with DB access: daily run; close dispute 3797b511 as corrected; read Better Stack/Railway logs for `process.unhandled_rejection` (2026-12-07 crash guard follow-up).
2. Stripe off-session auto-top-up as a dedicated tier-2 PR (from 2026-12-18-revenue-reliability-fixes.md).
3. Reference-data source checks, harm A first (`npm run refdata:due`).
4. Next wow-core comms sync on or after 2026-12-25.

## Left for Petter or a session that may delete branches
- Remote branch `fix/json-repair-big-integers` is fully on main (#1122) and fails the handoff gate's merged-branch check. This session did not create it; its delete was cut off by the git proxy and blocked through the GitHub API by the permission check, so it stays until someone allowed to delete it does.
