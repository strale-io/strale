Intent: build one new paid tool, `uk-tender-search` (€0.05), up to a draft PR. Not merged, not onboarded, not live. It was split out of PR #1301 after its second review.

## What it does

It searches the notices open now on Contracts Finder by keyword, reference, CPV code, region, value and deadline. It reads the whole open list in one request (635 notices on 2026-12-23), shares it between callers for minutes, and does all matching itself. Nothing is written to disk.

## Go-live, in order

1. The founder answers the personal-data question below. **Do not onboard or list the tool before that.**
2. Merge the PR.
3. Dispatch `onboard-capability.yml` for the slug; the founder approves the run in GitHub.
4. The test harness runs it, because `cost_class` is `free_unlimited`. After a green test week the promotion job lists it. There is no listing block.
5. Check the served catalogue and one paid call.

One known live input to try (it worked at the source on 2026-12-23): `{"keywords": "cyber security", "match": "exact_phrase"}` gave two open tenders, one of them reference `RM3764.iii.` (Cyber Security Services 3, closes 2029-02-11).

## For the founder to answer before onboarding: personal data

The manifest proposes `processes_personal_data: true` with name, email and phone. The facts:

- Buyers write contact people into the description. On 2026-12-23, of 635 open notices, 27 had an email address there, 35 a phone number, and at least 3 a "contact" followed by a name.
- The description is read and searched, never returned. Emails and phone numbers are taken out before the list is kept, and a search for one is refused.
- **A person's name in a description can still be matched.** Searching for that name returns the notices that mention it (title, buyer, reference, dates), not the text around it. `matched_words` repeats only forms of the caller's own words.
- A person's name in a title, buyer or reference is returned as published. I found no person's name and no contact detail in those fields in the 635 open notices. Emails and phone numbers there would be blanked.
- The whole open list stays in the server's memory, names in descriptions included, for 15 minutes at most. A timer drops it even when nobody asks. Nothing is written to disk or the database from it.
- The answer and the caller's keywords are stored as for any other tool, and redacted after 90 days.
- The buying organisation is named. I read "drop buyers' names" as contact people.

## How it works

- **One list for everyone.** Read in one request, never two at a time in each running instance. After five minutes it is read again behind the answer. After fifteen it is not used any more, and a call that cannot get a new list fails unbilled. `list_read_at` gives the time.
- **When no list is at hand** the call waits for it, 13 seconds at most, because the wallet path ends a call at 15. After that it fails unbilled with "Retry in 10 seconds" while the read goes on.
- **A list that is short, capped or in another shape is never sold.** That covers more than 1,000 notices (the source's cap), fewer than 300, a count that does not add up, an unknown notice type, a missing field, and a field in which no notice has a readable value.
- **One matching rule for every mode.** A notice is a match only when the caller's words are found in its title, description, reference or buyer. The source's own word rules play no part.
- Word forms: singular and plural, -ing and -ed, by a small rule. Nothing else, so cleaner does not find cleaning. An empty answer, or a match on another form, says so. `as_typed` is false for a match on -ing or -ed, or on "led" for LED.
- Signs only separate words, and "&" is "and". So `children's services`, `Enfield & Haringey` and `Newcastle-under-Lyme` work as phrases, with any apostrophe or dash.
- `left_out` counts a notice only when nothing it states rules it out. A value with one end stated ("up to £12m") is counted there when the other end would decide.
- "it" is read as information technology and matched only in capitals, outside the reference. Single letters, C++ and C# are refused.

Three earlier versions sent the caller's words to the source. Each failed review on the source's own rules: phrases with `'s` or `&` gave a charged "not found", and its rate limit made batches fail.

The tool against the source's own lists, on saved replies:

| Compared | Same notices | Difference |
|---|---|---|
| 94 single words | 80 | 103 of the source's 2,461 notices are missed, 46 others added |
| 48 exact phrases | 45 | None missed, 4 added ("health & safety" for "health and safety") |
| 4 CPV codes | 4 | None |
| 1,717 pairs of those words, `all_words` | 1,383 | 804 of the source's 7,063 notices are missed, 291 others added |

Nearly all missed notices come from electric/electrical/electricity, cleaner/cleaning and taxes/taxis, which the source joins on purpose and the tool does not.

## Choices to know about

- Find a Tender is not covered. Its API has no keyword search, only a feed by update date of 500 or more releases a day. The feed's `stages=tender` filter returned 4 of 74 tender releases in the sample read on 2026-12-23, and none under the Procurement Act 2023. Covering it needs a stored copy.
- Values of £1 or less are read as not stated; 17 of 496 open tenders had one.
- If the source ever has more than 1,000 open notices, every call fails unbilled until the list is read in parts (by notice type is the easy split: 496 tenders, 139 others). The failure code is `list_capped`.
- A read took 5 to 11 seconds. A tool with few callers mostly pays that on each call, so its measured latency may come near the 10-second limit above which calls run in the background. Look at it after the first test week.
- Neither Contracts Finder nor Find a Tender lets users be charged for following a link to its pages without permission, so answers carry references and no link.
- Contracts Finder answers 403 when asked too often and asks for five minutes without requests. The tool then holds its reads for that long.
- `apps/api/src/capabilities/lib/upstream-cooldown.ts` is the same file as in #1301. Whichever merges second keeps one copy, and every row of the shared registers.

## Not verified

- Onboarding, the database-backed readiness check and production behaviour.
- How often Contracts Finder may be asked. Its limit is not published.
- How many open tenders on Find a Tender are missing from Contracts Finder.

## Evidence

- `archive/receipts/2026-12-23-check-uk-tender-search-full-list-comparison.json`: the numbers above, from the tool itself, and 1,229 phrases with signs taken from the notices, checked against a separate plain reading.
- `archive/receipts/2026-12-23-check-uk-tender-search-filter-combinations.json`: 768 combinations of filters against a separate calculation.
- `archive/receipts/2026-12-23-test-run-uk-tender-search-full-list.json`: the tool's tests, the failure-replay sweep, the source-terms tests, the manifest data-access tests and the two x402 metadata tests.
- The five earlier receipts of the same day for this tool describe earlier designs.
