Intent: put search-and-read on sale once it has given its reviewed answer in production, and not before.

Our tests never spend money, so this tool can never build the week of test results the promotion job asks for. Startup block 0213 lists it on a passed paid check instead (`docs/operations/run-onboarding.md`, "Check a hidden paid tool").

- `apps/api/src/startup-migrations/blocks/0213-list-search-and-read.ts` looks at every start. It lists the tool once, with x402, and never undoes a later pause or delisting. One pause does not count as final: when the search vendor runs out of credit or refuses our key before the listing, the vendor control pauses the hidden tool, and the block waits until that is over.
- `apps/api/src/lib/paid-check-evidence.ts` says when a check counts: it is the latest one, it passed, it is at most 7 days old, and it covers every active known answer as it is stored now.
- The promotion job's other conditions still hold: an earlier takedown, an open circuit breaker or a missing readiness field stops it.
- The x402 example is the manifest's health check question, which names no person. A caller sees it in the 400 after a paid call with wrong input. It is not in the 402 answer: with this tool's schemas that header would pass its 8 KB limit, so the example is left out, as for some other tools.

Launch, in this order:

1. Merge and deploy the paid check, then this.
2. Run the onboarding workflow for `search-and-read` with **discover** unchecked: mode **onboard** if the tool has no row yet, else mode **backfill** with **fix** checked. Discovery would replace the reviewed answer with checks that a field is present.
3. Run mode **check**. It makes one paid search. The job must say that the answer passed. If an earlier check failed, read its stored result in `test_results` before the next step: public test pages can show it once the tool is listed. Does it hold personal data? Then do not list the tool until that row is dealt with.
4. The next start of the API lists the tool. That is the next deploy or a restart, within 7 days of the check; after that, run the check again.
5. Look at the start-up log for `0213_listSearchAndRead`. It says "listed", or what it is waiting for. Then make one paid call as a customer.
