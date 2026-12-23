Intent: a bundle is charged only when a check answered about what the caller sent. Branch `claude/bundle-answers-about-subject`, after PR 1302, which did this for summaries.

## What was wrong

With every check failing, three bundles on sale were charged in full for one step that needs nothing from the caller: `nl-property-check` (national price index), `gdpr-audit` (the authority of a country) and `sepa-readiness` (a rate to EUR). A fourth, `invoice-process`, converted 1 USD when no invoice could be read, and was charged for that. `sepa-readiness` also quoted USD to EUR when the caller left the currency out for EUR, as its description says to.

## The rule, read from the step definitions

- `apps/api/src/lib/solution-executor.ts` says what each answer rests on (`stepBasis`): the subject, general information (fixed values and settings only), or the other steps' results. Only an answer about the subject counts towards the charge. `aggregateSolutionOutcome` applies it, on both rails.
- Input names that are settings rather than something to check are in one list, `SETTING_INPUTS`. A name that is not listed counts as something to check. `solution-step-basis.test.ts` fails until a new input of a seeded bundle is sorted.
- A bundle that takes nothing to check is sold for its general information, so its answers count (`takesSubject`). None is seeded today.
- A step is skipped, not run on the tool's own defaults, when every value it takes from the caller or another step is missing, or when a value an earlier step was to supply is (`missingInputReason`).
- The list of summary tools by name is gone: `$all_results` in the step definition decides.

## Every bundle on sale, 23 December

Read from the public `/v1/solutions` and the seed definitions: 94 bundles. The four above, and the KYB Complete and Invoice Verify bundles fixed in PR 1302, could be charged with nothing about the subject answered. No other could.

Still charged, on purpose: `nl-property-check` when only the municipality statistics or property values answered (they are about the caller's city), and `invoice-process` when the invoice was read but not converted.

## Evidence

- `archive/receipts/2026-12-23-test-run-bundle-answers-about-subject-before.json`: the new route tests and the outcome tests on the code of `main`.
- `archive/receipts/2026-12-23-test-run-bundle-answers-about-subject.json`: 22 test files on this branch, the ones above included.
- `archive/receipts/2026-12-23-test-run-bundle-answers-about-subject-mutations.json`: parts of the rule removed one at a time, each caught by a test.

## Next

- Whether past runs of these bundles were charged for such an answer was not looked at: it needs the production database.
