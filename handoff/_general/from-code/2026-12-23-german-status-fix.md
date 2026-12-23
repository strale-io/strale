Intent: stop the German company tool from selling closed or insolvent companies as active, and give the nine Openapi.com company tools the source's own warning.

**Finding.**
- `german-company-data` tested `includes("active")`, so OpenRegister's documented value `inactive` read as `active`. Its documented `insolvencies` list was never read. The tool is on sale at €0.20.
- The Openapi.com tools (NL, PT, HU, LU, MT, RO, BG, CY, IT) turned `BANKRUPTCY`, `IN LIQUIDATION`, `CESSATA` and others into `unknown`, dropped the wording and said `is_active: false`. None of the nine is on sale (public catalogue, 2026-12-23).

**Now:**
- Values are matched whole against each provider's published list. Anything else is `unknown`, never `active`.
- Same fields and words as PR 1271 and PR 1273: `registration_status`, `legal_situation` (the source's wording), `legal_situation_code` (always null here), `legal_situation_description`, `legal_situation_category`.
- German `liquidation` now reads `liquidation`; it read `terminated` before.
- The rules are in `apps/api/src/capabilities/lib/provider-company-status.ts`.

**Judgement calls:**
- German proceedings marked `lifted` or `discontinued` read `unknown`. The source does not say whether the company recovered or its assets were distributed. PR 1273 reads an ended proceeding as active; it can, because those registers show a dissolution separately. A German company that came out of insolvency will therefore read `unknown`.
- Consumer insolvency and discharge of remaining debt concern a private person, so the source's word is not passed on.
- `ACTIVE (INSOLVENCY PROCEEDINGS)` reads `unknown` with the wording, not `bankrupt`: Openapi.com has a separate `BANKRUPTCY` value.

**Must land before merge** (waits for PR 1273, which changes the same files):
1. `risk-narrative-generate.ts`: the new words for the German and Openapi.com tools, and `unknown`. Until then a German `bankrupt` or `liquidation` is not flagged by rule in KYB Complete and Invoice Verify.
2. `config/reference-data.yaml`: a row for `PROVIDER_COMPANY_STATUS_AS_OF`. `refdata:check` fails without it.
3. A test that both German bundles flag the new words by rule.

**After merge:**
1. The boot-time manifest sync writes the schemas; no migration block. Check that `capabilities.output_schema` for `german-company-data` has `legal_situation_category`.
2. On the next real German call, check that a healthy company still reads `active`.
3. Recapture the tier-coverage fixtures, then raise `legal_situation_category` to `guaranteed`.

**Not verified:** no live OpenRegister or Openapi.com answer was requested. Neither provider defines its values one by one, so the German meanings follow the Insolvency Code sections named in the file.

**Next, not fixed:** `us-company-data` reads any SEC entity type as `active`. `lithuanian-company-data` gives `is_active: true` for a bankrupt company, although its `status` shows the bankruptcy.

Receipts: `archive/receipts/2026-12-23-test-run-german-status-fix-before.json` (old code, 157 of 158 fail) and `archive/receipts/2026-12-23-test-run-german-status-fix.json` (all pass).
