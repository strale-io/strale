Intent: stop the daily page about one old, already-known failed audit-chain row, while still paging on any new failure.

What changed: `checkChainFailedCount` (apps/api/src/lib/chain-health-monitoring.ts) is now "critical" only when a failed row was created in the last 24h; otherwise "warning" (recorded, not paged, since `pageCriticalFailures` pages critical only). Total count kept; message says the failures are older than 24h. No change to the chain, retry worker or data.

Why: PR 1144 made critical meta checks page daily; this check mailed daily about one historical row (no new chain failure since 2026-12-18).

Tests: apps/api/src/lib/chain-health-monitoring.failed-count.test.ts (3 tests). Fails before the fix (old-only case), passes after; meta-monitoring paging/unit tests still pass. No other test asserted this check's severity.
