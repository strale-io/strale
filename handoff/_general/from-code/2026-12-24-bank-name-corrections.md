Intent: `iban-to-bank` and `bank-bic-lookup` name a bank only where a checked source supports it, the IBAN tools return whole bank codes, and an unknown bank is not charged.

**Now:**
- `iban-to-bank` holds 18 bank codes in Germany, Sweden, the UK and the Netherlands. The code comment gives the source of each. Swedish code 500 is SEB.
- An IBAN with wrong check digits gets `valid_iban: false` and no bank name or BIC, because its bank code may be mistyped too.
- `bank-bic-lookup` matches the first 8 characters, or bank and country together.
- `iban-validate` and `iban-to-bank` read the bank code through one helper, `ibanBankCode` in `apps/api/src/lib/iban-registry.ts`. Slovenia and Kosovo return null, because the registry copies disagree on the length.
- A valid IBAN or BIC whose bank is not in the list is refused with "Bank not found in our list", and is not charged. An invalid IBAN or BIC is answered and charged.
- Answers that rest on GLEIF's BIC-to-LEI file carry its notice in `provenance.attribution`. The text and its date are in `apps/api/src/lib/gleif-bic-lei.ts`; change the date with the data.

**Open for Petter:** whether Strale accepts the BIC-to-LEI licence. What it says is in `apps/api/src/lib/vendor-terms.data.json`.

**Bank code 37040044:** the best-known German example IBAN (the one in `manifests/iban-validate.yaml`) has this code, and the test generators use it by default. Commerzbank's own pages do not show it, so the row rests on four account holders' own published pages. The answer for that IBAN is unchanged, so stored test suites that use it need no data change and there is no startup-migration block. Production's stored rows were not read.

**Next:** the wider coverage (Austria, Belgium, and GLEIF names for the UK, the Netherlands and Ireland) is a second pull request, branch `claude/bank-name-sources`, stacked on this one.

**Overlap:** pull request 1321 edits the same two executors and manifests. The second to land merges the other in.

Receipts: `archive/receipts/2026-12-24-audit-bank-name-tables-2.json` (tables against their sources), `archive/receipts/2026-12-24-test-run-bank-name-corrections-4-old-code.json` (new tests on the old executors, fails), `archive/receipts/2026-12-24-test-run-bank-name-corrections-4.json` (this branch, passes).
