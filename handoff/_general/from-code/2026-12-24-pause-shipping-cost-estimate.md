Intent: pause shipping-cost-estimate until its prices have a source. Prepared so that Petter's yes is all it waits for: switching off a tool that earns money is Petter's decision. Not approved yet.

Branch `claude/pause-shipping-cost-estimate`. The coordinating session reviews and merges.

## Why

The 36 base prices in `apps/api/src/capabilities/shipping-cost-estimate.ts` (PostNord, DHL and UPS, by zone and service) and the steps for heavier parcels name no carrier price list, and none was found for them. Correcting the text around them would leave the prices as they are.

## What changed

- `shipping-cost-estimate` (EUR 0.15) is in DEACTIVATED. The boot sync clears is_active, visible and x402_enabled on the next deploy. Its manifest starts with "Currently unavailable.".
- New startup-migration block 0201 (ledger M141, run every boot), with the shape and guards of blocks 0181 and 0189. It records the reason and withholds any solution with the tool as a step. No solution in the catalogue or on sale has it (checked against the public list on 2026-12-24).
- Its reference-data row is set inactive.
- No price changed. No website page, guide, README or package text names the tool; the website and the public counts read the live catalogue.

## Before merging

1. Petter's yes, with the exact words recorded in a founder-approvals file under `docs/strategy/` and named in the DEACTIVATED entry.
2. Blocks 0199 and 0200 are held by other open branches. The block lists and the ledger will conflict with them; keep every entry, in number order.

## Relisting

Rebuild the prices from named carrier price lists whose terms permit the use. Then, in one change: remove the DEACTIVATED entry, add a later once-only block that switches the three flags on and clears the block 0201 reason (block 0178 is the pattern), drop "Currently unavailable." from the manifest, take the slug out of `DELISTED_AFTER_0124` in `startup-migrations.test.ts` and out of `PAUSED_COMPUTED` in `offline-contract.test.ts` (that test fails until the row is gone), and set the reference-data row active with its source and date.

## After deploy

- `GET /v1/capabilities/shipping-cost-estimate` answers 404 and `/x402/catalog` omits it.
- Run the workflow "Website daily rebuild" by hand once the deploy is verified, then check that `/tools/shipping-cost-estimate?x=1` answers 404 and the sitemap does not list it.
- The capability row carries the block 0201 reason with its three flags false (needs a database read).
