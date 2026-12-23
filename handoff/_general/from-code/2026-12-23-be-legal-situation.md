Intent: stop `belgian-company-data` from reading a bankrupt or liquidating Belgian company as active.

**Finding, confirmed in the provider's own API file** (https://cbeapi.be/docs/api.json, read 2026-12-23): `status: active` "includes enterprises in dissolution, liquidation or bankruptcy, which stay active until formally closed". The answer is in `juridical_situation` and `juridical_situation_code`, which the tool dropped.

**Now:**
- `status` is `active` only when the legal situation is an ordinary one. Otherwise it is `bankrupt`, `liquidation`, `dissolved`, `restructuring` or `inactive`. It is `unknown` when the legal situation is missing, not on the list, or inconclusive (a merger, for example). A closed registration (`stopped`, `deleted`) keeps its value.
- New fields: `registration_status` (the provider's own word), `legal_situation`, `legal_situation_code`, `legal_situation_description`, `legal_situation_category`, `data_as_of`.
- `risk-narrative-generate`, and so KYB Essentials, KYB Complete and Invoice Verify for Belgium, reports it as "The Belgian register shows the legal situation ...", without asking a model.
- The code list is in `apps/api/src/capabilities/lib/belgian-legal-situation.ts`, with a row in `config/reference-data.yaml`.

**After merge:**
1. The boot-time manifest text sync writes the output schema, reliability and limitations to the database. No migration block is needed.
2. Make one live call for 0417497106 and check that `legal_situation_code` is present and `status` is `active`. If the provider leaves the code out, every Belgian company reads `unknown` and the known-answer test fails.
3. In the same call, read `data_as_of`. The provider's free plan is a monthly snapshot; a paid plan is daily. Which plan Strale has is not verified.
4. Recapture the tier-coverage fixture with a key (`capture-tier-fixtures.ts --slug belgian-company-data`), then raise `legal_situation_category` to `guaranteed`.

**Not verified:** no live answer was seen (tests use made-up companies in the documented shape). FPS Economy's own code list sits behind a bot check and was not read; two other published copies agree.

**Same gap in other countries (not fixed):** see the pull request.

Receipts: `archive/receipts/2026-12-23-test-run-be-legal-situation-before.json` (old code, 17 of 19 fail) and `archive/receipts/2026-12-23-test-run-be-legal-situation.json` (all pass).
