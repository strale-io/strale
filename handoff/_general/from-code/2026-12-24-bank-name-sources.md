Intent: `iban-to-bank` and `bank-bic-lookup` name Austrian and Belgian banks from their central banks' own lists. Stacked on `claude/bank-name-corrections`.

**Now:**
- Austria: 875 bank codes, all in the Oesterreichische Nationalbank's list of 23 December 2026.
- Belgium: 783 bank codes, every one the National Bank of Belgium's list of 11 December 2026 gives to a named institution. The other 217 are unassigned or not available and are refused, uncharged.
- The rows are in `apps/api/src/lib/bank-lists.data.json`, built by `apps/api/scripts/build-bank-lists.py`. `config/reference-data.yaml` says when they are due.
- The best-known Belgian example IBAN has code 539, which the Belgian list marks as not available, so it is refused.

**The Belgian notice:** the terms say paying users must be told beforehand that the list is free on the bank's website. That is why both descriptions mention nbb.be. Keep it there while the list is used.

**UK, the Netherlands and Ireland are not in this pull request.** They need GLEIF's BIC-to-LEI file, and its licence waits for Petter's yes. This repo is public, so adding the rows would already be publishing them under that licence.

**France, Spain and Portugal are left out.** The candidate source is the ECB's list of institutions, whose notice requirement needs its own design. Evidence so far that its identifier holds the national bank code: four banks for France, one bank's own page for Spain, one newspaper page with five banks for Portugal.

**Not done:** `bank-bic-lookup`'s data-source label still reads as before, because the test of startup block 0167 fixes its text. The two lists are named in the limitations and in each answer.

Receipts: `archive/receipts/2026-12-24-audit-bank-lists.json` (every row against the two files, read a second way), `archive/receipts/2026-12-24-test-run-bank-lists-old-code.json` (new tests on the old executors, fails), `archive/receipts/2026-12-24-test-run-bank-lists.json` (this branch, passes).
