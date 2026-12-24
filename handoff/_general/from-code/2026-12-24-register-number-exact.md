Intent: make the company register tools take a register number only when it stands alone, and refuse any other digits unbilled.

# Register numbers are read whole

Branch `claude/uk-company-number-exact`, from main. Independent of #1343.

## The rule

- `apps/api/src/lib/register-number.ts` is the shared reader. A number counts when it is the whole value, or stands alone in a sentence. It may carry its own country code or register name, and the grouping its register uses.
- Digits that touch more digits or letters, or stand after another register's name or country code (`DK 24256790`), are not that number. The call is refused before any request, unbilled: `'cro_number' must be an Irish CRO number (5-6 digits), and "556703-7485" is not one.`
- Check digits are tested where the register has them, except in Denmark.
- Text without such digits is read as a company name, as before. A value that is another number is no longer searched as a name.
- `apps/api/src/lib/uk-company-number.ts` holds the UK rules. The prefixes come from the Companies House URI Customer Guide. Six newer ones (CE, CS, OE, FE, PC, RS) were read on the register's own search on 2026-12-24.

## What each tool accepts

Every form also works inside a sentence, unless the table says otherwise. When a number is the whole value, other splits with spaces, dots or hyphens work too, unless a date or another country's number is written that way. The UK is stricter, see below.

| Tool | Accepted | Check |
|---|---|---|
| UK (`uk-company-data`, `uk-companies-house-officers`, UK route of `company-status`) | 6–8 digits; `GB`, `UK`, `CRN`, `No.` in front; prefix plus 6 digits, joined or not (`SC123456`, `SC 123456`, `SC-123456`, `SC no. 123456`); eight digits after any prefix are the number itself (`Example FC 09999999`); as the whole value also spaced 4-4, 2-3-3, 2-6, 3-3, 1-3-3, or in pairs when the first digit is 0 | known prefixes; no check digit exists |
| Ireland | 5–6 digits, `CRO` or `IE` in front; `999 999` as the whole value | none exists |
| Estonia | 8 digits, 4-4, `EE` or `org nr` in front | yes |
| Finland | 7 digits, hyphen, 1 digit; without the hyphen; `FI` or `org nr` in front | yes |
| Poland | 10 digits, 4-3-3, `KRS` or `PL` in front | starts with 000 |
| Latvia | 11 digits, `LV` in front | yes |
| Slovenia | 7 or 10 digits, 7-3, `SI` in front | yes, see below |
| Denmark | 8 digits, 2-2-2-2, 4-4, `DK`, `CVR` or `org nr` in front | exists, not tested, see below |
| France | SIREN (9), SIRET (14), 3-3-3, 3-3-3-5, 9-5, `FR` VAT number, `RCS Paris B 999 999 998` | yes |
| Lithuania | 7–9 digits, 3-3-3 | nine digits only |
| Australia (`australian-company-data`, off sale) | ABN (11), ACN (9), 2-3-3-3, 3-3-3 | yes |
| Canada | 1–9 digits as the whole value, 7–9 in a sentence; 6-1 and 7-1 with a hyphen, as Corporations Canada prints them (`1348064-0`) | none known |
| Switzerland | as before, `CHE` and nine digits; a longer number is not cut | no |

`nº`, `n°` and `nr` in front of a number, joined or not, and a full stop after it are read by all of them. In the UK tool `NR` and `NO` joined to six digits stay prefixes. "1234567 Ontario Inc." is still read as a name by the Canadian tool.

An `EE` VAT number and an `LT` VAT number hold other digits than the register number, so both are refused.

## Dots and hyphens between the digits of a UK number: refused

Companies House writes its numbers without separators. Each grouping with dots or hyphens belongs to other numbers: 4-4 with a hyphen is a Swedish bankgiro, 2-6 with a hyphen a phone number such as 08-123456, 2-3-3 with hyphens a New Zealand tax number, 2-3-3 with dots an Argentine or Spanish identity number. 4-4 and 2-6 with a dot are phone numbers or decimals. Spaces keep working, and dots and hyphens still work between a prefix and its digits (`SC-123456`).

