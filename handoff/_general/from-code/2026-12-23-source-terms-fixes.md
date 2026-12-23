Intent: move four tools to sources whose terms cover paid use, and add the licence notices our answers were missing.

## What changed

- **Holidays.** `public-holiday-lookup`, `holiday-calendar` and `business-day-check` read a table that ships with the API, generated from the vacanza/holidays library 0.111 (MIT). No request leaves Strale. Input and output keep their shape, except that `business-day-check` takes an optional `region`. The licence text sits beside the table and in each answer's provenance.
- **Brazil.** `brazilian-company-data` reads OpenCNPJ, whose FAQ says use is free "inclusive para fins comerciais". One field is new, `data_as_of`: OpenCNPJ is a monthly copy of the tax authority's register, so the answer carries its date.
  The tool **stays paused**: the FAQ names commercial use, not resale, so whether this source is enough is the open question in DQ-54, and its vendor-terms row says `unverified`. To relist it: remove its DEACTIVATED entry, add a block like 0182, drop "Currently unavailable." from its manifest, and take it out of `PAUSED` (startup-migration-0181.test.ts) and `NARROWED_AFTER_0124`.
- **Relisting.** Block 0182 (ledger M122) puts the three holiday tools back on sale on both rails, once each, only from the exact state block 0181 left, and only after the running build has answered a fixed question correctly from the bundled table. The same UPDATE writes each tool's description, data source and input schema from its manifest, because the boot text sync starts only once the API is listening. If a check fails, the tool stays off, the outcome names it and the next boot tries again. A row that is not as 0181 left it is left alone, recorded as done and never retried; the outcome says so, and it then needs a look by hand. Solutions 0181 withheld are not restored; the outcome counts them.
- **Licence notices.** `croatian-company-data`, `greek-company-data`, `vat-rate-lookup`, `fr-bodacc-lookup`, `french-insolvency-check`, `food-safety-rating-uk`, `vasp-verify`, `vasp-non-compliant-check` and `us-product-recall-search` carry attribution, license and license_url. `hs-code-lookup` says its code is AI-generated and must be checked before use.
- **Source line.** `charity-lookup-uk` names findthatcharity.uk, which is what the code reads.
- **Vendor-terms register.** 14 rows with quotes, read 2026-12-23. Four compared sources that are not used are on the prohibited-host list. DQ-51 is open for findthatcharity.uk.
- **Alchemy.** The six tools that read blockchain data through Alchemy have a vendor-terms row, `unverified`, quoting its Terms of Service 3.0 (effective 2026-11-12). DQ-53 asks for written confirmation. `requireAddress` moved to `capabilities/lib/evm-address.ts`, because `contract-verify-check` only checks an address and does not call Alchemy.
- **Outbox.** Three rows brought up to date. The Dilisense and Alchemy questions have their rows from another session (`dilisense-resale-confirmation`, sent; `alchemy-use-confirmation`, draft).
- **Privacy assessments: pending.** `docs/dpia/sanctions-and-pep-check.md` and `docs/dpia/adverse-media-check.md` are unchanged. Their wording about the Dilisense agreements needs Petter's yes, which is asked for separately.
- **Refusals in the holiday tools**, all unbilled. A country is a two-letter code or an exact country name; the old guess read "Austria" as Australia and "in Germany" as India. `business-day-check` also refuses dates that do not exist, such as 30 February.
- **`business-day-check` answers only for checked calendars.** The bundled table can lack a day a government or central bank closes, and nothing in it says so. So the tool answers only for the countries, regions and years in `apps/api/src/lib/verified-calendars.json`: 40 countries, mostly 2026 and 2027, each with its official closing days, source and link. Everything else is refused, unbilled, and so is a date whose next or previous business day falls outside the checked years.
  - `verified-calendars.test.ts` compares the table with the stored list for every day of every entry, so an entry cannot be added without its official dates.
  - Days on which two official lists differ, or the table and the list do, or that are off in part of the place or for some employers only, are stored as `unsettled` with a reason and refused. Such an entry also names the holidays it does not refuse (`settled`), and a test fails when one holiday is both.
  - The answer names what the list is a list of, links the page for the year asked about, and carries the entry's note.
  - Where a country's regions differ on the date, or on the walk, the tool asks for `region` and answers only checked ones. Written exceptions: US, IT, FR, FI (`REGION_DECISIONS`).
  - A weekday that is not a public holiday counts only by a written decision per country in `business-day-decisions.ts`. That now covers bank-only days too: Japan's count, 17 other countries have a line in `BANK_DAYS_REFUSED`.
