Intent: make the company register tools take a register number only when it stands alone, and refuse any other digits unbilled.

# Register numbers are read whole

Branch `claude/uk-company-number-exact`, from main. Independent of #1343.

## The rule

- `apps/api/src/lib/register-number.ts` is the shared reader. A number counts when it is the whole value, or stands alone in a sentence. It may carry its own country code or register name, and the grouping its register uses.
- Digits that touch more digits or letters, or stand after another register's name or country code (`DK 24256790`), are not that number. The call is refused before any request, unbilled: `'cro_number' must be an Irish CRO number (5-6 digits), and "556703-7485" is not one.`
- Check digits are tested where the register has them; Denmark is described below.
- Text without such digits is read as a company name, as before. A value that is another number is no longer searched as a name.
- `apps/api/src/lib/uk-company-number.ts` holds the UK rules. The prefixes come from the Companies House URI Customer Guide. Six newer ones (CE, CS, OE, FE, PC, RS) were read on the register's own search on 2026-12-24.

## Which number in a text

**One rule in both readers decides which number in a text is meant:**

1. The number right after the register's own name wins over every other number in the text, whichever stands first.
2. Without that name, two different numbers that could each be the register number are refused, not charged, and the refusal asks for the number alone. The same number twice is fine, and so are a SIREN with its SIRET and an ACN with its ABN.
3. When the digits after the register's own name do not fit, no other number takes their place.

| Register | Its own name for the number |
|---|---|
| All | company, business, registration, registered or registry number, no., nr, code or ID; "company registration" |
| UK | also `CRN`, `Companies House`, "registered in England and Wales" |
| Denmark / Ireland / Poland | also `CVR` / `CRO` / `KRS` |
| Estonia / Finland / Latvia | also `registrikood` / `Y-tunnus` / `reģ. nr`, `reģistrācijas numurs` |
| Lithuania / Slovenia | also `įmonės kodas` / `matična številka`, `MŠ` |
| France / Australia | also `SIREN`, `SIRET` / `ABN`, `ACN` |
| Canada | also `corporation number`, `corp. no.` |

Country codes, `VAT` and `BN` in front of a number are accepted where the table below says so, but do not win over another number.

**Numbers that are never the one meant**, unless the register's own name is theirs: digits after a word for a phone (`tel`, `tlf`, `telefon`, `mobil`, `mob`, `ring`, `puh`, `tālr`, `gsm`, `portable`, `kom` and more), an account, IBAN, PO box, order, invoice, reference, charity, FCA or FRN; eight digits that are a date after "incorporated", "founded", "since" and the like; amounts with a currency or percent sign.

**Denmark:** in a sentence, digits in groups without `CVR` in front must follow modulus 11 to be read as a CVR number, since phone numbers are written the same way. The number alone, or after `CVR`, is still not checked.

**Refusals:**

> 'company_number' must be one number, and "09999999" and "12345678" could each be the UK company number.

> 'company_number' must be a UK company number alone, and "org nr 09999999" holds more than that.

The second is for digits that fit when the words around them do not. Both say to send the number alone.

**Also changed:** `R 0000553` gives `R0000553`. `84787 1746` is no longer taken for a US postcode, which has a hyphen. A tab counts as a space. `EN` and `ENG` count as the UK in `uk-company-data`. "Example o/a 1234567 Ontario Inc." is read as a name wherever it stands in the text, when a legal form follows the province.

**One or two letters and a number, UK:** when the whole value is one or two letters that are no known prefix or label, a separator and six to eight digits (`ZZ 123456`), it is refused instead of read as the digits alone. `S C 123456` is read as `SC123456`.

**Left as refused:** `Plan B 00445790`, `T-Mobile 02382161` and `552081317RCS`. `No104547` is read as the prefixed number `NO104547`, as on main.

**Tests:** 49 faults were planted in the readers. The tests catch all but one, which changes nothing a caller can see (the French tool cuts a SIRET to its SIREN anyway).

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
| Denmark | 8 digits, 2-2-2-2, 4-4, `DK`, `CVR` or `org nr` in front | only for grouped digits in a sentence without `CVR` |
| France | SIREN (9), SIRET (14), 3-3-3, 3-3-3-5, 9-5, `FR` VAT number, `RCS Paris B 999 999 998` | yes |
| Lithuania | 7–9 digits, 3-3-3 | nine digits only |
| Australia (`australian-company-data`, off sale) | ABN (11), ACN (9), 2-3-3-3, 3-3-3 | yes |
| Canada | 1–9 digits as the whole value, 7–9 in a sentence; 6-1 and 7-1 with a hyphen, as Corporations Canada prints them (`1348064-0`) | none known |
| Switzerland | as before, `CHE` and nine digits; a longer number is not cut | no |

