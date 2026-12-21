# Audit Report: Tool Output Fields — Promised vs Returned

**Date:** 2026-12-22  
**Branch:** `google/output-fields-audit`  
**Scope:** All 361 capability manifests (`manifests/*.yaml`) compared against their executors (`apps/api/src/capabilities/<slug>.ts`, plus active `providers/*.ts` and delegated composers under `apps/api/src/lib/`). Read-only static audit; no live API calls or database reads.

---

## Executive Summary

Every one of the **361** capability manifests was checked (`360` with matching `.ts` executors, `1` deactivated manifest `credit-report-summary` with no executor). Across the catalog, **buyer code built from `output_schema`, `output_field_reliability`, or `expected_fields` will break in four distinct failure classes**, ranked below from most certain crash to least:

| Rank | Failure Class | Scope Found | Buyer Impact |
|---|---|---|---|
| **P0** | Promised / `guaranteed` fields **never returned** (wrong name/spelling) + broken cross-country canonical alias blocks | **7** caps with `guaranteed` fields never returned; **8** company-data caps with silently-`undefined` DEC-20260518-A canonical aliases; **4** caps with non-guaranteed schema fields never returned | **100% breakage** — `output.<field>` is `undefined` on every call |
| **P1** | **Number-vs-string / object-vs-string type mismatches** & falsy-zero `\|\| null` coercions | **2** confirmed code/schema type conflicts (`danish-company-data.employee_range`, `xml-to-json.json`); **3** `guaranteed` numeric fields turning `0` into `null`; ~65 unvalidated LLM JSON outputs | `TypeError` or strict JSON/Zod/Pydantic validation failure |
| **P2** | **`guaranteed` fields omitted** on valid 200 OK branches | **29** capabilities (**93** field-instances): **8** on normal happy-path modes/fallbacks, **21** on valid not-found/invalid/unsupported 200 OK returns | `undefined` / crash whenever caller hits a second mode, single-hit, or negative result |
| **P3** | **`guaranteed` fields set to `null`** (explicit `null`, nullable fallbacks, or LLM `"or null"`) | **16** caps (**29** fields) with explicit literal `null` on a branch; **57+** caps with nullable fallbacks (`?? null` / `\|\| null`) on non-nullable schema types; **9** LLM caps whose prompt explicitly permits `null` for `guaranteed` fields | `TypeError` when calling string/number/object methods without null guards |
| **P4** | **Undocumented returned fields** & manifest-internal inconsistencies | **861+** returned field-instances across **202+** capabilities never mentioned anywhere in the manifest; **176** fields in `output_field_reliability`/`expected_fields` missing from `output_schema.properties` | Fails strict validators (`additionalProperties: false`); hides fields from generated SDK types |

**Top 3 findings to fix first:**
1. **Six capabilities promise `guaranteed` fields under old/renamed keys that their executors never return** (`sql-explain`, `schema-migration-generate`, `sql-optimize`, `google-search`, `australian-company-data`, `annual-report-extract`), plus `beneficial-ownership-lookup` still asserts dead `query`/`lookup_date` keys in `expected_fields`.
2. **Eight EU/Nordic company-data executors silently drop DEC-20260518-A canonical aliases (`primary_registration_id`, `date_incorporated`, `registered_address`) to `undefined` on every call** because a copy-pasted alias chain omits country-specific key names (`cvr_number`, `business_id`, `siren`, `registry_code`, `oib`/`mbs`, `cro_number`, `company_code`, `start_date`, `creation_date`).
3. **Normal happy-path calls omit `guaranteed` fields in high-traffic tools** — notably `dangerous-goods-classify` omitting `matches` and `total_matches` whenever there is an exact single match (contradicting its own `CAPABILITY_OUTPUT_CONTRACTS` comment), `charity-lookup-uk` omitting all 4 `guaranteed` fields on name searches, `sitemap-parse` omitting all 3 `guaranteed` fields on `<sitemapindex>` files, and `currency-convert`/`exchange-rate` returning `date` instead of `rate_date` and omitting `rate_source` when `from === to`.

---

## P0 — Promised Fields Never Returned (100% Breakage)

### P0-A. `guaranteed` Fields That Never Exist on Any Code Path (7 capabilities)

In every case below, a buyer reading `output_schema.properties` or `output_field_reliability` gets `undefined` on 100% of calls. Notably, `sql-explain`, `schema-migration-generate`, `sql-optimize`, and `annual-report-extract` already have regenerated `output_schema.example` blocks showing the real keys while `properties` and `output_field_reliability` still advertise the dead names.