- **The two list tools answer for all countries and say what was checked.** Each answer carries `official_check`: whether that country and year were compared with an official list, the source, the dates left open, and a sentence. For an unchecked list the sentence says a missing date is "not in our list", which does not show that it is a working day.
- **Weekends are compared with the holiday library.** The table file carries the library's weekend per country. `business-day-check.test.ts` fails when a country differs without a written reason; seven differ, each with its source.

## Test runs

The checked-calendar tests against the previous code and against this one: `archive/receipts/2026-12-23-test-run-verified-calendars-r2-before.json` and `archive/receipts/2026-12-23-test-run-verified-calendars-r2-after.json`. The pair without `r2` is the same run one commit earlier, with one test fewer. The pair with `r3` is for the corrections in the table below: 2026-12-23-test-run-verified-calendars-r3-before.json has the new tests against the code and list of 09fa3ebc, 2026-12-23-test-run-verified-calendars-r3-after.json against these. The pair with `r4` is for the office and bank days and the held counts: 2026-12-23-test-run-verified-calendars-r4-before.json has the new tests against the list of 6c27628d, 2026-12-23-test-run-verified-calendars-r4-after.json against this one.

## Every entry against its source, 2026-12-23

All 79 entries were read again for three faults: a link that does not open, an exception on the cited page that a flat answer hides, and two days of one country treated by different rules. "Flat" means answered yes or no without a reservation; "refused" is unbilled and names the reason.

