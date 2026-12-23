Intent: a bundle is not charged when its only usable result is the written summary of checks that all failed. Branch `claude/bundle-summary-not-billable`.

## What was wrong
KYB Complete and Invoice Verify (every country) end with `risk-narrative-generate`, which gets all other steps' results (`$all_results`). It answers even when every check failed, and one usable step was enough to charge a bundle. A test with the real step definitions confirmed it: the wallet was charged the full price, x402 took the payment, and the model was called to describe a list of failures.

## What changed
- **One rule, both rails** (`apps/api/src/lib/execution-outcome.ts`): a step that only summarises the others (`SUMMARY_TOOLS`) never makes a bundle billable by itself. It also does not count beside a dns-lookup without an address. Sold as a single call, the summary is billed as before. A test fails if a bundle hands `$all_results` to a tool missing from the list.
- **The summary does not run** when no other step returned a usable result (`solution-executor.ts`). The step reads `skipped` with the reason, and the model is not called. It still runs, and the model is still called, when the only result is a domain lookup without an address, although that run is not charged.
- **The caller is told** (`routes/solution-execute.ts`): a refunded wallet run now carries `details.charged: false` and `details.reason`, also when its steps were skipped and none failed. x402 already said that no payment was taken.
- **The audit record is right**: `refunded` in `meta.audit` and in the stored `auditTrail` now follows the refund. It said false for a refunded run in which some step had answered (a gate, a withheld step, a domain lookup without an address). Rows written before this change keep the old value.
- **Unchanged**: one check that answers still makes the bundle billable at the full price.

## Evidence
- Before: `archive/receipts/2026-12-23-test-run-bundle-billing-and-audit-before.json`, the two test files on the code of `main`.
- After: `archive/receipts/2026-12-23-test-run-bundle-billing-and-audit.json`, the same files on this branch.
- `archive/receipts/2026-12-23-test-run-bundle-billing-mutations.json`: ten one-line changes to the new code, each caught by a test.
- The first two receipts of this branch, `archive/receipts/2026-12-23-test-run-bundle-summary-billing-before.json` and `archive/receipts/2026-12-23-test-run-bundle-summary-billing.json`, are from before the audit record was corrected.
- The integration tests run KYB Complete and Invoice Verify for Norway through the wallet route and the x402 route on a local Postgres, with the checks and the model stubbed.
- `apps/api/src/lib/actionable-errors-round2.test.ts` evaluates the route's `details` expression with a fixed list of variables. The expression now also reads `outcome`, so the test supplies it, and new assertions cover the uncharged answer. No existing assertion changed.

## Still open
- Past charges of this kind were not looked for: that needs the production database.
- PR 1293 changes a message in the same function; whichever merges second may need a small merge.
