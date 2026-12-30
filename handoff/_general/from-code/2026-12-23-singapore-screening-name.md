Intent: the three Singapore bundles screen the registered name when the register returns one that is certain. Branch `claude/singapore-screening-name`.

## What was wrong
KYB Essentials, KYB Complete and Invoice Verify for Singapore pass `$steps[0].company_name` to the sanctions, adverse-media and LEI checks. `singapore-company-data` listed `company_name` in its output but only returned `entity_name`, so the bundle executor used the caller's own input. That input may be a UEN, and then the UEN was looked up instead of the name.

## What changed
- **`singapore-company-data` returns `company_name`**, the same value as `entity_name`, when the record is certain: for a UEN lookup, and for a name search when exactly one returned record has the name that was sent, give or take a left-out legal form (Pte Ltd, Ltd, LLP, LP).
- **Otherwise the field is left out**, and the bundles screen the name the caller sent, as before. That covers another company's record and namesakes such as an LLP and a Pte Ltd.
  The search returns at most 20 records. When the register has more matches, or does not say, and the legal form was not sent, the field is left out too.
- **`uen` is only looked up as a UEN, never searched for as a name.** One UEN among other words ("UEN: 197200078R", "197200078R (SIA)") is used. Without one, or with two different ones, the answer is "No Singapore entity found for UEN …", which is not charged.
- **`company-status-check` sends its identifier in `uen`.** The first version of this change searched for "Microsoft" as a name there and could report another company's status. Now only the formats ACRA issues reach the register; any other identifier is refused before a call. Both tools read the formats from `lib/singapore-uen.ts`.
- **Names are compared without separators only** (spaces, dots, commas, hyphens, quotes, brackets). Any other sign counts: "C++" is not "C PTE. LTD.". Accents written in two ways are the same.
- **In `company_name`, a text is a UEN only when all of it is one**, in one of the formats ACRA issues; its label, spaces, dots, hyphens and lower case are fine. "Acme Foods 197200078R" and "197200078RX" are name searches. So are "Starbucks" and "Singapore Airlines", which used to be read as UENs and found nothing; such a search now succeeds and is charged. The free-text field `task` still finds a UEN among other words, but then `company_name` is left out.
- **A UEN lookup accepts only the record with that UEN.** Any other record is "not found".
- Manifest, tool page and guide follow. No bundle definition, price or executor rule changed, and nothing in the database.

## Still open: no registered name for a UEN
When the register finds nothing, is busy, times out, answers for another UEN or has no name on the record, the executor still passes the UEN itself on as the name, so the checks look up a number. That is what `main` does too. The executor pull request (#1324) skips those checks and says why. Two tests here pin today's behaviour and change with it.

## Merge order
Merge only after the adverse-media routing fix (#1322). `adverse-media-check` does not know LIMITED, PRIVATE and LLP as company words, so "JURONG PORT LIMITED" goes to the person endpoint where the typed "Jurong Port Ltd" went to the company endpoint. A test of the endpoint with the real tool can only pass with that fix, so it belongs there.

## Evidence
- Before: `archive/receipts/2026-12-23-test-run-singapore-screening-name-review-1-before.json`, the two test files with the register tool of `main`: 42 pass, 38 fail.
- After: `archive/receipts/2026-12-23-test-run-singapore-screening-name-review-1.json`: 80 pass.
- `archive/receipts/2026-12-23-test-run-singapore-screening-name-review-1-wide.json`: the test files that import the tool or the executor, or scan the source or manifests.
- `singapore-bundle-subject.test.ts` runs the real executor, register tool and sanctions tool over the step lists on sale, with the sources stubbed. Sixteen one-line changes to the new code were each caught, the three from the review among them.
- The receipts without `review-` in their name belong to the first version, those with `review-1` to the second.
- After the second review: `archive/receipts/2026-12-24-test-run-singapore-screening-name-review-2-before.json` (the new tests with the code before that review), `archive/receipts/2026-12-24-test-run-singapore-screening-name-review-2.json`, `archive/receipts/2026-12-24-test-run-singapore-screening-name-review-2-wide.json` and `archive/receipts/2026-12-24-test-run-singapore-screening-name-review-2-mutations.json`.

## After the merge
- The stored output schema and field reliability of `singapore-company-data` still have to be synced from the manifest. The fix does not depend on it.
- No live call was made. A call of the tool with a UEN shows `company_name` once this is deployed.

## For the bundle repairs
- `vat_number`: the input text that says it is derived from the register is untrue for some countries. Check it against `enrich-company-output.ts` as well as the register tools.
- `lei-lookup` should say which name it searched.
- Refusing a poor name match in Singapore, as the other registers do, is the next pull request (`claude/singapore-name-match`).
