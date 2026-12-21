Intent: Diagnose and fix the four algorithmic tools that fell below the 85% correctness floor in the 2026-12-21 quality monitor email (item #107).

## What changed
- `cz-unreliable-vat-payer`: a network failure or HTTP error from the MF ČR register is now an upstream-unavailable error. Before, a bare "fetch failed" was classified `unclassified` and counted against the tool. Our bug.
- `known-answer-checks.ts`: stored `equals` checks on frozen clock or release stamps (`overture_release`, `as_of`, `accessed_at`, `updated`, release-style or full-ISO values) are held to presence. Plain dates and a bare `date` field stay strict.

## Per tool
- places-search: stale fixture row in the DB (`overture_release` frozen at 2026-10-21.0, Overture now 2026-12-16.0). Manifest already correct. Fixed durably by the runner change.
- cz-unreliable-vat-payer: our bug, fixed above. Passing again.
- eurostat-data, entity-resolve: same frozen-assertion family, inferred from the 2026-10-30 handoff. NOT verified, since their failure reasons are not public and I have no DB access. Both are non-visible, validating.

## Evidence
- archive/receipts/2026-12-21-test-run-tool-floor-failures.json (first run)
- archive/receipts/2026-12-21-test-run-tool-floor-failures-round2.json (after review: timestamp-by-value branch removed)
- Fail before, pass after: 4 new tests failed on unfixed source, all pass on fixed.

## Not verified
- Production failure_reason for eurostat-data and entity-resolve.

## Next steps
- After deploy, a DB-holding session runs `cd apps/api && npx tsx scripts/onboard.ts --manifest ../../manifests/<slug>.yaml --backfill --discover --fix` for places-search, eurostat-data, entity-resolve. The October backfills for these three failed opaquely (`pipeline_error`); Railway logs needed.
- Verify: `GET /v1/public/ops/tests/capabilities/places-search` known_answer passes.
