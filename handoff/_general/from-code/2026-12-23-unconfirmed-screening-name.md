Intent: a bundle never screens a register number as if it were a company name, and never presents a check that had no name as clean. Branch `claude/unconfirmed-screening-name`, stacked on `claude/bundle-answers-about-subject` (PR 1315).

## What was wrong

Company bundles take the name for sanctions, PEP, adverse media and LEI checks from the register step. When that step failed, or answered without a name, the executor used the text the caller typed. In eight countries one field takes "company name or number": Germany, Austria, Ireland, Spain, Switzerland, the United States, Canada and Singapore. There, a register number went to the sanctions check as a name. Nothing matches a number, so the answer read as clean.

A register step that succeeded without a name gave no error at all.

Production http logs for 9-23 Dec show no successful purchase of any KYB or invoice bundle on either rail, so no customer was affected in that window.

## The rule (`lib/solution-executor.ts`)

It applies only when the register gave no name, and is read from the step definitions; no bundle is named. A check of a name, a list of people included, is skipped on both rails when there is no name for it. The step says that nothing was screened and what to send. It is in `errors` too when the register answered without a name. When the register step itself failed, `errors` holds that failure, and the skipped checks are only in `steps`.

- **The typed text has a number in it and no clear name:** skipped.
- **No name at all** (a separate number field, a résumé without a name, or a text that stands for no name, such as "N/A", "TBD", "unknown company" or "{{company_name}}"): skipped. `kyc-sweden` and `hr-candidate-screen` therefore report "partial" instead of "completed". The price is unchanged. For a resume the reason asks for the person's name, not for a company's.
- **No names of the people who run the company:** `officer-pep-screen` is skipped. This is for the seven KYB Complete bundles whose register lists people (AT, DE, ES, FR, GR, NO, UK). A list of people that the caller sent goes to the tool as the list it is, marked as unconfirmed; the rule for numbers is about a name in a text.
- **The typed text is a name, or holds one clear name:** it is screened. The answer carries `checked_name` with the name that was used, `confirmed_by_register: false` and a note.
- A blank value from an earlier step counts as no value.

Status and price follow PR 1315: `partial` or `failed`, and free on both rails when no check answered about the subject. No step was removed from a definition.

### Number or name (`capabilities/lib/register-identifiers.ts`)

It fails closed since the fourth review. A real name that is skipped is disclosed; a number that is screened reads as clean.

1. Control characters and others that nobody sees are removed.
2. **What the register's own tool takes as an identifier is never a name for that register,** however short: "1007" in Canada, "2488" in the United States, "123 a" in Austria, "VR 201 Köln" in Germany, "3049" in Ireland. `OWN_FORMATS` holds these. A test walks every register tool that a bundle takes the name from, and holds the tool's own rule against this list. The price: "4711" is a number in the United States and Canada, and "3M" is one in Austria, whose tool accepts "3m" as a register number. "3M Company" is a name everywhere.
3. No known register or tax number and no five digits in a row (separators allowed): the text is the name, as it stands. "1&1", "Studio 54", "Nr. 5 Chanel".
4. **A number that nothing marks as a register number, directly before the name or inside it, stays** (`nameWithNumber`): "11880 Solutions AG", "1234567 Canada Inc.", "Studio 54321 GmbH", "Example Funding Trust 2006-12". Only a register number that stands elsewhere in the text goes: "11880 Solutions AG, HRB 79150 Köln" is screened as "11880 Solutions AG".
5. Otherwise every number is removed. What is left is a name only when one piece of it has a legal form with a real word before it: "Novartis AG CHE-103.867.266" and "SAP SE, USt-ID DE143454214" are screened as "Novartis AG" and "SAP SE". Everything else is skipped: "Unique Entity Number 197200078R", "249885, Ireland", "HRB 6684, AG Hagen", "Domestic Limited Liability Company 1234567", and also "HRB 12345 Max Mustermann" and "Acme Foods 197200078R". Two different names, a letter that could belong to the number ("HRB 12345 B Braun SE") or more than 200 characters are skipped too.
6. **A cut must not leave another company's name.** When the second of two numbers can start the name ("HRB 12345 11880 Solutions AG"), or a legal form follows later in the same name ("Muster Grundstücks GmbH & Co. Objekt 12345 KG"), the text is skipped (`mayStartName`, `formFollows`). The price: "HRB 12345 50667 Köln Muster Bau GmbH" is skipped too.

The lists that remain (label words, words for a type of company, places) can only make a text be skipped.

**Known limits:** a register number without any label directly before a name ("249885 Example Ltd") is now screened with the name. A few real names with a number are still skipped, among them "Register 24 GmbH" and "90210 Beverly Hills". The reason in the answer says what to do then: send the name with its legal form, or check that name with `sanctions-check`. Some short register texts are still screened as names, marked as unconfirmed. A second number with letters or a label before it is still cut: "HRB 12345 A11880 Solutions AG" is screened as "Solutions AG", marked as only a part of the text.

