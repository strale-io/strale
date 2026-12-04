Intent: master of strale-io/strale for the wow-core takeover (session_01Ms71ZphLj31YhfVXZ6XjWv) on the gmail account; resume, then fix the false x402 CRITICAL found at the R3 exit check.

Session: session_01Ms71ZnwFLJoSn5fDyMf6G9, branch claude/serene-davinci-doqkys, base 9cf3ccb (origin/main).

## Lease and attachments
- moonlighter-ab/agent-bus attached (the bus was unreachable until then); moonlighter-ab/wow-core attached read-only.
- Lease check run per the takeover prompt; it did not name another session for strale, so this session stayed master.
- wow-core sync skipped: the last comms sync was 8df82dc on 2026-12-01, and wow-core AGENTS.md "Never again" rule 4 allows one a week. Next due on or after 2026-12-08. That sync brings `gateLabelCall`, which closes the gap behind bus ask #7094418701 (masters labelling their own reviewed PRs ready-to-merge).
- The Microsoft 365 connector is visible in this cloud session, which DEC-20261027-C's probe condition says should not be so. Used read-only (alert emails); nothing sent, nothing modified. Worth a look by whoever owns the inbox routine.
- No scheduled tasks created.

## Work: R3 x402 settlement watch
- Exit check: archive/receipts/2026-12-04-check-r3-x402-settlement-watch-exit.json. NOT met. Since #1060 deployed (2026-11-14): 8 WARNINGs (correct, customer volume down while the rail works) and 1 false CRITICAL, 2026-12-03 22:13Z, 40 vs ~231/day, top buyer ~99 percent of baseline and still settling.
- Root cause: the live-buyer 20 percent test used the buyer's capped 7-day mean. Several large jobs in its week, only the newest capped by design, held the mean ~225/day against recent days of ~85 to ~150.
- Fix (apps/api/src/jobs/x402-settlement-watch.ts), PR https://github.com/strale-io/strale/pull/1116: denominator = the buyer's typical day, min(baseline, max(newest capped day, median of the 3 newest, median of the 7 baseline days, median of those plus the 7 context days)). Every term can only pull the test back toward the old mean, so it relaxes only when a few large days lift the mean. Two independent review rounds: round 1 showed a newest-3 median alone hid a steady decline; round 2 showed a one-day ramp then a break, and a step down 4+ days old then a further drop, also slipped to a warning. All three now page CRITICAL as before (tested). Receipts: archive/receipts/2026-12-04-test-run-x402-watch-typical-day-before.json / -after.json and 2026-12-04-test-run-x402-watch-typical-day-r2-before.json / -after.json. Accepted cost, in the code comment: an every-other-day buyer, or one whose large days are all at the old end of the week with no context, falls back to the 10-a-day floor. The exit receipt's "fix" line describes the first version; receipts are write-once. The alert's "Everyone else" line also printed totals; it now excludes the listed top buyers.
- Tests: fail-before archive/receipts/2026-12-04-test-run-x402-watch-recent-level-before.json (7 failed), pass-after archive/receipts/2026-12-04-test-run-x402-watch-recent-level-after.json, unit plus integration against a local Postgres built the way CI builds it.
- Track: docs/programs/robustness/tracks.yaml T3 next_action updated; new exit window starts at this fix's deploy.

## Next session
- DONE: PR 1116 merged 2026-12-04 13:23Z (squash 3f96af12) through auto-merge and the merge queue; api.strale.io /health showed commit 3f96af129618 at 13:25Z (DEC-20260504-C); /health/jobs shows x402-settlement-watch ok. Note: in Strale the ready-to-merge label does nothing; merging is auto-merge (PUT pulls/N/ccr/auto_merge), as the 2026-11-23 handoff said. Bus gap #7094418701 rests on that wrong mechanism.
- R3 exit receipt on or after 2026-12-11 13:25Z, over the week since the deploy.
- Carried from the 2026-12-04 daily run: German registry restore on 2026-12-07, customs-duty-lookup, the week close, and the three overdue weekly rows in docs/company/RECURRING.yaml (weekly-review, weekly-free-callers, weekly-listings, last run 2026-11-10).
- wow-core comms sync on or after 2026-12-08.