`nº`, `n°` and `nr` in front of a number, joined or not, and a full stop after it are read by all of them. In the UK tool `NR` and `NO` joined to six digits stay prefixes. "1234567 Ontario Inc." is read as a name by the Canadian tool. Main read its digits as a corporation number.

An `EE` VAT number and an `LT` VAT number hold other digits than the register number, so both are refused.

## Dots and hyphens between the digits of a UK number: refused

Companies House writes its numbers without separators. Each grouping with dots or hyphens belongs to other numbers: 4-4 with a hyphen is a Swedish bankgiro, 2-6 with a hyphen a phone number such as 08-123456, 2-3-3 with hyphens a New Zealand tax number, 2-3-3 with dots an Argentine or Spanish identity number. 4-4 and 2-6 with a dot are phone numbers or decimals. Spaces keep working, and dots and hyphens still work between a prefix and its digits (`SC-123456`).

A prefix that is also a legal form or a word (FC, SE, SA, LP, NV, NR) before six digits in a sentence is refused as unclear: "Example FC 123456" can mean `FC123456` or `00123456`. On its own, or after "company number", `FC 123456` works.

Pairs such as `99 99 99 99` are refused unless the first digit is 0: Danish numbers and phone numbers are written that way.

## Long input

Long input is bounded. Both readers take a number out of at most 500 characters. A longer text is never cut and searched: with enough digits together to be a number it is refused, otherwise it is read as a name. Words in front of a number are looked for in the 40 characters before it, with runs of spaces or dots counted as one.

## Company status and the invoice check

- `company-status-check` tests the same check digits as the registry tools for Estonia, Finland, France, Latvia and Poland (000 first), so its refusal names `identifier`.
- `invoice-counterparty-check` reports such a number as a finding ("does not follow the registry's rule for its numbers, so the registry was not asked"), with `found: false`. The rest of the check runs.

## Main against this branch

The number readers of both were run side by side over about 2,100 made-up and public ways of writing a number, and over 17,000 texts with two numbers in them. Only the counts are here.

### One number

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
| Canada | 201 | 71 | 13 | 11 | 25 | 3 |

Another 78 forms with a prefix or a country code before the digits were read line by line. `SC-123456`, `SC: 123456` and the like in a sentence now give the prefixed number, and a foreign country code is refused unless it is also a word or legal form in capitals (SE, NO, IN, IT, US).

The rest are names on both sides, or digits that main searched as a name and this branch refuses.

"Still read" is mostly the country's own numbers from the foreign list. The rest cannot be told apart by their digits:

- A plain 6–8 digit number in the UK tool, a compact date such as 20261224 included. `uk-company-data` refuses eight digits when `country_code`, `country` or `jurisdiction` names another country. Eight digits spaced 2-3-3 are also how Slovak numbers are written.
- Any 5–6 digits in Ireland, any 7–8 digits in Lithuania, any up to 9 digits in Canada.
- Where a check digit exists, about one in ten random numbers of the right length passes it (ABN: about one in eighty). Any eight digits alone are read in Denmark.

### Two numbers in one text

Each country's number, with and without its label, before and after a phone number, date, account, IBAN, order, invoice, charity number, postcode, VAT number, amount or another plain number.

| Tool | Cases | Right on both | Right now, not before | The other number, now refused or read as a name | The other number on both | A name on main, no number now | Right before, refused now |
|---|---|---|---|---|---|---|---|
| UK | 2,340 | 764 | 1,332 | 158 | 0 | 0 | 86 |
| Ireland | 1,368 | 860 | 368 | 4 | 0 | 0 | 136 |
| Estonia | 1,296 | 1,092 | 178 | 2 | 0 | 0 | 24 |
| Finland | 1,080 | 891 | 164 | 1 | 0 | 0 | 24 |
| Poland | 1,260 | 1,164 | 70 | 2 | 0 | 0 | 24 |
| Latvia | 1,050 | 981 | 23 | 2 | 0 | 0 | 44 |
| Slovenia | 1,050 | 929 | 99 | 1 | 0 | 0 | 21 |
| Denmark | 1,512 | 1,282 | 193 | 5 | 0 | 0 | 32 |
| France | 1,512 | 1,344 | 126 | 0 | 0 | 0 | 42 |
| Lithuania | 1,080 | 824 | 224 | 6 | 0 | 0 | 26 |
| Australia | 1,260 | 606 | 628 | 4 | 0 | 10 | 12 |
| Canada | 2,220 | 1,257 | 216 | 248 | 17 | 314 | 168 |

