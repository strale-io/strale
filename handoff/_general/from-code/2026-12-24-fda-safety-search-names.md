Intent: make `fda-safety-search` find a firm's recalls however the firm's name is written, so that the tool can be listed. It is not on sale, and this change does not list it.

Stacked on #1292, whose name rules (`apps/api/src/capabilities/lib/openfda-phrase.ts`) it uses. This note replaces what #1292's note says about this tool.

## What was wrong

openFDA matches exact phrases, so a firm's full legal name gave a convincing, charged zero. Live counts on openFDA; the recall is a device recall unless marked. "Before" is from 2026-12-23, "now" from 2026-12-24.

| Typed | Before | Now |
|---|---|---|
| Radiometer A/S | 0 | 51 |
| Fresenius Medical Care AG & Co. KGaA | 0 | 183 |
| B. Braun SE | 0 | 437 |
| Dexcom, Incorporated | 0 | 29 |
| Coloplast A/S | 1 | 29 |
| Karl Storz SE & Co. KG | 4 | 90 |
| Smith and Nephew | 4 | 317 |
| Johnson and Johnson | 3 | 96 |
| Dräger | HTTP 400 | 115 |
| Dr Reddys (drug) | 1 in firm names | 186 |

## What it does now

- The words are searched as given in product descriptions, recall reasons and firm names. The firm's name without its legal form, a leading "The" or "Koninklijke", "Holding" or "Group", an address or the other side of "dba" is searched too. If one word is left, it is searched **in firm names only**: "Apple" is in 451 food product descriptions, which are not recalls by Apple Inc. A name of several words is searched in all three fields, because "DePuy Synthes" is in 70 device reports and never as the firm.
- A firm typed with its owner ("DePuy Synthes, a division of Johnson & Johnson") or with something in brackets is looked up by its own name. The owner is not looked up too, or all its recalls would count as answers about the firm. Names inside the FDA's own firm field need nothing: openFDA searches the whole field, "dba" and owners included.
- "&" and "and", initials, accents and a possessive s are tried in each spelling. Numbers keep their comma: "10,000" is one word in openFDA's index.
- New output: `searched` (the phrases), `summary`, and `matched_in` on each recall (which of the three fields holds the words). Recalls come newest report first.
- An empty answer says which one of the three domains was searched and that it does not show that there has been no recall. The default domain is still drug, so a device maker searched without `domain` gives 0 with that sentence.
- Only a legal form ("Inc.") is refused, uncharged, as are other scripts and more than 120 characters. A failed, limited or unreadable openFDA reply is a typed source failure, uncharged. A reply without its count is now one of those.

## Known limits

- A name written as one word does not find it as two: "BioRad Laboratories, Inc." gives 0. "Siemens Healthineers AG" and "GE HealthCare Technologies Inc." also give 0, because these records use other names. The manifest says so.
- A short name can take in other firms: "Merck KGaA" is searched as "Merck" too. The answer names the phrase and says so.
- The manifest has `processes_personal_data: false`. The answer includes the recalling firm's name, city and state, and a firm can be named after a person; `us-medical-device-check` was classed as handling names for that reason. This was not changed here and needs an answer before listing.

## Next

1. #1292 merges first. Then point this pull request at `main` and have it reviewed.
2. After the deploy, the boot sync (`apps/api/src/lib/manifest-text-sync.ts`) writes the new schema and limitations to the hidden row. No migration, environment variable or job is added.
3. Listing is separate: a backfill and a listing block, as in `docs/research/2026-12-23-unsold-tools.md`.

## Evidence

- `archive/receipts/2026-12-24-test-run-fda-safety-search-names.json`: nine related test files, 646 tests, all passing.
- `archive/receipts/2026-12-24-test-run-fda-safety-search-owner-names.json`: the tool's own file after the owner and bracket names were added, 61 tests, all passing.
- `archive/receipts/2026-12-24-test-run-fda-safety-search-several-words.json`: the same file at the head, 64 tests, all passing.
- `archive/receipts/2026-12-24-test-run-fda-safety-search-names-fail-before.json`: the tool's first 55 tests on the old code; 43 fail.
- 37 planted faults: 35 were caught at first, and the two that were not have a test now.
