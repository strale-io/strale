Intent: a company check without a company name stops and costs nothing, and a run says so when another check could not run because the register left out its input.

Branch `claude/bundle-missing-name`, on top of PR 1368. No startup block and no price change. What is charged changes for one case: see "No company name".

## No company name: the run stops and nothing is charged

Founder, 30 December 2026: "Stop and charge nothing".

When the company register answers without a company name, and a later sanctions check can take the name from nowhere else, the run stops at the register step. The register's answer is returned, the other checks are listed as not run, and nothing is charged. On the wallet the reason is in `gated`. On x402 the payment is not settled and the answer is a 502, as for the other stops, with the reason in `error`; it has no `gated`, and its `errors` list is empty. On both, each check that did not run carries the reason in `steps`.

> The company register gave us no company name, and the sanctions check needs one, so the other checks were not run. If you know the name, run sanctions-check with it. You were not charged.

On x402 the last sentence is "No payment was taken.", in `error` and in the steps that did not run (`skippedInPaymentWords` in `x402-gateway-v2.ts`; the stored record of the run keeps the wallet's sentence).

- The rule is `missingNameGate` in `apps/api/src/lib/register-gap.ts`; the executor calls it where it evaluates the record gate. It is read from the bundle's own steps, so there is no list to keep and no startup block. A bundle that only the database holds is covered when its steps have the same shape.
- **74 bundles today**, all company bundles with a record gate. `company-bundle-record.pglite.test.ts` holds the exact lists.
  - 48 take the name from the register only: `vendor-risk-assess`, `verify-us-company`, `kyc-` for Sweden, Norway, Denmark and Finland, and `kyb-essentials-`, `kyb-complete-` and `invoice-verify-` for se, no, dk, fi, uk, fr, nl, be, it, pl, pt, hr, gr and au. They stop when the register gives no name.
  - 26 have a `company_name` field, and without a name from the register the sanctions check runs on what was typed there: the same three kinds for de, at, ie, es, ch, us, ca and sg, `vendor-onboard` and `enhanced-due-diligence`. They stop when the register gives no name **and** the typed text is a register number (or blank). A typed name goes on as before, one with digits in it too ("3M Company", "1234567 Ontario Inc.").
- What counts as a number is the register tool's own rule: each of the ten tools hands the reader it already uses to `readsRegisterNumber` (`apps/api/src/lib/typed-register-number.ts`). A text the tool refuses as another register's number counts as a number too.
- The Austrian and Spanish tools refuse a record without a name themselves, so there the stop is a second lock. The Spanish bundles would stop with the text of the record gate, which reads the name.
- `enhanced-due-diligence` stops only when `company_number` was sent, because without it the register is not asked.
- **Not covered:** `prospect-profile` (no sanctions check).
- A `company_name` that the buyer sends to one of the 48, although it is not a listed input, is used and the run goes on.
- An unspent x402 payment can be used once more, as after every run that was not charged. If the register then gives the name, the run is paid for, once.

## What the run says about other gaps

Company bundles also take the names of the people who run the company and some VAT numbers from their register step. When the register answers without one of them, and the bundle has no input for it:

- the check is in `steps` as `{ "skipped": true, "reason": … }`, with the register as the reason;
- the same text is in `errors`, on the wallet and on x402;
- the wallet run has the status `partial`. An x402 answer has no status field, there `errors` says it.

| Missing in the register's answer | Text |
|---|---|
| VAT number | The company register gave no VAT number, so this check did not run. If you know the VAT number, run vat-validate with it |
| directors, legal representatives | The register gave no names of the people who run the company, so none of them was screened. Look up who runs the company, and check each person with pep-check |
| the same, and the register's answer says itself that the list was unavailable (null with `tier_2_available: false`, which the Spanish tool returns) | The register's list of the people who run the company was temporarily unavailable, so none of them was screened. Look up the company again later with spanish-company-data, and check each person with pep-check |

A text of spaces counts as no value. The rule is `registerGap` in `apps/api/src/lib/register-gap.ts`.

The same holds for an earlier step that is not a register and answers with a blank text, such as a web page without text: the check is listed with "An earlier step returned no value for 'text'" (`blankInputs` in the executor). A null or a missing field from such a step is not listed when the check has no other value, as before: a repository without a README is an ordinary answer, and the tests of `repo-health-check` hold the run to "completed".

Not changed: a check whose value the buyer could have sent and left out (an optional VAT number, for example) is skipped as before and not listed. A register step that failed or did not run is not called a register without a name.

## What the buyer pays

A run without a company name: nothing. Other partial runs as before: the full price as soon as one check answered about the company, and the register's own answer counts. So a run whose register names nobody who runs the company, or gives no VAT number, costs the full price and lists the checks that did not run. The founder's rule is about the company name only.

## With the other open branches

Merged as a trial in a throwaway clone, tests run on each merge and on all three together:

- **PR 1324** conflicts in three files, the same three as with PR 1368 alone. `au-company-data.ts`: keep `registerIdentifier`, take the comment. `bundle-subject.billing.integration.test.ts`: keep our side (`company_id`). `solution-executor.ts`: one skip branch with both rules. The reason for a missing name is, in order: `NO_PERSON_NAME` (resume), `NO_NAME_FOR_NUMBER` (a number typed as a name), then `registerGap`'s reason (it has the texts for people too), then `NO_PEOPLE`, then `NO_NAME`. `NO_NAME` asks the buyer to send the name, which only fits a bundle with an input for it. Without a name gap: the input that was not sent, then `registerGap`, then the general text. `no_name: true` stays on every name gap. Import `NO_PEOPLE` from `register-gap.ts` instead of a second copy: PR 1324 still says "nobody was screened", which is wrong when the buyer's own contact was screened, so its copy and its tests take the new sentence. A resume without a name now stops at the resume step, uncharged (in `main`).
  In `bundle-name-gap.billing.integration.test.ts` the seed needs `gateCondition: null` (as PR 1324's note says for PR 1343), and the case "a register that takes only a number, and gives no name" expects `registerGap`'s text.
- **PR 1352** and **PR 1340** are in `main` and merged here. `blankInputs` and the `answerOf` function given to `registerGap` read `earlierSteps`; `missingNameGate` runs after the group and reads `completedSteps`.
- **PR 1324** moves the German, Austrian and Spanish number readers to `capabilities/lib/register-identifiers.ts`. Keep one `readsRegisterNumber` line per tool and let it point at the moved reader.
- **PR 1324**, the rule for a missing name: `missingNameGate` stays as it is. The cases in PR 1324 where a register that takes only a number gives no name now end at the register step, uncharged.
- Until PR 1324 is in, the risk summary words a skipped check as it does today.

## Known, not fixed here

- `vendor-onboard` and `enhanced-due-diligence` screen what was typed in `company_name`, also when the register gives a name. A number typed there next to a named record is screened as a name and charged. The rule above is about a register without a name.
- A US ticker ("AAPL") typed in `company_name` counts as a name.
- The bundles of countries whose field is a number (Norway, Denmark and others) have no rule for telling a name from a number. A buyer who also sends an unlisted `company_name` holding a number is not stopped.
- The Irish, Canadian, Swiss, UK and Swedish tools also find a number inside a longer text ("Example 123456"). They look such a text up by number, so here it counts as a number: the run stops, uncharged.

## Tests corrected

- `company-bundle-record.pglite.test.ts`: the test called "runs every check" compared prices only. It is now two tests: one with a full record, where every check runs, and one with a record without a name, which compares status, steps, errors and price on both rails.
- `company-bundle-record-after-boot.pglite.test.ts`: "every row is as defined" now compares the text columns, the input schema and the examples too.
- `bundle-subject.billing.integration.test.ts`: the copy of `repo-health-check` is gone, the test reads the catalogue. Its Germany test has a director, so that only the VAT check is skipped.
- `bundle-repairs.integration.test.ts`: the stub of a register gives a name, as a real record does.

## Evidence

`archive/receipts/2026-12-24-test-run-bundle-missing-name-*.json`: `record-before` and `executor-before` are the new tests on the old executor, the others are this branch. `round-1-subject-before` is the blank-text test on the code of 741f2544, the other `round-1` files are this branch after the first review.

For the rule about the company name: `archive/receipts/2026-12-31-test-run-company-name-stop-record-before.json` and `-billing-before.json` are the new tests on the old code (2 of 34 and 10 of 12 fail); the files without `before` are this branch. The billing test runs on a real PostgreSQL: wallet, trial credits, reservation, hourly spend cap, repeats with the same key on both wallet routes, the audit record, and x402 with a repeated payment.

For a number typed as the name: `archive/receipts/2026-12-31-test-run-typed-number-stop-*.json`. The files with `before` are the new tests on the old rule: the record test lists 23 bundles that ran on and charged, 3 of 39 fail in the gap test, 9 of 24 in the billing test. Eight planted faults, one at a time, were all caught.
