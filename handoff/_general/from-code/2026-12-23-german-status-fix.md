Intent: stop the German company tool from selling closed or insolvent companies as active, and give the nine Openapi.com company tools the source's own warning.

**Finding.**
- `german-company-data` tested `includes("active")`, so OpenRegister's documented value `inactive` read as `active`. Its documented `insolvencies` list was never read. The tool is on sale at €0.20.
- The Openapi.com tools (NL, PT, HU, LU, MT, RO, BG, CY, IT) turned `BANKRUPTCY`, `IN LIQUIDATION`, `CESSATA` and others into `unknown`, dropped the wording and said `is_active: false`. None of the nine is on sale (public catalogue, 2026-12-23).

**Now:**
- Values are matched whole against each provider's published list. Anything else is `unknown`, never `active`.
- Same fields and words as PR 1271 and PR 1305: `registration_status`, `legal_situation` (the source's wording), `legal_situation_code` (always null here), `legal_situation_description`, `legal_situation_category`.
- German `liquidation` now reads `liquidation`; it read `terminated` before.
- The rules are in `apps/api/src/capabilities/lib/provider-company-status.ts`.

**Judgement calls:**
- German proceedings marked `lifted` or `discontinued` read `unknown`. The source does not say whether the company recovered or its assets were distributed. PR 1305 reads an ended proceeding as active; it can, because those registers show a dissolution separately. A German company that came out of insolvency will therefore read `unknown`.
- Consumer insolvency and discharge of remaining debt concern a private person, so the source's word is not passed on.
- Every unclear entry is a high finding in the narrative, a dormant company at the Openapi.com tools included. Only a missing status is medium.
- `ACTIVE (INSOLVENCY PROCEEDINGS)` reads `unknown` with the wording, not `bankrupt`: Openapi.com has a separate `BANKRUPTCY` value.

**After the review (PASS WITH NITS at 3eeebda0):**
- A German company listed as active reads `unknown` when the same answer shows a current liquidator or insolvency administrator, a merger into another company, or a name that ends in a mark of liquidation ("i.L.", "in Liquidation", "in Abwicklung"). A past office, an absorbed company or "Liquid" inside a name changes nothing.
- Ended insolvencies show their closing date. A pending petition is shown before older, ended entries.
- A refusal for lack of assets stays `unknown`; the description says that a final one normally dissolves a limited company (GmbHG § 60(1) no. 5).
- Italy's status list has no value for proceedings. The tool says so, and an active company with a past end date or a name ending in "in liquidazione" reads `unknown`. `taxCodeCeased` is not used: its documentation calls it a boolean and shows a timestamp.

**Done after PR 1305 landed** (it replaced PR 1273):
1. `risk-narrative-generate.ts` flags every status except `active` by rule for the German and the nine Openapi.com tools. `lib/registry-legal-situation.ts` words the unclear cases.
2. `config/reference-data.yaml` has a row for `PROVIDER_COMPANY_STATUS_AS_OF`.
3. `provider-company-status.test.ts` builds KYB Complete and Invoice Verify for Germany, takes the context each sends to the narrative, and checks six situations against a stubbed model that passes everything.

**After merge:**
1. The boot-time manifest sync writes the schemas; no migration block. Check that `capabilities.output_schema` for `german-company-data` has `legal_situation_category`.
2. On the next real German call, check that a healthy company still reads `active`.
3. Recapture the tier-coverage fixtures, then raise `legal_situation_category` to `guaranteed`.

**Not verified:** no live OpenRegister or Openapi.com answer was requested. Neither provider defines its values one by one, so the German meanings follow the Insolvency Code sections named in the file.

Receipts: `archive/receipts/2026-12-23-test-run-german-status-fix-before.json` (old code, 157 of 158 fail) and `archive/receipts/2026-12-23-test-run-german-status-fix.json` (all pass). For the narrative: `archive/receipts/2026-12-23-test-run-german-status-fix-narrative-before.json` (63 of 447 fail) and `archive/receipts/2026-12-23-test-run-german-status-fix-narrative.json` (all pass). For the review fixes: `archive/receipts/2026-12-23-test-run-german-status-fix-signs-before.json` and `archive/receipts/2026-12-23-test-run-german-status-fix-signs.json`.
