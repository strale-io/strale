Intent: stop `iban-to-bank` and `bank-bic-lookup` from naming the wrong bank, stop cutting bank codes short, and stop charging when the bank is unknown.

**Now:**
- `iban-to-bank` holds 18 bank codes in Germany, Sweden, the UK and the Netherlands. Each is confirmed by the bank's own website or by GLEIF's BIC-to-LEI file, except 37040044 (below); the code comment names the pages. Swedish code 500 is SEB, not Nordea.
- `bank-bic-lookup` matches the first 8 characters, or bank and country together. It no longer falls back to the bank's four letters in any country.
- `iban-validate` and `iban-to-bank` read the bank code through one helper, `ibanBankCode` in `apps/api/src/lib/iban-registry.ts`. Slovenia and Kosovo return null, because the registry copies disagree on the length.
- A valid IBAN or BIC whose bank is not in the list is refused with "Bank not found in our list", and is not charged. An invalid IBAN or BIC is still answered and charged, as before.

**Bank code 37040044:** the best-known German example IBAN (the one in `manifests/iban-validate.yaml`) has this code, and the test generators use it by default. Commerzbank's own pages do not show it, so the row rests on four account holders' own pages, named in the code comment. Its answer is the same as before, so stored test suites with that IBAN need no data change and there is no startup-migration block. Production's stored rows were not read.

**Next:** the wider coverage (Austria, Belgium, GLEIF names) is a second pull request, branch `claude/bank-name-sources`, stacked on this one.

**Overlap:** pull request 1321 edits the same two executors and manifests. The shapes for invalid input here match it; the second to land merges the other in.

Receipts: `archive/receipts/2026-12-24-audit-bank-name-tables.json` (tables against their sources), `archive/receipts/2026-12-24-audit-bank-code-37040044-masked.json` (that code's sources, and old against new answers), `archive/receipts/2026-12-24-test-run-bank-name-corrections-3-old-code.json` (old executors, fails), `archive/receipts/2026-12-24-test-run-bank-name-corrections-3.json` (this branch, passes).
