Intent: put us-company-data-cobalt back on sale now that its matching, billing and deadline fixes are merged and live (#1253, #1255, 7db20ce5). Petter approved relisting "only after the fix is verified and all relevant checks pass". His approval covers no Geoapify change and no deletion of fleet credentials; neither was touched.

Branch: `claude/cobalt-relist`, draft PR. Not marked ready, not merged. No paid Cobalt call, no production database, no secret.

## What the pause had changed, and how each part is undone

The pause (#1251, c07c509c) shipped no startup block and wrote no `deactivation_reason`. The boot sync for `DEACTIVATED` only cleared `is_active`, `visible` and `x402_enabled`, and it only ever deactivates.

- `capabilities/auto-register.ts`: DEACTIVATED entry removed.
- New block 0178 (ledger M118; 0176/M116 and 0177/M117 are claimed by #1259 and #1260): switches the three flags back on. It matches only the paused shape (all three off, no reason, lifecycle `active`), acts once through its own ledger row, and writes a `capability_promotion` event. With `COBALT_API_KEY` unset it sets `is_active` only and marks the row with block 0170's marker, so 0170 lists it later.
- Ledger `known_overlaps`: M118 added for each column it shares.
- Manifest description: replaced "Currently unavailable." with text saying a no-match or ambiguous answer is charged. The boot text sync publishes it, with the limitations from #1253 and #1255.
- `config/vendors.yaml`: new `active` entry. `platform-facts.ts`: `us_company_registry` is "Cobalt Intelligence" again. `docs/project/VENDORS.md` regenerated.

Test evidence: `archive/receipts/` `*-test-run-cobalt-relist.json` and `*-test-run-cobalt-relist-description.json`.

## Merge order

#1259 and #1260 edit the same files (BLOCKS, run-policy, ledger, max-block assertion). Whichever merges later resolves them; BLOCKS stays in number order.

## Still to do after deploy

- `GET /v1/capabilities/us-company-data-cobalt` answers 200 with the new description; `/x402/catalog` offers it.
- One live paid lookup (about USD 2) to confirm the key and the endpoint.
- Readiness, validate-capability and smoke checks need the database and were not run.
