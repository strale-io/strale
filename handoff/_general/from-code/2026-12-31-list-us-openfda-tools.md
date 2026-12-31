Intent: list `us-drug-label-lookup` and `fda-safety-search`, each on its own and once, when its first green week is done, without waiting for a deploy.

# Listing the two openFDA tools

- Startup block 0211 (`apps/api/src/startup-migrations/blocks/0211-list-us-openfda-tools.ts`) asks what block 0191 asks for `us-medical-device-check`, for the same reason: a `free_quota` tool gets about 30 test results in seven days and the promotion job wants 40. The floor is 20, as there.
- Two conditions are new. The row must carry the personal-data label, because the launch was approved with it. `fda-safety-search` has been tested since September, so it also waits until block 0209, which ships with its new version, is seven days old. Otherwise the old version's results could list it on the first day.
- 0191 looks only at boot. This block also runs once a day, right after the promotion job (`runDailyListing` in `apps/api/src/jobs/capability-promotion.ts`), so a tool is listed on the day its week is done. The daily run is due about 14:41 Stockholm time. A failure there is logged and does not stop the promotion job.
- `us-medical-device-check` still waits for a boot. Not changed here.
- A tool that is listed, suspended or switched off another way is recorded and left alone.

## Order

1. #1350 and #1338 merge and deploy. Block 0209 labels `fda-safety-search`.
2. Onboarding runs: `us-drug-label-lookup` new, `fda-safety-search` as a backfill with discover on.
3. This merges, at any time after #1338.
4. After five to seven days the daily run lists the first, and after seven at the earliest the second. The log line is `capability-promotion-openfda-listing`; while a tool waits it says for what.

Before step 4, check that the hidden `fda-safety-search` row is `validating` or `probation`. In any other state than those, `draft` or `hook_failed` the block takes it as moved by someone, records it and never lists it.

`CAPABILITY_PROMOTION_ENFORCE` must be true, as for the promotion job.

Tests: `apps/api/src/lib/startup-migration-0211.pglite.test.ts`.