| Capability | Promised Field (`guaranteed`) | Manifest Location | Returned Instead (Executor Location) | Notes |
|---|---|---|---|---|
| `sql-explain` | `tables`, `operations`, `plain_english` | `manifests/sql-explain.yaml:37-42,75-77` | `tables_referenced`, `steps`, `explanation` (`apps/api/src/capabilities/sql-explain.ts:27-38`) | Zero overlap with 3 of 4 `guaranteed` fields (`expected_fields` L58 already tests `tables_referenced`). |
| `schema-migration-generate` | `migration_up`, `migration_down` | `manifests/schema-migration-generate.yaml:39-42,89-90` | `up_sql`, `down_sql`, `migration` (`apps/api/src/capabilities/schema-migration-generate.ts:33-43`) | `expected_fields` L66-76 tests `up_sql`/`down_sql`, while `properties` & `output_field_reliability` still promise `migration_up`/`migration_down`. |
| `sql-optimize` | `improvements` | `manifests/sql-optimize.yaml:42-43,89` | `changes_made`, `estimated_improvement`, `index_recommendations` (`apps/api/src/capabilities/sql-optimize.ts:30-41`) | `improvements` is never returned on any path. |
| `google-search` | `total_results_estimate` | `manifests/google-search.yaml:133-134,172` | `result_count` (`apps/api/src/capabilities/google-search.ts:109`) | Executor returns `result_count` (a number), never `total_results_estimate` (declared `string`). |
| `australian-company-data` | `abn`, `acn` | `manifests/australian-company-data.yaml:30-33,74-75` | `registration_number`, `address`, `registration_date`, `industry`, `directors` (`apps/api/src/capabilities/australian-company-data.ts:34` -> `apps/api/src/capabilities/lib/browserless-extract.ts:304-313`) | Calls generic `extractCompanyFromText()` prompt which has no `abn` or `acn` keys. *(Manifest L6 marks capability "Currently unavailable".)* |
| `annual-report-extract` | `employees` | `manifests/annual-report-extract.yaml:45-46,102` | `number_of_employees` (`apps/api/src/capabilities/annual-report-extract.ts:47`) | Manifest `example` L42 already shows `number_of_employees`. *(Executor L106 notes capability is deactivated per DEC-20260421-SE-B.)* |
| `beneficial-ownership-lookup` | `query`, `lookup_date` (`expected_fields`) | `manifests/beneficial-ownership-lookup.yaml:70-72,79-81` | `company_name`, `jurisdiction`, `company_number`, etc. (`apps/api/src/capabilities/beneficial-ownership-lookup.ts:43-51,73-84`) | `output_schema` and `output_field_reliability` were patched via `CAPABILITY_OUTPUT_CONTRACTS`, but `test_fixtures.known_answer.expected_fields` still demands `query` and `lookup_date` (`not_null`, `guaranteed`). |

### P0-B. Broken Cross-Country Canonical Aliases (DEC-20260518-A) — Always `undefined` (8 capabilities)

Eight company-data executors share a copy-pasted post-processing block intended to populate canonical cross-country fields (`primary_registration_id`, `date_incorporated`, `registered_address`) via `??` fallback chains:

```ts
if (o.primary_registration_id === undefined)
  o.primary_registration_id = (o.company_number ?? o.registration_number ?? o.uen ?? o.fn_number ?? o.ico ?? o.krs_number ?? o.org_number ?? o.cnpj ?? o.reg_number);
if (o.date_incorporated === undefined)
  o.date_incorporated = (o.incorporation_date ?? o.registered_date ?? o.registration_date ?? o.founded ?? o.uen_issue_date ?? o.registered_at);
```

Because the candidate list misses country-specific property names, the assignment evaluates to `undefined` (dropped during JSON serialization) on **100% of calls**:

| Capability | Broken Canonical Field | Executor Line | Actual Field Name in Output (Line) | Status / Note |
|---|---|---|---|---|
| `finnish-company-data` | `primary_registration_id` | `apps/api/src/capabilities/finnish-company-data.ts:264` | `business_id` (`finnish-company-data.ts:208`) | Active flagship Nordic registry |
| `french-company-data` | `primary_registration_id`, `date_incorporated` | `apps/api/src/capabilities/french-company-data.ts:155,163` | `siren` (`L56`), `creation_date` (`L63`) | Active flagship EU registry |
| `estonian-company-data` | `primary_registration_id`, `date_incorporated` | `apps/api/src/capabilities/estonian-company-data.ts:321,329` | `registry_code` (`L263`); no incorporation date field returned | Active EU registry |
| `croatian-company-data` | `primary_registration_id` | `apps/api/src/capabilities/croatian-company-data.ts:168` | `oib`, `mbs`, `mb` (`L108-110`) | Active EU registry |
| `irish-company-data` | `primary_registration_id` | `apps/api/src/capabilities/irish-company-data.ts:211` | `cro_number` (`irish-company-data.ts:165`) | Active EU registry |
| `lithuanian-company-data` | `primary_registration_id`, `registered_address` | `apps/api/src/capabilities/lithuanian-company-data.ts:247,254` | `company_code` (`L226`); no `address` field returned | Active EU registry |
| `slovenian-company-data` | `date_incorporated` | `apps/api/src/capabilities/slovenian-company-data.ts:176` | No incorporation date field returned | Active EU registry |
| `danish-company-data` | `primary_registration_id`, `date_incorporated` | `apps/api/src/capabilities/danish-company-data.ts:151,159` | `cvr_number` (`L83`), `start_date` (`L88`) | *(Quarantined `visible: false`, `manifests/danish-company-data.yaml:11`.)* |

### P0-C. Non-Guaranteed `output_schema.properties` Fields Never Returned (4 capabilities)

| Capability | Declared in `output_schema.properties` | Manifest Line | Executor Evidence |
|---|---|---|---|
| `singapore-company-data` | `company_name`, `vat_number` | `manifests/singapore-company-data.yaml:37,39` | `apps/api/src/capabilities/singapore-company-data.ts:135-170` returns `entity_name` (L136) and `legal_name` (L156), never `company_name` or `vat_number`. |
| `au-company-data` | `vat_number` | `manifests/au-company-data.yaml:35` | `apps/api/src/capabilities/au-company-data.ts:134-148` never returns `vat_number` (Australia uses ABN/GST). |
| `lithuanian-company-data` | `vat_number` | `manifests/lithuanian-company-data.yaml:38` | `apps/api/src/capabilities/lithuanian-company-data.ts:225-260` never sets `vat_number` and does not call `enrichCompanyOutput`. |
| `swiss-company-data` | `vat_number` | `manifests/swiss-company-data.yaml:44` | `apps/api/src/capabilities/providers/swiss-company-data.ts:76-93` never returns `vat_number` (and `enrich-company-output.ts:30` explicitly excludes CH). |

---

## P1 — Number-vs-String / Object-vs-String Type Mismatches & Falsy-Zero Coercions

### P1-A. Confirmed Type Mismatches

