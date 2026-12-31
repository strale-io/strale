Intent: build one new paid tool, `uk-tender-search` (€0.05), up to a draft PR. Not merged, not onboarded, not live. It was split out of PR #1301 after its second review.

## What it does

It searches the notices open now on Contracts Finder by keyword, reference, CPV code, region, value and deadline. It reads the whole open list in one request (635 notices on 2026-12-23), keeps it in memory, shares it between callers, and does all matching itself. A small job reads the list ten seconds after boot and again about every half hour, unless the tool is switched off. Nothing is written to disk.

## Go-live, in order

1. Done: the founder approved the launch on 2026-12-30 ("Launch the five tools"), at €0.05 and with the personal-data label below: `docs/strategy/2026-12-30-launch-five-tools-approval.md`.
2. Merge the PR, after a review of the changes of 2026-12-31.
3. Dispatch `onboard-capability.yml` for the slug (mode onboard, fix off, discover on or off), a minute or more after the deploy, so that the list has been read; the founder approves the run in GitHub.
4. The test harness runs it, because `cost_class` is `free_unlimited`. After a green test week the promotion job lists it. There is no listing block.
5. Check the served catalogue and one paid call.
6. Check the job: `GET /health/jobs` shows `uk-tender-list` with `ok: true`, and `list_read_at` in two answers more than half an hour apart moves, though nobody called in between.

One known live input to try (it worked at the source on 2026-12-23): `{"keywords": "cyber security", "match": "exact_phrase"}` gave two open tenders, one of them reference `RM3764.iii.` (Cyber Security Services 3, closes 2029-02-11).

## Personal data: approved on 2026-12-30

The founder approved `processes_personal_data: true` with name, email and phone, as the manifest has it. The facts:

- Buyers write contact people into the description. On 2026-12-23, of 635 open notices, 27 had an email address there, 35 a phone number, and at least 3 a "contact" followed by a name.
- The description is read and searched, never returned. Emails and phone numbers in the usual ways of writing are taken out before the list is kept, and a search for one is refused. Unusual ones can slip through, such as a number spelled in words or with letters for digits, or a UK number written against a word of up to three letters.
- **A person's name in a description can still be matched.** Searching for that name returns the notices that mention it (title, buyer, reference, dates), not the text around it. `matched_words` repeats only forms of the caller's own words.
- A person's name in a title, buyer or reference is returned as published. I found no person's name and no contact detail in those fields in the 635 open notices. Emails and phone numbers there would be blanked.
- **Changed on 2026-12-24:** the cleaned list, names in descriptions included, is now in the server's memory all the time unless the tool is switched off. Each copy is replaced after about 30 minutes and dropped after 60 at most. Before, it was there for 15 minutes after a call. Still nothing of it is written to disk or the database, and no answer holds a description. While the catalogue has the tool switched off the job reads nothing. Since 2026-12-31 it does read between the deploy and the onboarding, when the tool is not in the catalogue yet.
- The answer and the caller's keywords are stored as for any other tool, and redacted after 90 days.
- The buying organisation is named. I read "drop buyers' names" as contact people.

## Changed on 2026-12-31

- **The first read comes ten seconds after boot, not two minutes.** The server tests ten tools at random 30 seconds after every deploy (`lib/event-triggers.ts`), and the test scheduler starts at 90 seconds. Both could meet an empty list, and a test waits 13 seconds at most, like a customer.
- **The job also reads before the tool is onboarded.** Onboarding runs the tool before it adds the catalogue row, so its first run had to read the list itself and failed when that took over 13 seconds.
- **The known answer is a list of two**, the second with a CPV code alone. Onboarding with "discover" replaces a single known answer by what it sees that day, and would have fixed `truncated` at false; that breaks as soon as more than 25 cleaning tenders are open (18 on this day). It leaves a list alone.
- Onboarded for real into a local database, with live answers and the server's own Response object: ready, hidden, all seven tests of the five kinds passed, with discover on and off. `free_unlimited` tests run every hour, so a week gives far more than the 40 results that listing needs.

After the review of `c76e3075`:

- **An answer cut at 100 no longer says "raise limit for more".** 100 is the most one call returns, so the advice sold the same answer twice. It now says so and tells how to narrow the search. The manifest has it as a limitation.
- **A reply over 4 MiB** is the source's failure (`list_too_large`), unbilled and counted against the tool. It used to name a `url` input that the tool has not got.
- **A blank value or limit** counts as not given, as in the other fields. A blank minimum was read as 0, and a blank limit as 1.

## How it works

