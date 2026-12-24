Intent: a bundle never screens a register number as if it were a company name, and never presents a check that had no name as clean. Branch `claude/unconfirmed-screening-name`, stacked on `claude/bundle-answers-about-subject` (PR 1315).

## What was wrong

Company bundles take the name for sanctions, PEP, adverse media and LEI checks from the register step. When that step failed, or answered without a name, the executor used the text the caller typed. In eight countries one field takes "company name or number": Germany, Austria, Ireland, Spain, Switzerland, the United States, Canada and Singapore. There, a register number went to the sanctions check as a name. Nothing matches a number, so the answer read as clean.

A register step that succeeded without a name gave no error at all.

Production http logs for 9-23 Dec show no successful purchase of any KYB or invoice bundle on either rail, so no customer was affected in that window.

## The rule (`lib/solution-executor.ts`)

It applies only when the register gave no name, and is read from the step definitions; no bundle is named. A check of a name, a list of people included, is skipped and listed in `errors` on both rails when there is no name for it. The reason says that nothing was screened and what to send.

- **The typed text has a number in it and no clear name:** skipped.
- **No name at all** (a separate number field, a résumé without a name, or a word that stands for no name, such as "N/A", "TBD" or "k.A."): skipped. `kyc-sweden` and `hr-candidate-screen` therefore report "partial" instead of "completed". The price is unchanged.
- **No names of the people who run the company:** `officer-pep-screen` is skipped. This is for the seven KYB Complete bundles whose register lists people (AT, DE, ES, FR, GR, NO, UK).
- **The typed text is a name, or holds one clear name:** it is screened. The answer carries `checked_name` with the name that was used, `confirmed_by_register: false` and a note.
- A blank value from an earlier step counts as no value.

Status and price follow PR 1315: `partial` or `failed`, and free on both rails when no check answered about the subject. No step was removed from a definition.

### Number or name (`capabilities/lib/register-identifiers.ts`)

It fails closed since the fourth review. A real name that is skipped is disclosed; a number that is screened reads as clean. The same rule holds for every country:

1. Control characters and others that nobody sees are removed.
2. No known register or tax number and no five digits in a row (separators allowed): the text is the name, as it stands. "3M", "1&1", "4711", "Nr. 5 Chanel".
3. Otherwise every number is removed. What is left is a name only when one piece of it has a legal form with a real word before it: "Novartis AG CHE-103.867.266" and "SAP SE, USt-ID DE143454214" are screened as "Novartis AG" and "SAP SE". Everything else is skipped: "Unique Entity Number 197200078R", "249885, Ireland", "HRB 6684, AG Hagen", and also "HRB 12345 Max Mustermann" and "Acme Foods 197200078R". Two different names, a letter that could belong to the number ("HRB 12345 B Braun SE") or more than 200 characters are skipped too.
4. "1234567 Canada Inc.": only a place and a legal form are left, so the number is part of the name.

The lists of court towns are gone. The lists that remain (label words, words such as "company", places) can only make a text be skipped, except for rule 4. Three short forms count only in the field of their own register, because they are ordinary words elsewhere: "VR 201" in Germany, "FN 2000" in Austria, three or four digits alone in Ireland.

**Known limit:** a name that itself holds five digits and a legal form loses them: "11880 Solutions AG" is screened as "Solutions AG". The answer names the text that was used and says that it is only a part.

The German register tool still looks for a name typed beside a number, also without a legal form, and accepts a company only when its register number is the one that was typed.

## The risk summary (`risk-narrative-generate`)

One function, `assess`, writes every answer, with or without a model:

- **"Did not run" is the executor's own mark only** (`isSuccessfulStepOutput`, now in `lib/step-output.ts`). `{valid: false, error: "Invalid length"}` is the answer of a check that ran, so it is a finding. Before, a wrong IBAN, BIC or VAT number was treated as a check that never ran.
- **Level and score are the highest** of the model's, the fixed rules' and the floor. The score fits the level, and the level is never below a flag that is shown. The floor: a missing name check or an unconfirmed name is medium / 50, another failed check low / 25.
- **A finding of the model is dropped only when the check it cites did not run.** All others stay, also when the fixed rules write the text. A finding of the fixed rules is added when the model did not rate that check at least as serious.
- **A check with a finding is never listed as passed,** whoever wrote the list.
- **The model's sentences are used only when nothing speaks against them.** The fixed rules write a counting summary instead when a name check gave no answer, when a dropped finding was medium or more, or when the model missed a finding of medium or more, or rated it two levels lower. The `note` field says so.
- **Our own sentence names the checks without an answer** in every summary. A check that did not run is no finding: it is not counted as an issue.
- **The fixed rules follow the most serious finding.** A sanctions match alone is critical / 90. It was low / 25 when every other check answered; the older test that pinned that is changed.
- `checks_performed` and `data_sources_consulted` count only checks that were started.
- This also applies where the number has its own field (Norway, for example).

## The Australian register

`au-company-data` returned the word "Unknown" as `company_name` when the register gives no name, and a bundle then screened that word. It now returns null, and the manifest says so (`company_name` is common, not guaranteed). The status composer already took a missing name. No other company tool does this.

## One retry for the Singapore register

Its busy answer (HTTP 429) did not match the documented rule in `lib/retry.ts`, so one busy moment was enough to lose the name. The message now says HTTP 429, and the one retry applies. A timeout is still not retried: `retry.ts` does not retry one for any register tool, and the caller has already waited 15 seconds. The Spanish 429 is a daily quota, so a retry would not help.

## Evidence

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
- **This PR then has to change two test files.** A trial merge with PR 1319 at 417b0977 merges cleanly, and only twelve of its tests in `singapore-bundle-subject.test.ts` fail: the six "screens the typed UEN, not a company name" and the six "a text that is not a UEN as a whole is searched for as a name" ("Acme Foods 197200078R", "197200078RX"). All must expect skipped checks. In `bundle-name-gap.billing.integration.test.ts` the Singapore record (`FOUND.sg`) gets `company_name`, and Singapore joins the other countries in "the register's name is screened as before".
- **PR 1322 replaces the list of legal forms that `register-identifiers.ts` imports.** Merging it here gives one conflict, in `screening-input.ts`: take its version, and build `FORMS` from its `COMPANY_FORMS` and `AMBIGUOUS_FORMS`. All identifier tests pass that way.
- **Officer lists are often empty in some registers** (France and Greece, for example). Those KYB Complete runs now report "partial" with a medium level and a summary written by the fixed rules.
- **A repeated request with the same idempotency key** still answers "completed" without `errors` for a partial bundle run. PR 1312 stores and returns both.
- **Follow-up, not in this PR:** the company field of `verify-us-company` and `vendor-risk-assess` never falls back to the typed name.
- **What remains:** when only a VAT or e-mail check did not run, for example, the model's own sentences can still mention it. The sentence from our code follows and names the check.
- **Most KYB runs without contact details** now carry the counting summary, because `pep-check` of the contact person is skipped there. The findings of the model are kept.
- **What the fixed rules still do not read:** the grade and the issues of `domain-reputation`, for example. Where the model answers, it does.
- **As before:** with no model, one malformed contact e-mail address alone gives high / 75.
- Production needs the usual manifest sync for `au-company-data`, and no other step beyond the deploy.
