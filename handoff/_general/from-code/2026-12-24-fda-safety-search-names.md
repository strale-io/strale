Intent: make `fda-safety-search` find a firm's recalls however the firm's name is written, so that the tool can be listed. Its launch is approved; it is not on sale yet, and this change does not list it.

It uses the name rules in `apps/api/src/capabilities/lib/openfda-phrase.ts` from #1292, which is on main. #1350 is on main since 2026-12-31. This note replaces what #1292's note says about this tool.

## What was wrong

openFDA matches exact phrases, so a firm's full legal name gave a convincing, charged zero. Live counts on openFDA; the recall is a device recall unless marked. "Before" is from 2026-12-23, "now" from 2026-12-24.

| Typed | Before | Now |
|---|---|---|
| Radiometer A/S | 0 | 51 |
| Fresenius Medical Care AG & Co. KGaA | 0 | 183 |
| B. Braun SE | 0 | 406 |
| Dexcom, Incorporated | 0 | 29 |
| Coloplast A/S | 1 | 29 |
| Karl Storz SE & Co. KG | 4 | 90 |
| Smith and Nephew | 4 | 317 |
| Johnson and Johnson | 3 | 96 |
| Dräger | HTTP 400 | 115 |
| Dr Reddys (drug) | 1 in firm names | 186 |
| Covidien LP, Mansfield, MA | 0 | 573 |
| The Kroger Co., Cincinnati, OH (food) | 0 | 123 |
| Covidien Sarl, Neuhausen, Switzerland | 0 | 573 |
| DiaSorin S.r.l., Saluggia, Italy | 0 | 14 |
| Covidien LP - Mansfield | 0 | 573 |
| Medtronic, Minneapolis, MN | 0 | 1,290 |
| Medtronic, Inc.; Minneapolis, MN | HTTP 400 | 1,290 |
| 3M Company - Health Care Business | 39 | 61 |
| I Can't Believe It's Not Butter! (food) | HTTP 400 | 0 |
| Peanut Corporation of America, `firm_only` (food) | 25, all other firms | 0 |
| Diagnostics Division of Abbott Laboratories | 0 | 0, and the answer suggests "Abbott" |

"Medtronic, Minneapolis, MN" gives fewer than "Medtronic" alone (1,752), which is looked for in product texts and reasons too.

## What it does now

