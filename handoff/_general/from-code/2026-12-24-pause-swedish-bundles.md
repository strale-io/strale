Intent: take four Swedish company-check bundles off sale until the Swedish company register answers our requests again, and say exactly how to put them back.

**This is a pause until Bolagsverket answers us again, not a retirement.** Startup block 0197 (ledger M137) switches off `kyc-sweden`, `kyb-essentials-se`, `kyb-complete-se` and `invoice-verify-se`, on the wallet and on x402. Prices, steps and texts are untouched. The single lookup `swedish-company-data` stays on sale: a failed call is not charged and it recovers by itself (PR 1337).

**Why.** Since 22 December the register's sign-in service answers our requests with a "Request Rejected" page.

Measured in a local run (real routes and production steps, that page fed to the lookup, every other check made to answer). `main` and `main` with PR 1315 gave the same result:

| Bundle | Only the organisation number | With optional details | Checks that answered when it was charged |
|---|---|---|---|
| `kyc-sweden` | not charged | €1.50, only if a `vat_number` is sent, which its input list does not mention | VAT number |
| `kyb-essentials-se` | not charged | €1.50 with a VAT number | VAT number |
| `kyb-complete-se` | not charged | €2.50, for example with a domain | the ones about what the buyer sent, plus a written summary |
| `invoice-verify-se` | not charged | €2.50, for example with an IBAN and VAT number | the same |

Whenever a buyer was charged, the company record, the sanctions check and the adverse-media check had not run. The wallet answer says `partial` and names the failed step; the x402 answer is a 200 with an `errors` list and no status.

**A fifth bundle is still on sale and is not in this change: `vendor-onboard` (€1.50).** It also starts with the Swedish lookup, but takes the company name from the buyer, so its sanctions check runs. In the same local run (on `main`) it charged €1.50 with only the required details, without the company record. A wrong or foreign organisation number does the same, so that fault does not depend on the outage. A separate pull request makes the bundles refuse to charge without a company record.

**How to put them back.** Only once `swedish-company-data` answers again: its scheduled known-answer tests pass, and a real call returns a company record. Then add a new startup block (next free number, run policy `once`, own ledger key, shape of block 0197):

```sql
UPDATE solutions
   SET is_active = true, x402_enabled = true, deactivation_reason = NULL, updated_at = now()
 WHERE slug IN ('kyc-sweden', 'kyb-essentials-se', 'kyb-complete-se', 'invoice-verify-se')
   AND deactivation_reason = <SWEDISH_BUNDLES_0197_REASON>
```

The reason guard leaves alone a bundle that someone has since switched off for another reason. Block 0197 runs once and does not pause them again; `startup-migration-0197.pglite.test.ts` holds that. Do not edit block 0197. No automatic sweep or seed can put them back, because the reason is a deliberate one.

**After merge.**
1. Look for `0197_pauseSwedishBundles` in the boot log: "4 Swedish bundle(s) paused".
2. `GET /v1/solutions/<slug>` answers 404 for the four, and `/x402/catalog` no longer lists them.
3. The website drops the pages and redirects their addresses to `/tools#bundled` at the next daily rebuild (03:17 UTC), or at once with the `web-daily-rebuild.yml` workflow. No website code change is needed.

**Left as they are.** The readme files of `strale-mcp`, both SDKs and the LangChain and Semantic Kernel packages use `kyb-essentials-se` as their example. That example answers 404 during the pause. Changing them for users means publishing packages, which is Petter's decision. The API reference examples now name `kyb-essentials-uk`.

Receipts: `archive/receipts/2026-12-24-test-run-pause-swedish-bundles.json` and `…-round-2.json` (block 0197 against the real schema, first version and current) and `archive/receipts/2026-12-24-test-run-pause-swedish-bundles-registry.json` (the block list). The charging and off-sale runs used a throwaway test against a local database; it is not in the repository.

If the register answers again before this is merged, close the pull request instead.
