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
