Intent: make `date-parse` answer what the text says, name the readings when there are several, and refuse, unbilled, when it holds no date or no year.

- The tool no longer falls back on JavaScript's own date reader, which fills gaps by guessing (year 2001, the current year, the UTC day). All reading is done by patterns in `apps/api/src/capabilities/date-parse.ts`.
- New output field `note` (text or null): what had to be assumed, such as the century, a missing day, Unix time or the order of day and month. All fields are declared in the manifest.
- Which reading comes first is unchanged: day first for a bare date, month first when a time or other text stands with it. Now every such answer is marked and lists all readings. `preferred_format` decides.
- An impossible day keeps the answer from PR 1356: `parsed: false` and an `error`, billed as before.
- `resolveCountryAlpha2` in `lib/iso-3166.ts` looks up its aliases with `Object.hasOwn`. The other lookups in that file are Maps or list searches.

Merging with PRs 1342 and 1356: both change `date-parse.ts` and `manifests/date-parse.yaml`. Keep this branch's version of both files. The test rows that must follow are listed in the pull request.

Not covered: month names in Finnish, Czech, Croatian, Estonian and Lithuanian are refused, unbilled.