- The words are searched as given in product descriptions, recall reasons and firm names.
- A firm's name is also searched **in firm names only** without its legal form, a leading "The", "Holding" or "Group", an address or the other side of "dba". Several words are searched in product texts too, but only when they stood before Inc., LLC, Ltd, Corp. or GmbH, or before an owner: "DePuy Synthes" is in 70 device reports and never as the firm, while "SARS-CoV-2" (from "SARS-CoV-2 Ag") is in many products of other firms.
- After every cut, what is left must still tell a firm from others. "Hospital Corporation of America", "Peanut Corporation of America", "Medical (Smiths)" and "The Ice Cream Company" are searched as typed. Short forms such as Co., LP, ApS and AG end a name only before a comma, semicolon, bracket or spaced hyphen.
- An address goes when it follows any legal form in the shared list and a comma, semicolon, bracket or spaced hyphen. The tool has no list of its own for this. Without a legal form it goes only when it follows a comma or semicolon and the last part is a US state or a country: "Medtronic, Minneapolis, MN". "Turkey" and two-letter country codes do not count as places, because lists of ingredients end that way. Any other address is searched as typed, and the manifest says so.
- The symbols openFDA answers with HTTP 400 inside a phrase (! # $ ; ? ^ | ~, each tried live) become a space.
- An owner is cut only behind a comma or bracket ("DePuy Synthes, a business unit of Johnson & Johnson"). The owner is not looked up too, or all its recalls would count as answers about the firm.
- "BD (Becton Dickinson)": with a short form outside, the name in brackets is searched too.
- New input `firm_only`: true counts only reports whose firm name has these words, which can include other firms that share them. "DePuy Synthes, Inc." is 70 without it and 0 with it.
- "&" and "and", initials, accents and a possessive s are tried in each spelling. Numbers keep their comma: "10,000" is one word in openFDA's index.
- New output: `searched` (the phrases), `summary`, and `matched_in` on each recall (which of the three fields holds the words). Recalls come newest report first.
- An empty answer says which one of the three domains was searched and that it does not show that there has been no recall. The default domain is still drug, so a device maker searched without `domain` gives 0 with that sentence.
- Only a legal form ("Inc.") is refused, uncharged, as are other scripts and more than 120 characters. A failed, limited or unreadable openFDA reply is a typed source failure, uncharged. A reply without its count is now one of those.
- A query with too many spellings for one request is refused as the caller's, uncharged. Before, it was sent as a URL of up to 31,780 characters and counted as an openFDA failure.
- Replies up to 16 MB are read. The 50 newest Abbott device reports are 8.4 MB because of serial numbers in a field we do not return, so that search always failed at `limit: 50`. Above 16 MB the caller is asked for a lower limit, uncharged. At `limit: 1` it is a source failure, because no lower limit would help.
- A reply with an empty record, a text field that is no text, or a count that does not fit its list is a source failure. "µg" is searched as "mcg".

## Known limits

- A name written as one word does not find it as two: "BioRad Laboratories, Inc." gives 0. "Siemens Healthineers AG" and "GE HealthCare Technologies Inc." also give 0, because these records use other names. The manifest says so.
- "DePuy Synthes, part of Johnson & Johnson" (no "a") and "X Division of Y" without a comma are searched as typed.
- A short name can take in other firms: "Merck KGaA" is searched as "Merck" too. The answer names the phrase and says so.
- `x instanceof Response` is false in the API server, because `@hono/node-server` replaces the global. This tool has no such check. Its known answer passed live on 2026-12-31 in a process with that replacement loaded.
- A tool with the personal-data label gets no sample request in x402 listings unless a reviewed one is listed. This one's is "aspirin" (`apps/api/src/lib/x402-discovery-metadata.ts`).

## Decided

- **Launch, price and personal data.** The founder approved it on 2026-12-30: "Launch the five tools". That covers €0.05 a call and the personal-data label. The categories are `name`, because a firm can be named after a person, and `address`, because the answer gives the firm's city and state.

## Next

1. This merges. #1350, which had to come first, is on main.
2. After the deploy, the boot sync (`apps/api/src/lib/manifest-text-sync.ts`) writes the new schema and limitations to the hidden row. It does not write the personal-data label, and an onboarding run in `backfill` mode is refused while the row says something else than the manifest. So startup block 0209 writes the label to the row, which was onboarded on 2026-09-06 with `false`.
3. An onboarding run in `backfill` mode with discover **off** and fix **on**: it writes the manifest's known answer to the suites. With discover on, the reviewed answer would be replaced by checks that only ask whether a field is there. Read the result afterwards: the stored known answer must be the manifest's, and "fix" must have changed no expected value.
4. The listing step is on the branch `claude/list-us-openfda-tools`.

## Evidence

- `archive/receipts/2026-12-24-test-run-fda-safety-search-addresses.json`: six related files at the head's code, 573 tests, all passing (230 in the tool's own file).
- `archive/receipts/2026-12-24-test-run-fda-safety-search-addresses-before.json`: the tool's own file on the code before this round (5ddc7ce9); 109 of 230 fail. 88 of these are one test per legal form, made from the shared list.
- `archive/receipts/2026-12-24-test-run-fda-safety-search-round-2.json`: the round before, four related files, 279 tests, all passing (110 in the tool's own file).
- `archive/receipts/2026-12-24-test-run-fda-safety-search-round-2-before.json`: the tool's own file on the code before that round (82c69e6e); 42 of 110 fail.
- `archive/receipts/2026-12-24-test-run-fda-safety-search-names-fail-before.json`: the tool's first 55 tests on the code before this pull request; 43 fail.
- Earlier rounds: `2026-12-24-test-run-fda-safety-search-names.json`, `-owner-names.json` and `-several-words.json` in the same folder.
- 103 planted faults, 29 of them in this round. Twelve survived at first, five of them in this round. Eleven are caught now, and one showed a needless check, which is gone.
