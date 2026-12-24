Intent: a bundle run says so when a check did not run because the company register gave no name.

Branch `claude/bundle-missing-name`, on top of PR 1368. No startup block, no price change, no change to what is charged.

## What the run says

Company bundles take the company name, the names of the people who run the company and some VAT numbers from their register step. When the register answers without one of them, and the bundle has no input for it:

- the check is in `steps` as `{ "skipped": true, "reason": … }`, with the register as the reason;
- the same text is in `errors`, on the wallet and on x402;
- the wallet run has the status `partial`. An x402 answer has no status field, there `errors` says it.

| Missing in the register's answer | Text |
|---|---|
| company name | The company register gave no company name, so this check did not run. If you know the registered name, run sanctions-check with it |
| VAT number | The company register gave no VAT number, so this check did not run. If you know the VAT number, run vat-validate with it |
| directors, legal representatives | The register gave no names of the people who run the company, so nobody was screened. Look up who runs the company, and check each person with pep-check |

A text of spaces counts as no value. The rule is `registerGap` in `apps/api/src/lib/register-gap.ts`.

Not changed: a check whose value the buyer could have sent and left out (an optional VAT number, for example) is skipped as before and not listed. A register step that failed or did not run is not called a register without a name.

## What the buyer pays

The rule for partial runs is as it was: the full price as soon as one check answered about the company, and the register's own answer counts. So a KYB bundle whose register gives no name costs the full price although the sanctions check never ran. The wallet and x402 agree: the wallet is debited in full, x402 settles once. `company-bundle-record.pglite.test.ts` checks this for each gated bundle.

**Open, a decision about charging:** should such a run cost nothing? Smallest change: stop at the register step, as the record gate does, when it gives no name and a later sanctions check can take the name from nowhere else. The register's answer is still returned and nothing is charged. It is a few lines in the executor plus tests, without a startup block or a new price. It costs the buyer the checks that need no name. Not built.

## With the other open branches

Merged as a trial in a throwaway clone, tests run on each merge and on all three together:

- **PR 1324** conflicts in three files, the same three as with PR 1368 alone. `au-company-data.ts`: keep `registerIdentifier`, take the comment. `bundle-subject.billing.integration.test.ts`: keep our side (`company_id`). `solution-executor.ts`: one skip branch with both rules. The reason for a missing name is, in order: `NO_PERSON_NAME` (resume), `NO_NAME_FOR_NUMBER` (a number typed as a name), `NO_PEOPLE`, then `registerGap`'s reason, then `NO_NAME`. `NO_NAME` asks the buyer to send the name, which only fits a bundle with an input for it. Without a name gap: the input that was not sent, then `registerGap`, then the general text. `no_name: true` stays on every name gap. Import `NO_PEOPLE` from `register-gap.ts` instead of a second copy.
  In `bundle-name-gap.billing.integration.test.ts` the seed needs `gateCondition: null` (as PR 1324's note says for PR 1343), and the case "a register that takes only a number, and gives no name" expects `registerGap`'s text.
- **PR 1352** and **PR 1340** merge without a conflict. With PR 1352, `missingName` and the `answered` function given to `registerGap` read `earlierSteps` instead of `completedSteps`.
- Until PR 1324 is in, the risk summary words a skipped check as it does today.

## Tests corrected

- `company-bundle-record.pglite.test.ts`: the test called "runs every check" compared prices only. It is now two tests: one with a full record, where every check runs, and one with a record without a name, which compares status, steps, errors and price on both rails.
- `company-bundle-record-after-boot.pglite.test.ts`: "every row is as defined" now compares the text columns, the input schema and the examples too.
- `bundle-subject.billing.integration.test.ts`: the copy of `repo-health-check` is gone, the test reads the catalogue. Its Germany test has a director, so that only the VAT check is skipped.
- `bundle-repairs.integration.test.ts`: the stub of a register gives a name, as a real record does.

## Evidence

`archive/receipts/2026-12-24-test-run-bundle-missing-name-*.json`: `record-before` and `executor-before` are the new tests on the old executor, the others are this branch.
