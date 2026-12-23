Intent: stop the Danish, Swedish, Polish and Austrian company tools from reading a bankrupt or liquidating company as active.

**Finding.** A company in bankruptcy or liquidation stays registered until it is removed. All four tools received the proceeding and still answered `active`. Poland was confirmed on the live register: RAFAKO and Getin Noble Bank (in bankruptcy) and Telewizja Polska (in liquidation) read `active` with the old code.

**Now:**
- `status` is `active` only when the register data shows no open proceeding. Otherwise it is `bankrupt`, `liquidation`, `restructuring` or `dissolved`. It is `unknown` when an entry does not settle it: a petition, interim measures, a merger in Sweden, or a missing field.
- A proceeding recorded as ended does not count. A closed or dissolved company keeps the status word it had; the category shows the proceeding.
- New fields: `registration_status` (not Austria), `legal_situation`, `legal_situation_code` (not Poland), `legal_situation_description`, `legal_situation_category`. Same names and words as the Belgian fix in PR 1271.
- `risk-narrative-generate` flags the new words without asking a model. That covers KYB Complete and Invoice Verify. KYB Essentials has no narrative step: its buyers see only the changed `status` and the new fields. `company-status-check` maps the new words too.
- When the status is `unknown`, the narrative states what the register lists and what is missing. Severity is medium when the source gave nothing to read, and high when there is an entry that does not settle it, as in PR 1271.
- The rules are in `apps/api/src/capabilities/lib/registry-legal-situation.ts`, with a row in `config/reference-data.yaml`.

**After merge:**
1. The boot-time manifest text sync writes the output schema, reliability and limitations to the database. No migration block is needed. Check that `capabilities.output_schema` for the four slugs has `legal_situation_category`.
2. Poland: call 0000034143 (expect `bankrupt`) and 0000028860 (expect `active`).
3. Sweden: call 556703-7485 (expect `active`). If healthy companies read `unknown`, Bolagsverket is sending an entry or an error marker the rules do not expect.
4. Austria: call FN 93363 z (expect `active`) and FN 230533 w (expect `dissolved`).
5. Denmark is hidden and its source is out of quota. Before showing it again, check that `creditbankrupt` is `false`, not empty, for a healthy company. If it is empty, every company reads `unknown`.
6. Recapture the tier-coverage fixtures, then raise `legal_situation_category` to `guaranteed`.
7. Once PR 1271 is in, the Belgian and the new helper share the status map and could be joined.

**Not verified:** no live Danish, Swedish or Austrian answer was seen. Bolagsverket's procedure code list and an Austrian Firmenbuch code table were not found, so those two also read the register's text.

**Next, not fixed (Germany, most urgent):** `normaliseStatus` in `german-company-data.ts` tests `includes("active")`, so OpenRegister's documented value `inactive` reads as `active` with `is_active: true`. The documented `insolvencies` array (each with `current_status`, `opened_at`, `closed_at`) is ignored. Source: https://docs.openregister.de/endpoint/company.md, read 2026-12-23. Found by reading the code and the documentation, not on a live answer.

**Next, not fixed:** the Openapi.com tools (NL, PT, HU, LU, MT, RO, BG, CY) receive `activityStatus` values such as `BANKRUPTCY` and `IN LIQUIDATION` and turn them into `unknown`, which the narrative does not flag. Italy's `CESSATA` also becomes `unknown`. See the pull request.

Receipts: `archive/receipts/2026-12-23-test-run-insolvency-status-gaps-before.json` (old code, 90 fail) and `archive/receipts/2026-12-23-test-run-insolvency-status-gaps.json` (all pass). Review fixes: `archive/receipts/2026-12-23-test-run-insolvency-status-gaps-review-before.json` (first version, some fail) and `archive/receipts/2026-12-23-test-run-insolvency-status-gaps-review.json` (all pass).

The Zapier package keeps a copy of the Swedish tool's schema (`packages/zapier-strale/test/fixtures/schemas.json`). It has no generator, so it was rebuilt from the manifest with the test's own `structuralSchema` function. Do the same after any later change to that manifest.

The Quiet Material opening study (`design/brand-kit/quiet-material/opening/`) also hashes the Swedish manifest. After any edit to that file, run its `build.mjs`, then its `verify.mjs` with a Playwright path; `design:check` fails until both are done.
