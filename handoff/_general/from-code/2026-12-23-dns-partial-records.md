Intent: charge the normal €0.03 when dns-lookup finds only mail or name-server records (DEC-20261223-B, Petter 2026-12-23), and show callers their own domain in the refusal. Branch `claude/dns-partial-records`.

## What changed
- **dns-lookup**: a domain with MX or NS records and no address is a normal billed result with empty address lists. Before, no A or AAAA record meant an unbilled refusal.
- **Unchanged, unbilled**: NXDOMAIN, a name with only TXT or CNAME records or none at all (an alias of a dead name included), and any type our resolver did not answer (the whole call fails, as PR 1270 made it). So a result never has an unanswered type, and there is no field for one.
- **Bundles** (`lib/execution-outcome.ts`): a bundle is not charged when its only result is a dns-lookup without an address. Without this rule `website-security-audit` would have charged €0.45 for a mail-only domain. One rule for every bundle and both rails.
- **The caller's own domain in failure text** (`lib/sanitize.ts`): the mask that wrote `[service]` now takes the call's input and leaves a host alone when it is the whole value of an input field. Subdomains, longer names, email addresses, internal names, whole URLs and every other host stay masked. Passed on `/v1/do`, batch, transactions, a2a, x402 v2 and the execution receipt. Audit bodies, trust pages and bundle step errors still mask everything. The message is read first and the input looked up against it, so a large input costs one bounded look per field.
- **Manifest**: the four undeclared output fields, their reliability, and a limitation that says what is charged. The boot sync writes them to the database.

## Know this about the money
dns-lookup is a free-tier tool. The €0.03 is charged on x402 only: a call with an API key is not debited and an anonymous call uses the monthly allowance, both as before.

## Evidence
- Before: `archive/receipts/2026-12-23-test-run-dns-partial-records-before-fix.json` (26 failed, 82 passed).
- After: `archive/receipts/2026-12-23-test-run-dns-partial-records-after.json` (108 passed, 0 failed).
- Receipt, a2a, audit-leak and manifest-sync suites on a local Postgres: `archive/receipts/2026-12-23-test-run-dns-partial-records-integration-after.json` (193 passed, 0 failed).
- 28 guard and route suites, run once on a machine shared with four other builders: 1394 passed, and 4 tests in two files hit the 10-second limit (no receipt kept, the file is 16,000 lines). Those two files with a 90-second limit: `archive/receipts/2026-12-23-test-run-dns-partial-records-guards-rerun.json` (18 passed). On the old sources, two of the four timed out as well.

- After the review of the first version (narrower billed case, bundles, bounded lookup): `archive/receipts/2026-12-23-test-run-dns-partial-records-review-before-fix.json` (22 failed, 163 passed) and `archive/receipts/2026-12-23-test-run-dns-partial-records-review-after.json` (185 passed, 0 failed). The receipts above describe the first version, which still charged for TXT-only and CNAME-only.

## Still open
- KYB Complete and Invoice Verify end with a written risk summary built from whatever the other steps returned. When that summary succeeds, the bundle is charged even if every check behind it failed. That was so before this change and is untouched.
- `validate-capability` and `checkReadiness` need the production row; run them after the deploy.
- After the deploy: `GET /health` commit, the dns-lookup row's limitations and output schema, and one lookup of a domain with only mail records.
- Bundles still show `[service]` in a failed step's message.
- A failed row from before this change now shows the caller their domain in `GET /v1/transactions/:id`, while its receipt was built from the masked text.
