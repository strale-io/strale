Intent: raise officer-pep-screen from €0.25 to €0.60, because one call can make five charged supplier lookups, which cost more than it sold for. Within the founder's standing yes for prices from €0.02 to €1.00 (AGENTS.md rule 2, DEC-20260815-A).

**Order.** Lands after #1304 (block 0193) and #1309. Without #1309 a momentary vendor failure can still make one call cost up to nine lookups, which €0.60 does not cover.

**What changed.** Startup block 0194 (ledger M134) sets `capabilities.price_cents` to 60 for officer-pep-screen, once, and only while it is still 25. The manifest and the strale-capabilities snapshot (source only, not published) say the same. No example, guide or price cap naming this tool was found. The tool is not on sale over x402 today; once it is, its x402 price follows `price_cents`.

**Component sums.** The seven bundles that run the tool (kyb-complete-no, -uk, -de, -fr, -at, -es, -gr) published a component sum of 195, a frozen figure that never matched their steps. `solution-catalogue.integrity.test.ts` requires the true sum once such a figure is touched, so the block sets it: no 166, uk 163, de 176, fr 166, at 161, es 161, gr 161, with pep-check at 20. The published figure therefore goes down although a step got dearer. Their price stays 250.

**Bundle check.** No bundle that runs the tool is priced below its worst-case supplier cost. Such a run makes at most nine screening lookups (sanctions two, pep one, adverse media one, officers five), about €0.90, against €2.50. In the code none of the registers these seven use bills per call; the German one has a free monthly quota. The closing AI summary adds roughly €0.05, an estimate.

**Assumptions.**
- €0.10 per lookup is the vendor's public first-tier price after 100 included lookups a month, read 2026-12-23 on dilisense.com. Which plan applies to us was not checked.
- The worst case for one officer screening is five charged lookups, €0.50. A connection that drops after the vendor answered may be charged once more. Payment fees are not included.

**Do not use** `POST /v1/admin/reprice` for this price: it also recomputes the price of every bundle that contains the tool.

**Tests.** `startup-migration-0194.pglite.test.ts` and `officer-pep-price.pglite.test.ts`. They passed locally before the commit, together with the block-order, catalogue and 0193 tests, but no receipt was written: a session hook then blocked further local test runs. The fail-before run (block's price write disabled) and the mutation runs are **not done**.

**After deploy.** `GET https://api.strale.io/v1/capabilities/officer-pep-screen` must show `price_cents: 60`, and `GET https://api.strale.io/v1/solutions/kyb-complete-de` price 250 with component sum 176. Then start the `web-daily-rebuild` workflow, as after #1304. A caller whose cap is between 25 and 59 cents is refused, without a charge, until they raise it.
