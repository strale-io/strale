Intent: raise officer-pep-screen from €0.25 to €0.60, because one call can make five charged supplier lookups and the old price did not reflect that. Within the founder's standing yes for prices from €0.02 to €1.00 (AGENTS.md rule 2, DEC-20260815-A).

**Start: 1 January 2027, for every account.** The block runs when the API boots and reads no date, so the merge is the start: merge on 1 January 2027 itself, not before 00:00 UTC (01:00 Stockholm). #1304 (block 0193) and #1309 are merged.

**Way back.** Branch `claude/officer-pep-price-back` (no pull request yet) holds startup block 0207 (ledger M147), which sets 60 back to 25 once, with the seven component sums and the manifest. To use it: merge main into the branch, open the pull request, get it reviewed and merge it. A revert of this change alone does not move the live price.

**What changed.** Startup block 0194 (ledger M134) sets `capabilities.price_cents` to 60 for officer-pep-screen, once, and only while it is still 25. The manifest and the strale-capabilities snapshot (source only, not published) say the same. No example, guide or price cap naming this tool was found. The tool is not on sale over x402 today; once it is, its x402 price follows `price_cents`.

**Component sums.** The seven bundles that run the tool (kyb-complete-no, -uk, -de, -fr, -at, -es, -gr) published a component sum of 195, a frozen figure that never matched their steps. `solution-catalogue.integrity.test.ts` requires the true sum once such a figure is touched, so the block sets it: no 166, uk 163, de 176, fr 166, at 161, es 161, gr 161, with pep-check at 20. The published figure therefore goes down although a step got dearer. Their price stays 250.

**Bundle check.** The seven bundles that run the tool were checked against their worst case and need no price change. Such a run makes at most nine screening lookups (sanctions two, pep one, adverse media one, officers five). In the code none of their registers bills per call; the German one has a free monthly quota.

**Assumption.** Only HTTP 200 answers are charged, as the vendor's public error documentation says. A connection that drops after the vendor answered may be charged once more.

**Do not use** `POST /v1/admin/reprice` for this price: it also recomputes the price of every bundle that contains the tool.

**Tests.** Fail-before, with the block's price write disabled: `archive/receipts/2026-12-23-test-run-officer-pep-price-fail-before.json`. Pass-after: `archive/receipts/2026-12-23-test-run-officer-pep-price-pass-after.json`.

**After deploy.** `GET https://api.strale.io/v1/capabilities/officer-pep-screen` must show `price_cents: 60`, and `GET https://api.strale.io/v1/solutions/kyb-complete-de` price 250 with component sum 176. Then start the `web-daily-rebuild` workflow, as after #1304. A caller whose cap is between 25 and 59 cents is refused, without a charge, until they raise it. So is a client that loads the catalogue at start and uses its price as the cap (crewai-strale, semantic-kernel-strale), until it reloads.