| Entry | Link opens and is the list | Exceptions named on the page | What the tool answers |
|---|---|---|---|
| AT 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | none: a plain list of dates | Good Friday, 24 and 31 Dec refused, each with its reason; the rest flat |
| AU-NSW 2026-2027 | yes, with its page of local public holidays | 31 local public holidays, in one district each, most for part of the day; a holiday for banks only | all of these refused (new) |
| AU-QLD 2026-2027 | yes, with its pages of show days and special holidays | 89 show days, public holidays by district (two are Brisbane's); 102 special ("bank") holidays, which the page says are not public holidays; Christmas Eve from 6 pm | show days refused (87 new) and Christmas Eve; special holidays are not refused, the answer says they are not included |
| AU-SA 2026-2027 | yes | 24 and 31 Dec are part-day evenings | the evenings refused; the rest flat |
| AU-WA 2026-2027 | yes | Karratha and Port Hedland keep the King's Birthday on 2026-08-03, not 2026-09-28; the 2027 dates of regional areas come later | both 2026 dates, 2027-09-27, 2027-08-02 and 2027-08-09 refused (new); note on 2027 |
| BE 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | none: a plain list of dates | Good Friday, the Friday after Ascension, 2026-11-02 refused, each with its reason; the rest flat |
| BR 2022-2030 | yes: the central bank's rule | none; states and municipalities add their own (not on the page), and federal offices have days off on which banks open | 16 such days refused; the rest flat, with a note |
| CA 2026-2027 | yes, through the web-fetch agent only (curl fails); 2027 is the Bank of Canada's page, now linked | Easter Monday is on the Revenue Agency's list; days of Quebec and "excluding Quebec"; the Bank's page marks provincial days | Easter Monday refused in both years (new), with a note; 27 and 28 Dec 2027 refused |
| CN 2026-2027 | yes: both years, 2026 now linked too | weekend days worked in exchange | flat, the worked weekends included |
| CY 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | none: a plain list of dates; Christmas Eve is on it | Easter Tuesday and 24 Dec refused; the reason for 24 Dec corrected |
| CZ 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | none: a plain list of dates | flat |
| DE 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | state holidays are not on it | 24 and 31 December refused; state days asked for by region; the national days flat |
| DE-BE 2026-2027 | yes: berlin.de page with both years (replaced, the old one was 404) | none | 24 and 31 December refused; the rest flat |
| DE-BW 2026-2027 | yes | none that falls on a weekday | 24 and 31 December refused; the rest flat |
| DE-BY 2026-2027 | yes: replaced, the old one was 404 | 15 Aug in mainly Catholic municipalities, 8 Aug in Augsburg: all on weekends | 24 and 31 December refused; the rest flat, with a note |
| DE-HE 2026-2027 | yes | none | 24 and 31 December refused; the rest flat |
| DK 2026-2027 | yes | closing days of Danish banks; the Friday after Ascension Day and 31 December are not on the EMA's list | those two refused in both years; the rest flat; the answer says "bank closing days" |
| EE 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | none: a plain list of dates | flat |
| ES 2026-2027 | yes: both years' orders in the BOE | up to two local days in each municipality; days of single regions and islands, and of the Aran valley | 24 and 31 December refused; regional days asked for or refused; the rest flat, with a note |
| ES-AN 2026-2027 | yes: both years' orders in the BOE | up to two local days in each municipality | 24 and 31 December refused; the rest flat, with a note |
| ES-AR 2026-2027 | yes: both years' orders in the BOE | up to two local days in each municipality | 24 and 31 December refused; the rest flat, with a note |
| ES-AS 2026-2027 | yes: both years' orders in the BOE | up to two local days in each municipality | 24 and 31 December refused; the rest flat, with a note |
| ES-CB 2026-2027 | yes: both years' orders in the BOE | up to two local days in each municipality | 24 and 31 December refused; the rest flat, with a note |
| ES-CL 2026-2027 | yes: both years' orders in the BOE | up to two local days in each municipality | 24 and 31 December refused; the rest flat, with a note |
| ES-CM 2026-2027 | yes: both years' orders in the BOE | up to two local days in each municipality | 24 and 31 December refused; the rest flat, with a note |
| ES-CT 2026-2027 | yes: both years' orders in the BOE | up to two local days in each municipality; the Aran valley keeps its own days | 24 and 31 December refused; 17 June and 2027-03-29 refused; the rest flat, with a note |
| ES-EX 2026 | yes: the 2026 order in the BOE | up to two local days in each municipality | 24 and 31 December refused; the rest flat, with a note |
| ES-GA 2026 | yes: the 2026 order in the BOE | up to two local days in each municipality | 24 and 31 December refused; the rest flat, with a note |
| ES-IB 2026-2027 | yes: both years' orders in the BOE | up to two local days in each municipality | 24 and 31 December refused; the rest flat, with a note |
| ES-MC 2026-2027 | yes: both years' orders in the BOE | up to two local days in each municipality | 24 and 31 December refused; the rest flat, with a note |
| ES-MD 2026 | yes: the 2026 order in the BOE | up to two local days in each municipality | 24 and 31 December refused; the rest flat, with a note |
| ES-PV 2026 | yes: the 2026 order in the BOE | up to two local days in each municipality | 24 and 31 December refused; the rest flat, with a note |
| ES-RI 2026-2027 | yes: both years' orders in the BOE | up to two local days in each municipality | 24 and 31 December refused; the rest flat, with a note |
| ES-VC 2026 | yes: the 2026 order in the BOE | up to two local days in each municipality | 24 and 31 December refused; the rest flat, with a note |
| FI 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | none: a plain list of dates | flat |
| FR 2021-2030 | yes | the page leaves out the overseas territories; service-public.fr: Good Friday only in communes with a Protestant or shared church | Good Friday refused 2021 to 2030 (new); 26 Dec asked for by region |
| FR-57/6AE 2021-2030 | yes | service-public.fr: Good Friday only in communes with a Protestant or shared church | Good Friday refused 2021 to 2030 (new; it was flat) |
| GB 2021-2029 | yes | gov.uk: an employer need not give paid leave on a bank holiday | flat, with a note; days of some nations asked for by region |
| GB-ENG 2021-2029 | yes | as GB | flat, with a note |
| GB-NIR 2021-2029 | yes | as GB | flat, with a note |
| GB-SCT 2021-2029 | yes | as GB; Scottish towns' own days not checked (mygov.scot did not open); banks in Scotland tend to keep the English days (gov.scot) | the 46 days on which the lists of Scotland and England differ refused; the rest flat, with a note |
| GB-WLS 2021-2029 | yes | as GB | flat, with a note |
| GR 2026 | yes: EMA 2026, now the link; the EUR-Lex page cited before was not checked (empty answer) | none: a plain list of dates | 24 and 31 Dec refused, each with its reason; the rest flat |
| HK 2024-2027 | yes: the four yearly pages, now linked | general holidays bind banks, schools and public offices; employers must give the shorter statutory list (legco.gov.hk) | flat, with a note |
| HR 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | none: a plain list of dates | flat |
| IE 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | days on which the Irish medicines authority is closed are listed among the public holidays | Good Friday and 24, 27 to 31 Dec (where listed) refused; reasons corrected |
| IS 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | none: a plain list of dates; 24 and 31 Dec are on it | 24 and 31 Dec refused; reason corrected |
| IT 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | Rome's patron-saint day is listed as if national | 29 June refused; the answer says city saints' days are not included |
| JP 2021-2027 | yes | none; the bank closing days follow from the Banking Act order, not on the page; government offices also close on 29 and 30 December | 29 and 30 December refused; the rest flat; the answer says "bank closing days" |
| LT 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | none: a plain list of dates | flat |
| LU 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | none: a plain list of dates | Good Friday, 24 and 31 Dec refused, each with its reason; the rest flat |
| LV 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | the 2026 list has days moved in the public sector | the moved days of 2026 refused, each with its reason; the rest flat |
| MO 2024-2027 | yes: the four yearly pages, now linked | only starred days are obligatory for private employers; rest days and afternoons off are for public employees | only starred days flat; the other 27 holidays, 23 rest days and 8 afternoons refused (new; most were flat) |
| MT 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | none: a plain list of dates | flat |
| MX 2026-2027 | yes: the 2027 notice; the 2026 one, now linked | closing days of financial institutions, more than the statutory holidays | bank-only days refused; the answer now says "statutory holidays on which banks close" |
| NL 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404); also rijksoverheid.nl on each feast day | no law gives any feast day off; most staff work on Good Friday; 5 May is up to the employer | Good Friday and 5 May refused in both years; the others flat, with a note |
| NO 2026-2027 | yes: Norges Bank; EMA 2026 and 2027 | the settlement system also closes on 24 Dec; EMA lists that day for 2026 only | 24 Dec refused, reason for 2026 corrected; the rest flat |
| NZ 2026-2027 | yes | anniversary days by region; holidays on a weekend are moved only for some | anniversary days asked for by region |
| NZ-AUK 2026-2027 | yes | check the date with the local council | flat, with a note |
| NZ-CAN 2026-2027 | yes | check the date with the local council; South Canterbury has its own day, and Kaikōura keeps Marlborough's | the three anniversary days refused in both years; the rest flat, with a note |
| NZ-CIT 2026-2027 | yes | check the date with the local council | flat, with a note |
| NZ-HKB 2026-2027 | yes | check the date with the local council | flat, with a note |
| NZ-MBH 2026-2027 | yes | check the date with the local council | flat, with a note |
| NZ-NSN 2026-2027 | yes | check the date with the local council | flat, with a note |
| NZ-OTA 2026-2027 | yes | Otago has no single day; employment agreement or custom decides | Otago Anniversary Day refused (new) |
| NZ-STL 2026-2027 | yes | "normally" Easter Tuesday; check the date with the local council | flat, with a note |
| NZ-South Canterbury 2026-2027 | yes | check the date with the local council | flat, with a note |
| NZ-TKI 2026-2027 | yes | check the date with the local council | flat, with a note |
| NZ-WGN 2026-2027 | yes | check the date with the local council | flat, with a note |
| NZ-WTC 2026-2027 | yes | the day varies in Westland; Greymouth keeps the official one; Buller keeps Nelson's | both anniversary days refused in both years; the rest flat |
| PL 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | none: a plain list of dates; the civil service has two more days off in 2026 | those two refused; the rest flat, with a note |
| PT 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | none: a plain list of dates | Carnival, 2026-06-19, 24 and 31 Dec refused, each with its reason; the rest flat |
| RO 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | none: a plain list of dates; public employees have three more days off in 2027 | 2026-04-07 and those three refused, each with its reason; the rest flat |
| SE 2025-2028 | yes: the Riksbank's terms | none: a closed list | flat; the answer says "bank closing days" |
| SG 2026-2027 | yes | the Monday after a Sunday holiday is off for those whose rest day is Sunday | flat, with a note |
| SI 2026-2027 | yes: EMA 2026 and 2027 (2027 link replaced, the old one was 404) | none: a plain list of dates | 2026-04-27 refused, each with its reason; the rest flat |
| SK 2027 | yes: EMA 2027 (link replaced) | none: a plain list of dates | flat |
| US 2021-2030 | yes | Inauguration Day, Washington area only. Not on the page: the Federal Reserve Banks are open on the Friday when a holiday falls on a Saturday (federalreserve.gov/aboutthefed/k8.htm), and executive orders close federal offices on other days | 2021-01-20, nine such Fridays and five executive-order days refused; the rest flat, Monday-observed holidays included, with a note |
| ZA 2026-2027 | yes; election day is on the President's declaration, which opens | the Monday rule for Sunday holidays | flat, with a note |

