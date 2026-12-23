Intent: move four tools to sources whose terms cover paid use, and add the licence notices our answers were missing.

## What changed

- **Holidays.** `public-holiday-lookup`, `holiday-calendar` and `business-day-check` read a table that ships with the API, generated from the vacanza/holidays library 0.111 (MIT). No request leaves Strale. Input and output keep their shape. The licence text sits beside the table and in each answer's provenance.
- **Brazil.** `brazilian-company-data` reads OpenCNPJ, whose FAQ says use is free "inclusive para fins comerciais". One field is new, `data_as_of`: OpenCNPJ is a monthly copy of the tax authority's register, so the answer carries its date.
  The tool **stays paused**: the FAQ names commercial use, not resale, so whether this source is enough is the open question in DQ-54, and its vendor-terms row says `unverified`. To relist it: remove its DEACTIVATED entry, add a block like 0182, drop "Currently unavailable." from its manifest, and take it out of `PAUSED` (startup-migration-0181.test.ts) and `NARROWED_AFTER_0124`.
- **Relisting.** Block 0182 (ledger M122) puts the three holiday tools back on sale on both rails, once each, only from the exact state block 0181 left, and only after the running build has answered a fixed question correctly from the bundled table. If that check fails, the tool stays off and the block's outcome names it. Solutions 0181 withheld are not restored; the outcome counts them.
- **Licence notices.** `croatian-company-data`, `greek-company-data`, `vat-rate-lookup`, `fr-bodacc-lookup`, `french-insolvency-check`, `food-safety-rating-uk`, `vasp-verify`, `vasp-non-compliant-check` and `us-product-recall-search` carry attribution, license and license_url. `hs-code-lookup` says its code is AI-generated and must be checked before use.
- **Source line.** `charity-lookup-uk` names findthatcharity.uk, which is what the code reads.
- **Vendor-terms register.** 14 rows with quotes, read 2026-12-23. Four compared sources that are not used are on the prohibited-host list. DQ-51 is open for findthatcharity.uk.
- **Alchemy.** The six tools that read blockchain data through Alchemy have a vendor-terms row, `unverified`, quoting its Terms of Service 3.0 (effective 2026-11-12). DQ-53 asks for written confirmation. `requireAddress` moved to `capabilities/lib/evm-address.ts`, because `contract-verify-check` only checks an address and does not call Alchemy.
- **Outbox.** Three rows brought up to date. The Dilisense and Alchemy questions have their rows from another session (`dilisense-resale-confirmation`, sent; `alchemy-use-confirmation`, draft).
- **Privacy assessments: pending.** `docs/dpia/sanctions-and-pep-check.md` and `docs/dpia/adverse-media-check.md` are unchanged. Their wording about the Dilisense agreements needs Petter's yes, which is asked for separately.
- **Refusals in the holiday tools**, all unbilled. A country is a two-letter code or an exact country name; the old guess read "Austria" as Australia and "in Germany" as India. `business-day-check` refuses 17 countries whose weekend has no source and, in 13 countries, dates before the current weekend began (`UNCONFIRMED_WEEKEND` and `WEEKEND_SINCE`). It also refuses dates that do not exist, such as 30 February.
- **Weekends are compared with the holiday library.** The table file carries the library's weekend per country. `business-day-check.test.ts` fails when an answered country differs without a written reason; seven differ, each with its source.

## Updating the holiday table

Pin the new library version in `apps/api/scripts/holidays/generate-public-holidays.py`, run it, run `src/lib/public-holidays.test.ts`, then update the `public-holidays-table` row in `config/reference-data.yaml`. The library publishes about twice a month; new holidays and moved dates arrive only this way.

## Known limits

- The holiday calendar has no answer for years before a country's list starts (Germany 1991, Romania 1997, Spain 2008) or after 2076.
- Ukraine is refused from 2023: its public holidays are ordinary working days under martial law, and an empty list would not say so. When that ends, raise `LAST_YEAR` in the generator and drop its `COVERAGE_NOTES` entry.
- For countries without a start date in `WEEKEND_SINCE`, today's weekend is applied to every year. A change of the working week the table does not know, in either direction, gives a wrong answer for older dates.
- No licence statement specific to Brazil's CNPJ dataset was found; the general open-data decree (8.777/2016) is the basis for the data.

## After the deploy

- `GET /v1/capabilities/public-holiday-lookup`, `holiday-calendar` and `business-day-check` answer 200, and `/x402/catalog` lists all three. `brazilian-company-data` still answers 404.
- Block 0182's outcome in the boot log says "relisted" for three tools and mentions no withheld solution.

## For the next session

- The French insolvency tools' public limitation texts are held for Petter (compliance category). They say no personal data is processed, but a notice can name a sole trader.
- The reuse terms of the four non-EU VAT sources (GB, NO, CH, IS) were not read. Those rows credit the authority and claim no licence.
- Dilisense has no row in the vendor-terms register. An `unverified` row for a source in use must name an open question in `docs/company/DECISION-QUEUE.md`, and none covers it.
- `docs/security/2026-09-10-vendor-terms-audit-batch-2.md` is a dated record and is unchanged. Its Alchemy line ("Permitted") rested on a sentence that is not in Terms of Service 3.0; the vendor-terms row replaces it, and `config/vendors.yaml` now says `unknown` for Alchemy's redistribution until Alchemy answers.
