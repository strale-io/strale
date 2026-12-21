Intent: fix the bundles the Google round-2 audit found broken (prices below cost, wrong input names, dead steps, deactivated tools) and add a static guard so they cannot return.

## What changed
- `apps/api/src/db/solution-catalogue.ts`, new `kyb-solution-builders.ts` (KYB/invoice builders moved out of `scripts/seed-kyb-solutions.ts`, which now imports them), `capabilities/package-security-audit.ts` (additive `license.spdx_list`).
- Startup block 0171 (`startup-migrations/blocks/0171-repair-broken-bundles.ts`, data in `startup-migrations/data/bundle-repairs-0171.ts`, ledger M110, run policy once) carries the changes to production; seed scripts never overwrite existing rows.
- Guard: `apps/api/src/db/solution-catalogue.integrity.test.ts` (price vs component sum, deactivated tools, step input keys vs manifests). Block test: `apps/api/src/lib/startup-migration-0171.test.ts`.
- Receipt: `archive/receipts/2026-12-21-test-run-bundle-integrity-round2.json`.

## Next
- After deploy, verify in production (GET /v1/solutions/<slug>): web3-vasp-check price 51, web3-protocol-health 18, invoice-process 83, the five delisted slugs absent, kyb-*-nl/it/pt take `vat_number`.
- ai-act-assess stays withheld (block 0153); relisting is Petter's call.
- Block 0171 may need renumbering if PRs holding 0168 to 0170 merge first (BLOCKS list, ledger id, test max).

## Review round 1 fixes (2026-12-21)
- Block 0171 closed step gaps with one UPDATE lowering every later step; Postgres checks the unique (solution_id, step_order) index row by row, so it can fail 23505 depending on plan. Now two passes (park above 1000, then row_number). Real-Postgres test `apps/api/src/lib/startup-migration-0171.pglite.test.ts` (@electric-sql/pglite, new devDependency of apps/api). Receipts: `archive/receipts/2026-12-21-test-run-bundle-0171-renumber-fail-before.json` (old SQL fails), `archive/receipts/2026-12-21-test-run-bundle-0171-renumber-pass-after.json`, `archive/receipts/2026-12-21-test-run-bundle-integrity-round2-fixes.json`.
- it/pt invoice-verify examples and labels now carry the country prefix (IT.../PT...); both company-data executors strip it. kyb-essentials/complete steps[0].vat_number: the Openapi resolver returns the bare vatCode for IT (and possibly PT), and enrichCompanyOutput returned early on any existing vat_number, so vat-validate got no prefix. Fixed in this PR: enrichCompanyOutput now prefixes a bare vat_number for mapped countries (Greece would be EL); bundle path only, the capabilities' own output is unchanged. Test `apps/api/src/capabilities/lib/enrich-company-output.test.ts`; receipts `archive/receipts/2026-12-21-test-run-enrich-vat-prefix-fail-before.json` and `...-pass-after.json`.
- component_sum_cents recomputed for ai-act-assess (25), web3-wallet-identity (6), company-intelligence-sdr (53); guard now requires equality except a frozen list of ~89 legacy bundles whose declared figure was never the step sum (kyc-*, kyb-*, invoice-verify-*, others). Open: those legacy figures are unexplained; decide whether to fix them.
- The ssl-certificate-chain executor already read `domain`; the website-health change is naming only.
