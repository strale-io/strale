Intent: raise pep-check from €0.05 to €0.20, because once the free monthly allowance is used each call costs more than it sells for. Within the founder's standing yes for prices from €0.02 to €1.00 (AGENTS.md rule 2, DEC-20260815-A).

**What changed.** Startup block 0193 (ledger M133) sets `capabilities.price_cents` to 20 for pep-check, once, and only while it is still 5. It also moves the published component sum of customer-risk-screen (45 to 60) and web3-counterparty-dd (49 to 64), which are kept equal to their steps' prices. No bundle's own price changes. x402 has no stored price: the gateway converts `price_cents` on every quote. The manifest, the bundle catalogue, CAPABILITIES_AND_QUALITY.md, the strale-capabilities snapshot (source only, not published) and the LangChain and Claude SDK examples state the new price.

**Price caps.** The comparison guide, `docs/ide-rules/strale-compliance.mdc` and the Claude SDK example called pep-check with `max_price_cents: 10`, which would now be refused. They say 30, like the sanctions examples beside them. Anyone who copied the old cap, or set any cap from 5 to 19, gets a refusal and no charge until they raise it.

**Left alone.** `per_call_price_eur` in `apps/api/coverage-matrix/` is not our sale price (sanctions-check and adverse-media-check do not match theirs either). hr-candidate-screen and kyb-complete-* carry older, frozen component sums.

**Numbering.** 0193 and M133 skip numbers reserved by open pull requests. The ledger check and the ordered block list accept gaps, but `startup-migrations.test.ts` pins the highest number, now 193. A pull request with a lower number must put its block before 0193 in `BLOCKS` and leave that pin at 193.

**Follow-up.** A per-call cost review of the other screening tools is under way on its own branches. hr-candidate-screen's published component sum (30) no longer matches its steps (75); the bundle price of 80 still covers them.

**Tests.** Fail-before, with the block's price write disabled: `archive/receipts/2026-12-23-test-run-pep-check-price-fail-before.json`. Pass-after: `archive/receipts/2026-12-23-test-run-pep-check-price-pass-after.json`.

**After deploy.** Check `/health` for the commit, then `GET https://api.strale.io/v1/capabilities/pep-check` must show `price_cents: 20`, `/x402/catalog` the converted price, and `GET https://api.strale.io/v1/solutions/customer-risk-screen` price 100 with component sum 60. Then start the `web-daily-rebuild` workflow: the site build that starts with the merge can read the API before the block has run, and would then show the old price, and a copy-paste call capped at it, until the nightly rebuild. Clients that load the catalogue at start and use its price as the cap (crewai-strale, semantic-kernel-strale) are refused, without a charge, until they reload.
