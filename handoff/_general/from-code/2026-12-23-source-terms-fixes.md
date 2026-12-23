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
  - Days on which two official lists differ, or the table and the list do, are stored as `unsettled` with a reason and refused.
  - Where a country's regions differ on the date, or on the walk, the tool asks for `region` and answers only checked ones. Written exceptions: US, IT, FR, FI (`REGION_DECISIONS`).
  - A weekday that is not a public holiday counts only by a written decision per country in `business-day-decisions.ts`. That now covers bank-only days too: Japan's count, 17 other countries have a line in `BANK_DAYS_REFUSED`.
- **The two list tools answer for all countries and say what was checked.** Each answer carries `official_check`: whether that country and year were compared with an official list, the source, the dates left open, and a sentence. For an unchecked list the sentence says a missing date is "not in our list", which does not show that it is a working day.
- **Weekends are compared with the holiday library.** The table file carries the library's weekend per country. `business-day-check.test.ts` fails when a country differs without a written reason; seven differ, each with its source.

## Test runs

The checked-calendar tests against the previous code and against this one: `archive/receipts/2026-12-23-test-run-verified-calendars-r2-before.json` and `archive/receipts/2026-12-23-test-run-verified-calendars-r2-after.json`. The pair without `r2` is the same run one commit earlier, with one test fewer.

## Adding a country or a year

Read the official list, enter its closing days with source and link in `verified-calendars.json`, move `VERIFIED_CALENDARS_AS_OF` when all of it was read again, run `npx tsx scripts/holidays/write-checked-countries.ts` from `apps/api` (it writes the countries into the three manifests), then run `verified-calendars.test.ts`. A day that fails there is a gap in the table: mark it `unsettled` or leave the country out. Most entries end with 2027, so the 2028 lists are due during 2027.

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

- The French insolvency tools' public limitation texts are held for Petter (compliance category). They say no personal data is processed, but a notice can name a sole trader.
- The reuse terms of the four non-EU VAT sources (GB, NO, CH, IS) were not read. Those rows credit the authority and claim no licence.
- Dilisense has no row in the vendor-terms register. An `unverified` row for a source in use must name an open question in `docs/company/DECISION-QUEUE.md`, and none covers it.
- `docs/security/2026-09-10-vendor-terms-audit-batch-2.md` is a dated record and is unchanged. Its Alchemy line ("Permitted") rested on a sentence that is not in Terms of Service 3.0; the vendor-terms row replaces it, and `config/vendors.yaml` now says `unknown` for Alchemy's redistribution until Alchemy answers.
