Intent: the daily import of Estonian company representatives finishes, and `estonian-company-data` returns only people and organisations whose role represents the company.

**The import** (`apps/api/src/jobs/ingest-ee-directors.ts`). It began listening for unzip's exit only after the last batch was written. unzip exits before that, so the run waited for an event that had already passed. Its database connection then idled out (30 s) and dropped the advisory lock, so the next run could start two hours later and do the same. Reproduced with the public file of December 2026 and a local Postgres: all 529,461 rows stored, no success recorded, no lock held, zip left in `/tmp`. The same run now completes in 26 s. The `job-coordinator-job-timed-out` lines since 21 December fit this; the production process itself was not inspected.

Also changed: a missing or killed unzip fails the run; a shutdown or the run's own limit (60 minutes, under the two-hour lease) stops unzip, removes the zip and closes the connection; the connection no longer idles out during the download. Rows missing from the file are removed only when the file is complete and at most a tenth of the table is missing from it. If a genuine change ever exceeds that, the run fails every day with "stored rows are not in this file", and someone must look.

**The answer.** `apps/api/src/lib/ee-register-roles.ts` lists the representing roles with a reason each. The filter works on reading, so stored rows are answered correctly from the deploy. A code in neither list logs `ee-register-unknown-role` once per process. A row that an interrupted run did not reach stays in the answer until a run completes; the answer is dated by the last completed import, or says that none has completed.

**Check after the deploy**

1. `ingest-ee-directors-success` in the logs, about 10 minutes after the start or when the old lease ends (up to two hours). Expect about 383,000 `entities_seen`, 529,000 `rows_upserted` and a small `rows_deleted`.
2. `SELECT last_success_at, row_count FROM ee_directors_sync` has a value.
3. After that, one run a day and no `job-coordinator-job-timed-out` for this job.
4. No `ee-register-unknown-role`.

**Register access.** The server has been able to download the file since 21 December, so the follow-up of 8 January on OUTBOX row `rik-open-data-403` may be unnecessary. The row is unchanged.

**Open.** `apps/api/coverage-matrix/estonian-company-data__ee__company-registry.yaml` still says the import has never completed; correct it once step 1 is seen. `validate-capability.ts` and readiness were not run, because they need the catalogue database.

Evidence: `archive/receipts/2026-12-25-test-run-estonian-directors-import-before.json` (new tests on the old code: 16 of 18 fail) and `archive/receipts/2026-12-25-test-run-estonian-directors-import.json`.

## Manifest texts held back

The manifest is unchanged in this pull request. Five of its texts (three field descriptions, the title and the text of the "24 hours" limitation) should follow the new behaviour. They describe company officers to buyers, so the founder sees the wording first. Old and new are in the pull request; the change to `manifests/estonian-company-data.yaml` goes in its own pull request after that.

After the first success in production, remove the `ingest-ee-directors` entry from `scripts/production-watch/known-failures.json`: until then a failure of this job raises no alarm. The file also holds each company's rules on acting alone or jointly; storing and returning them is a possible follow-up.
