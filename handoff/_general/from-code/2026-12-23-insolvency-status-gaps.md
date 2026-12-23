Intent: stop the Danish, Swedish, Polish and Austrian company tools from reading a bankrupt or liquidating company as active.

**Finding.** A company in bankruptcy or liquidation stays registered until it is removed. All four tools received the proceeding and still answered `active`. Poland was confirmed on the live register: RAFAKO and Getin Noble Bank (in bankruptcy) and Telewizja Polska (in liquidation) read `active` with the old code.

**Now:**
- `status` is `active` only when the register data shows no open proceeding. Otherwise it is `bankrupt`, `liquidation`, `restructuring` or `dissolved`. It is `unknown` when an entry does not settle it: a petition, interim measures, a merger in Sweden, or a missing field. In Poland also: a business suspended now, a bankruptcy or restructuring whose recorded end does not say that an arrangement was approved, a registered name that still says "w upadłości", "w likwidacji" or "w restrukturyzacji" when no open proceeding is recorded, and a bankruptcy petition refused under article 13 of the Bankruptcy Law because the assets do not cover the costs. The last one is read from section 4 of the extract.
- A Polish proceeding is left out only when its end text says in words that the arrangement was approved (zatwierdzenie układu), or, for arrangement proceedings under the law before 2016, that they were completed (ukończenie). Any word of doubt (nie-, brak, bez-, oddal-, zmian-, wstrzym- and others) or any other text, an empty one included, gives `unknown`. So does a completed bankruptcy: its assets were distributed (article 368 of the Bankruptcy Law). An end closes an opening only when its entry number is the same or higher. In Austria, a Konkurs lifted after the assets were distributed or for lack of assets, or with only a paragraph number as the reason, and a coded entry without text, give `unknown`.
- A closed or dissolved company keeps the status word it had; the category shows the proceeding.
- New fields: `registration_status` (not Austria), `legal_situation`, `legal_situation_code` (not Poland), `legal_situation_description`, `legal_situation_category`. Same names and words as the Belgian fix in PR 1271.
- `risk-narrative-generate` flags the new words without asking a model. That covers KYB Complete and Invoice Verify. KYB Essentials has no narrative step: its buyers see only the changed `status` and the new fields. `company-status-check` maps the new words too.
- When the status is `unknown`, the narrative states what the register lists and what is missing. Severity is medium when the source gave nothing to read or the business is only suspended, and high for every other entry that does not settle it.
- The rules are in `apps/api/src/capabilities/lib/registry-legal-situation.ts`, with a row in `config/reference-data.yaml`.

**Live Polish check, 2026-12-23.** The final rules were run over 276 still-registered companies from the free official register, 257 picked at random and 19 chosen, mostly for a known proceeding: 240 `active`, 11 `liquidation`, 8 `bankrupt`, 1 `restructuring`, 16 `unknown`. The 16 are 13 suspended businesses, one discontinued bankruptcy, one refused petition and one company whose name still says "w restrukturyzacji". Another 21 companies had a suspension that ended, and none of them reads `unknown`. In the random part alone: 235 `active`, 9 `liquidation`, 1 `bankrupt`, 12 `unknown`, all 12 suspended. KRS 0000053415, bankrupt since 2020 after a first case was discontinued in 2019, reads `bankrupt`. The extracts hold personal data and were deleted after the count.

**One Polish reading to know about.** KRS 0000048341 has an open restructuring entry (case GR 6/2024) and an approved arrangement of 17.12.2025 filed under the separate arrangement element (case GRp 3/2024, same court). Approval ends a restructuring (article 324 of the Restructuring Law), so such an end closes the earlier restructuring. The company's name still says "w restrukturyzacji", so it reads `unknown`. That the two case numbers belong to the same case is an inference; the register does not link them.

**Personal data.** The Danish limitations now say that a bankruptcy status can concern a sole trader, as PR 1271 did for Belgium.