1. **`danish-company-data` — `employee_range` declared `string`, returns `number`:**
   - `manifests/danish-company-data.yaml:110-111` declares `employee_range: { type: string }`.
   - `apps/api/src/capabilities/danish-company-data.ts:89` returns `employee_range: data.employees || null` directly from `cvrapi.dk`, which sends an integer (confirmed by `manifests/danish-company-data.yaml:93`, `employee_range: 33167`). Calling `.split()` or `.trim()` on `employee_range` throws a `TypeError`. *(Note: `visible: false` at manifest L11.)*
2. **`xml-to-json` — `json` declared `object` (`guaranteed`), can return `string` or `null`:**
   - `manifests/xml-to-json.yaml:27-28,51-54,76` declares `json` as `type: object`, `reliability: guaranteed`.
   - `apps/api/src/capabilities/xml-to-json.ts:147,163-168` returns a bare `string` for tagless text (confirmed by `manifests/xml-to-json.yaml:22`, `json: test`), or `null` for empty/comment-only/declaration-only XML.
3. **Missing `type` in `output_schema.properties` vs `expected_fields`:**
   - `manifests/secure-random.yaml:129` omits `type` on `values`, while `expected_fields` (`L154`) asserts `type: array`.
   - `manifests/api-mock-response.yaml:60` declares `body: {}` (untyped), while `example` (`L30-56`) is an object.

### P1-B. Falsy-Zero `|| null` Coercion Bugs on `guaranteed` Numeric Fields

Using `|| null` instead of `?? null` (or `Number.isFinite(...)`) silently converts valid `0` values into `null`:

- **`address-geocode`**: `apps/api/src/capabilities/address-geocode.ts:159-160` (`latitude: parseFloat(r.lat) || null`, `longitude: parseFloat(r.lon) || null`) vs `manifests/address-geocode.yaml:25-28,64-65` (`number`, `guaranteed`) — any location on the equator (`0°`) or prime meridian (`0°`, e.g., Greenwich) returns `null`.
- **`address-validate`**: `apps/api/src/capabilities/address-validate.ts:131-132` (`latitude: parseFloat(r.lat) || null`, `longitude: parseFloat(r.lon) || null`) vs `manifests/address-validate.yaml:36-39,76-77` (`number`, `guaranteed`) — identical bug.
- **`uk-filing-events`**: `apps/api/src/capabilities/uk-filing-events.ts:153` (`total_filings: filingsData.total_count || null`) vs `manifests/uk-filing-events.yaml:71` (`guaranteed`) — a company with `0` filings returns `null` instead of `0`.

### P1-C. Unvalidated LLM Numeric Fields (Structural Risk)

Across **65** LLM-backed executors (`extractJsonWithLlm` / raw `JSON.parse`), numeric fields declared as `number`/`integer` in `output_schema.properties` undergo no runtime coercion or schema validation. Several prompt templates use prose strings as placeholders in their JSON schema examples (e.g. `apps/api/src/capabilities/gdpr-fine-lookup.ts:72-73`, `annual-report-extract.ts:42-47`, `invoice-extract.ts:71-74`, `salary-benchmark.ts:75-77`, `employer-review-summary.ts:66-67`, `eu-court-case-search.ts:70`). While some prompts add a prose reminder (`gdpr-fine-lookup.ts:76` `"Amounts should be numbers, not strings"`), there is no runtime guard against Claude returning `"100000"` instead of `100000`. *(Unable to confirm live failure rate without calling paid APIs.)*

*(Note: `website-carbon-estimate.ts:143,146` uses unary `+co2GramsPerView.toFixed(4)` and `+annualCo2Kg.toFixed(2)`, which coerces back to `number` in JS — verified NOT a bug.)*

---

## P2 — `guaranteed` Fields Omitted on Valid 200 OK Branches (29 capabilities, 93 field-instances)

Only fields explicitly marked `guaranteed` in `output_field_reliability` or with `reliability: guaranteed` in `test_fixtures.known_answer.expected_fields` are counted here (`operator: not_null` with `reliability: common` is excluded).

### P2-A. Omitted on Normal Happy-Path Modes / Fallbacks (8 capabilities — Highest Risk)

| Capability | Omitted `guaranteed` Fields (Manifest Line) | Trigger Branch & Executor Line | What the Branch Returns Instead |
|---|---|---|---|
| `dangerous-goods-classify` | `matches` (`L60`), `total_matches` (`L61`) | Exact single match (`matches.length === 1`) at `apps/api/src/capabilities/dangerous-goods-classify.ts:279-290` | `{ query, match }` — directly contradicts `apps/api/src/lib/capability-output-contracts.ts:122-125` which claims `matches`/`total_matches` are always present! |
| `charity-lookup-uk` | `latest_income` (`L88`), `status` (`L89`), `charity_name` (`L90`), `charity_number` (`L91`) | Name search mode at `apps/api/src/capabilities/charity-lookup-uk.ts:62-72` | `{ search_term, results_count, charities: [...] }` — completely different shape from number-lookup mode. |
| `uk-disqualified-director-check` | `query` (`L101`), `total_results` (`L102`), `candidates` (`L103`) | `officer_id` detail mode (both 404 and 200) at `apps/api/src/capabilities/uk-disqualified-director-check.ts:67-93` | `{ mode: "detail", officer_id, found, ... }` — omits all 3 search-mode guaranteed fields. |
| `sitemap-parse` | `total_urls` (`L123`), `sample_urls` (`L124`), `top_path_segments` (`L125`) | Sitemap index (`<sitemapindex>`) at `apps/api/src/capabilities/sitemap-parse.ts:102-110` | `{ url, type: "sitemap_index", child_sitemaps, child_count }`. |
| `currency-convert` | `rate_source` (`L128`), `rate_date` (`L129`) | Same currency (`from === to`) at `apps/api/src/capabilities/currency-convert.ts:13-16` | `{ amount, from, to, converted_amount, rate: 1, date }` — returns `date` instead of `rate_date` (spelling drift on branch) and omits `rate_source`. |
| `exchange-rate` | `rate_source` (`L82`), `rate_date` (`L83`) | Same currency (`from === to`) at `apps/api/src/capabilities/exchange-rate.ts:11-14` | `{ from, to, rate: 1, inverse_rate: 1, date }` — same `date`-vs-`rate_date` omission. |
| `barcode-lookup` | `nutrition` (`L110`) on UPCitemdb hit; `brand` (`L107`), `nutrition` (`L110`), `product_name` (`L111`) on miss | Fallback UPCitemdb source at `apps/api/src/capabilities/barcode-lookup.ts:136-146` and not-found at `L168-174` | UPCitemdb hit lacks `nutrition`; miss returns `{ barcode, found: false, message }`. |
| `flight-status` | `status` (`L90`), `airline` (`L91`), `arrival` (`L92`), `departure` (`L93`) | Fallback when `AVIATIONSTACK_API_KEY` is unset at `apps/api/src/capabilities/flight-status.ts:79-93` | `{ flight_number, airline_code, airline_name, flight_num, note, tracking_urls }` — completely disjoint schema. *(Manifest L6 notes "Currently unavailable".)* |