A prefix that is also a legal form or a word (FC, SE, SA, LP, NV, NR) before six digits in a sentence is refused as unclear: "Example FC 123456" can mean `FC123456` or `00123456`. On its own, `FC 123456` works.

Pairs such as `99 99 99 99` are refused unless the first digit is 0: Danish numbers and phone numbers are written that way.

## Long input

Long input is bounded. Both readers take a number out of at most 500 characters. A longer text is never cut and searched: with enough digits together to be a number it is refused, otherwise it is read as a name. Words in front of a number are looked for in the 40 characters before it, with runs of spaces or dots counted as one.

## Company status and the invoice check

- `company-status-check` tests the same check digits as the registry tools for Estonia, Finland, France, Latvia and Poland (000 first), so its refusal names `identifier`.
- `invoice-counterparty-check` reports such a number as a finding ("does not follow the registry's rule for its numbers, so the registry was not asked"), with `found: false`. The rest of the check runs.

## Main against this branch

The number readers of both were run side by side over about 2,100 made-up and public ways of writing a number. Only the counts are here.

| Tool | Cases | Right on both | Right now, not before | Digits of another number, now refused | Still read | Right before, refused now |
|---|---|---|---|---|---|---|
| UK | 207 | 74 | 2 | 68 | 10 | 22 |
| Ireland | 153 | 58 | 0 | 73 | 3 | 2 |
| Estonia | 187 | 80 | 8 | 65 | 1 | 0 |
| Finland | 159 | 50 | 18 | 61 | 3 | 0 |
| Poland | 185 | 80 | 8 | 38 | 2 | 0 |
| Latvia | 183 | 76 | 0 | 25 | 2 | 0 |
| Slovenia | 147 | 50 | 4 | 39 | 3 | 2 |
| Denmark | 185 | 48 | 48 | 54 | 7 | 0 |
| France | 183 | 79 | 11 | 51 | 6 | 2 |
| Lithuania | 137 | 40 | 4 | 61 | 12 | 2 |
| Australia | 163 | 41 | 29 | 33 | 3 | 1 |
| Canada | 201 | 71 | 11 | 11 | 25 | 3 |

Another 78 forms with a prefix or a country code before the digits were read line by line. `SC-123456`, `SC: 123456` and the like in a sentence now give the prefixed number, and a foreign country code is refused unless it is also a word or legal form in capitals (SE, NO, IN, IT, US).

The rest are names on both sides, or digits that main searched as a name and this branch refuses.

**Right numbers that main read and this branch refuses:**

- UK digits with dots or hyphens between them, see above.
- A UK prefix that is also a word before six digits in a sentence, see above.
- `org nr` in front of a UK, Irish, Slovenian, French, Lithuanian, Australian or Canadian number. It is how Nordic numbers are labelled, and those can have the same length. Denmark, Estonia, Finland, Latvia and Poland accept it.
- A number whose check digit is wrong in the register itself: one Slovenian company and one Australian ACN in the samples below. The Slovenian one is still read in its ten-digit form.
- Any number inside a text of more than 500 characters, see "Long input".

"Still read" is mostly the country's own numbers from the foreign list. The rest cannot be told apart by their digits:

- A plain 6–8 digit number in the UK tool, a compact date such as 20261224 included. `uk-company-data` refuses eight digits when `country_code`, `country` or `jurisdiction` names another country. Eight digits spaced 2-3-3 are also how Slovak numbers are written.
- Any 5–6 digits in Ireland, any 7–8 digits in Lithuania, any up to 9 digits in Canada.
- Where a check digit exists, about one in ten random numbers of the right length passes it (ABN: about one in eighty). Any eight digits are read in Denmark.

## Check digits against published numbers

Compared on 2026-12-24. Estonia against the register's open file, the others against GLEIF.