**After merge:**
1. The boot-time manifest text sync writes the output schema, reliability and limitations to the database. No migration block is needed. Check that `capabilities.output_schema` for the four slugs has `legal_situation_category`.
2. Poland: call 0000034143 (expect `bankrupt`) and 0000028860 (expect `active`).
3. Sweden: call 556703-7485 (expect `active`). If healthy companies read `unknown`, Bolagsverket is sending an entry or an error marker the rules do not expect.
4. Austria: call FN 93363 z (expect `active`) and FN 230533 w (expect `dissolved`).
5. Denmark is hidden and its source is out of quota. Before showing it again, check that `creditbankrupt` is `false`, not empty, for a healthy company. If it is empty, every company reads `unknown`.
6. Recapture the tier-coverage fixtures, then raise `legal_situation_category` to `guaranteed`.
7. The Belgian helper (PR 1271) and this one share the status map and could be joined.

**Not verified:** no live Danish, Swedish or Austrian answer was seen. Bolagsverket's procedure code list and an Austrian Firmenbuch code table were not found, so those two also read the register's text.

**Known limits:**
- Denmark: `creditbankrupt` sent as 0, 1 or text gives `unknown`. A name with the wording before the legal form ("X i likvidation ApS") reads `active`.
- Sweden: "Övertagande i fusion", the healthy company taking over another, would read `unknown` with a high flag. It is not confirmed that Bolagsverket lists the acquirer.
- Poland: section 4 entries about a temporary court supervisor are not read. `likwidacjaPZ` and compulsory-administrator entries get a description, but no live example was seen.
- Austria: the insolvency of a partner, and a declaration that the company is void, give `unknown`.

**Next, not fixed (Germany, most urgent):** `normaliseStatus` in `german-company-data.ts` tests `includes("active")`, so OpenRegister's documented value `inactive` reads as `active` with `is_active: true`. The documented `insolvencies` array (each with `current_status`, `opened_at`, `closed_at`) is ignored. Source: https://docs.openregister.de/endpoint/company.md, read 2026-12-23. Found by reading the code and the documentation, not on a live answer.

**Next, not fixed:** the Openapi.com tools (NL, PT, HU, LU, MT, RO, BG, CY) receive `activityStatus` values such as `BANKRUPTCY` and `IN LIQUIDATION` and turn them into `unknown`, which the narrative does not flag. Italy's `CESSATA` also becomes `unknown`. See the pull request.

Receipts: `archive/receipts/2026-12-23-test-run-insolvency-status-gaps-before.json` (old code, 90 fail) and `archive/receipts/2026-12-23-test-run-insolvency-status-gaps.json` (all pass). Review fixes: `archive/receipts/2026-12-23-test-run-insolvency-status-gaps-review-before.json` (first version, some fail) and `archive/receipts/2026-12-23-test-run-insolvency-status-gaps-review.json` (all pass). Second review: `archive/receipts/2026-12-23-test-run-insolvency-status-gaps-review2-before.json` (23 fail) and `archive/receipts/2026-12-23-test-run-insolvency-status-gaps-review2.json` (all pass). Third review: `archive/receipts/2026-12-23-test-run-insolvency-status-gaps-review3-before.json` (46 fail) and `archive/receipts/2026-12-23-test-run-insolvency-status-gaps-review3.json` (all pass). Fourth review: `archive/receipts/2026-12-23-test-run-insolvency-status-gaps-review4-before.json` (30 fail) and `archive/receipts/2026-12-23-test-run-insolvency-status-gaps-review4.json` (all pass); with five more doubtful phrases, `archive/receipts/2026-12-23-test-run-insolvency-status-gaps-review4-final-before.json` (35 fail) and `archive/receipts/2026-12-23-test-run-insolvency-status-gaps-review4-final.json` (all pass).

The Zapier package keeps a copy of the Swedish tool's schema (`packages/zapier-strale/test/fixtures/schemas.json`). It has no generator, so it was rebuilt from the manifest with the test's own `structuralSchema` function. Do the same after any later change to that manifest.

The Quiet Material opening study (`design/brand-kit/quiet-material/opening/`) also hashes the Swedish manifest. After any edit to that file, run its `build.mjs`, then its `verify.mjs` with a Playwright path; `design:check` fails until both are done.
