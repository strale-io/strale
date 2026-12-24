Intent: cron-explain and the other tools whose work depends on the size or shape of the input finish for every input, with an answer or with an unbilled refusal that says what to send.

## What changed

- `cron-explain` (`lib/cron-schedule.ts`): each field is read once into its allowed values, and the search for run times has a fixed end. A field that cannot be read (a value out of range, a reversed range, a step below 1) is an unbilled refusal. It used to be answered and charged as valid with no run times.
- `cron-explain`, run times that were wrong or missing before: when both day fields are set, either one is enough (standard cron); 7 is Sunday; names such as MON-FRI and stepped ranges work; dates more than a year away are found. A schedule that never comes round still answers with an empty list.
- Expressions in another cron dialect (six or seven fields, or L, W and #) are explained as before. The first five fields are still read as if they were the standard five; the limitation says so.
- `xml-to-json`: a tag, comment, CDATA section or declaration that is never closed is refused.
- Size limits, refused above them: `company-name-match` and `name-parse` 1,000 characters per name, `timezone-meeting-find` 100 timezones, `csv-clean` 2,000,000 cells added to fill short rows.
- Time limits (`lib/time-limit.ts`): 1 second for `json-schema-validate`, `llm-output-validate`, `data-quality-check` and `markdown-to-html`, 3 seconds for `deduplicate`. Above it the call is refused, unbilled.
- Same answers with less work: `deduplicate` prepares each cell once, `skill-extract`, `llm-output-validate` and `lib/company-name-match.ts` scan the text once. `csv-clean` no longer fails on more than about 120,000 rows.

## Checked

- Old and new code gave the same output on 3,000 random inputs each for `company-name-match`, `skill-extract` and the shared name normaliser, and on 300 for `deduplicate`.
- 361 tools were run with 45 generated shapes of long text, without network. Only the tools above needed a change. That run covers top-level text and list inputs, not nested ones, and not the work a tool does on an answer it fetches.

## Next

- A time limit around every computed tool, set in one place where tools are started, would cover tools added later. It touches the path all calls take, so it needs its own review.