The German register tool still looks for a name typed beside a number, also without a legal form, and accepts a company only when its register number is the one that was typed.

## The risk summary (`risk-narrative-generate`)

One function, `assess`, writes every answer, with or without a model:

- **A check of a name that no register confirmed is not a passed one.** It is not in `passed_checks`, the model's text is not used, and the summary does not open with "passed" or "No risk indicators found". It says that the verification is not complete. The same holds when a check had no name, or when one that should have answered failed. The model's own text stays only when a check other than a name check failed.
- **"Did not run" is the executor's own mark only** (`isSuccessfulStepOutput`, now in `lib/step-output.ts`). `{valid: false, error: "Invalid length"}` is the answer of a check that ran, so it is a finding. Before, a wrong IBAN, BIC or VAT number was treated as a check that never ran.
- **Level and score are the highest** of the model's, the fixed rules' and the floor. The score fits the level, and the level is never below a flag that is shown. The floor: a missing name check or an unconfirmed name is medium / 50, another failed check low / 25.
- **A finding of the model is dropped only when the check it cites did not run.** All others stay, also when the fixed rules write the text. A finding of the fixed rules is added when the model did not rate that check at least as serious.
- **A check with a finding is never listed as passed,** whoever wrote the list.
- **The model's sentences are used only when nothing speaks against them.** The fixed rules write a counting summary instead when a name check gave no answer, an empty one or one about only some of the people, when a dropped finding was medium or more, or when the model missed a finding of medium or more, or rated it two levels lower. The `note` field says so.
- **Our own sentence names the checks without an answer** in every summary. A check that did not run is no finding: it is not counted as an issue.
- **The fixed rules follow the most serious finding.** A sanctions match alone is critical / 90. It was low / 25 when every other check answered; the older test that pinned that is changed.
- `checks_performed` and `data_sources_consulted` count only checks that were started.
- This also applies where the number has its own field (Norway, for example).

## The Australian register

`au-company-data` returned the word "Unknown" as `company_name` when the register gives no name, and a bundle then screened that word. It now returns null, and the manifest says so (`company_name` is common, not guaranteed). The status composer already took a missing name. No other company tool does this.

## One retry for the Singapore register

Its busy answer (HTTP 429) did not match the documented rule in `lib/retry.ts`, so one busy moment was enough to lose the name. The message now says HTTP 429, and the one retry applies. A timeout is still not retried: `retry.ts` does not retry one for any register tool, and the caller has already waited 15 seconds. The Spanish 429 is a daily quota, so a retry would not help.

## Wording that waits for Petter

One change of the summary does not narrow the claim. When the only gap is a check that was skipped because the caller did not send what it needs (no contact person, no domain), the fixed rules said low / 25, "1 of 4 checks flagged issues during entity verification. Manual review is recommended before proceeding." They now say none / 0, "Each of the 3 answered checks passed for entity verification. No risk indicators found in the sources consulted. These checks did not run: pep check." It is true because nothing was found and nothing failed, and the sentence names the check that did not run. All changed wordings are in the tables of PR 1324.

## Evidence

The seventh round, after the review of 2ebf3655 (GO with nits):

- `archive/receipts/2026-12-24-test-run-unconfirmed-screening-name-review-6.json`: the counts of the runs on the code of 2ebf3655 and on this branch, and of every test file that reaches the changed files.
- `archive/receipts/2026-12-24-test-run-unconfirmed-screening-name-review-6-mutations.json`: parts of the code changed one at a time, each caught by a test.

The sixth round, after the review of acf26aa5:

- `archive/receipts/2026-12-24-test-run-unconfirmed-screening-name-review-5.json`: the counts of the runs on the code of acf26aa5 and on this branch, and of every test file that reaches the changed files.
- `archive/receipts/2026-12-24-test-run-unconfirmed-screening-name-review-5-mutations.json`: parts of the code changed one at a time, each caught by a test.

The fifth round, after the review of 70d4742e:

- `archive/receipts/2026-12-24-test-run-unconfirmed-screening-name-review-4.json`: the counts of the runs on the code of 70d4742e and on this branch, and the count of every test file that reaches the changed files or scans the source.
- `archive/receipts/2026-12-24-test-run-unconfirmed-screening-name-review-4-mutations.json`: parts of the code changed one at a time, each caught by a test.

The fourth round, after the review of a49bbd10:

- `archive/receipts/2026-12-24-test-run-unconfirmed-screening-name-review-3.json`: the counts of the runs on the code of a49bbd10 and on this branch, with every test that fails on the old code, and the count of every test file that reaches the changed files or scans the source.
- `archive/receipts/2026-12-24-test-run-unconfirmed-screening-name-review-3-mutations.json`: parts of the code changed one at a time, each caught by a test.

