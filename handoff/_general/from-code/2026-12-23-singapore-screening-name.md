Intent: the three Singapore bundles screen the registered name. Branch `claude/singapore-screening-name`.

## What was wrong
KYB Essentials, KYB Complete and Invoice Verify for Singapore pass `$steps[0].company_name` to the sanctions, adverse-media and LEI checks. `singapore-company-data` listed `company_name` in its output but only returned `entity_name`, so the bundle executor used the caller's own input. That input may be a UEN, and then the UEN was looked up instead of the name. Reading the code of the other registers found no second bundle where a check gets the wrong subject.

## What changed
- **`singapore-company-data` returns `company_name`**, the same value as `entity_name`, when the record is certain: always for a UEN lookup, and for a name search only when the found name is the one sent, give or take a left-out legal form (Pte Ltd, Ltd, LLP, LP).
- **Otherwise the field is left out**, and the bundles screen the name the caller sent, as before. The name search can pick another company, which must not be screened in its place. The sanctions and adverse-media answers name what was screened in `query`; `lei-lookup` does not say which name it searched.
- **A UEN lookup accepts only the record with that UEN.** Any other record is "not found".
- Manifest, tool page and guide describe the field. No bundle definition, price or executor rule changed, and nothing in the database.

## Evidence
- Before: `archive/receipts/2026-12-23-test-run-singapore-screening-name-before.json`, the two test files with the register tool of `main`: 23 pass, 20 fail.
- After: `archive/receipts/2026-12-23-test-run-singapore-screening-name.json`: 43 pass.
- `archive/receipts/2026-12-23-test-run-singapore-screening-name-wide.json`: 51 files that import the tool or the executor, or scan the source or manifests: 4,016 pass, 4 skipped as on `main`.
- `singapore-bundle-subject.test.ts` runs the real executor, register tool and sanctions tool over the step lists on sale, with the sources stubbed. Six one-line changes to the new code were each caught.
- Two older tests changed. `tool-page-examples.test.ts` asserted that the tool does not return `company_name`; it now asserts the value. In `risk-narrative-generate.registry-status.test.ts` the recorded Singapore answer has its UEN removed, so the test puts back the one it asks for.

## After the merge
- The stored output schema and field reliability of `singapore-company-data` still have to be synced from the manifest. The fix does not depend on it.
- No live call was made. A call of the tool with a UEN shows `company_name` once this is deployed.

## Still open, for the bundle repairs
- `vat_number` is read from the Austrian, German, Irish, Swiss and UK registers (and the Dutch, Italian and Portuguese ones, whose bundles are not on sale), which never return it. The VAT check then uses the caller's number, or does not run. The input text that says it is derived from the register is untrue for these countries.
- `lei-lookup` should say which name it searched.
- Later, on its own: refuse a poor name match in Singapore, as the other registers do. A name with a word of nine letters or more is also still read as a UEN.