Not checked: the EUR-Lex page of the Official Journal's 2026 list (http://data.europa.eu/eli/C/2025/6771/oj) answered empty or 403 in this round. Several `source` texts still name that list, which was read when the entries were made; no answer links to it any more. mygov.scot (Scottish local holidays) and gov.ie did not open either; neither is cited.

### Public offices and banks that keep different days

A date is refused when national public offices are closed all day by official act and banks are open, or the other way round. Read on 2026-12-23:

| Where | Refused | Source |
|---|---|---|
| US | the Friday when a holiday falls on a Saturday: 2021-06-18, 2021-12-24, 2021-12-31, 2023-11-10, 2026-07-03, 2027-06-18, 2027-12-24, 2027-12-31, 2028-11-10 | Federal Reserve K.8 names the dates from 2026; for the earlier ones its notice of 17 June 2021 ("standard practice for any federal holiday that falls on a Saturday"), and for 2021-12-24 also a New York Fed notice (operating policy, 10 December 2021). No notice that names 2021-12-31 or 2023-11-10 was found |
| US | executive orders: 2024-12-24, 2025-01-09, 2025-12-24, 2025-12-26, 2026-12-24 | DCPD-202401088, DCPD-202501210, EO 14444 |
| GB-SCT | every weekday on which the lists of Scotland and England differ, 46 days in 2021-2029 | gov.scot/publications/bank-holidays |
| JP | 29 and 30 December | Act No. 91 of 1988, article 1 |
| DK | 2026-05-15, 2026-12-31, 2027-05-07, 2027-12-31 | Nationalbanken's list against the EMA's |
| BR | 2022-04-22, 06-17, 10-28, 11-14; 2023-06-09, 10-13; 2024-05-31, 10-28; 2025-05-02, 06-20, 10-27; 2026-04-20, 06-05, 10-28; 2027-10-28; 2030-10-28 | the ministry's yearly orders; Law 8.112/1990, article 236. 2022-11-14 rests on one search result |
| PL | 2026-08-14, 2026-12-28 | Monitor Polski 2026, item 36 |
| RO | 2027-01-08, 05-31, 11-29 | government decision of 18 December 2026 |
| ES, all 18 entries | 24 and 31 December | BOE-A-2026-8287, 9.8 |
| DE, all 5 entries | 24 and 31 December | Bundesbank leaflet; the federal working-time order itself did not open |

