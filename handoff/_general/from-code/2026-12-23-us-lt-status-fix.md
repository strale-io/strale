Intent: stop two company tools from calling a company active when the source does not say so.

## What was wrong

- `us-company-data` returned `status: "active"` for every record with an SEC entity type. SEC keeps "operating" for companies that are gone. Read on 2026-12-23: Twitter (merged away 2022), Rite Aid and Bed Bath & Beyond (both bankrupt) all came back as active.
- `lithuanian-company-data` returned `is_active: true` for a bankrupt or liquidating company until it was removed from the register, beside a bankrupt `status`.

## What changed

- US: `status` is always `"unknown"`, with `status_reason`. SEC EDGAR has no legal-status field. Four dated facts are added: the newest annual or quarterly report (`latest_periodic_report_form`, `_date`) and a Form 15 or 15F ending SEC reporting (`reporting_end_notice_form`, `_date`), given only when no report was filed after it.
- US: Form 25 is not used, because healthy companies file it for matured bonds (Apple: six in its recent filings).
- US manifest: two limitations described state-register data that the tool never reads. One is now "Only companies that file with the SEC are covered", the other is gone.
- Lithuania: `is_active` follows the status label. Bankruptcy, liquidation, restructuring and removal give false. Mergers, divisions and conversions give true. "Liquidation being initiated", "not re-registered" and a missing label give null.

Test: `apps/api/src/capabilities/us-lt-company-status.test.ts`. Receipts: `archive/receipts/2026-12-23-test-run-us-lt-status-fix-before.json` (old code) and `archive/receipts/2026-12-23-test-run-us-lt-status-fix.json`.

## Not done

- No live or paid call was made to the tools. How the narrative model words `unknown` for a US company is not tested; the rules add no flag.
- An 8-K item 1.03 (bankruptcy or receivership) is in the SEC data but not returned. It is an event that can be years old, so it needs its own field and date.
- After PR 1273: do not add `us-company-data` to its register lists. `unknown` is normal there and must not raise a flag.
- `slovak-company-data` returns `active` for bankrupt companies although its source has a coded status. French and Latvian company data have no insolvency field in the source they read. Both need follow-up; see the PR.