The third round, after the review of 7531b028:

- `archive/receipts/2026-12-24-test-run-unconfirmed-screening-name-review-2-before.json`: the tests of this round on the code of 7531b028.
- `archive/receipts/2026-12-24-test-run-unconfirmed-screening-name-review-2.json`: the same tests on this branch.
- `archive/receipts/2026-12-24-test-run-unconfirmed-screening-name-review-2-wide.json`: every test file that reaches the changed files or scans the source.
- `archive/receipts/2026-12-24-test-run-unconfirmed-screening-name-review-2-mutations.json`: parts of the code changed one at a time, each caught by a test.

The second round, after the independent review of 1cf4797c:

- `archive/receipts/2026-12-24-test-run-unconfirmed-screening-name-review-1-before.json`: the tests of this round on the code of 1cf4797c.
- `archive/receipts/2026-12-24-test-run-unconfirmed-screening-name-review-1.json`: the same tests on this branch.
- `archive/receipts/2026-12-24-test-run-unconfirmed-screening-name-review-1-wide.json`: every test file that reaches the changed files or scans the source.
- `archive/receipts/2026-12-24-test-run-unconfirmed-screening-name-review-1-mutations.json`: parts of the code changed one at a time, each caught by a test.

The first round:

- `archive/receipts/2026-12-23-test-run-unconfirmed-screening-name-before.json`: the new route, summary and retry tests on the code of `main`. The tests of `register-identifiers.ts` are left out: the file does not exist there.
- `archive/receipts/2026-12-23-test-run-unconfirmed-screening-name.json`: the same tests and the identifier tests on this branch.
- `archive/receipts/2026-12-23-test-run-unconfirmed-screening-name-wide.json`: every test file that reaches the changed files or scans the source.
- `archive/receipts/2026-12-23-test-run-unconfirmed-screening-name-mutations.json`: parts of the rule removed one at a time, each caught by a test.

No paid or live call was made.

## Next

- **Merge order: PR 1315, PR 1322, PR 1319 (Singapore), then this one.** On `main` the Singapore tool returns the name as `entity_name`, and the bundles read `company_name`. Until PR 1319 is in, a UEN that the register finds has no name for the checks, and they are skipped.
- **This PR then has to change two test files.** A trial merge with PR 1319 at 417b0977 merges cleanly, and only twelve of its tests in `singapore-bundle-subject.test.ts` fail: the six "screens the typed UEN, not a company name" and the six "a text that is not a UEN as a whole is searched for as a name" ("Acme Foods 197200078R", "197200078RX"). All must expect skipped checks. In `bundle-name-gap.billing.integration.test.ts` the Singapore record (`FOUND.sg`) gets `company_name`, the test "a name in other fields of the register's answer is not found yet, so the number is not screened" goes, and Singapore joins the other countries in "the register's name is screened as before".
- **PR 1322 removes `LEGAL_FORMS`, which `register-identifiers.ts` imports.** That file has to change in the same merge, also where Git reports no conflict in it. The conflict is in `screening-input.ts`: take its version, and in `register-identifiers.ts` build `FORMS` from its `COMPANY_FORMS` and `AMBIGUOUS_FORMS`. All identifier tests pass that way.
- **PR 1343** conflicts in `au-company-data.ts` and `bundle-subject.billing.integration.test.ts`. The tests in `bundle-name-gap.billing.integration.test.ts` then need `gateCondition: null` on the steps in their seed (155 of 161 failed without it at 2ebf3655). With it in, a bundle with that gate stops at a register that is down, so the rule here then mostly serves a register that gives a record without a name.
- **PR 1352** merges without a conflict, but `missingName(inputMap, stepInput, completedSteps)` must become `missingName(inputMap, stepInput, earlierSteps)`. `solution-executor-slow-sibling.test.ts` fails when that is missed.
- **Officer lists are often empty in some registers** (France and Greece, for example). Those KYB Complete runs now report "partial" with a medium level and a summary written by the fixed rules.
- **A repeated request with the same idempotency key** still answers "completed" without `errors` for a partial bundle run. PR 1312 stores and returns both.
- **Follow-up, not in this PR:** the company field of `verify-us-company` and `vendor-risk-assess` never falls back to the typed name.
- **What remains:** when only a VAT or e-mail check did not run, for example, the model's own sentences can still mention it. The sentence from our code follows and names the check.
- **Most KYB runs without contact details** now carry the counting summary, because `pep-check` of the contact person is skipped there. The findings of the model are kept.
- **What the fixed rules still do not read:** the grade and the issues of `domain-reputation`, for example. Where the model answers, it does.
- **As before:** with no model, one malformed contact e-mail address alone gives high / 75.
- Production needs the usual manifest sync for `au-company-data`, and no other step beyond the deploy.
