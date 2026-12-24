Intent: explain and fix the CRITICAL alert of 2026-12-24 04:37 UTC (swedish-company-data and croatian-company-data at 0% correctness).

- **Croatian:** the tool's answer is right; our stored expected e-mail for Hrvatski Telekom is old. The court register's public page shows the new address (decision Tt-26/33844-2 of 2026-10-08). The manifest now has it.
- **Swedish:** Bolagsverket answers with an HTML "Request Rejected" page (HTTP 200), so every lookup has failed since between 2026-12-21 14:47 and 2026-12-22 21:15 UTC. Buyers get an error and are not charged. The tool now reports the source as unavailable instead of a JSON parser message. This does not bring the tool back.

Still open:

1. Production's `test_suites` row for croatian-company-data keeps the old e-mail until someone syncs it: `npx tsx scripts/sync-known-answer-fixtures.ts --slugs croatian-company-data` (try `--dry-run` first) from `apps/api`, or a startup-migration block like 0172. The alert continues until then.
2. Find out from Bolagsverket why the requests are refused (draft only; Petter sends). Do not try to get around the block, and do not send it any more test requests.
3. Decide whether swedish-company-data and the Swedish bundles stay on sale while the source refuses us.
4. The onboarding rules say a `rare` field is never asserted, and the Croatian `email` is `rare` but checked with `equals`. It has changed three times since July 2026, so it will go stale again. Left in place: removing a check needs a reviewer's decision.

Test evidence: `archive/receipts/2026-12-24-test-run-se-hr-company-tests.json`. The body-reader ratchet went down by one because the Swedish tool now reads both answers in one place.

Merge order: the total in `apps/api/src/lib/body-reader-ratchet.test.ts` is 205 here. PRs 1276 and 1320 each lower the same total by one, so whoever lands later counts again.