### P2-B. Omitted on Valid 200 OK Negative / Invalid / Unsupported / Down-Host Branches (21 capabilities)

These executors return HTTP 200 with a reduced error/negative payload instead of throwing or populating `null` placeholders, while their manifests mark the positive-branch fields `guaranteed`:

| Capability | Omitted `guaranteed` Fields (Manifest Line) | Return Branch in `apps/api/src/capabilities/<slug>.ts` | Branch Condition |
|---|---|---|---|
| `age-verify` | `age_years` (`L71`), `age_months` (`L72`), `age_days` (`L73`), `meets_minimum` (`L74`), `minimum_age_checked` (`L75`), `reference_date` (`L78`) | `L11-18`, `L30-37` | Invalid DOB format or future DOB (`date_of_birth_valid: false`). |
| `api-health-check` | `status_code` (`L96`), `schema_valid` (`L97`), `response_body` (`L98`) | `L88-96` | Network / fetch failure (`is_healthy: false`). |
| `bank-bic-lookup` | `country` (`L64`), `bank_name` (`L65`), `is_head_office` (`L66`) | `L70-73`, `L84-87` | Invalid BIC format or unknown country code (`valid: false`). |
| `beneficial-ownership-lookup` | `beneficial_owners` (`L73`, `expected_fields`), `data_source` (`L76`, `expected_fields`) | `L43-52` | Non-GB jurisdiction (`supported_jurisdiction: false`). *(Note: `output_field_reliability` L90,L93 already downgraded both to `common`.)* |
| `company-id-detect` | `best_match` (`L56`, `expected_fields`), `all_matches` (`L63`, `expected_fields`) | `L79-87` | No format detected (`detected: false`). *(Note: `output_field_reliability` already uses `common`; `expected_fields` still says `guaranteed`.)* |
| `container-track` | `status` (`L90`) | `L479-495` | Carrier not supported for live tracking. |
| `credit-score-band` | `system_name` (`L73`), `band` (`L74`), `universal_risk_level` (`L75`), `next_band_threshold` (`L78`), `points_to_next` (`L80`), `score_range` (`L81`) | `L73-78` (unknown system), `L82-88` (out-of-range score, keeps `system_name`) | Unknown scoring system or out-of-range score. |
| `cron-explain` | `next_runs` (`L109`), `explanation` (`L110`), `field_breakdown` (`L111`) | `L16-19` | Invalid cron field count (`is_valid: false`). |
| `cz-bank-account-validate` | `prefix` (`L102`), `account` (`L103`), `bank_code` (`L104`), `prefix_checksum_ok` (`L105`), `account_checksum_ok` (`L106`), `checksum_algorithm` (`L107`) | `L12-19` | Invalid account format (`is_valid: false`). |
| `cz-birth-number-validate` | `normalized` (`L114`), `birth_year` (`L116`), `birth_month` (`L117`), `birth_day` (`L118`), `gender` (`L119`), `date_valid` (`L120`), `has_check_digit` (`L121`), `checksum_ok` (`L122`) | `L12-19` | Invalid birth number format (`is_valid: false`). |
| `cz-ico-validate` | `checksum_algorithm` (`L74`) | `L12-20` | Invalid IČO format (`is_valid: false`). |
| `date-parse` | `day` (`L86`), `year` (`L87`), `month` (`L88`), `iso_date` (`L89`), `day_of_week` (`L90`), `is_ambiguous` (`L91`) | `L127` | Unparseable date (`parsed: false`). |
| `email-reputation-score` | `domain` (`L62`), `provider_type` (`L63`) | `L45-54` | Invalid email format (`email_valid: false`). |
| `iban-to-bank` | `country_name` (`L64`), `bank_code` (`L65`) | `L67-70`, `L74-77` | Unknown country code or wrong IBAN length (`valid_iban: false`). |
| `incoterms-explain` | `incoterm` (`L101`), `version` (`L102`), `published_by` (`L103`) | `L470-480` | Unknown Incoterm code (`{ error, available_codes, available_terms }`). |
| `insolvency-check` | `has_insolvency_proceedings` (`L81`, `expected_fields`) | `L62-72` (not found), `L139-148` (non-GB country) | Company not found or unsupported country. *(Note: `output_field_reliability` already uses `common`.)* |
| `phone-normalize` | `e164` (`L87`), `type` (`L88`), `country_code` (`L90`), `national_format` (`L91`), `international_format` (`L92`) | `L16-23` | Unparseable phone (`valid: false`). |
| `phone-type-detect` | `is_toll_free` (`L94`), `is_premium` (`L95`) | `L15-26` | Unparseable phone (`phone_type: "unknown"`). |
| `timezone-lookup` | `utc_offset` (`L60`), `utc_offset_hours` (`L61`), `is_dst` (`L62`), `current_local_time` (`L63`) | `L94-102` | Unresolved query (`found: false`). |
| `uptime-check` | `redirected` (`L87`) | `L60-70` | Host unreachable / timeout (`status: "down"`). |
| `vat-format-validate` | `country_code` (`L87`), `country_name` (`L88`), `format_valid` (`L89`) | `L58-65` (all 3), `L74-82` (`country_name`, `format_valid`) | Missing country prefix or unsupported country (`valid: false`). |

