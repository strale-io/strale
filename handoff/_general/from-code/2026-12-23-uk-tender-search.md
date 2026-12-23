Intent: build one new paid tool, `uk-tender-search` (€0.05), up to a draft PR. Not merged, not onboarded, not live. It was split out of PR #1301 after its second review.

## What it does

It searches the notices open now on Contracts Finder by keyword, reference, CPV code, region, value and deadline. At most one request per call, and nothing kept beyond five minutes in memory.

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
- The description is read and searched, never returned. Emails and phone numbers are taken out before the search, and a search for one is refused.
- **A person's name in a description can still be matched.** Searching for that name returns the notices that mention it (title, buyer, reference, dates), not the text around it. `matched_words` repeats only forms of the caller's own words.
- Contracts Finder also searches emails and phone numbers. When it returns a notice for that reason alone, the answer says only how many such notices there were, never which.
- A person's name in a title, buyer or reference is returned as published. I found no person's name and no contact detail in those fields in the 635 open notices. Emails and phone numbers there would be blanked.
- Replies stay in memory for about five minutes, at most 12 of them, with emails and phone numbers already taken out. Names in descriptions are in them. Nothing is written to disk or the database from this.
- The answer and the caller's keywords are stored as for any other tool, and redacted after 90 days.
- The buying organisation is named. I read "drop buyers' names" as contact people.

## How matching works

- **One rule for every mode.** A notice is a match only when the caller's words are found in its title, description, reference or buyer. Contracts Finder only narrows the list.
- Notices it returned without the words are counted in `left_out.not_confirmed`, and those with only some of the words in `left_out.only_some_words`. The summary names both numbers. Neither makes the call fail.
- Word forms: singular and plural, -ing and -ed, by a small rule in the tool. Nothing else, so cleaner does not find cleaning. An empty answer, or a match on another form, says so.
- `as_typed` is false for a match on -ing or -ed, or on "led" for LED. Those come last.
- "it" is read as information technology and matched only in capitals, outside the reference. Joined parts such as R&D and e-learning must stand side by side. Single letters, C++ and C# are refused.

Two earlier versions trusted the source's own list and guarded against odd replies. The guard made ordinary searches such as "cleaner" fail, and the list let 10 wrong notices into a paid answer for LED. The Porter2 stemmer that came with them joined office with officer and management with manager; it is gone, and so is the dependency.

What the tool does against the source's own lists, run through the tool itself on saved replies:

| Compared | Same notices | Difference |
|---|---|---|
| 94 single words | 85 | Of 2,461 notices the source returned, 2,358 are matches and 103 are counted as not confirmed |
| 48 exact phrases | 48 | None |
| 1,717 pairs of those words, `all_words` | 1,384 | Of 7,063 notices in both words' source lists, 804 are missed. 282 others are added |

Nearly all missed notices come from electric/electrical/electricity, cleaner/cleaning and taxes/taxis. No search in the comparison failed.

## Choices to know about

- Find a Tender is not covered. Its API has no keyword search, only a feed by update date of 500 or more releases a day. The feed's `stages=tender` filter returned 4 of 74 tender releases in the sample read on 2026-12-23, and none under the Procurement Act 2023. Covering it needs a stored copy.
- Every notice type is read on each call, so the answer can say when only another type matches. Values of £1 or less are read as not stated; 17 of 496 open tenders had one. If the source ever has 1,000 or more notices to check, the call is refused unbilled; on 2026-12-23 it had 635 open in all.
- A search for IT, R&D or M&E alone reads every open notice and took 7 to 11 seconds. The limit is 20.
- Neither Contracts Finder nor Find a Tender lets users be charged for following a link to its pages without permission, so answers carry references and no link.
- Contracts Finder answers 403 when asked too often and asks for five minutes without requests. To avoid it, each running instance starts requests three seconds apart, lets one caller make eight new searches a minute, and answers a repeated question from memory for five minutes. After a 403 it holds its calls for five minutes.
- `apps/api/src/capabilities/lib/upstream-cooldown.ts` is the same file as in #1301. Whichever merges second keeps one copy, and every row of the shared registers.

## Not verified

- Onboarding, the database-backed readiness check and production behaviour.
- How often Contracts Finder may be asked. Its limit is not published.
- How many open tenders on Find a Tender are missing from Contracts Finder.

## Evidence

- `archive/receipts/2026-12-23-check-uk-tender-search-tool-comparison.json`: the numbers above, from the tool itself. It supersedes `2026-12-23-check-uk-tender-search-source-comparison.json` and `…-source-comparison-committed-code.json`, which ran only an earlier matching function and showed "cleaner" as equal while the tool failed on it.
- `archive/receipts/2026-12-23-test-run-uk-tender-search-one-rule.json`: the tool's tests, the failure-replay sweep, the source-terms tests, the manifest data-access tests and the two x402 metadata tests, 2,075 passing. It supersedes `2026-12-23-test-run-uk-tender-search.json`.