- **One list for everyone, kept warm.** `apps/api/src/jobs/uk-tender-list.ts` reads it ten seconds after boot and then about every 30 minutes, unless the catalogue has the tool switched off, never two at a time in each running instance. A call answers from memory while the copy is at most 60 minutes old; `list_read_at` gives the time, and closing times are compared when the answer is given. Callers, health checks and known-answer tests start no read while there is such a copy.
- **When no list is at hand** a call joins or starts the read and waits 13 seconds at most, because the wallet path ends a call at 15. Then it fails unbilled with "Try again in 10 seconds" while the read goes on. That is not counted against the tool. A read that fails is counted once, however many callers joined it.
- **After a failed read** the source is left alone for a minute, and for five after a 403 or 429. The job waits 5, 10, 20, 40, then 60 minutes between its own tries, and `/health/jobs` goes stale after 90 minutes without a good read.
- **Why a timer and not the job coordinator.** The list lives in the process. The coordinator remembers across restarts that a job ran and lets one process run it, so a new process could be without a list for half an hour. The timer with a heartbeat is the pattern `async-jobs` uses.
- **Long numbers.** A run of eight or more digits in a description is blanked, because it can be a phone number. Notice numbers, dates, years, amounts, CPV codes, standards and the reference forms seen at the source stay searchable. A search for any other long number says that descriptions were not searched for it.
- **A list that is short, capped or in another shape is never sold.** That covers more than 1,000 notices (the source's cap), fewer than 300, a count that does not match the number of different notices (a repeated one is kept once), an unknown notice type, a missing field, and a field in which no notice has a readable value.
- **One matching rule for every mode.** A notice is a match only when the caller's words are found in its title, description, reference or buyer. The source's own word rules play no part.
- Word forms: singular and plural, -ing and -ed, by a small rule. Nothing else, so cleaner does not find cleaning. An empty answer, or a match on another form, says so. `as_typed` is false for a match on -ing or -ed, or on "led" for LED.
- `exact_phrase` takes its words literally, also when it is one word: "roof" does not find roofing. Capitals make no difference.
- Signs only separate words, and "&" is "and". So `children's services`, `Enfield & Haringey` and `Newcastle-under-Lyme` work as phrases, with any apostrophe or dash.
- `left_out` counts a notice only when nothing it states rules it out. A value with one end stated ("up to £12m") is counted there when the other end would decide.
- "it" is read as information technology and matched only in capitals, outside the reference. Single letters, C++ and C# are refused.

Three earlier versions sent the caller's words to the source and failed review. In the last one, phrases with `'s` or `&` gave a charged "not found", and turns between requests made batches fail.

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
- Measured on 2026-12-24: two reads took 10.7 and 6.1 seconds here (13 to 20 for the reviewer on 2026-12-23); an answer from memory 2 to 48 milliseconds, and 0.18 seconds for twelve words with `any_word`. One copy takes about 10 MB, for a moment two. Cleaning a new list takes 0.4 to 0.5 seconds of work in steps of 50 to 80 milliseconds. The read and all searches share one limit of 20 milliseconds at a time and wait in line for it: with 50 searches at once the longest stall was 14 to 47 milliseconds in three runs here; the reviewer measured 1.2 seconds before that. The source is free: about 48 requests of 2 MB a day per running instance.
- Neither Contracts Finder nor Find a Tender lets users be charged for following a link to its pages without permission, so answers carry references and no link.
- This branch no longer has `lib/upstream-cooldown.ts`; the list keeps its own pause. #1301 adds that file for its own tool. Both add rows to the shared registers: keep every row.

## Known, left as it is

- `freshness_category` stays `live-fetch`, though an answer can come from a list up to an hour old. The limitation "An answer can be up to an hour old" and `list_read_at` say so.
- With a limit under 100 the answer says "raise limit for more" also when more than 100 match; it then gives at most 100.

## Not verified

- Production behaviour. Onboarding and the readiness check have only run on a local database.
- How often Contracts Finder may be asked. Its limit is not published.
- How many open tenders on Find a Tender are missing from Contracts Finder.

## Evidence

- `archive/receipts/2026-12-23-check-uk-tender-search-full-list-comparison.json`: the numbers above, from the tool itself, and 1,225 phrases with signs taken from the notices, checked against a separate plain reading.
- `archive/receipts/2026-12-23-check-uk-tender-search-filter-combinations.json`: 768 combinations of filters against a separate calculation.
- `archive/receipts/2026-12-23-test-run-uk-tender-search-full-list.json`: the tool's tests, the failure-replay sweep, the source-terms tests, the manifest data-access tests and the two x402 metadata tests.
- `archive/receipts/2026-12-24-check-uk-tender-search-warm-list.json`: the comparisons and filter combinations run again on the version with the job, the search for numbers in descriptions, and the times above.
- `archive/receipts/2026-12-24-test-run-uk-tender-search-warm-list.json`: the tests of the tool and the job, the health list, and the sweeps named above.
- `archive/receipts/2026-12-24-check-uk-tender-search-literal-phrase-and-shared-pause.json` and `archive/receipts/2026-12-24-test-run-uk-tender-search-literal-phrase-and-shared-pause.json`: the same checks and tests on the version after the fourth review, with one-word phrases and many searches at once.
- `archive/receipts/2026-12-31-check-uk-tender-search-onboarding-and-first-read.json`: the live answers, the two onboarding runs and the time of the first read, on 2026-12-31.
- The eight receipts of 2026-12-23 for this tool describe earlier versions.