---

## P3 — `guaranteed` Fields Returned as `null`

### P3-A. Explicitly Set to Literal `null` on a Valid Code Path (16 capabilities, 29 fields)

The first **12** capabilities below declare a **non-nullable** type (`string`, `number`, `integer`, `boolean`, or untyped) in `output_schema.properties` AND mark the field `guaranteed`, yet explicitly return `null`:

| Capability | `guaranteed` Field (Manifest Line, Schema Type) | Executor Line | When `null` Is Returned |
|---|---|---|---|
| `address-geocode` | `latitude` (`L64`, `number`), `longitude` (`L65`, `number`), `display_name` (`L66`, `string`) | `apps/api/src/capabilities/address-geocode.ts:142-144` | Nominatim returns 0 results (`found: false`). |
| `address-validate` | `formatted_address` (`L74`, `string`), `latitude` (`L76`, `number`), `longitude` (`L77`, `number`) | `apps/api/src/capabilities/address-validate.ts:97,99-100` | Nominatim returns 0 results (`valid: false`). |
| `phone-validate` | `e164` (`L72`, `string`), `national_format` (`L73`, `string`), `international_format` (`L74`, `string`), `country_code` (`L75`, `string`), `country_name` (`L76`, untyped) | `apps/api/src/capabilities/phone-validate.ts:41-45` | Unparseable phone number (`valid: false`). |
| `domain-age-check` | `age_days` (`L66`, `integer`), `age_years` (`L67`, `number`), `is_new` (`L70`, `boolean`) | `apps/api/src/capabilities/domain-age-check.ts:255,257` | RDAP/WHOIS yields no creation date. |
| `name-parse` | `first_name` (`L81`, `string`), `last_name` (`L82`, `string`) | `apps/api/src/capabilities/name-parse.ts:33` | Single-token or unparseable name path. |
| `cz-ico-validate` | `normalized` (`L72`, `string`) | `apps/api/src/capabilities/cz-ico-validate.ts:15` | Invalid IČO format (`is_valid: false`). |
| `id-number-validate` | `checksum_valid` (`L76`, `boolean`) | `apps/api/src/capabilities/id-number-validate.ts:218` | Country/format with no checksum algorithm. |
| `phone-type-detect` | `country_code` (`L96`, `string`) | `apps/api/src/capabilities/phone-type-detect.ts:23` | Unparseable phone (`phone_type: "unknown"`). |
| `timezone-lookup` | `timezone` (`L59`, `string`) | `apps/api/src/capabilities/timezone-lookup.ts:98` | Unresolved query (`found: false`). |
| `uptime-check` | `status_code` (`L88`, `integer`) | `apps/api/src/capabilities/uptime-check.ts:64` | Host unreachable / timeout (`status: "down"`). |
| `api-health-check` | `response_body` (`L98`, untyped) | `apps/api/src/capabilities/api-health-check.ts:131` | `responseBody` initialized `null` when response body is empty/non-JSON. |
| `llm-output-validate` | `parsed_output` (`L97`, untyped) | `apps/api/src/capabilities/llm-output-validate.ts:81` | `parsed` is `null` when input JSON fails parsing. |

*(Four additional capabilities explicitly return `null` for `guaranteed` fields, though their `output_schema.properties` already uses a nullable union `["...", "null"]` — lower breakage risk, still conflicts with the `guaranteed` = non-empty convention in `capability-output-contracts.ts:28`: `cz-unreliable-vat-payer` `manifests/cz-unreliable-vat-payer.yaml:137,139-140` / `cz-unreliable-vat-payer.ts:205,207-208`; `insolvency-check` `manifests/insolvency-check.yaml:88` / `insolvency-check.ts:145`; `ip-risk-score` `manifests/ip-risk-score.yaml:81` / `ip-risk-score.ts:57`; `uk-cop-check` `manifests/uk-cop-check.yaml:199` / `uk-cop-check.ts:143`; plus `company-status-check` `manifests/company-status-check.yaml:62-69` / `apps/api/src/lib/company-status/compose.ts:364-365` where `registry_status_raw` and `company_name` can be `null`.)*

### P3-B. Nullable Fallbacks (`?? null` / `|| null` / `: null`) on `guaranteed` Non-Nullable Fields (57 capabilities)

Every capability below marks one or more fields `guaranteed` (with a non-nullable schema type) while its executor explicitly falls back to `null` when upstream data or parsing omits the value:

