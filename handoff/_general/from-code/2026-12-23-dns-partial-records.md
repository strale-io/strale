Intent: charge the normal €0.03 when dns-lookup finds only mail or name-server records (DEC-20261223-B, Petter 2026-12-23), and show callers their own domain in the refusal. Branch `claude/dns-partial-records`.

## What changed
- **dns-lookup**: a domain with any A, AAAA, MX, NS, TXT or CNAME record is a normal billed result; missing types are empty lists. Before, no A or AAAA record meant an unbilled refusal.
- **Unchanged, unbilled**: NXDOMAIN, a name with none of those records, and any type our resolver did not answer (the whole call fails, as PR 1270 made it). So a result never has an unanswered type, and there is no field for one.
- **The caller's own domain in failure text** (`lib/sanitize.ts`): the mask that wrote `[service]` now takes the call's input and leaves a host alone when it is the whole value of an input field. Subdomains, longer names, email addresses, internal names, whole URLs and every other host stay masked. Passed on `/v1/do`, batch, transactions, a2a, x402 v2 and the execution receipt. Audit bodies, trust pages and bundle step errors still mask everything.
- **Manifest**: the four undeclared output fields, their reliability, and a limitation that says what is charged. The boot sync writes them to the database.

## Know this about the money
dns-lookup is a free-tier tool. The €0.03 is charged on x402 only: a call with an API key is not debited and an anonymous call uses the monthly allowance, both as before.

## Evidence
- Before: `archive/receipts/2026-12-23-test-run-dns-partial-records-before-fix.json` (26 failed, 82 passed).
- After: `archive/receipts/2026-12-23-test-run-dns-partial-records-after.json` (108 passed, 0 failed).
- Receipt, a2a, audit-leak and manifest-sync suites on a local Postgres: `archive/receipts/2026-12-23-test-run-dns-partial-records-integration-after.json` (193 passed, 0 failed).
- 28 guard and route suites, run once on a machine shared with four other builders: 1394 passed, and 4 tests in two files hit the 10-second limit (no receipt kept, the file is 16,000 lines). Those two files with a 90-second limit: `archive/receipts/2026-12-23-test-run-dns-partial-records-guards-rerun.json` (18 passed). On the old sources, two of the four timed out as well.

## Still open
- `validate-capability` and `checkReadiness` need the production row; run them after the deploy.
- After the deploy: `GET /health` commit, the dns-lookup row's limitations and output schema, and one lookup of a domain with only mail records.
- Bundles still show `[service]` in a failed step's message.
- A failed row from before this change now shows the caller their domain in `GET /v1/transactions/:id`, while its receipt was built from the masked text.
