Intent: a bundle is charged only when a check answered about what the caller sent. Branch `claude/bundle-answers-about-subject`, after PR 1302, which did this for summaries.

## What was wrong

With every check failing, three bundles on sale were charged in full for one step that needs nothing from the caller: `nl-property-check` (national price index), `gdpr-audit` (the authority of a country) and `sepa-readiness` (a rate to EUR). A fourth, `invoice-process`, converted 1 USD when no invoice could be read, and was charged for that. `sepa-readiness` also quoted USD to EUR when the caller left the currency out for EUR, as its description says to.

## The rule, read from the step definitions

- `apps/api/src/lib/solution-executor.ts` says what each answer rests on (`stepBasis`): the subject, general information (fixed values and settings only), or the other steps' results. Only an answer about the subject counts towards the charge. `aggregateSolutionOutcome` applies it, on both rails.
- Input names are in two lists: `SUBJECT_INPUTS` (something to check) and `SETTING_INPUTS` (how to check). A name on neither counts as something to check. `solution-step-basis.test.ts` fails until a new input of a seeded bundle is sorted. It reads the seeds only: `domain-security-check`, `pre-merge-check`, `api-quality-check`, `repo-health-check` and the three `*-sg` bundles exist only in the database. Their inputs are on the lists today, and `warnUnsortedInputs` logs a name on neither list, once for each bundle and name in a running process.
- A bundle that takes nothing to check is sold for its general information, so its answers count (`takesSubject`). None is seeded today.
- A step is skipped, not run on the tool's own defaults, when every value it takes from the caller or another step is missing, or when a value an earlier step was to supply is and no value left names something to check (`missingInputReason`). A screening that has the caller's name still runs when the register gave no birth date.
- The list of summary tools by name is gone: `$all_results` in the step definition decides.

## A step skipped for part of its input is reported (first review)

On `main`, a step with some of its values ran without the rest: the licence check in `repo-health-check` and `dependency-risk-check` then failed, which made the run `partial`. This branch skips such a step. So that the signal is not lost, it is listed in the run's `errors` with the reason: an API-key run reads as `partial`, and over x402 the list is in the answer. The charge does not change: `aggregateSolutionOutcome` reads the steps, not the errors. The audit trail counts the step as skipped, not failed. A step is not listed when the earlier step it waited for is listed itself. When that earlier step was skipped without being listed, it is.

A step with no value at all was skipped on `main` too, and keeps its reason, its place in the step list and the run's status.

One bundle is an exception to "a step that ran before and is now skipped makes the run `partial`": `sepa-readiness` without `source_currency`. On `main` it quoted the tool's default, USD to EUR. Now `exchange-rate` is skipped, as the description says for EUR, and the run can read `completed`. The skipped step and its reason are in the step list.

A test lists every seeded step that mixes an earlier result with another value: `license-compatibility-check` in `dependency-risk-check` and `currency-convert` in `invoice-process`. A bundle edit that adds one fails it until someone has looked at whether the step can be skipped.

## Every bundle on sale, 23 December

Read from the public `/v1/solutions` and the seed definitions: 94 bundles. The four above, and the KYB Complete and Invoice Verify bundles fixed in PR 1302, could be charged with nothing about the subject answered. No other could.

Still charged, on purpose: `nl-property-check` when only the municipality statistics or property values answered (they are about the caller's city), and `invoice-process` when the invoice was read but not converted.

## Evidence

- `archive/receipts/2026-12-23-test-run-bundle-answers-about-subject-before.json`: the new route tests and the outcome tests on the code of `main`.
- `archive/receipts/2026-12-23-test-run-bundle-answers-about-subject.json`: 22 test files on this branch, the ones above included.
- `archive/receipts/2026-12-23-test-run-bundle-answers-about-subject-mutations.json`: parts of the rule removed one at a time, each caught by a test.
- `archive/receipts/2026-12-23-test-run-bundle-answers-review-1-before.json`, `archive/receipts/2026-12-23-test-run-bundle-answers-review-1.json` and `archive/receipts/2026-12-23-test-run-bundle-answers-review-1-mutations.json`: the same three for the changes after the first review. `archive/receipts/2026-12-23-test-run-bundle-answers-review-1-on-main.json`: the new route tests on the code of `main`, where the KYB one passes unchanged.
- `archive/receipts/2026-12-23-test-run-bundle-answers-review-2-before.json`, `archive/receipts/2026-12-23-test-run-bundle-answers-review-2.json` and `archive/receipts/2026-12-23-test-run-bundle-answers-review-2-mutations.json`: the same three for the changes after the second review. `archive/receipts/2026-12-23-test-run-bundle-answers-review-2-comparison.json`: the executor before and after those changes gave the same steps, errors, charge and tool calls in 61,500 runs with made-up answers, over all live and seeded bundles.

## Next

- `completed` can contain a skipped VAT check. The Austrian, German, Irish, Swiss and UK company tools return no VAT number, so a KYB run there without the caller's own `vat_number` skips `vat-validate` and still reads as `completed`, as on `main`. A test pins this for `kyb-complete-de`. Whether it should read as `partial` is a separate decision, because it changes what callers of the KYB bundles see.
- `repo-health-check` needs its definition repaired, in its own change: all four steps are in one parallel group while three read the first step's result, `github-repo-analyze` returns no `package_json` or `readme`, and it refuses the `owner/name` form that the bundle documents. `pre-merge-check` also maps names that its tools do not read (`content` for `secret-scan`, `code` and `lockfile` for `dependency-audit`, `code` for `license-compatibility-check`), and so do `api-quality-check` (`code` for `test-case-generate`) and `invoice-verify-sg` (`invoice_data` for `invoice-validate`, which reads `invoice`).
- Whether past runs of these bundles were charged for such an answer was not looked at: it needs the production database.
