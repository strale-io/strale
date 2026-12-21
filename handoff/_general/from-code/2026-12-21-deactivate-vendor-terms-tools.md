Intent: switch off three paid tools whose vendor terms do not permit Strale's resale. Petter approved this on 2026-12-21 ("2-4 are ok").

Branch `claude/deactivate-vendor-terms-tools`. Builder lane; the master session opens the PR.

## What changed

- `us-sec-filings-extended`, `stock-quote` and `ticker-lookup` are in DEACTIVATED (`apps/api/src/capabilities/auto-register.ts`).
  - Each reason gives the vendor, the term that is the problem, and what relisting needs.
  - The boot sync clears is_active, visible and x402_enabled on the next deploy.
- New startup-migration block 0168 (`apps/api/src/startup-migrations/blocks/0168-deactivate-vendor-terms-tools.ts`, ledger M110, run every boot).
  - It follows block 0153's pattern for each slug: it writes the reason once the boot sync has cleared the flags, and only over no reason or a `vendor:` marker.
  - It withholds any solution that has one of the three as a step. The repository catalogue has none; the step covers bundles that exist only in production.
- `vendor-terms.ts`:
  - `api.sec-api.io` and `query1.finance.yahoo.com` are added to PROHIBITED_UPSTREAM_HOSTS.
  - `vendor-terms.data.json` gains `prohibited` records for both vendors, with quotes from the terms pages read on 2026-12-21.
- Manifests: all three descriptions now start with "Currently unavailable.". The three slugs are added to DELISTED_AFTER_0124.
- Docs:
  - `docs/strategy/2026-12-21-founder-approvals.md` gains a section for this approval. Cobalt is unchanged; its price is still Petter's choice.
  - DQ-30 gains an update note saying the sec-api route is closed.

## Evidence

- Receipts:
  - `archive/receipts/2026-12-21-test-run-deactivate-vendor-terms-tools.json` (after)
  - `archive/receipts/2026-12-21-test-run-deactivate-vendor-terms-tools-before.json` (fails with DEACTIVATED at origin/main)
- `vendor-terms.test.ts` also fails before the change, on the three executors that reach a prohibited host.

## Left alone, on purpose

These are history or cost-reporting references, as with the gdpr-fine-lookup and price-compare precedents:

- `free-upstreams.ts`, `backfill-maintenance-class.ts`, `seed-limitations.ts`, `sweep-denylist.ts`
- the sec-api-io probe in `dependency-manifest.ts` (zero cost, skipAuth)
- the frozen search fixture (`catalog-2026-10-26.json` and the golden query "stock price" → stock-quote). That gate measures ranking on a dated snapshot, which still holds eu-trademark-search, gdpr-fine-lookup and price-compare too.
- `packages/strale-capabilities/capabilities.json` (regenerated at publish; nothing published here)
- `config/vendors.yaml` sec-api-io stays `unknown`: the cross-checked vendor-state model needs its own batch.

## Next

- Rebuild us-sec-filings-extended on SEC EDGAR (data.sec.gov, efts.sec.gov) in a later lane, then relist.
- For stock-quote, relisting needs a licensed market-data source.
- After deploy, check the database: all three rows should have is_active, visible and x402_enabled false and carry the block 0168 reason. If a row already had another deliberate reason, the block leaves it as it was.
