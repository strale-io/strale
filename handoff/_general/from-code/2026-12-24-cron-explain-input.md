Intent: cron-explain and the other tools whose work depends on the size or shape of the input finish for every input, with an answer or with an unbilled refusal that says what to send.

## What changed

- `cron-explain` (`lib/cron-schedule.ts`): each field is read once into its allowed values, and the search for run times has a fixed end. A field that cannot be read (a value out of range, a reversed range, a step below 1) is an unbilled refusal. It used to be answered and charged as valid with no run times.
- `cron-explain`, run times that were wrong or missing before: when both day fields are set, either one is enough (standard cron); 7 is Sunday; names such as MON-FRI and stepped ranges work; dates more than a year away are found. A schedule that never comes round still answers with an empty list.
- `cron-explain`: any whole step from 1 is accepted. `1/2` as day of the week keeps its meaning: Monday, Wednesday and Friday. The explanation says "or" when both day fields are set.
- Expressions in another cron dialect (six or seven fields, or L, W and #) are explained as before, but six or seven fields get no run times: the first five fields mean something else there. The limitation says so.
- `xml-to-json`: a tag, comment, CDATA section or declaration that is never closed is refused, and so is nesting deeper than 500 levels.
- Size limits, refused above them: `company-name-match` and `name-parse` 1,000 characters per name, `timezone-meeting-find` 100 timezones, `csv-clean` 2,000,000 cells added to fill short rows.
- Time limits (`lib/time-limit.ts`): 1 second for `json-schema-validate`, `llm-output-validate` (reading and repair included), `xml-to-json`, `data-quality-check`, `markdown-to-html` and the search for variables in `env-template-generate`, 3 seconds for `deduplicate`. Above it the call is refused, unbilled.
- `withinOneCall` in the same file adds a limit of 20 million characters on the answer. It covers `csv-to-json`, `json-to-csv`, `flatten-json`, `diff-json`, `schema-infer`, `json-to-typescript`, `json-to-zod`, `json-to-pydantic`, `tool-call-validate`, `sepa-xml-validate`, `http-to-curl` and `license-compatibility-check`.
- `json-schema-validate` and `llm-output-validate` list the first 200 errors (`lib/error-list.ts`). `error_count` still counts all of them, and `errors_note` appears when the list is cut.
- Same answers with less work: `deduplicate` prepares each cell once, `skill-extract`, `llm-output-validate` and `lib/company-name-match.ts` scan the text once, `skill-gap-analyze` looks each skill up once, and `accessibility-audit` collects the labels once. `schema-infer` describes columns of more than about 120,000 numbers, and `csv-clean` no longer fails on more than about 120,000 rows.

## Checked

- Old and new code gave the same output on 3,000 random inputs each for `company-name-match`, `skill-extract` and the shared name normaliser, and on 300 for `deduplicate`.
- Old and new code also agreed on 200,000 random texts for the shared JSON reader in `capabilities/lib/llm-json.ts` (used by 18 tools), 20,000 documents or schema pairs each for `xml-to-json`, `json-schema-validate` and `llm-output-validate`, and 4,000 inputs for each of the 13 tools added last.
- Ordinary files of about 1 MB take the converting tools well under half a second.
- Receipts: `2026-12-24-test-run-cron-explain-input-r2-before.json` (35 of 129 cases fail on the previous code) and `2026-12-24-test-run-cron-explain-input-r2.json`.

## Known gaps

- There is no proof that every tool is covered. The tools above were found by reading and by generated input, which each missed some.
- Work a tool does on a page or answer it fetches was read, not run.
- A `pattern` that is not a valid regular expression is still skipped without a word by the two schema tools.

## Next

- A time limit around every computed tool, set in one place where tools are started, would cover tools added later. It touches the path all calls take, so it needs its own review.
