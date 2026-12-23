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

`capabilities/lib/register-identifiers.ts` recognises numbers per register. The German, Austrian and Spanish formats moved there from the register tools, which import them. Digits alone count as a number from five digits; "3M", "1&1", "Forever 21", "4711" and "1234567 Canada Inc." are names. A name that is only digits and has five or more of them is taken for a number, and the check is skipped with the reason.

## The risk summary (`risk-narrative-generate`)

- It gets the skipped and failed steps as they are. When a check had no name, the summary is made by the fixed rules, not the model. It says which checks did not run, adds a flag, and the level is at least medium.
- When a name was screened unconfirmed, the summary says so and the level is at least low.
- A model answer that lists a check without an answer as passed is not used.
- `checks_performed` and `data_sources_consulted` count only checks that were started.
- This also applies where the number has its own field (Norway, for example): a register without a name now gives this summary. Status and price are unchanged there.

## One retry for the Singapore register

Its busy answer (HTTP 429) did not match the documented rule in `lib/retry.ts`, so one busy moment was enough to lose the name. The message now says HTTP 429, and the one retry applies. A timeout is still not retried: `retry.ts` does not retry one for any register tool, and the caller has already waited 15 seconds. The Spanish 429 is a daily quota, so a retry would not help.

## Evidence

- `archive/receipts/2026-12-23-test-run-unconfirmed-screening-name-before.json`: the new route, summary and retry tests on the code of `main`. The tests of `register-identifiers.ts` are left out: the file does not exist there.
- `archive/receipts/2026-12-23-test-run-unconfirmed-screening-name.json`: the same tests and the identifier tests on this branch.
- `archive/receipts/2026-12-23-test-run-unconfirmed-screening-name-wide.json`: every test file that reaches the changed files or scans the source.
- `archive/receipts/2026-12-23-test-run-unconfirmed-screening-name-mutations.json`: parts of the rule removed one at a time, each caught by a test.

No paid or live call was made.

## Next

- Merge after PR 1315. PR 1319 (Singapore) has two tests that pin the typed UEN being screened when the register fails. Whichever of the two merges second must change them to expect the skip.
- Production needs no step beyond the deploy.
