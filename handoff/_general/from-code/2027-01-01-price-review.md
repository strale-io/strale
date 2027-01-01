Intent: lower the price of nine tools that cost far more than the same job elsewhere, and announce four increases for 1 February 2027. All prices are within the founder's standing yes of €0.02 to €1.00 (AGENTS.md rule 2, DEC-20260815-A).

**Merge the input limits first** (branch `claude/input-limits-ai-tools`). `canadian-company-data` at €0.10 relies on its 1,000-character limit. This branch already contains that one.

**What changed.** Startup block 0216 (ledger M155) moves each price once, and only while it is still the old one. The manifests and the strale-capabilities snapshot (source only, not published) say the same.

| Tool | Old | New | Most a call costs us |
|---|---|---|---|
| google-search | €0.10 | €0.03 | €0.0024, one search credit, two if more than 10 results count double |
| backlink-check | €0.15 | €0.05 | €0.0024, the same |
| keyword-rank-check | €0.15 | €0.05 | €0.0024, the same |
| screenshot-url | €0.05 | €0.02 | no supplier; our own browser |
| whois-lookup | €0.05 | €0.02 | free registry services |
| canadian-company-data | €0.80 | €0.10 | €0.002, one short AI call when a name is sent as free text |
| japanese-company-data | €0.80 | €0.10 | free official register |
| ted-procurement | €0.50 | €0.10 | free official source |
| company-enrich | €0.50 | €0.15 | €0.093, if every byte of a full-length site were a token; an ordinary long English site about €0.04 |

The search supplier's public pages give the price per credit but not whether a request for more than 10 results takes two credits. The table assumes it does, and includes VAT.

**company-enrich** now cuts what it reads from a site by size in bytes (50,000 for the home page, 30,000 for the about page, 85,000 with the page's own metadata). An English site is read as far as before. A Chinese or Japanese one is read for about a third as many characters, still more than 15,000.

**Left at €0.50: invoice-extract.** A photo or a normal invoice costs about €0.02, but a PDF has no page limit, and one that fills the AI's reading window costs about €0.20. That is above two thirds of the planned €0.20. With a page limit of 30 checked before the AI call, the worst case would be about €0.10 and €0.20 would hold.

**Bundles.** No bundle price changes. `GET /v1/solutions/<slug>` publishes `component_sum_cents` beside the steps and their prices. Block 0216 sets it to the true sum for every bundle that runs one of the nine tools. Most of them carried a round figure from when they were added, which never was the sum, so some go down a lot (kyb-essentials-ca from 100 to 35). No page or text states a saving.

**To go back, one tool:** `POST /v1/admin/reprice` with `{"slug": "...", "price_cents": <old price>}`. It moves the price and the bundle sums at once, and leaves bundle prices alone. **All nine:** copy block 0216 under a new number with every `from` and `to` swapped, and merge it with the old manifest prices. Reverting the pull request alone does not move a live price. Either way it is a price increase, so Terms section 11 wants a row in `apps/web/src/content/price-changes.ts` on the website first.

## Due 1 February 2027: the four increases

Announced in `apps/web/src/content/price-changes.ts`, shown on strale.io/pricing. The increases themselves are not built yet.

| Tool | Now | From 1 February |
|---|---|---|
| insolvency-check | €0.02 | €0.05 |
| pii-redact | €0.03 | €0.05 |
| risk-narrative-generate | €0.05 | €0.10 |
| hs-code-lookup | €0.03 | €0.05 |

1. In the last week of January, check that the notice is on strale.io/pricing. Without it the prices may not go up.
2. Build a startup block on the model of 0216, with the manifests, the strale-capabilities snapshot and the bundle sums in `solution-catalogue.ts` and `kyb-solution-builders.ts`. A block reads no date: merge it on 1 February, not before 00:00 UTC (01:00 Stockholm).
3. Bundles with these tools keep their price. Run `solution-catalogue.integrity.test.ts`: it fails if the parts of a bundle now cost more than the bundle. Look first at `web-extract-clean` (pii-redact), and at the UK bundles, which run both insolvency-check and risk-narrative-generate.
4. With the higher prices the length limits can go up in the same change: pii-redact from 8,000 to about 12,000 characters, risk-narrative-generate from 12,000 to about 30,000. `ai-input-cost.test.ts` decides the exact figures.
5. Start the `web-daily-rebuild` workflow after the deploy.

**After this deploy.** `GET /v1/capabilities/google-search` must show `price_cents: 3`, `/v1/capabilities/company-enrich` 15, and `/v1/solutions/kyb-essentials-ca` price 150 with `component_sum_cents` 35. Then start `web-daily-rebuild`, so that the tool pages show the new prices, and check strale.io/pricing#price-changes.
