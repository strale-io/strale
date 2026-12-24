Intent: make `date-parse` answer what the text says, name the readings when there are several, and refuse, unbilled, when it holds no date or no year.

- The tool no longer falls back on JavaScript's own date reader, which fills gaps by guessing (year 2001, the current year, the UTC day). All reading is done by patterns in `apps/api/src/capabilities/date-parse.ts`.
- New output field `note` (text or null): what had to be assumed, such as the century, a missing day, Unix time or the order of day and month. All fields are declared in the manifest.
- Which reading comes first is unchanged: day first for a bare date, month first when a time or other text stands with it. Now every such answer is marked and lists all readings. `preferred_format` decides.
- Quotes and punctuation around a bare date do not count as other text.
- A number beside the date that can be a day is never dropped: with a sign or a word such as "to" or "or" between them the text is refused as several days; otherwise the full date is given, marked, and the other day listed. A month and a year with a loose day-like number are refused, not read as the first of the month.
- The same holds for a first day written in digits ("03.03. bis 25.03.2025", "03/03 to 25/03/2025") and for "t.o.m.", "->" and "den 24 - den 31".
- Two digits behind the day are a year only when nothing belongs to them: not in "10th - 12th", "10h", "18.30" or "50% off".
- Quarters, half-years and weeks ("Q3/2025", "KW 10/2025") are not read as months; they are refused.
- Long input is bounded: a text of 9,900 characters takes milliseconds.
- An unknown `preferred_format` and a date before year 1 are refused.
- An impossible day keeps the answer from PR 1356: `parsed: false` and an `error`, billed as before.
- `resolveCountryAlpha2` in `lib/iso-3166.ts` looks up its aliases with `Object.hasOwn`. The other lookups in that file are Maps or list searches.

Merging with PRs 1342 and 1356: both change `date-parse.ts` and `manifests/date-parse.yaml`. Keep this branch's version of both files. The test rows that must follow are listed in the pull request.

"2026-001" is refused on purpose: it is a day number in ISO 8601 and also the usual shape of an invoice number.

Not covered: a list of days in digits with a comma ("03/03, 25/03/2025") or with "through" gives the last day, unmarked. Month names in Finnish, Czech, Croatian, Estonian and Lithuanian are refused, unbilled, except "listopada", which is read as Polish (November) with the Croatian October listed. Days written in words are refused. Years of other calendars are not recognised.
