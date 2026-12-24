Intent: give every field a tool returns a published "how often it appears" level, where the code proves one.

Eleven manifests listed fields in `output_schema` without a level in `output_field_reliability`. The website shows "Not stated" for such a field, and the readiness check does not count the tool as ready.

| Tool | Field | Level | Why |
|---|---|---|---|
| `french-company-data` | `directors_truncated`, `total_directors` | guaranteed | computed from the list in every answer, false and 0 without directors |
| `uk-company-data` | `total_legal_representatives` | guaranteed | the length of the list, 0 without officers |
| `norwegian-company-data`, `polish-company-data` | `vat_number` | common | null when the record holds no number to build it from |
| `cookie-scan` | `consent_banner_text`, `third_party_domains`, `potential_issues` | common | null when the page analysis fails; the banner text is also null without a banner |
| `github-repo-analyze` | `bus_factor_estimate` | common | null when GitHub does not list the contributors |

Left out: five tools list a field they never return, so no level is true.

- `vat_number`: `au-company-data`, `lithuanian-company-data`, `singapore-company-data`, `swiss-company-data`, `us-company-data`. `singapore-company-data` also lists `company_name`; its answer has `entity_name` and `legal_name`.
- The honest fix is to drop the field from the schema. It was added in #35 because the bundle seed refuses a step that reads a field the source tool does not list. So check first which bundles read `$steps[0].vat_number` or `$steps[0].company_name` from these tools (Swiss and Singapore ones at least), and what those steps get today.
- PRs 1335 and 1319 already make the Singapore tool return and list `company_name`. Its `vat_number` stays open.

No test sweeps every manifest for gaps yet, because open PRs would fail it: 1326 (`errors_note` in `json-schema-validate` and `llm-output-validate`), 1327 (`registered` in `whois-lookup`), 1331 (`vat_number` in `french-company-data`), 1320 (`matches_by_kind` in `us-product-recall-search`) and 1307 (`performance_score_missing_reason` in `page-speed-test`). Add the sweep once those have a level.

The tools' answers and prices do not change. The startup sync copies the levels to the database, except for a tool the database files under compliance, KYB or KYC; that one waits for Petter's approval.

Evidence: `archive/receipts/2026-12-24-test-run-field-reliability-before.json` (main's manifests: 13 of 13 fail) and `archive/receipts/2026-12-24-test-run-field-reliability.json` (0 of 304). Three planted faults, all caught. Nothing was called live.