- **Company & Compliance Registries (14):** `au-company-data` (`manifests/au-company-data.yaml:98,102,131,136` / `au-company-data.ts:139-141,144` — `entity_type`, `state`, `postcode`, `last_updated`), `beneficial-ownership-lookup` (`mL86` / `tsL45` — `company_name`), `brazilian-company-data` (`manifests/brazilian-company-data.yaml:107` / `brazilian-company-data.ts:55` — `status`), `charity-lookup-uk` (`mL88,90` / `tsL88,96` — `charity_name`, `latest_income`), `croatian-company-data` (`mL72,83,87,98,116,120,131-139` / `tsL106-120` — 13 fields), `cz-company-data` (`mL166,169-170,172` / `tsL265,268-269,271` — `legal_form_code`, `registration_date`, `last_updated`, `primary_source`), `greek-company-data` (`mL81,85,96,121` / `tsL174-176,178` — `vat_number`, `afm`, `business_type`, `registration_date`), `latvian-company-data` (`mL146,158` / `tsL263,267` — `postal_index`, `atvk_code`), `lei-lookup` (`manifests/lei-lookup.yaml:100,102` / `lei-lookup.ts:167,170` — `jurisdiction`, `status`), `lithuanian-company-data` (`mL103,108-109` / `tsL228,233-234` — `legal_form`, `status_date`, `registration_date`), `slovak-company-data` (`mL180,182` / `tsL216,218` — `registration_date`, `source_register`), `swedish-company-data` (`mL187,192` / `tsL262-263` — `company_type`, `company_type_code`), `swiss-company-data` (`manifests/swiss-company-data.yaml:112-118` / `apps/api/src/capabilities/providers/swiss-company-data.ts:77-83` — `company_name`, `uid`, `ehraid`, `legal_form`, `legal_form_id`, `status`), `company-industry-classify` (`mL55` / `tsL60` — `company_name`).
- **Financial, Crypto & Regulatory Filings (10):** `crypto-price` (`mL103` / `tsL46` — `market_cap_usd`), `credit-score-band` (`mL78` / `tsL104` — `next_band_threshold` is `null` in the top band!), `eth-address-validate` (`mL92` / `tsL45` — `is_zero_address`), `sec-edgar-filings` (`mL121` / `tsL100` — `name`), `sec-filing-events` (`mL63,67,71,75,78` / `tsL176-180` — `ticker`, `exchange`, `sic`, `sic_description`, `state`), `sepa-xml-validate` (`mL103` / `tsL391` — `message_type`), `stock-quote` (`mL95-96,98-99` / `tsL47,51,53-54` — `price`, `change`, `volume`, `change_percent`), `ticker-lookup` (`mL101` / `tsL32` — `top_match`), `uk-filing-events` (`mL71` / `tsL153` — `total_filings`), `bank-bic-lookup` (`mL64-65` / `tsL97` — `country`, `bank_name`).
- **Property, Government & Research Data (9):** `clinical-trials-search` (`mL99` / `tsL120` — `status_filter`), `fda-safety-search` (`mL109` / `tsL113,154` — `classification`), `nl-bag-address` (`mL99` / `tsL86` — `nummeraanduiding_id`), `nl-energy-label` (`mL79,82,85,92,102,110,113,135-138,142,144-145,147,152` / `tsL78-95` — 16 fields!), `nl-housing-stats` (`mL70` / `tsL117` — `housing_stock`), `nl-woz-value` (`mL75,78,81` / `tsL111-113` — `previous_year`, `previous_woz_value_eur`, `year_over_year_change_pct`), `paper-details` (`mL105-107` / `tsL96,98-99` — `openalex_id`, `title`, `publication_year`), `public-holiday-lookup` (`mL177` / `tsL89` — `next_upcoming`), `cve-details` (`mL118-120,122` / `tsL64-66,68` — `published`, `last_modified`, `status`, `description`).
- **Developer, Web, Validation & Utility Tools (24):** `address-validate` (`mL74,76-77` / `tsL121,131-132`), `api-health-check` (`mL97` / `tsL129` — `schema_valid`), `barcode-lookup` (`mL107,110-111` / `tsL102-103,113,141-142`), `cz-bank-account-validate` (`mL102` / `tsL26` — `prefix` is `null` for accounts without a prefix!), `date-parse` (`mL86-88` / `tsL142-144`), `document-ocr` (`mL141` / `tsL282` — `mean_confidence`), `isbn-validate` (`mL75` / `tsL89` — `isbn13`), `jwt-decode` (`mL96-98` / `tsL43,45,50` — `algorithm`, `expires_at`, `is_expired` are `null` for JWTs without `exp`!), `linkedin-url-validate` (`mL81` / `tsL157` — `accessible`), `meta-extract` (`mL130-131` / `tsL56,121` — `title`, `feeds`), `name-parse` (`mL81-82` / `tsL110,112`), `npm-package-info` (`mL109,111-112` / `tsL102-103,112` — `license`, `latest_version`, `weekly_downloads`), `package-security-audit` (`mL90,93,105,114-115` / `tsL154-155,162,173,208`), `pdf-extract` (`mL74` / `tsL106` — `source_url` is `null` when passed base64 PDF!), `phone-normalize` (`mL88,90` / `tsL33,35`), `phone-type-detect` (`mL96` / `tsL47`), `phone-validate` (`mL75-76` / `tsL74-75`), `pypi-package-info` (`mL142` / `tsL50` — `summary`), `redirect-trace` (`mL116` / `tsL144`), `shipping-track` (`mL81` / `tsL91` — `best_match`), `ssl-check` (`manifests/ssl-check.yaml:210` / `ssl-check.ts:55` — `issuer`), `timezone-lookup` (`mL59` / `tsL147`), `url-health-check` (`mL92` / `tsL106` — `ssl_valid`), `url-to-text` (`mL83-84` / `tsL123-124` — `language`, `meta_description`).

### P3-C. LLM Prompts Explicitly Permitting `null` for `guaranteed` Fields (9 capabilities)

