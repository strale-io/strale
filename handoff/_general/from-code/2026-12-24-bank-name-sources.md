Intent: `iban-to-bank` and `bank-bic-lookup` name Austrian and Belgian banks from their central banks' own lists. Stacked on `claude/bank-name-corrections`.

**Now:**
- Austria: 875 bank codes, all in the Oesterreichische Nationalbank's list of 23 December 2026.
- Belgium: 781 bank codes, every one the National Bank of Belgium's list of 11 December 2026 gives to a bank. Of the other 219, 209 are free, 8 are not available and 2 (102 and 139) are the clearing centre's. All 219 are refused, uncharged.
- A list names a BIC of another country only when that exact BIC is on it. The one case is TEAMDE71TAT, the Austrian branch of a German bank. The credit comes from the list that matched, not from the BIC's country.
- The rows are in `apps/api/src/lib/bank-lists.data.json`, built by `apps/api/scripts/build-bank-lists.py`. `config/reference-data.yaml` says when they are due.
- The best-known Belgian example IBAN has code 539, which the Belgian list marks as not available, so it is refused.

**The Belgian notice:** the terms say paying users must be told beforehand that the list is free on the bank's website. That is why both descriptions mention nbb.be, and why every bundle that runs one of the tools (the invoice-verify family) has the notice as its second sentence. It stands there because the x402 402 answer cuts a description at 256 characters. Keep it there while the list is used. Live bundle rows get it from startup block 0202 (M142), once; nothing syncs a bundle's text otherwise.

**Order:** pull request 1359 lands first. Without it a bundle's answer carries no credit for either list or for GLEIF's file.

**Open for the founder:** whether the Austrian terms cover this file. CC BY 4.0 applies to material whose copyright the bank holds, marked "© OeNB" or similar. The file has no such mark, only a pointer to the bank's terms. The quotes are in `vendor-terms.data.json`. The bank can also ask for data to be deleted at once when it finds the use unlawful or inappropriate.

**After deploy:** `GET /v1/solutions/invoice-verify-be` shows the notice, and `bank-bic-lookup` refuses `TEAMDE71XXX`.

**UK, the Netherlands and Ireland are not in this pull request.** They need GLEIF's BIC-to-LEI file, and its licence waits for Petter's yes. This repo is public, so adding the rows would already be publishing them under that licence.

**France, Spain and Portugal are left out.** The candidate source is the ECB's list of institutions, whose notice requirement needs its own design. Evidence so far that its identifier holds the national bank code: four banks for France, one bank's own page for Spain, one newspaper page with five banks for Portugal.

**The label** `data_source` of `bank-bic-lookup` now names the two lists and GLEIF's file. `startup-migration-0167.test.ts` has a dated exception for it; block 0167 itself is unchanged. The boot-time manifest text sync publishes it.

**Rebuilding the lists:** the script stops on a word it does not know in place of a bank or a BIC, and when a list is more than 5% shorter than the last one. If the Belgian file still has our date, set `checked_on` in `config/reference-data.yaml` and leave the dates.

Receipts: `archive/receipts/2026-12-24-audit-bank-lists-2.json` (every row against the two files, read a second way), `archive/receipts/2026-12-24-test-run-bank-lists-2-old-code.json` (the new tests on the code of 86e3c8aa, fails), `archive/receipts/2026-12-24-test-run-bank-lists-2.json` (this branch, passes).
