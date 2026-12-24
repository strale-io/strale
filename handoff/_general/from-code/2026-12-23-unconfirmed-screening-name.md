Intent: a bundle never screens a register number as if it were a company name, and never presents a check that had no name as clean. Branch `claude/unconfirmed-screening-name`, stacked on `claude/bundle-answers-about-subject` (PR 1315).

## What was wrong

Company bundles take the name for sanctions, PEP, adverse media and LEI checks from the register step. When that step failed, or answered without a name, the executor used the text the caller typed. In eight countries one field takes "company name or number": Germany, Austria, Ireland, Spain, Switzerland, the United States, Canada and Singapore. There, a register number went to the sanctions check as a name. Nothing matches a number, so the answer read as clean.

A register step that succeeded without a name gave no error at all.

Production http logs for 9-23 Dec show no successful purchase of any KYB or invoice bundle on either rail, so no customer was affected in that window.

## The rule (`lib/solution-executor.ts`)

It is read from the step definitions; no bundle is named.

- **The typed text is a register or tax number:** the step is skipped with "No name was found for the number that was sent, so nothing was screened or looked up".
- **No name at all** (a separate number field, or a résumé without a name): the step is skipped, as before, with a reason that says nothing was screened.
- **The typed text is a name, or could be one:** it is screened. The answer carries `checked_name` with the text, `confirmed_by_register: false` and a note.
- A blank value from an earlier step counts as no value.

Status and price follow PR 1315: `partial` or `failed`, and free on both rails when no check answered about the subject. No step was removed from a definition.

`capabilities/lib/register-identifiers.ts` recognises numbers. The German, Austrian and Spanish formats moved there from the register tools, which import them. In doubt a text is a name: a false "number" leaves a company unscreened, a false "name" adds a search that is marked as unconfirmed.

- **Every register's formats are tried for every register**, so a Scottish or Austrian number in the German field is a number too. Two forms count only for their own country, because they are ordinary words elsewhere: "VR 12345" and "PR 12345" in Germany, "FN 93363" without its letter in Austria.
- **Digits alone** count from five digits, from seven when they are in groups, and from ten with slashes. "3M", "1&1", "Forever 21", "4711", "24/7/365" and "1234567 Canada Inc." are names. A name that is only digits and has five or more of them is taken for a number, and the check is skipped with the reason.
- **Text beside a German number** is a court only when it is written as one: "Amtsgericht X", or one of the listed register court towns, with or without "AG". Towns that are surnames too, such as Hagen, are not in the list.
- **Any other text beside it is a name.** "HRB 6684 Siemens AG" is screened as "Siemens AG", and `checked_name` says so. Where it is not clear where the name begins ("HRB 12345 B Braun SE"), the text is screened as it was sent.
- The German register tool looks for that name too, and accepts a company only when its register number is the one that was typed.

## The risk summary (`risk-narrative-generate`)

- **A check that did not run is no finding about the company.** It changes neither level nor score, and is not counted in "N of the M answered checks flagged issues". Before, the fixed rules counted each skipped check as an issue, so a clean run could come back as critical.
- **Our own code names the checks without an answer,** in the summary, whatever the model wrote: those that had no name, those that failed or were withheld, and those that did not run.
- **When a sanctions, PEP or adverse media check failed, was withheld or had no name,** the fixed rules write the summary, not the model, and the level is at least medium. When another check failed, it is at least low.
- When a name was screened unconfirmed, the summary says so and the level is at least low.
- **`passed_checks` from the model:** an entry that names a check without an answer is left out, by its exact key or that key in words. When some check gave no answer, an entry that names no check at all is left out too. The rest of the answer is kept.
- **The fixed rules follow the most serious finding.** A sanctions match alone is critical / 90. It was low / 25 when every other check answered, and came out higher only because checks that never ran were counted. The older test that pinned low / 25 is changed.
- `checks_performed` and `data_sources_consulted` count only checks that were started.
- This also applies where the number has its own field (Norway, for example): a register without a name now gives this summary. Status and price are unchanged there.

## One retry for the Singapore register

Its busy answer (HTTP 429) did not match the documented rule in `lib/retry.ts`, so one busy moment was enough to lose the name. The message now says HTTP 429, and the one retry applies. A timeout is still not retried: `retry.ts` does not retry one for any register tool, and the caller has already waited 15 seconds. The Spanish 429 is a daily quota, so a retry would not help.

## Evidence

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

- **Merge order: PR 1315, then PR 1319 (Singapore), then this one.** On `main` the Singapore tool returns the name as `entity_name`, and the bundles read `company_name`. Until PR 1319 is in, a UEN that the register finds has no name for the checks, and they are skipped.
- **This PR then has to change two test files.** A trial merge with PR 1319 at 417b0977 merges cleanly, and only its six "screens the typed UEN, not a company name" tests in `singapore-bundle-subject.test.ts` fail: they must expect a skipped check. In `bundle-name-gap.billing.integration.test.ts` the Singapore record (`FOUND.sg`) gets `company_name`, and Singapore joins the other countries in "the register's name is screened as before".
- **Follow-up, not in this PR:** countries whose register takes only a number (`kyc-sweden`) report "completed" without errors when the register gave no name and the sanctions check was skipped. The eight name-or-number countries report "partial".
- **Follow-up, not in this PR:** the company field of `verify-us-company` and `vendor-risk-assess` never falls back to the typed name.
- **What remains:** the model's own sentences can still mention a check that did not run, when that check is not about a name. The sentence from our code follows it and names the check.
- Production needs no step beyond the deploy.