| Capability | `guaranteed` Fields (Manifest Line) | Prompt Instruction in Executor |
|---|---|---|
| `annual-report-extract` | `revenue_sek` (`L106`), `profit_sek` (`L104`), `total_assets_sek` (`L108`), `equity_sek` (`L103`) | `apps/api/src/capabilities/annual-report-extract.ts:42-46` (`"number or null"`) |
| `business-license-check-se` | `f_skatt` (`L97`), `moms_registered` (`L100`) | `apps/api/src/capabilities/business-license-check-se.ts:129-130` (`true/false or null`) |
| `commit-message-generate` | `body` (`L84`) | `apps/api/src/capabilities/commit-message-generate.ts:29` (`"optional longer description or null"`) |
| `company-tech-stack` | `frontend_framework` (`L133`), `cdn` (`L130`), `hosting_provider` (`L132`) | `apps/api/src/capabilities/company-tech-stack.ts:139,143-144` (`"string or null"`) |
| `contract-extract` | `effective_date` (`L124`), `payment_terms` (`L123`) | `apps/api/src/capabilities/contract-extract.ts:115,118` (`"date or null"`, `"string or null"`) |
| `employer-review-summary` | `overall_rating` (`L79`), `recommend_percent` (`L81`) | `apps/api/src/capabilities/employer-review-summary.ts:66-67` (`"number ... or null"`) |
| `job-posting-analyze` | `salary_range` (`L122`) | `apps/api/src/capabilities/job-posting-analyze.ts:67` (`{"min": <number or null>, ...}`) |
| `patent-search` | `total_found` (`L190`) | `apps/api/src/capabilities/patent-search.ts:45` (`<number or null>`) |
| `salary-benchmark` | `median_salary` (`L78`), `p25` (`L75`), `p75` (`L76`) | `apps/api/src/capabilities/salary-benchmark.ts:75-77` (`"number or null"`) |

---

## P4 — Undocumented Returned Fields & Manifest-Internal Drift

### P4-A. Fields Returned by Code That Manifests Never Mention Anywhere (861+ fields across 202+ capabilities)

Static scanning of the 341 parsed executors found **861** top-level field-instances across **202** capabilities that are returned at runtime but absent from `output_schema.properties`, `output_field_reliability`, AND `test_fixtures.known_answer.expected_fields`. Manual inspection of the remaining 19 executors adds further instances (including `ssl-check` returning 9 undocumented fields at `ssl-check.ts:56-69`, `brazilian-company-data` returning 7 at `brazilian-company-data.ts:52,54,57-60,65`, `lei-lookup` returning 6 at `lei-lookup.ts:168-169,171-173,180`, `code-review` returning 5 at `code-review.ts:39,52-53,93-94`, and the Evidence Tier company-data blocks below).

**Largest clusters (exact executor line numbers):**
- **Systemic Evidence Tier gap (~15 country company-data capabilities):** Executors inject `legal_name`, `primary_registration_id`, `legal_form`, `registered_address`, `date_incorporated`, `tier_2_available`, `tier_2_available_reason`, `ubo_availability`, `ubo_availability_reason` (plus conditional `match_confidence` / `matched_registry_name`) without declaring them in their manifests — e.g. `belgian-company-data.ts:175-188`, `danish-company-data.ts:150-163`, `estonian-company-data.ts:320-335`, `finnish-company-data.ts:255-276`, `french-company-data.ts:147,154-168`, `greek-company-data.ts:242-255`, `irish-company-data.ts:210-223`, `lithuanian-company-data.ts:246-259`, `polish-company-data.ts:185-198`, `singapore-company-data.ts:156-169`, `slovenian-company-data.ts:167-180`, `uk-company-data.ts:201-218`.
- **Top individual capabilities by count of completely unmentioned returned fields:**
  - `barcode-lookup` (15): `source`, `categories`, `quantity`, `ingredients`, `nutriscore_grade`, `nova_group`, `ecoscore_grade`, `image_url`, `countries`, `allergens`, `description`, `weight`, `ean`, `upc`, `message` (`apps/api/src/capabilities/barcode-lookup.ts:101-112,144-148,172`).
  - `charity-lookup-uk` (13): `search_term`, `results_count`, `charities`, `company_number`, `date_of_registration`, `date_of_removal`, `description`, `website`, `latest_spending`, `latest_employees`, `latest_volunteers`, `latest_financial_year_end`, `trustee_count` (`charity-lookup-uk.ts:64-66,90-101`).
  - `github-repo-analyze` (13): `primary_language`, `documentation_quality`, `dependency_count`, `purpose`, `strengths`, `concerns`, `summary`, `repo`, `url`, `forks`, `open_issues`, `license`, `languages` (`github-repo-analyze.ts:130-150`).
  - `github-user-profile` (13): `bio`, `company`, `location`, `email`, `blog`, `twitter`, `avatar_url`, `profile_url`, `public_gists`, `following`, `account_type`, `created_at`, `updated_at` (`github-user-profile.ts:64-78`).
  - `paper-details` (12): `doi`, `publication_date`, `type`, `language`, `venue_type`, `landing_page_url`, `pdf_url`, `open_access_status`, `is_retracted`, `referenced_works_count`, `topics`, `keywords` (`paper-details.ts:97-115`).
  - `crypto-price` (11): `id`, `symbol`, `market_cap_rank`, `total_volume_usd`, `price_change_7d_percent`, `price_change_30d_percent`, `ath_usd`, `ath_date`, `circulating_supply`, `total_supply`, `last_updated` (`crypto-price.ts:42-56`).
  - `job-posting-analyze` (11): `company`, `location`, `remote_policy`, `salary_source`, `preferred_skills`, `experience_years`, `education_requirement`, `benefits`, `seniority_level`, `employment_type`, `summary` (`job-posting-analyze.ts:64-78`).
  - `npm-package-info` (11): `description`, `homepage`, `repository`, `author`, `keywords`, `dev_dependencies`, `total_versions`, `recent_versions`, `created`, `last_modified`, `dist_tags` (`npm-package-info.ts:101-115`).
  - `ip-geolocation` (10): `ip`, `country_code`, `region`, `region_code`, `zip`, `timezone`, `organization`, `as_number`, `is_mobile`, `is_hosting` (`ip-geolocation.ts:25-39`).
  - `pypi-package-info` (10): `description_content_type`, `author`, `license`, `homepage`, `project_urls`, `requires_python`, `python_versions`, `keywords`, `total_releases`, `package_url` (`pypi-package-info.ts:51-62`).
  - `swift-message-parse` (10): `message_description`, `direction`, `fields`, `reference`, `value_date`, `beneficiary`, `ordering_customer`, `remittance_info`, `charges`, `raw_blocks` (`swift-message-parse.ts:303-316`).
  - `work-permit-requirements` (10): `nationality`, `nationality_name`, `destination`, `destination_name`, `purpose`, `eu_citizen`, `max_stay_days`, `requirements_summary`, `notes`, `source_url` (`work-permit-requirements.ts:456-469`).
  - `address-geocode` (1 conditional): `match_relaxed` (`address-geocode.ts:173`).