US holidays on a Sunday are kept on the Monday by federal offices and Reserve Banks alike (K.8), so those stay flat. For the other countries no such split was found in the sources read; that was not an exhaustive search.

New Zealand's other regions were checked for a district with another day: only Canterbury and West Coast have one, besides Otago. Kaikōura and Buller rest on secondary sources (the council's page did not open).

`verified-calendars.test.ts` holds a count and a hash of the closed and unsettled days of every entry (`HELD`). Adding, moving or removing a day fails there until the line is changed too.

Recheck: Latvia's draft order 26-TA-1023 would move working days in June and November 2027. It is not adopted, and the press reported in October 2026 that no days will be moved in 2027. Poland's 2027 order and Brazil's orders from 2027 on are not published yet.

Refused share of the days of 2026 and 2027, before and after: Queensland 3% to 47%, New South Wales 1% to 16%, Macao 0% to 16%, Western Australia 0% to 3%, the Netherlands 1% to 3%, Canada 1% to 2%, France and Alsace-Moselle 0% to 2%, Otago 0% to 1%, West Coast 0% to 3%, Canterbury 0% to 4%, Scotland 0% to 8%, Spain without a region 10% to 12%, Catalonia 2% to 4%, and 0% to 2% or 3% in the United States, Germany, Denmark, Japan, Brazil, Poland, Romania and the other Spanish regions. A refused day takes its neighbours with it, because the answer names the next and previous business day.

