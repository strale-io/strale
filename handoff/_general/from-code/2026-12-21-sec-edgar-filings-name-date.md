Intent: close the gap between `sec-edgar-filings` and the withdrawn `us-sec-filings-extended` (founder approval 2026-12-21: switch the vendor tool off, rebuild on SEC EDGAR itself) by adding `company_name` and `since_date` inputs.

Done (branch `claude/sec-edgar-filings-name-date`, draft PR):
- `company_name` resolves to a CIK through EDGAR's own `company_tickers.json` only (no full-text search, no HTML): an exact case-insensitive title first, then a narrow normalised title (punctuation, diacritics, a leading "the", trailing Inc/Corp/Co/Ltd/plc-style tokens and SEC's "/DE/" annotation ignored; depositary-receipt facilities excluded). Several companies in a tier is a `CapabilityRefusalError` ("Ambiguous …") with up to 5 candidates as data (`name`, `id` = CIK, `id_field: "cik"`, `ticker`); none is a "No confident …" refusal. Both are health-neutral refusals.
- `since_date` (YYYY-MM-DD, real calendar day) keeps filings filed on or after it; an invalid value is refused before any upstream call.
- Additive output: `matched_by` (`cik` | `ticker` | `company_name`) and `since_filter`. Price, existing inputs and fields unchanged; `RefusalCandidate` gained an optional `ticker`.
- Manifest: description, `input_schema` (anyOf now ticker | cik | company_name), reliability for the two new fields, two new limitations. The boot text sync (`manifest-text-sync.ts`, not report-only for company-data) publishes the text, so no startup migration block was written.

Evidence: `archive/receipts/2026-12-21-test-run-sec-edgar-filings-name-date-fail-before.json` (new tests against the old executor, all failing) and `archive/receipts/2026-12-21-test-run-sec-edgar-filings-name-date.json` (touched and related test files, all passing). One local run against public EDGAR confirmed the name path, the ambiguity refusal (Rio Tinto) and not-found.

Not done: `validate-capability.ts` / `checkReadiness` / smoke test, which need the operator (production) database; run them after deploy. Website tool page and guide copy (`apps/web/src/content/tool-pages.ts`, `sec-edgar-filings-api.md`) still describe ticker or CIK only; updating public copy is a separate change.

Next: review the draft PR; after merge and deploy, confirm the live catalogue row shows the new description and input_schema (`GET /v1/capabilities/sec-edgar-filings`), then run the readiness check.

Review follow-up (independent review PASS, one finding fixed): the normalised name match now drops only one trailing legal form, so "Morgan Stanley & Co. LLC" (an unlisted filer) is refused rather than resolving to the listed MORGAN STANLEY. Output gains `name_match` (`exact` | `close`, null on ticker/cik). Receipts: archive/receipts/2026-12-21-test-run-sec-edgar-filings-one-suffix-fail-before.json, archive/receipts/2026-12-21-test-run-sec-edgar-filings-one-suffix.json. Open, non-blocking: this executor keeps its own company_tickers.json cache and normaliser beside lib/sec-ticker-map.ts; merging the two is a later clean-up.
