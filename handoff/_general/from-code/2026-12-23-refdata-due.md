Intent: clear the seven reference-data rows that came due on 2026-12-15, by comparing every value with its official source.

## Done

- DPA directory, dangerous goods, Incoterms, licences, registry statuses and the AML tax list corrected; the UK CoP mapping was right.
- All seven rows in `config/reference-data.yaml` carry a date, source, evidence and a note on what stays unverified.
- Old and new values, sources and the "wrong answers since" table are in the PR body for branch `claude/refdata-due-1223`.
- Receipts: `archive/receipts/2026-12-23-test-run-refdata-due.json` (this change) and `archive/receipts/2026-12-23-test-run-refdata-due-old-values.json` (same tests, old executors, failing as they should).

## Not verified

- ERG guide numbers, IATA DGR, IMDG Code, the paid ICC rules text, Pay.UK's rulebook, Ireland's DPA email and phone, the 13 offshore centres, Greek/Lithuanian/Brazilian/Japanese register statuses.
- Production `test_suites` rows and past sales: no database access.

## Next

- Dangerous goods again by 2027-01-31, against RID/ADR 2027.
- `belgian-company-data` should return `juridical_situation`: bankruptcy and liquidation show only there.
- Petter: eSortcode's guide now asks for an Enterprise SLA for CoP purchases (£99 + VAT a month or £990 + VAT a year).
- DPA `contact_email` is declared guaranteed but is null for FR and NL.