### P4-B. Fields in `output_field_reliability` / `expected_fields` Missing From `output_schema.properties` (176 fields across 54 capabilities)

Buyers generating client types or JSON Schema validators from `output_schema.properties` miss **176** fields that the manifest itself documents in `output_field_reliability` or `expected_fields`. Worst offenders:
- `nl-energy-label` (13 fields: `manifests/nl-energy-label.yaml:135-153` / `nl-energy-label.ts:78-96`)
- `doi-resolve` (12 fields: `manifests/doi-resolve.yaml:99-112` / `doi-resolve.ts:115-130`)
- `sec-edgar-filings` (11 fields: `manifests/sec-edgar-filings.yaml:122-133` / `sec-edgar-filings.ts:101-115`)
- `nl-bag-address` (10 fields: `manifests/nl-bag-address.yaml:99-110` / `nl-bag-address.ts:81-101`)
- `croatian-company-data` (9 fields: `manifests/croatian-company-data.yaml:134-146` / `croatian-company-data.ts:107-120`)
- `keyword-rank-check` (9 fields: `manifests/keyword-rank-check.yaml:107-119` / `keyword-rank-check.ts:198-209`)
- `cve-details` (6 fields: `manifests/cve-details.yaml:119-129` / `cve-details.ts:65-75`)
- `email-validate` (6 fields: `manifests/email-validate.yaml:69-86` / `email-validate.ts:125-157`)
- `address-geocode` (2 `guaranteed` fields: `input_address`, `found` in `manifests/address-geocode.yaml:70-71` missing from `output_schema.properties:24-36`)
- `address-validate` (`input_address` in `manifests/address-validate.yaml:79` missing from `output_schema.properties:27-40`)

### P4-C. Other Manifest Anomalies

- **Deactivated manifest with no executor:** `manifests/credit-report-summary.yaml` (`L6`: `"Currently unavailable. Swedish company credit summaries are not served."`; deactivated per DEC-20260405-B; no `apps/api/src/capabilities/credit-report-summary.ts`).
- **Internal `expected_fields` vs `output_field_reliability` contradiction (`us-carrier-check`):** `manifests/us-carrier-check.yaml:228-231` marks `exists` as `reliability: guaranteed` inside `expected_fields`, while `output_field_reliability` (`L254`) accurately marks `exists: common` (because `apps/api/src/capabilities/us-carrier-check.ts:661` sets `exists: null` in `candidates` mode).

---

## Methodology & Caveats

1. **Coverage:** All **361** `manifests/*.yaml` files were analyzed: **341** parsed automatically with a TypeScript tokenizer/object-literal/helper/LLM-prompt analyzer, **19** remaining executors (plus active `apps/api/src/capabilities/providers/*.ts` and delegated composers `apps/api/src/lib/company-status/compose.ts` and `apps/api/src/lib/invoice-counterparty/compose.ts`) verified directly by code inspection, and **1** (`credit-report-summary`) confirmed to have no executor file. Every P0, P1, P2, and P3-A finding was manually cross-checked against both the manifest YAML and TypeScript source.
2. **No live execution / no DB inspection:** Because this audit is static-only (no live API calls, no database reads), runtime-only type drift from untyped upstream JSON (`as any` passthroughs such as `data.employees` in `danish-company-data`) can only be flagged where the code or `output_schema.example` reveals the runtime type. Additional upstream string-vs-number surprises may exist on live calls.
3. **`CAPABILITY_OUTPUT_CONTRACTS` runtime override:** `apps/api/src/lib/capability-output-contracts.ts:54-260` overrides `output_schema.properties` and `output_field_reliability` in the database/test harness for 7 capabilities (`iso-country-lookup`, `incoterms-explain`, `dangerous-goods-classify`, `company-id-detect`, `name-parse`, `skill-extract`, `beneficial-ownership-lookup`). Most of those 7 manifests were subsequently updated, but drift remains in `beneficial-ownership-lookup.yaml:70-81` (`expected_fields`), `incoterms-explain.yaml:101-103`, `company-id-detect.yaml:56,63`, and `dangerous-goods-classify.ts:279-290` (where even the contract override itself missed the single-match `{ query, match }` branch).
4. **LLM-backed executors:** For the ~65 capabilities returning parsed Claude JSON (`extractJsonWithLlm` / `JSON.parse`), analysis compared the manifest against the JSON template requested in the prompt plus any post-parse mutations (`output.foo = ...`). Because there is no runtime schema enforcement on LLM outputs, models can still occasionally omit keys or return wrong types beyond what static inspection shows.
5. **Deactivated / `visible: false` capabilities:** Findings on `australian-company-data`, `annual-report-extract`, `danish-company-data`, `flight-status`, and `credit-report-summary` are explicitly noted as unavailable/deactivated/quarantined in their manifests or source comments so remediation can prioritize active catalog capabilities first.
