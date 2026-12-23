Intent: name Geoapify as the processor for address lookups on the Privacy page (founder yes, 2026-12-22, DQ-49 item 3).

## What changed

- `apps/web/src/pages/privacy.astro`: one row added to the "Current named sub-processors" table, directly after Serper.dev:
  Geoapify (KEPTAGO LTD, Cyprus) | Address geocoding and validation (address-geocode, address-validate) | EU | Address text sent in the call; Geoapify keeps data for successful requests up to 24 hours.
- `LAST_UPDATED` moved from "5 November 2026" to "22 December 2026".
- No other wording changed. The "last reviewed 30 April 2026" phrase is left as it was; the founder's approval covers only this row.

## Why

Since 2026-12-22 the address tools (address-geocode, address-validate) send the address text the customer provides to Geoapify, and an address can be personal data.

## Source of the facts

Geoapify's own privacy policy: "Our services are hosted in EU data centers" and "data for successful requests is held for no longer than 24 hours". The operator is KEPTAGO LTD, Paphos, Cyprus.

## Checks

apps/web: `astro check` (0 errors), `build:preview-data` (443 pages; built `dist/privacy.html` carries the row and the new date), `test/redirects.test.ts` + `test/functional-pages.test.ts` (32 pass), `test-built/signup-continuation.test.ts` + `test-built/preview-output.test.ts` (9 pass). Root: `design:check` and `claims:check` pass. No test or snapshot pinned the old date or the table.

## Open

DQ-49 in `docs/company/DECISION-QUEUE.md` is closed separately by the orchestrator; this branch does not edit DECISION-QUEUE.md, because another open PR edits it. No PR opened from this branch.
