Intent: let `business-day-check` answer for the largest cities of Queensland and New South Wales, where the state as a whole is refused on many days.

## What changed

- `region` also takes a city or council area, for 2026 and 2027. Queensland: Brisbane, Cairns, Gold Coast, Ipswich, Logan, Moreton Bay, Redland, Townsville. New South Wales: Central Coast NSW, Newcastle, Sydney, Wollongong. An answer names the area and the list.
- A name is matched whole, and only under AU. Tasmania has a council called Central Coast too, so plain "Central Coast" is refused with a fix that names "Central Coast NSW". On 2026-12-23 the twelve names were compared with Wikipedia's lists of councils in Queensland, Victoria, South Australia, Western Australia, Tasmania and the Northern Territory: no other name is a council in another state today (Western Australia had a municipality called Newcastle until it merged into Toodyay). Suburbs and small localities were not compared.
- Everywhere they are listed, the areas are grouped by state.
- The state codes QLD and NSW, and AU without a region, are refused as before. When districts settle the day, the refusal of a state lists them.
- About 1% to 2% of days are refused for a city, against 47% for Queensland and 16% for New South Wales. Still refused: 24 December in Queensland (a public holiday in the evening only) and the August bank holiday in New South Wales.

## How it works

- A city has its own entry in `apps/api/src/lib/verified-calendars.json`, with `state` and its own public holidays under `local`. Where the state's entry has a day unsettled because districts differ, the city's entry decides. All other days come from the state's rows in the holiday table. `districtDay` and `judgeListed` hold the rule.
- `verified-calendars.test.ts` compares each city with its list on every day, fails when a day the state refuses for another reason (an evening, a bank holiday) is not refused in the city too, and pins every entry's days.
- The holiday table has Brisbane's show day for all of Queensland. Only Brisbane answers with it.

## Sources

The two official lists already used for the states, read on 2026-12-23: Queensland's show holidays (qld.gov.au/recreation/travel/holidays/show) and New South Wales's local public holidays (nsw.gov.au/about-nsw/public-holidays/local-public-holidays). The show days of the eight Queensland areas were also matched by script against the text of the first list. The second names no part of the four New South Wales areas. Queensland's list of bank holidays names none of the eight.

## Test runs

`archive/receipts/2026-12-23-test-run-business-day-districts-before.json` has the new tests against the code and list this builds on, `archive/receipts/2026-12-23-test-run-business-day-districts-after.json` against this version. In the first, every calendar comparison fails because the function it calls is new; the district tests fail on the answers.

A second pair covers the change after review (Central Coast NSW, exact names, grouping by state, two refusal calls): `archive/receipts/2026-12-23-test-run-business-day-districts-r2-before.json` has the new tests against ba002b3b, `archive/receipts/2026-12-23-test-run-business-day-districts-r2-after.json` against the new version. Test files: `apps/api/src/lib/actionable-errors-round2.test.ts`, `apps/api/src/capabilities/business-day-check.test.ts`, `apps/api/src/lib/verified-calendars.test.ts`, `apps/api/src/lib/capability-refusal.test.ts`.

## Waiting for the next package release

- `packages/strale-capabilities/capabilities.json`: the `region` description and the limitation texts of `business-day-check` do not name the areas yet. Regenerate it at publish. Nothing was published.

## Left out

Sunshine Coast, Toowoomba and Bundaberg: each council area has two show days, so one answer would be wrong for part of it. Other councils can be added the same way after reading the whole list for the name. The 2028 lists are due during 2027.
