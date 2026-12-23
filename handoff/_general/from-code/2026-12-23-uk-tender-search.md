Intent: build one new paid tool, `uk-tender-search` (€0.05), up to a draft PR. Not merged, not onboarded, not live. It was split out of PR #1301 after its second review.

## What it does

It searches the notices open now on Contracts Finder by keyword, reference, CPV code, region, value and deadline. One request per call, no stored copy.

## Go-live, in order

1. The founder answers the personal-data question below. **Do not onboard or list the tool before that.**
2. Merge the PR.
3. Dispatch `onboard-capability.yml` for the slug; the founder approves the run in GitHub.
4. The test harness runs it, because `cost_class` is `free_unlimited`. After a green test week the promotion job lists it. There is no listing block.
5. Check the served catalogue and one paid call.

One known live input to try (it worked at the source on 2026-12-23): `{"keywords": "cyber security", "match": "exact_phrase"}` gave two open tenders, one of them reference `RM3764.iii.` (Cyber Security Services 3, closes 2029-02-11).

## For the founder to answer before onboarding: personal data

The manifest proposes `processes_personal_data: true` with name, email and phone. The facts:

- Buyers write contact people into the description. On 2026-12-23, 27 of 635 open notices had an email address there.
- The description is read and searched, never returned. Emails and phone numbers are taken out before the search, and a search for one is refused. A match Contracts Finder made on them alone is dropped.
- A person's name in a description can still be matched. Searching for that name returns the notices that mention it (title, buyer, reference, dates), not the text around it. `matched_words` repeats only forms of the caller's own words.
- A person's name in a title, buyer or reference is returned as published. I found none in the 635 open notices. Emails and phone numbers there are blanked.
- The answer and the caller's keywords are stored as for any other tool, and redacted after 90 days.

## How matching works

- One plain word, `any_word` and phrases: Contracts Finder's own list stands.
- `all_words` with several words: the source returns notices with any of them, so the tool keeps those where every word matches, exactly or by the Porter2 stemmer (`porter2`, MIT, no dependencies, pinned at 2.0.0).
- Each notice says which words matched, in which form and in which field. An empty list means only the source's own rules matched.
- "it" is read as information technology and matched only in capitals, outside the reference. Joined parts such as R&D and e-learning must stand side by side. Single letters are never sent to the source.

What the comparison with the source showed is in the receipt below. The stemmer and the source disagree often: the tool matched 1,211 of 1,908 word pairs exactly as the source's single-word lists do. Asking the source once per word and keeping the notices in every list would remove the stemmer, at one request per word.

## Choices to know about

- Find a Tender is not covered. Its API has no keyword search, only a feed by update date of 500 or more releases a day. The feed's `stages=tender` filter returned 4 of 74 tender releases in the sample read on 2026-12-23, and none under the Procurement Act 2023. Covering it needs a stored copy.
- Every notice type is read on each call, so the answer can say when only another type matches. If the source ever has 1,000 or more notices to check, the call is refused unbilled; on 2026-12-23 it had 635 open in all.
- A search for IT, R&D or M&E alone reads every open notice and took 7 to 10 seconds. The limit is 20.
- Neither Contracts Finder nor Find a Tender lets users be charged for following a link to its pages without permission, so answers carry references and no link.
- Contracts Finder answers 403 when asked too often and asks for five minutes without requests. The tool holds its calls for that long, per running instance.
- `apps/api/src/capabilities/lib/upstream-cooldown.ts` is the same file as in #1301. Whichever merges second keeps one copy, and every row of the shared registers.

## Not verified

- Onboarding, the database-backed readiness check and production behaviour.
- How often Contracts Finder may be asked. Its limit is not published.
- How many open tenders on Find a Tender are missing from Contracts Finder.

## Evidence

- `archive/receipts/2026-12-23-check-uk-tender-search-source-comparison-committed-code.json`: 94 words, 48 phrases and 1,908 word pairs against the source, on all 635 open notices. It supersedes `2026-12-23-check-uk-tender-search-source-comparison.json`, which has the same numbers but was written before the code was committed.
- `archive/receipts/2026-12-23-test-run-uk-tender-search.json`: the tool's tests, the failure-replay sweep, the source-terms tests, the manifest data-access tests and the two x402 metadata tests, 2,020 passing.
