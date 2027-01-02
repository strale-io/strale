Intent: put search-and-read on sale once it has given its reviewed answer in production, and not before.

Our tests never spend money, so this tool can never build the week of test results the promotion job asks for. Startup block 0213 lists it on a passed paid check instead (`docs/operations/run-onboarding.md`, "Check a hidden paid tool").

- `apps/api/src/startup-migrations/blocks/0213-list-search-and-read.ts` looks at every start. It lists the tool once, with x402, and never undoes a later pause or delisting. One pause does not count as final: when the search vendor runs out of credit or refuses our key before the listing, the vendor control pauses the hidden tool, and the block waits until that is over.
- `apps/api/src/lib/paid-check-evidence.ts` says when a check counts: it is the latest one, it passed, it is at most 7 days old, it covers every active known answer as it is stored now, and those are the ones in the deployed manifest.
- The promotion job's other conditions still hold: an earlier takedown, an open circuit breaker or a missing readiness field stops it, also when it comes in while the block is looking.
- Nobody but the caller sees the pages it read. `apps/api/src/lib/example-output-policy.ts` keeps the tool out of the public example output, which would otherwise show its newest passed answer to anyone, with whatever names and phone numbers the pages hold. A paid check stores a hash of the answer and not the answer.
- `npm run migrations:check` now fails when two ledger rows have the same id.
- The tool does not open Hacker News pages, also after a redirect: the site's terms restrict automated collection (`search-page-rules.ts`).
- The x402 example is the manifest's health check question, which names no person. A caller sees it in the 402 answer and in the 400 after a paid call with wrong input.

Launch, in this order:

1. Merge and deploy this. The paid check is live.
2. Run the onboarding workflow for `search-and-read` with **discover** unchecked: mode **onboard** if the tool has no row yet, else mode **backfill** with **fix** checked. Discovery would replace the reviewed answer with checks that a field is present. Neither run needs a separate approval (DEC-20270101-E).
3. Run mode **check**. It makes one paid search. The job must say that the answer passed. A passed check leaves nothing to read: its answer is not stored, and the public example output is closed for this tool. A failed check stores its full reason. If there was one, read `failure_reason` in its `test_results` row before the next step, because public test pages can show it once the tool is listed. Does it hold personal data? Then do not list the tool until that row is dealt with.
4. The next start of the API lists the tool. That is the next deploy or a restart, within 7 days of the check; after that, run the check again.
5. Look at the start-up log for `0213_listSearchAndRead`. It says "listed", or what it is waiting for. Then make one paid call as a customer.
6. The website shows the tool after its next build: the daily one (`web-daily-rebuild.yml`), a run of that workflow by hand, or the next merge to `main`.
