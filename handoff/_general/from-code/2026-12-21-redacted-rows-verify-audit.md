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

## Website
- The audit-record page (`apps/web/src/pages/audit.astro`) shows its own
  notice when the API answers `content_redacted: true`. `removalNotice` in
  `apps/web/src/lib/audit-record.ts` picks the words by `deletion_reason`: only
  `content_retention_purge` says "after N days" (N from
  `facts.static.pii_retention_days`); an erasure or account closure says the
  customer asked; anything else says the content was removed. A second
  reviewer caught the first version saying "90 days" for every reason.

## Evidence
- New `routes/transactions.verify-redacted.integration.test.ts` drives both
  routes against a real database, the row emptied by the sweep's own
  `CUSTOMER_CONTENT_CLEAR_SQL`. Before the fix:
  `archive/receipts/2026-12-21-test-run-verify-redacted-rows-before.json`
  (2 failing). With the fix, with neighbours:
  `archive/receipts/2026-12-21-test-run-verify-redacted-rows-after.json`.
- Website: `apps/web/test/functional-pages.test.ts` gains the
  `contentRedacted` cases; it fails on the old `auditOutcome` and passes on the
  new one. `astro check` clean.
- Fresh read-only reviewer: PASS. Its LOW notes taken: the notice names the
  input fingerprint and latencies; receipts cited here. Left: signed-in verify
  still lacks `chain.redacted_by_reason` (older than this change).

## Next
- After merge: check `/health` shows the merge commit and the website deploy
  serves the new notice markup on /audit. No production row can
  be fetched without a customer token, so the live check is the deploy and the
  unchanged public `/v1/verify` on a known row.
