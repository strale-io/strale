Intent: explain and fix the CRITICAL alert of 2026-12-24 04:37 UTC (swedish-company-data and croatian-company-data at 0% correctness).

- **Croatian:** the tool's answer is right; our stored expected e-mail for Hrvatski Telekom was old. The court register's public page shows the new address (decision Tt-26/33844-2 of 2026-10-08). The manifest's example now has it. The known answer no longer checks `email`: it is a `rare` field, which the onboarding rules say is never asserted.
- **Swedish:** Bolagsverket answers with an HTML "Request Rejected" page (HTTP 200), so every lookup has failed since between 2026-12-21 14:47 and 2026-12-22 21:15 UTC. The tool now reports the source as unavailable instead of a JSON parser message, also when such a page comes with HTTP 400. This does not bring the tool back.
- **Who is charged while the register refuses us:** a buyer of the single lookup is not. The bundles can charge when another step works: `kyb-essentials-se` with a VAT number €1.50, `kyb-complete-se` with a domain €2.50, `invoice-verify-se` with an IBAN and a VAT number €2.50. `kyc-sweden` with only an organisation number charges nothing. PR 1339 pauses these four.
- **Effect on the tool's own standing:** these failures now count as the provider's. Three in a row open the circuit breaker, which retries by itself. They also count against the completion rate, so the quality floor can quarantine the tool. A quarantine is not lifted automatically.

Still open:

1. Production's `test_suites` row for croatian-company-data keeps the old e-mail check until someone with the operator write credential runs `npx tsx scripts/sync-known-answer-fixtures.ts --slugs croatian-company-data` (`--dry-run` first) from `apps/api`. No startup block is needed: run against a local database holding the old row, the script dropped the e-mail check and kept the other 15. The alert continues until then.
2. Find out from Bolagsverket why the requests are refused (draft only; Petter sends). Do not try to get around the block, and do not send it any more test requests.
3. Decide on the pause in PR 1339, and on `vendor-onboard`, a fifth bundle that uses the Swedish lookup. It charges €1.50 with only its required inputs and is not in PR 1339.

Test evidence: `archive/receipts/2026-12-24-test-run-se-hr-company-tests.json` (first round) and the two `…-round-2` receipts beside it.

Merge order: the total in `apps/api/src/lib/body-reader-ratchet.test.ts` is 204 here, because the Swedish tool now reads every answer in one place. PRs 1276 and 1320 each lower the same total by one, so whoever lands later counts again.
