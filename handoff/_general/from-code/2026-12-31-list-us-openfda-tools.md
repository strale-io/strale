Intent: list `us-drug-label-lookup` and `fda-safety-search`, each on its own and once, when its first green week is done, without waiting for a deploy.

# Listing the two openFDA tools

- Startup block 0212 (`apps/api/src/startup-migrations/blocks/0212-list-us-openfda-tools.ts`) asks what block 0191 asks for `us-medical-device-check`, for the same reason: a `free_quota` tool gets about 30 test results in seven days and the promotion job wants 40. The floor is 20, as there.
- Two conditions are new. The row must carry the personal-data label, because the launch was approved with it. `fda-safety-search` has been tested since September, so it also waits until block 0209, which ships with its new version, is seven days old. Otherwise the old version's results could list it on the first day.
- 0191 looks only at boot. This block also runs once a day, right after the promotion job (`runDailyListing` in `apps/api/src/jobs/capability-promotion.ts`), so a tool is listed on the day its week is done. The daily run is due about 14:41 Stockholm time. A failure there is logged and does not stop the promotion job.
- `us-medical-device-check` still waits for a boot. Not changed here.
- A tool that is listed, suspended or switched off another way is recorded and left alone.

## Test clock

Onboarding gives both tools the same five suites. The scheduler looks at a suite once an hour, on its own minute, and a tool on a free daily quota waits at least 24 hours. A result is written a few seconds after the look, so the next day's look comes just too early and the suite runs an hour later: every 25 hours in practice. `edge_case` waits 72 hours and runs every 73. A tool uses about 4 of its daily test calls (10 for `us-drug-label-lookup`, 50 for `fda-safety-search`).

That is 4 results a day, 5 on every third. Stepped through with the scheduler's own interval function and minute hash, `us-drug-label-lookup` (onboarded 2026-12-31 03:11 UTC) has at each daily run, 13:41 UTC:

| Daily run | Results in 7 days | Of these known answers | Days |
|---|---|---|---|
| 31 Dec | 5 | 1 | 1 |
| 1 Jan | 9 | 2 | 2 |
| 2 Jan | 13 | 3 | 3 |
| 3 Jan | 18 | 4 | 4 |
| **4 Jan** | **22** | **5** | **5** |

The bar is 20 results on 5 days, 5 of them known answers, 95% passed. So the floor of 20 is reachable and 4 January is the earliest day. The most in any week is 31, so the promotion job, which wants 40, never lists these tools itself. One failed known answer holds the listing back until that result is seven days old.

## What must happen

`us-drug-label-lookup`, earliest **Monday 4 January 2027 at about 14:41 Stockholm time**:

1. #1338 and this are merged and deployed before then. No deploy is needed on the day. If this lands later, the first boot with it, or the next daily run, does the listing.
2. All five suites have run and passed, on the five days from 31 December.

`fda-safety-search`, earliest **seven days after #1338 is deployed**, at the next daily run (deployed on 31 December before 14:41 Stockholm time: 7 January; later that day: 8 January):

1. #1338 deploys. Block 0209 labels the row, and its time starts the seven days. The tool was onboarded hidden on 2026-09-06 and has been tested since, so its week is full of results of the old version. Neither the deploy nor a backfill clears them.
2. Straight after the deploy, an onboarding run in `backfill` mode with discover on. `onboard` stops with "already exists". Until the backfill has run, the suites use the old inputs on the new code.
3. Check that the hidden row is `validating` or `probation`. In any other state than those, `draft` or `hook_failed` the block takes it as moved by someone, records it and never lists it.
4. Its suites were made in September. Check that all five types are there, active and `scheduled_testing_eligible`.

The log line is `capability-promotion-openfda-listing`; while a tool waits it says for what. `CAPABILITY_PROMOTION_ENFORCE` must be true, as for the promotion job.

Tests: `apps/api/src/lib/startup-migration-0212.pglite.test.ts`.
