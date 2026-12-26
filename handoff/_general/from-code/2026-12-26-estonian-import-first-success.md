Intent: record that the Estonian officer import works, and let its alarm ring again.

**Seen in production, 26 December 2026.** `ingest-ee-directors-success` at 17:03 UTC, 36 minutes after #1385 went live: 382,962 companies, 529,460 rows stored, 694 removed, 65 seconds. `/health/jobs` reports the job as ok. One paid lookup of a well-known public company (12417834) returned its board members with their roles.

**Changed**

- `scripts/production-watch/known-failures.json` is an empty list. The one entry silenced failures of this job (issue 856); from now on the job is reported when it has had no success for three days (`apps/api/src/lib/job-heartbeats.ts`) and two checks in a row have seen it. A single failed run raises nothing.
- `apps/api/coverage-matrix/estonian-company-data__ee__company-registry.yaml` no longer says the import has never completed.

**Left**

- Issue 856 is closed by the production watch, or by hand, once a run after this change finds the job healthy.
- OUTBOX row `rik-open-data-403` stays open: the register may still answer the question about automated downloads. The server has been able to download the file since 21 December.
- The file also holds each company's rules on acting alone or jointly. Returning them is a possible later addition.
