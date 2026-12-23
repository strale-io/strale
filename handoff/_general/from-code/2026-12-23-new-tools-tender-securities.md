Intent: build two new paid tools, `uk-tender-search` (€0.05) and `security-identifier-lookup` (€0.02), up to a draft PR. Not merged, not onboarded, not live.

## What they do

- `uk-tender-search` searches the notices open now on Contracts Finder by keyword, CPV code, region, value and deadline. One request per call, no stored copy.
- `security-identifier-lookup` returns the FIGI, composite FIGI and share class FIGI for an ISIN, CUSIP, SEDOL, ticker or FIGI, from OpenFIGI without a key.

## Go-live, in order

1. Merge the PR.
2. Dispatch `onboard-capability.yml` for each slug; the founder approves each run in GitHub.
3. The test harness runs them, because `cost_class` is `free_unlimited`. After a green test week the promotion job lists them. There is no listing block.
4. Check the served catalogue and one paid call for each.

One known live input to try for each (both worked at the source on 2026-12-23):

- `uk-tender-search`: `{"keywords": "cyber security", "match": "exact_phrase"}` gave two open notices, one of them reference `RM3764.iii.` (Cyber Security Services 3, closes 2029-02-11).
- `security-identifier-lookup`: `{"id_type": "isin", "identifier": "US4592001014", "exchange_code": "US"}` gives FIGI `BBG000BLNNH6` and share class `BBG001S5S399`.

## Why Find a Tender is not covered

Its API has no keyword search, only a feed by update date of 500 or more releases a day. The feed's `stages=tender` filter is not reliable: in the sample read on 2026-12-23 (releases from 10 December) it returned 4 of 74 tender releases, and none under the Procurement Act 2023. Covering it needs a stored copy of the unfiltered feed. The description, the coverage note in every answer and the first limitation all say it is not covered.

## Choices to know about

- The buyer's organisation name is returned (a council, a school trust). Contact people, phones and emails are not: the description holding them is searched but never returned, and a contact typed into a title is blanked.
- Neither Contracts Finder nor Find a Tender lets users be charged for following a link to its pages without permission, so answers carry references and no link.
- OpenFIGI's grant covers FIGI identifiers only. The answer leaves out names, tickers, exchange codes and types.
- OpenFIGI allows 25 mapping requests a minute without a key. The tool sends at most 4 in 15 seconds, counted in the database. That is about 16 calls a minute; a free key would raise the limit if demand needs it.
- Contracts Finder answers 403 when asked too often and asks for five minutes without requests. The tool holds its calls for that long, per running instance.

## Not verified

- Onboarding, the database-backed readiness check and production behaviour.
- How often Contracts Finder may be asked. Its limit is not published.
- How many open tenders on Find a Tender are missing from Contracts Finder.

## Evidence

- `archive/receipts/2026-12-23-test-run-new-tools-tender-securities.json`: both tool test files and the failure-replay sweep, 1,265 passed.
- `archive/receipts/2026-12-23-test-run-new-tools-tender-securities-vendor-terms.json`: the source-terms tests, 175 passed.
- `archive/receipts/2026-12-23-test-run-new-tools-tender-securities-registers-loaded-machine.json`: 14 register and manifest files, 743 of 744 passed. The one failure was a 10-second timeout in the source-terms file on a loaded machine; the receipt above is its clean rerun.
- `archive/receipts/2026-12-23-test-run-new-tools-tender-securities-replay-fail-before.json`: the sweep before it granted the OpenFIGI slot. Six cases failed because the tool, with no database to count in, refused before any request.