Queensland's special holidays are the one place where a listed day is not refused: they are not public holidays and bind small districts only. Refusing them too would bring Queensland to about 69%.

## Adding a country or a year

Read the official list, enter its closing days with source and link in `verified-calendars.json`, move `VERIFIED_CALENDARS_AS_OF` when all of it was read again, run `npx tsx scripts/holidays/write-checked-countries.ts` from `apps/api` (it writes the countries into the three manifests), then run `verified-calendars.test.ts`. A day that fails there is a gap in the table: mark it `unsettled` or leave the country out. No test can see an exception that stands only on the source's page (a district with its own date, a day the employer decides on), so read the page for those, open every link, and put the day under `unsettled` or the exception in `note`. Most entries end with 2027, so the 2028 lists are due during 2027.

Looked at and left out: Bulgaria, Hungary, Liechtenstein, Slovakia 2026, Greece 2027, the Canary Islands, Ceuta, Melilla and Navarre, and five Spanish regions for 2027 (the table and the official list differ); the UAE and Saudi Arabia (dates depend on the moon); Switzerland, India, South Korea, the rest of Australia and most German states (no official list could be read quickly).

## Updating the holiday table

Pin the new library version in `apps/api/scripts/holidays/generate-public-holidays.py`, run it, run `src/lib/public-holidays.test.ts` and `src/capabilities/business-day-check.test.ts`, decide or leave refused any new kind of day they name, then update the `public-holidays-table` row in `config/reference-data.yaml`. The library publishes about twice a month; new holidays and moved dates arrive only this way.

## Known limits

- Most of the world is refused by `business-day-check` until somebody reads its official list.
- A closing day declared after 2026-12-23 is missing until the list and the table are updated.
- The holiday calendar has no answer for years before a country's list starts (Germany 1991, Romania 1997, Spain 2008) or after 2076.
- Ukraine is refused from 2023: its public holidays are ordinary working days under martial law, and an empty list would not say so. When that ends, raise `LAST_YEAR` in the generator and drop its `COVERAGE_NOTES` entry.
- `UNCONFIRMED_WEEKEND` and `WEEKEND_SINCE` no longer refuse at run time; they stop a country or year from entering the checked list, by test.
- No licence statement specific to Brazil's CNPJ dataset was found; the general open-data decree (8.777/2016) is the basis for the data.

## After the deploy

- `GET /v1/capabilities/public-holiday-lookup`, `holiday-calendar` and `business-day-check` answer 200, and `/x402/catalog` lists all three. `brazilian-company-data` still answers 404.
- Block 0182's outcome in the boot log says "relisted" for three tools and mentions no withheld solution. If it names a tool as not relisted and recorded as done, compare that row by hand: no later boot tries again.
- `business-day-check` answers SE 2026-12-25 and refuses BD 2026-03-19, unbilled.
- `public-holiday-lookup` for BD 2026 carries `official_check.checked: false`.

## For the next session

- Queensland and New South Wales refuse 47% and 16% of days, because each district has its own days. `region` now also takes the largest cities, such as Brisbane and Sydney: see `handoff/_general/from-code/2026-12-23-business-day-districts.md`. Not built: an answer for the state that names the district exceptions.
- The French insolvency tools' public limitation texts are held for Petter (compliance category). They say no personal data is processed, but a notice can name a sole trader.
- The reuse terms of the four non-EU VAT sources (GB, NO, CH, IS) were not read. Those rows credit the authority and claim no licence.
- Dilisense has no row in the vendor-terms register. An `unverified` row for a source in use must name an open question in `docs/company/DECISION-QUEUE.md`, and none covers it.
- `docs/security/2026-09-10-vendor-terms-audit-batch-2.md` is a dated record and is unchanged. Its Alchemy line ("Permitted") rested on a sentence that is not in Terms of Service 3.0; the vendor-terms row replaces it, and `config/vendors.yaml` now says `unknown` for Alchemy's redistribution until Alchemy answers.
