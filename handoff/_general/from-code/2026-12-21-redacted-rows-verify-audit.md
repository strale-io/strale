# Intent: 90-day-redacted rows read as redacted on every verify and audit surface

Audit follow-up (Phase 0 leftovers from the three-report audit, 2026-12-20).

## What changed
- `GET /v1/transactions/:id/verify` (signed-in) classified its target on
  `deletedAt` only. The 90-day content redaction sets `redactedAt` and leaves
  `deletedAt` null, so a customer's own row older than 90 days answered
  `verified: false` (a broken link). Both verify surfaces now share
  `isRowRedacted` in `routes/verify.ts`.
- The signed-in verify now gives the same `redaction_reason` text and the
  `deletion_reason` field as the public `/v1/verify`. `redactionReasonText`
  moved to module scope in `verify.ts` and is exported for both.
- `GET /v1/audit/:id` served a redacted row's emptied input with no notice.
  It now adds top-level `content_redacted`, `content_redacted_at`,
  `deletion_reason` and `content_redaction_notice` when the row is redacted.
  They sit outside `audit`, so the frontend `AuditRecord` shape is unchanged.

## Evidence
- New `routes/transactions.verify-redacted.integration.test.ts` (real DB, row
  redacted with the sweep's own `CUSTOMER_CONTENT_CLEAR_SQL`): 5 tests.
  Against origin/main 2 fail (verify reports broken; audit has no notice);
  against the cherry-pick alone 1 fails (no `deletion_reason`); with the full
  change all pass.
- Neighbours: verify, audit, transactions unit tests, audit-leak integration
  and post-deploy-regressions pass; `tsc --noEmit` clean.

## Next
- After merge: check `/health` shows the merge commit. No production row can
  be fetched without a customer token, so the live check is the deploy and the
  unchanged public `/v1/verify` on a known row.