**In no case did main read the right number and this branch another one.** The 17 Canadian cases are corporation numbers of four digits beside a longer number. In a text that tool reads seven digits or more, as before.

**Right numbers that main read and this branch refuses:**

- **One number**
  - UK digits with dots or hyphens between them, see above.
  - A UK prefix that is also a word before six digits in a sentence, see above.
  - `org nr` in front of a UK, Irish, Slovenian, French, Lithuanian, Australian or Canadian number. It is how Nordic numbers are labelled, and those can have the same length. Denmark, Estonia, Finland, Latvia and Poland accept it.
  - A number whose check digit is wrong in the register itself: one Slovenian company and one Australian ACN in the samples below. The Slovenian one is still read in its ten-digit form.
  - Any number inside a text of more than 500 characters, see "Long input".
- **Two numbers**
  - A second number without a label that could itself be the register number: "Example, 09999999, 12345678", also a date in eight digits without a word in front, `SO123456` without "order", a phone number after a bare `T:`, and in Ireland a postcode or other number of five or six digits.
  - A Danish, Finnish, Latvian or Australian number beside a different VAT or GST number that holds a valid number of the same register.
  - Another number after the register number with only a space between: "99999994 10111 Tallinn". After the register's own name it is read ("registrikood 99999994 10111 Tallinn"), but not after a country code, `PVN` or `RCS`, and not where nothing shows where the number ends: Ireland, seven digits or a prefix in the UK, seven or eight digits in Canada.
  - Two different numbers that both carry the register's own name.

## Check digits against published numbers

Compared on 2026-12-24. Estonia against the register's open file, the others against GLEIF.

| Register | Numbers that follow the rule |
|---|---|
| Estonia | 382,944 of 382,944 |
| Denmark (tested only as described above) | 1,197 of 1,197 |
| Finland | 1,200 of 1,200 |
| France | 1,200 of 1,200 |
| Latvia | 1,198 of 1,198 |
| Lithuania, nine digits | 1,197 of 1,197 |
| Slovenia | 1,198 of 1,199 |
| Australia, ABN | 407 of 407 |
| Australia, ACN | 768 of 769 |

**Denmark:** all sampled numbers follow modulus 11, and [Statistics Denmark](https://www.dst.dk/da/Statistik/dokumentation/Times/moduldata-for-arbejdsmarked/cvr-nr) describes the eighth digit that way. No official source was found that says every new number still does. So a CVR number sent alone or after `CVR` is not refused for its check digit, and the register answers.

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

Each was merged into this branch on trial, and its test files that touch a register tool were run together with 19 of the shared ones, one file at a time. Test files that need a database server were left to CI. #1343, and #1291 with the change below, were merged again on this version; the others were merged on the version before it.

| Pull request | Conflicts | Tests on the merge |
|---|---|---|
| #1291 | none | **121 of 201 fail in `sk-lv-fr-company-status.test.ts`**, the rest pass, see below |
| #1343 | 3: `slovenian-company-data.ts` and `uk-company-data.ts` (keep both import lines), `startup-migration-0146.test.ts` (the list of Polish imports needs both `../lib/register-number.js` and `./lib/register-record.js`, and both checks below it) | pass |
| #1319, #1335 | 1 each: import lines in `company-status/routing.ts`, keep both | pass |
| #1275, #1324, #1326, #1331, #1342 | none | pass |

**#1291:** its made-up numbers, Latvian 40000000001 and French 123456789, have wrong check digits. Whichever of the two lands second gives them valid ones. The change is ready in commit 26df0322 on `claude/register-number-fixtures-1291` (on top of #1291, no pull request). It touches `sk-lv-fr-company-status.test.ts`, `lib/register-findings.test.ts` and `kyb-essentials-fr-step-failure.test.ts`; only the first one fails without it. With it, all 2,478 tests run on the merge pass.

## Changed tests

- `startup-migration-0146`: it lists what the Polish tool may import. `register-number.js` is added, and may itself import only the shared refusal.

No manifest changed: they already name these formats. No live call was made to a paid tool.
