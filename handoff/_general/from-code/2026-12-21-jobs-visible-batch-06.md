Intent: land audit batch 0.6 (stalled workers and failed runs become visible) from wip/batch-06 onto a fresh branch from main, after 0.5 merged as #1144.

## What changes

- auto-topup and async-jobs mark a heartbeat after each clean tick and join the job-watch contract (60 s and 120 s), so a stalled card-charge loop or a stalled 90-day purge shows on /health/jobs and production-watch pages.
- Outside production, auto-topup with offers off or no Stripe key counts as deliberately off. In production a missing Stripe key lets the heartbeat go stale, so it pages instead of reading green.
- job-coordinator records a run that reported failure as "error" (it was "ok"), at the normal cadence, so a run whose side effects already happened is not retried early. Thrown errors keep the retry backoff. Skips (not_due, already_sent, skipped-*) stay "ok" and refresh no heartbeat.
- Self-heal diagnostic findings email a person at most once a day (alertOnce); the heartbeat still only means "the diagnostic ran".
- The daily digest exits 1 when no email key is set, instead of reporting success without sending.

## Evidence

- Cherry-picked 96ea7ebf, 66d506e9, fee2b105, 7dcb7219 cleanly onto ddf5927b (main after #1144).
- tsc clean. Local Postgres 17: the six batch test files pass (68 tests), eight neighbouring job and meta-monitoring files pass (70), production-watch node tests pass (36).
- Two review rounds ran on wip/batch-06 (follow-ups in 66d506e9 and fee2b105); a final fresh read-only review runs on this PR before merge.

## After deploy

- /health commit equals the merge commit.
- /health/jobs lists auto-topup and async-jobs as fresh, not stale.

## Next

- wip/item-09 (2e9b8644, 177c8ffb), then wip/signed-verify (a3fc6e6f plus its MED/LOW follow-ups), one PR each.
