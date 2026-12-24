Intent: stop `iban-to-bank` and `bank-bic-lookup` from naming the wrong bank, stop cutting bank codes short, and stop charging when the bank is unknown.

**Now:**
- `iban-to-bank` holds 17 bank codes in Germany, Sweden, the UK and the Netherlands. Each is confirmed by the bank's own website or by GLEIF's BIC-to-LEI file; the code comment names the pages. Swedish code 500 is SEB, not Nordea.
- `bank-bic-lookup` matches the first 8 characters, or bank and country together. It no longer falls back to the bank's four letters in any country.
- `iban-validate` and `iban-to-bank` read the bank code through one helper, `ibanBankCode` in `apps/api/src/lib/iban-registry.ts`. Slovenia and Kosovo return null, because the registry copies disagree on the length.
- A valid IBAN or BIC whose bank is not in the list is refused with "Bank not found in our list", and is not charged. An invalid IBAN or BIC is still answered and charged, as before.

**Blocks the merge:** production's stored test suites for `iban-to-bank` most likely use `DE89370400440532013000` (bank code 37040044), the default IBAN of the test generators. That row was removed because no permitted source confirmed it, so those suites would fail after deploy. Nothing syncs `test_suites` from a manifest. Either a startup-migration block moves the stored inputs to `SE4550000000058398257466`, or a permitted source confirms 37040044. This was not checked against production.

**Next:** the wider coverage (Austria, Belgium, GLEIF names) is a second pull request, branch `claude/bank-name-sources`, stacked on this one.

**Overlap:** pull request 1321 edits the same two executors and manifests. The shapes for invalid input here match it; whichever merges second needs a small merge.

Receipts: `archive/receipts/2026-12-24-audit-bank-name-tables.json` (tables against their sources), `archive/receipts/2026-12-24-test-run-bank-name-corrections-old-code.json` (old executors, fails), `archive/receipts/2026-12-24-test-run-bank-name-corrections.json` (this branch, passes).