| Register | Numbers that follow the rule |
|---|---|
| Estonia | 382,944 of 382,944 |
| Denmark (not tested by the tool) | 1,197 of 1,197 |
| Finland | 1,200 of 1,200 |
| France | 1,200 of 1,200 |
| Latvia | 1,198 of 1,198 |
| Lithuania, nine digits | 1,197 of 1,197 |
| Slovenia | 1,198 of 1,199 |
| Australia, ABN | 407 of 407 |
| Australia, ACN | 768 of 769 |

**Denmark:** all sampled numbers follow modulus 11, and [Statistics Denmark](https://www.dst.dk/da/Statistik/dokumentation/Times/moduldata-for-arbejdsmarked/cvr-nr) describes the eighth digit that way. No official source was found that says every new number still does. So the check digit is not used to refuse, and the register answers.

One active Slovenian company does not follow the rule, so ten digits that end in 000 pass there without the check. Seven digits need it.

## Tools that were already exact, unchanged

`au-company-data`, `austrian-`, `belgian-`, `bulgarian-`, `croatian-`, `cypriot-`, `cz-`, `dutch-`, `german-`, `greek-`, `hungarian-`, `italian-`, `japanese-`, `luxembourgish-`, `maltese-`, `norwegian-`, `portuguese-`, `romanian-`, `slovak-`, `spanish-` and `us-company-data`, `fr-bodacc-lookup`, `french-insolvency-check`, `charity-lookup-uk`, `us-ein-match`, `company-fundamentals`, `us-carrier-check`, `id-number-validate`. `beneficial-ownership-lookup`, `insolvency-check`, `officer-search` and `uk-filing-events` send the number as typed.

## Left for others

- **Singapore:** #1319 and #1335 both replace its reader with the same strict one (`lib/singapore-uen.ts`). It was run on 120 cases: no foreign number was read as a UEN and all 39 right forms were kept. So this branch does not touch it, and main keeps the old reader until one of them merges.
- **Sweden:** #1343 brings its own reader with check digits.
- **Off sale with the old pattern:** `brazilian-company-data`, `annual-report-extract`, `business-license-check-se`. Fix before any of them goes back on sale.
- `uk-companies-house-officers` takes the first hit of a name search without comparing the name.
- `enhanced-due-diligence` passes `company_number` to the UK tool, but not `country_code`.
- `website-to-company` passes a name in `company_number`. That still works.

## Merging with other pull requests

Each was merged into this branch on trial, and its test files that touch a register tool were run together with 19 of the shared ones, one file at a time. Test files that need a database server were left to CI.

| Pull request | Conflicts | Tests on the merge |
|---|---|---|
| #1291 | none | **121 of 201 fail in `sk-lv-fr-company-status.test.ts`**, the rest pass, see below |
| #1343 | 3: `slovenian-company-data.ts` and `uk-company-data.ts` (keep both import lines), `startup-migration-0146.test.ts` (the list of Polish imports needs both `../lib/register-number.js` and `./lib/register-record.js`, and both checks below it) | pass |
| #1319, #1335 | 1 each: import lines in `company-status/routing.ts`, keep both | pass |
| #1275, #1324, #1326, #1331, #1342 | none | pass |

**#1291:** its made-up numbers, Latvian 40000000001 and French 123456789, have wrong check digits. Whichever of the two lands second gives them valid ones. The change is ready in commit 26df0322 on `claude/register-number-fixtures-1291` (on top of #1291, no pull request). It touches `sk-lv-fr-company-status.test.ts`, `lib/register-findings.test.ts` and `kyb-essentials-fr-step-failure.test.ts`; only the first one fails without it. With it, all 2,367 tests run on the merge pass.

## Changed tests

- `startup-migration-0146`: it lists what the Polish tool may import. `register-number.js` is added, and may itself import only the shared refusal.

No manifest changed: they already name these formats. No live call was made to a paid tool.
