# Solutions (Bundles) Integrity, Mapping & Pricing Audit

**Date:** 2026-12-22  
**Repo commit audited:** `db10acc` (`main`)  
**Scope:** Static audit of all 110 solutions defined in `apps/api/src/db/solution-catalogue.ts` (47 bundles) and `apps/api/scripts/seed-kyb-solutions.ts` (63 bundles across 21 countries), cross-checked against all 361 `manifests/*.yaml` files, capability executors in `apps/api/src/capabilities/*.ts`, `DEACTIVATED` in `apps/api/src/capabilities/auto-register.ts`, `apps/api/src/db/seed-solutions.ts`, `apps/api/src/routes/solutions.ts`, `apps/api/src/lib/solution-executor.ts`, `apps/api/src/lib/solution-pricing.ts`, `apps/api/src/lib/onboarding-gates.ts`, and startup migrations (`0088`, `0092`, `0121`, `0123`, `0140`, `0143`, `0148`, `0153`, `0154`, `0156`, `0157`, `0161`, `0162`, `0163`).

> **Caveat (static audit only):** Production database rows were not queried (per audit isolation rules). Where production may differ from repo seed definitions because seed scripts stopped running cleanly or startup migrations patched live rows in place, that is explicitly noted. All findings below are high confidence against the checked-in code and manifests at `db10acc`.

---

## Executive Summary

**Do the bundles add up? No.** While every step slug resolves to an existing manifest and executor file (0 missing files), the catalogue has widespread runtime breakage, dead steps, misleading promises, wrong-country wiring, and severe pricing drift:

- **30 distinct bundles have guaranteed runtime step crashes** from broken input/output mappings — including **9 KYB/Invoice bundles (`nl`, `it`, `pt`)** and **`invoice-process`** that crash on Step 1 on 100% of calls, **`dependency-risk-check`** which crashes on Step 2 on 100% of calls, **`vendor-onboard`** which hardcodes Sweden and fails even its own `exampleInput`, and **all 21 `invoice-verify-*` bundles** whose `invoice-validate` step crashes whenever `invoice_data` is supplied.
- **10 catalogue solutions call 8 `DEACTIVATED` capabilities** in their steps (and **25 solutions** reference deactivated capabilities in `extendsWith`).
- **Country/geography wiring is wrong in multiple places:** `vendor-onboard` (`eu-global`) hardcodes `swedish-company-data` and ignores `country_code`; `enhanced-due-diligence` (`eu-global`) hardcodes UK-only `uk-company-data` and UK-only `beneficial-ownership-lookup`; `seed-kyb-solutions.ts` marks non-EU Norway, UK, and Switzerland as `isEU: true` (advertising `"EU VAT validation via VIES"` and calling unconfigured UK HMRC VAT); `exampleInput` hardcodes Swedish VAT/IBAN/BIC across all 21 countries; and 3 live Singapore bundles (`*-sg`) exist in production with no seed definition in the repo.
- **Pricing does not add up on 99 of 110 solutions:** `componentSumCents` disagrees with the sum of manifest step prices on `36/47` catalogue bundles and `63/63` KYB/Invoice bundles (`GET /v1/solutions/:slug` serves both numbers side by side, contradicting itself). **9 bundles are priced below the sum of their component prices** (including active-step arbitrage on `web3-vasp-check` at €0.10 for €0.29 of tools, half the price of `sanctions-check` alone), while **39 bundles charge 3.0×–5.0× their true step sum** (up to 5.00× on `kyb-essentials-us`/`au`).
- **Descriptions promise checks no step performs** across at least 12 catalogue bundles and all 63 KYB/Invoice bundles (e.g. `crypto-counterparty-kyb` promises `"Verify the legal entity exists"` with zero registry steps; `competitor-snapshot` and `company-intelligence-sdr` promise social media checks across 11 platforms when `social-profile-check` was narrowed to npm/PyPI/GitHub orgs; `seed-kyb-solutions.ts` still names retired vendor OpenSanctions in `DISCLAIMER`).
- **Both seed scripts are blocked by their own Gate 4a validation:** `seed-kyb-solutions.ts` aborts unhandled on `kyb-essentials-uk` (5th of 21 countries) because 5 EU/UK company-data manifests omit `vat_number`; `seed-solutions.ts` skips `lead-email-verify`, `lead-enrich`, and `prospect-brief` because `manifests/email-validate.yaml` omits `domain` even though the executor emits it.

---

## Findings (Ranked Most Serious First)

### P0 — Critical: Guaranteed Runtime Step Crashes & Hardcoded Wrong-Country Wiring

#### 1. Nine KYB/Invoice bundles (`nl`, `it`, `pt`) crash on Step 1 on 100% of calls
- **Files:**
  - `apps/api/scripts/seed-kyb-solutions.ts:79, 84, 87, 159, 249, 458`
  - `apps/api/src/capabilities/dutch-company-data.ts:29-43` (`manifests/dutch-company-data.yaml:12-18`)
  - `apps/api/src/capabilities/italian-company-data.ts:53-69` (`manifests/italian-company-data.yaml:12-18`)
  - `apps/api/src/capabilities/portuguese-company-data.ts:36-51` (`manifests/portuguese-company-data.yaml:12-18`)
- **Problem:** After NL, IT, and PT migrated to Openapi.com (May 2026), all three executors require a VAT/tax identifier and reject KvK numbers or company names. `seed-kyb-solutions.ts` was never updated:
  - **`kyb-essentials-nl`, `kyb-complete-nl`, `invoice-verify-nl`** declare `inputField: "kvk_number"` (`exampleId: "34186284"`) and map `{ kvk_number: "$input.kvk_number" }`. `dutch-company-data.ts:29-37` reads only `input.vat_number ?? input.identifier` and throws `"'vat_number' is required... KvK numbers are not accepted by the upstream API"`.
  - **`kyb-essentials-it`, `kyb-complete-it`, `invoice-verify-it`** declare `inputField: "company_name"` (`exampleId: "Ferrari"`) and map `{ company_name: "$input.company_name" }`. `italian-company-data.ts:53-63` reads only `vat_number`, `codice_fiscale`, `partita_iva`, or `identifier` and throws `"'vat_number' or 'codice_fiscale' is required"`.
  - **`kyb-essentials-pt`, `kyb-complete-pt`, `invoice-verify-pt`** declare `inputField: "company_name"` (`exampleId: "EDP"`) and map `{ company_name: "$input.company_name" }`. `portuguese-company-data.ts:36-45` reads only `vat_number`, `nipc`, or `identifier` and throws `"'vat_number' or 'nipc' is required"`.
- **Impact:** Step 1 fails unconditionally on all 9 bundles, starving every downstream `$steps[0].*` step (`vat-validate`, `sanctions-check`, `lei-lookup`, `gleif-l2-ubo-lookup`, `adverse-media-check`). Note: because `kyb-complete-*` and `invoice-verify-*` also have steps reading `$input.*` (e.g. `domain`, `iban`, `risk-narrative-generate`), a caller who supplies optional inputs can still be billed full €2.50 even though Step 1 failed (`apps/api/src/lib/solution-executor.ts:52-63`).

#### 2. `invoice-process` crashes on Step 1 on 100% of calls
- **Files:**
  - `apps/api/src/db/solution-catalogue.ts:1785-1854` (schema at `1803-1810`, step 1 at `1822-1828`)
  - `apps/api/src/capabilities/invoice-extract.ts:157-173` (`manifests/invoice-extract.yaml:12-25`)
- **Problem:** `invoice-process` accepts `{ text: string }` (`"Invoice text or OCR output"`) and maps `{ text: "$input.text" }` to `invoice-extract`. `invoice-extract.ts:158-173` only reads `input.url`, `input.base64`, and optional `input.task` (hint), completely ignoring `input.text`, and immediately throws `"'url' or 'base64' is required. Provide a URL to an invoice image/PDF or a base64-encoded file."`.
- **Impact:** Step 1 fails on every call (including its own `exampleInput` at line `1811-1814`), starving steps 2–4 (`$steps[0].vendor_vat`, `$steps[0].iban`, `$steps[0].currency`, `$steps[0].total_amount`).

#### 3. All 21 `invoice-verify-*` bundles crash Step 8 (`invoice-validate`) whenever `invoice_data` is supplied
- **Files:**
  - `apps/api/scripts/seed-kyb-solutions.ts:508-514, 621`
  - `apps/api/src/capabilities/invoice-validate.ts:103-112` (`manifests/invoice-validate.yaml`)
- **Problem:** `buildInvoiceVerify` declares optional `invoice_data` in `inputSchema` (line `621`) and maps `{ invoice_data: "$input.invoice_data" }` (line `513`) to `invoice-validate`. However, `invoice-validate.ts:106` only reads `input.invoice ?? input.data ?? input.task` (and its manifest requires `invoice`).
- **Impact:** When a caller omits `invoice_data`, the step is skipped (`allNull`); whenever a caller actually supplies `invoice_data`, the step crashes with `"'invoice' or 'data' is required"`. Affects all 21 countries in `seed-kyb-solutions.ts`.

#### 4. `dependency-risk-check` crashes on Step 2 (`license-compatibility-check`) on 100% of calls
- **Files:**
  - `apps/api/src/db/solution-catalogue.ts:2623-2680` (step 2 at `2666-2678`)
  - `apps/api/src/capabilities/package-security-audit.ts:129, 173-179` (`manifests/package-security-audit.yaml:47-48`)
  - `apps/api/src/capabilities/license-compatibility-check.ts:218-222`
  - `apps/api/src/lib/capability-input.ts:70-82`
- **Problem:** Step 2 maps `{ licenses: "$steps[0].license.spdx", use_case: "$input.use_case" }`. Step 1 (`package-security-audit`) emits `license: { spdx: "MIT", ... }` where `spdx` is a **string** (or `license: null`). Step 2 passes `input.licenses` to `readStringArray(input.licenses, "licenses")`, which explicitly rejects non-arrays with `InputShapeError: "'licenses' must be an array, but received a string."`. When `license` is `null` and `use_case` is provided, `licenses` resolves to `null`, `readStringArray` returns `[]`, and line `220-222` throws `"'licenses' is required"`.
- **Impact:** Step 2 can never succeed, while Step 1 still succeeds — meaning callers are billed €0.25 for a 2-step bundle where license compatibility always fails. (Also, `manifests/package-security-audit.yaml:47-48` types `license` only as `type: object` without declaring nested `spdx`.)

#### 5. `vendor-onboard` hardcodes Sweden, ignores `country_code`, and crashes on its own `exampleInput`
- **Files:**
  - `apps/api/src/db/solution-catalogue.ts:1858-1932` (geography `1872`, schema `1876-1886`, example `1887`, step 1 `1896-1902`)
  - `apps/api/src/capabilities/swedish-company-data.ts:229-250`
- **Problem:** Three compounded defects:
  1. **Wrong country:** Advertised as `geography: "eu-global"` with `country_code` in `required`, yet `country_code` is never mapped to any step, and Step 1 is hardcoded to `swedish-company-data`. A German, UK, or US vendor is looked up in Sweden's Bolagsverket.
  2. **Broken input mapping:** Step 1 maps `{ org_number: "$input.company_name" }`. `swedish-company-data.ts:246-250` does not support name lookup and rejects any input without a 10-digit Swedish organisationsnummer.
  3. **Self-failing example:** `exampleInput` (line `1887`) passes `{ company_name: "Volvo AB", country_code: "SE", ... }`, which immediately throws `"'Volvo AB' is not a valid Swedish organisationsnummer"`.

#### 6. `enhanced-due-diligence` hardcodes UK-only capabilities for an `eu-global` bundle
- **Files:**
  - `apps/api/src/db/solution-catalogue.ts:1597-1661` (geography `1611`, schema `1615-1623`, steps `1631-1660`)
  - `apps/api/src/capabilities/beneficial-ownership-lookup.ts:37-54`
- **Problem:** Advertised as `geography: "eu-global"` requiring `company_name` and `country_code` (with optional `company_number`), priced at €3.00:
  1. Step 1 unconditionally calls `uk-company-data` with `{ company_number: "$input.company_number" }`, ignoring `country_code` and `company_name`. For any non-UK country with a registration number, it queries UK Companies House with a foreign ID; if optional `company_number` is omitted, Step 1 is skipped entirely (all mapped inputs null).
  2. Step 2 (`beneficial-ownership-lookup`) only supports `GB`/`UK` (`beneficial-ownership-lookup.ts:37-54`) and returns `{ supported_jurisdiction: false }` for every other country.

---

### P1 — High: Bundles Calling `DEACTIVATED` Capabilities

#### 7. Ten catalogue solutions call 8 `DEACTIVATED` capabilities in their steps
- **Files:** `apps/api/src/db/solution-catalogue.ts` vs `apps/api/src/capabilities/auto-register.ts:33-395`
- **Problem:** `auto-register.ts` skips registering executors for every slug in `DEACTIVATED` and sets `is_active = false, visible = false, x402_enabled = false` in DB (`auto-register.ts:579-629`). However, that boot sync does **not** cascade to `solutions` (only block `0153` explicitly cascaded `gdpr-fine-lookup` → `ai-act-assess`). At runtime, `solution-executor.ts:517-537` marks deactivated steps `{ unavailable: true, platform_withheld: true }` while other steps may still run; in `GET /v1/solutions` (`routes/solutions.ts:62-68`), the inner join on `capabilities.visible = true` silently drops withdrawn steps from `step_count` and `steps` without changing `price_cents` or `description`.

| Solution slug | File & line | Deactivated step(s) | `auto-register.ts` line | Steps dead / total | Notes |
|---|---|---|---|---|---|
| `ai-act-assess` | `solution-catalogue.ts:841, 910` | `gdpr-fine-lookup` | `:369` | 1 / 3 | Withheld in prod by block `0153` (`0153-withhold-gdpr-fine-lookup.ts:96-109`); still in catalogue. |
| `company-intelligence-sdr` | `solution-catalogue.ts:1397, 1461` | `officer-search` | `:349` | 1 / 9 | Still promised in `description`/`longDescription`. |
| `keyword-scout` | `solution-catalogue.ts:2918, 2959` | `keyword-suggest` | `:44` | 1 / 3 | Put on x402 by block `0092`; comment at `auto-register.ts:45` says it took `keyword-scout` down. |
| `web3-counterparty-dd` | `solution-catalogue.ts:2254, 2279` | `wallet-risk-score` | `:57` | 1 / 6 | GoPlus commercial-use ban. |
| `web3-token-safety` | `solution-catalogue.ts:2288, 2313, 2315` | `token-security-check`, `wallet-risk-score` | `:56, :57` | 2 / 4 | Half of bundle dead. |
| `web3-pre-tx-gate` | `solution-catalogue.ts:2320, 2346-2348` | `wallet-risk-score`, `token-security-check`, `approval-security-check` | `:56-58` | **3 / 5** | All three core safety checks dead. |
| `web3-dapp-trust` | `solution-catalogue.ts:2354, 2377` | `phishing-site-check` | `:59` | 1 / 5 | Primary GoPlus phishing step dead. |
| `web3-pre-trade` | `solution-catalogue.ts:2417, 2443, 2444, 2446` | `crypto-price`, `token-security-check`, `wallet-risk-score` | `:40, :56, :57` | **3 / 6** | Half of bundle dead. |
| `web3-wallet-snapshot` | `solution-catalogue.ts:2452, 2480` | `crypto-price` | `:40` | 1 / 5 | CoinGecko commercial-use ban. |
| `web3-wallet-identity` | `solution-catalogue.ts:2515, 2540` | `wallet-risk-score` | `:57` | 1 / 4 | GoPlus commercial-use ban. |

- **Additional `DEACTIVATED` references in `extendsWith` (25 solutions):**
  - 20 non-Swedish `kyb-complete-*` bundles (`seed-kyb-solutions.ts:426`: `c.code === "se" ? [] : ["credit-report-summary"]`) point at Swedish-only `credit-report-summary` (`auto-register.ts:188`).
  - 5 Web3 bundles (`token-project-dd` `:2121`, `defi-protocol-risk` `:2171`, `web3-counterparty-kyb` `:2214`, `web3-pre-tx-gate` `:2333`, `web3-wallet-snapshot` `:2465`) reference `crypto-price`, `phishing-site-check`, `wallet-risk-score`, or `approval-security-check`. (`routes/solutions.ts:191-197` filters `extends_with` by `isActive && visible`, so these do not leak on the API response, but remain stale in seed data.)
- **Related production quarantine (not in `DEACTIVATED`):** `danish-company-data` is **not** in `DEACTIVATED`, but was quarantined in production; block `0121` (`0121-phase0-catalogue-repairs.ts:53-61, 134-143`) delisted all 4 Danish bundles (`kyb-essentials-dk`, `kyb-complete-dk`, `invoice-verify-dk`, `kyc-denmark`).

---

### P1 — High: Broken Pricing (Underpriced Arbitrage, 3×–5× Markups, Contradictory Wire Metadata)

Pricing formula in `apps/api/src/lib/solution-pricing.ts:24-28, 84` is `ceil(sum(step_prices) × markup)` where `data-lookup = 1.25×`, `verification = 1.40×`, `compliance = 1.75×`. Across the 110 defined solutions:
- **99 / 110** (`36/47` catalogue, `63/63` KYB/Invoice) have a `componentSumCents` that does **not** match the actual sum of their steps' `manifests/*.yaml` `price_cents`.
- **9 / 110** are priced **below** the sum of their step manifest prices.
- **72 / 110** are priced **above 2.5×** their true step sum (**39 / 110** at **3.0×–5.0×**).

#### 8. Nine bundles are priced below the sum of their component steps (including 3 active-step bundles)
- **Files:** `apps/api/src/db/solution-catalogue.ts` (lines below), `manifests/*.yaml`, `apps/api/src/lib/solution-pricing.ts:24-28`

| Solution slug | Line | All steps active? | Bundle price | Declared `componentSumCents` | True manifest sum | Ratio | Formula price | Step breakdown |
|---|---|---|---:|---:|---:|---:|---:|---|
| `web3-vasp-check` | `:2484` | **Yes** | **10c** | 8c | **29c** | **0.34×** | 51c | `vasp-verify` (2) + `vasp-non-compliant-check` (2) + `sanctions-check` (**20**) + `domain-reputation` (5) |
| `web3-protocol-health` | `:2385` | **Yes** | **8c** | 8c | **14c** | **0.57×** | 18c | `protocol-tvl-lookup` (2) + `protocol-fees-lookup` (2) + `stablecoin-flow-check` (2) + `domain-reputation` (5) + `ssl-check` (3) |
| `invoice-process` | `:1785` | **Yes** (step 1 crashes) | **50c** | 23c | **59c** | **0.85×** | 83c | `invoice-extract` (**50**) + `vat-validate` (2) + `iban-validate` (5) + `currency-convert` (2) |
| `web3-counterparty-dd` | `:2254` | No (1 dead) | 15c | 12c | **51c** | 0.29× | 90c | Includes `sanctions-check` (20) + `adverse-media-check` (20) + `pep-check` (5) |
| `web3-wallet-snapshot` | `:2452` | No (1 dead) | 5c | 5c | **13c** | 0.38× | 17c | 5 steps totaling 13c |
| `web3-dapp-trust` | `:2354` | No (1 dead) | 8c | 8c | **18c** | 0.44× | 26c | 5 steps totaling 18c |
| `web3-pre-tx-gate` | `:2320` | No (3 dead) | 15c | 10c | **28c** | 0.54× | 49c | Includes `sanctions-check` (20) |
| `web3-token-safety` | `:2288` | No (2 dead) | 8c | 8c | **11c** | 0.73× | 16c | 4 steps totaling 11c |
| `web3-pre-trade` | `:2417` | No (3 dead) | 12c | 12c | **15c** | 0.80× | 19c | 6 steps totaling 15c |

- **Arbitrage / negative-margin impact:** `web3-vasp-check` has **zero deactivated steps** and charges **€0.10** while executing `sanctions-check` (which costs €0.20 standalone and pays Dilisense) plus three other capabilities. Any caller can run `sanctions-check` at a 50% discount through `web3-vasp-check`.

#### 9. Massive markup drift (3×–5×) and self-contradicting `component_sum_cents` on the API
- **Files:**
  - `apps/api/scripts/seed-kyb-solutions.ts:202-203, 419-420, 603-604`
  - `apps/api/src/db/solution-catalogue.ts` (36 of 47 solutions)
  - `apps/api/src/routes/solutions.ts:212, 225`
- **KYB/Invoice flat-pricing distortion (`seed-kyb-solutions.ts`):**
  - `buildKybEssentials` hardcodes `priceCents: 150`, `componentSumCents: c.isEU ? 120 : 100`. Actual manifest sums are **30c** (`us`, `au` → **5.00×** markup; formula = 42c), **32c** (14 EU/NO/UK/CH countries → **4.69×** markup; formula = 45c), **33c** (`pt`), **39c** (`it`), **43c** (`nl`), **47c** (`de`), and **105c** (`ca`, because `canadian-company-data` is 80c → 1.43×).
  - `buildKybComplete` hardcodes `priceCents: 250`, `componentSumCents: (c.isEU ? 170 : 150) + (OFFICER_LIST_FIELD[c.code] ? 25 : 0)` — ignoring country registry price differences (5c–80c) and ignoring the FR/NO/UK bonus steps (`fr-bodacc-lookup` 5c, `no-bankruptcy-check` 5c, `insolvency-check` 2c). Actual manifest sums range from **84c** (`us`, `au` → 2.98×) and **86c** (9 EU countries → 2.91×) to **159c** (`ca` → 1.57×, below the 1.75× formula of 279c).
  - `buildInvoiceVerify` hardcodes `priceCents: 250`, `componentSumCents: c.isEU ? 180 : 150`. Actual sums range from **83c** (`us`, `au` → **3.01×**) and **87c** (11 EU countries → 2.87×) to **158c** (`ca` → 1.58×).
- **Catalogue high-markup outliers (`solution-catalogue.ts`):** 17 of 47 solutions are priced ≥3.0× their true step sum (worst examples):
  - `crypto-counterparty-kyb` (`:2059`): **180c** vs **38c** true sum (**4.74×**; formula 67c)
  - `defi-risk-check` (`:2017`): **150c** vs **33c** true sum (**4.55×**; formula 58c)
  - `enhanced-due-diligence` (`:1597`): **300c** vs **70c** true sum (**4.29×**; formula 123c)
  - `vendor-onboard` (`:1858`): **150c** vs **35c** true sum (**4.29×**; formula 62c)
  - `prospect-profile` (`:1322`): **180c** vs **43c** true sum (**4.19×**; formula 54c)
  - `company-intelligence-sdr` (`:1397`): **250c** vs **63c** true sum (**3.97×**; formula 89c)
  - `vendor-risk-assess` (`:1075`): **180c** vs **46c** true sum (**3.91×**; formula 65c)
  - `web-extract-clean` (`:677`): **30c** vs **8c** true sum (**3.75×**; formula 10c)
  - `payment-validate` (`:360`): **25c** vs **7c** true sum (**3.57×**; formula 10c)
  - `lead-enrich` (`:1172`): **65c** vs **19c** true sum (**3.42×**; formula 27c)
  - `sepa-readiness` (`:417`): **30c** vs **9c** true sum (**3.33×**; formula 12c)
  - `website-security-audit` (`:1252`): **45c** vs **14c** true sum (**3.21×**; formula 20c)
  - `kyc-sweden` / `kyc-norway` / `kyc-denmark` / `kyc-finland` (`:75, 147, 219, 288`): **150c** vs **47c** true sum (**3.19×**; formula 66c)
  - `contact-verify` (`:1725`): **25c** vs **8c** true sum (**3.12×**; formula 12c)
- **Self-contradicting API payload:** `GET /v1/solutions/:slug` (`apps/api/src/routes/solutions.ts:212, 225`) returns the stale DB column `component_sum_cents` (e.g., `120`) in the same JSON response as `steps[].capability_price_cents` (whose sum is `32`). Also note `seed-solutions.ts:277` intentionally preserves existing live DB prices unless `--allow-price-changes` is passed, so production prices may already have diverged from both `solution-catalogue.ts` and `solution-pricing.ts` (`backfill-solution-prices.ts`).
- **Duplicate overlapping bundles priced ~3× apart:**
  - `defi-risk-check` (`:2017`, €1.50, 4 steps) and `defi-protocol-risk` (`:2157`, €0.50, 5 steps) have the **exact same `name` and `marketingName`** (`"DeFi Protocol Risk Check"`).
  - `crypto-counterparty-kyb` (`:2059`, €1.80, 5 steps, true sum 38c) and `web3-counterparty-kyb` (`:2200`, €0.70, 6 steps, true sum 41c) overlap almost completely, with the more expensive one running fewer checks.

---

### P2 — Medium-High: Descriptions & Copy Promising Checks No Step Performs

#### 10. Over-promised checks, retired vendors, and wrong counts in bundle copy
1. **`crypto-counterparty-kyb`** (`apps/api/src/db/solution-catalogue.ts:2063, 2093-2099`): `description` promises `"Verify the legal entity exists"`, but its 5 steps (`sanctions-check`, `domain-reputation`, `ssl-check`, `whois-lookup`, `email-deliverability-check`) include **no company registry lookup**.
2. **`company-intelligence-sdr`** (`apps/api/src/db/solution-catalogue.ts:1401-1403, 1444-1511`):
   - Promises `"recent filing events (SEC/Companies House)"` — Step 1 (`sec-filing-events`) queries US SEC only, never UK Companies House.
   - Promises `"officers"` / `"company officers and directors from public records"` — Step 3 (`officer-search`) is `DEACTIVATED`.
   - Promises `"social media presence across 11 platforms"` — Step 8 (`social-profile-check`) was narrowed on 2026-10-24 to 3 developer registries (npm, PyPI, GitHub orgs) only (`apps/api/src/capabilities/social-profile-check.ts:6-27`), and receives `$input.company_name` (spaces fail its npm/PyPI/GitHub login regexes at lines `60, 72, 82`).
   - Promises `"hiring activity from job boards"` under `geography: "us-uk-eu"` — `job-board-search` was narrowed in block `0121` (`0121-phase0-catalogue-repairs.ts:43-44, 96-99`) to **Sweden only** (Arbetsförmedlingen).
3. **`competitor-snapshot`** (`apps/api/src/db/solution-catalogue.ts:1006, 1008, 1027, 1040, 1065`): Promises `"social presence"` / `"checks social media presence"` with `exampleOutput: { social: { github: true, twitter: true, linkedin: true } }`, but `social-profile-check` only checks npm, PyPI, and GitHub orgs (`social-profile-check.ts:6-27`) — never Twitter or LinkedIn.
4. **`web3-token-safety` & `web3-pre-trade`** (`apps/api/src/db/solution-catalogue.ts:2291, 2315, 2420, 2446`): Both promise checking `"the deployer wallet for fraud history"` / `"deployer wallet risk"`, yet both map `{ address: "$input.contract_address" }` (the token contract address, **not** the deployer wallet) into `wallet-risk-score` (which is also `DEACTIVATED`).
5. **`defi-risk-check`** (`apps/api/src/db/solution-catalogue.ts:2021, 2053`): Promises `"verify the team isn't sanctioned"`, yet `sanctions-check` screens `$input.protocol_name` (e.g. `"Aave"`), not team member names.
6. **`payment-validate` & `sepa-readiness`** (`apps/api/src/db/solution-catalogue.ts:364, 366, 421, 423`): Both promise `"bank identification"` / `"identifies the receiving bank"`, yet neither includes `bank-bic-lookup` (it is only in `sepa-readiness.extendsWith`). `iban-validate.ts:9-29` only slices a numeric `bank_code` substring from the BBAN without identifying the bank. In addition, `sepa-readiness` line `423` claims `"One call replaces four separate API integrations"` while executing only **3 steps** (`iban-validate`, `vat-validate`, `exchange-rate`).
7. **All 63 KYB/Invoice bundles cite retired vendor OpenSanctions in `DISCLAIMER`** (`apps/api/scripts/seed-kyb-solutions.ts:114`): `exampleOutput.disclaimer.limitations` still reads `"OpenSanctions data may not include all global sanctions lists"`, although `sanctions-check` moved to Dilisense (and blocks `0122` / `0156` purged OpenSanctions copy elsewhere).
8. **`kyb-essentials-{no,uk,ch}` falsely claim EU VIES validation** (`apps/api/scripts/seed-kyb-solutions.ts:73, 76, 85, 199`): `longDescription` claims `"EU VAT validation via VIES"` for Norway, United Kingdom, and Switzerland — none of which are in the EU or VIES. (`vat-validate.ts:8-13` routes NO→Brreg, CH→Swiss UID, and GB→HMRC v2; HMRC v2 throws `"UK VAT validation is not yet enabled — HMRC credentials pending"` when `HMRC_CLIENT_ID`/`HMRC_CLIENT_SECRET` are unset per `apps/api/src/capabilities/lib/vat-providers/hmrc.ts:111-115` and `vat-validate.ts:66`.)
9. **Misleading `inputLabel` promises unsupported identifier types (`us`, `hr`)** (`apps/api/scripts/seed-kyb-solutions.ts:88, 90`):
   - `us` (`:90`): `inputLabel: "US company name or EIN"`. `us-company-data.ts:18-24, 203` does **not** look up by IRS EIN — `findCik()` strips hyphens from an EIN (`12-3456789` → `0123456789`) and queries SEC EDGAR as a **CIK**, returning 404 or the wrong entity.
   - `hr` (`:88`): `inputLabel: "Croatian OIB (11 digits), MBS, or company name"`. `croatian-company-data.ts:152-157` rejects company names and accepts only 11-digit OIB or numeric MBS.
10. **Undocumented / omitted steps in `longDescription`:**
    - `invoice-verify-{fr,no,uk}` (`seed-kyb-solutions.ts:519-545, 600`): `checkCount` includes the FR BODACC / NO bankruptcy / UK insolvency step (so `longDescription` says `"Performs 14 automated checks"`), but the prose list omits that step.
    - `kyc-sweden`, `kyc-norway`, `kyc-denmark`, `kyc-finland`, `verify-us-company` (`solution-catalogue.ts:81, 153, 225, 294, 553`): `longDescription` omits `adverse-media-check` despite it being an active step.
11. **Minor stale/inaccurate copy:**
    - `ai-act-assess` (`solution-catalogue.ts:857`): `targetAudience` still reads `"August 2026 enforcement deadline"` (block `0123` cleaned `description`, not `targetAudience`).
    - `vendor-risk-assess` (`solution-catalogue.ts:1081`): `longDescription` claims `"All steps run in parallel"`, but Step 1 (`us-company-data`) is sequential (`canParallel: false`, line `1121`).

---

### P2 — Medium: Country / Geography Errors, Unused Inputs & Source-of-Truth Drift

#### 11. Country, geography, and wrong-country `exampleInput` defects
- **Non-EU countries marked `isEU: true` and wrong `geography` tags** (`apps/api/scripts/seed-kyb-solutions.ts:73, 76, 85, 91-92`):
  - `no` (line `73`), `uk` (line `76`), and `ch` (line `85`) have `isEU: true`. Beyond the false `"EU VAT validation via VIES"` copy above, `inputSchema` asks callers for `"EU VAT number with country prefix"` (lines `223, 431`).
  - `uk` (`:76`) and `ch` (`:85`) have `geography: "eu"`.
  - `ca` (Canada, `:91`) has `geography: "us"`; `au` (Australia, `:92`) has `geography: "us-global"`.
- **Swedish `exampleInput` hardcoded across all 21 countries** (`apps/api/scripts/seed-kyb-solutions.ts:438, 625`):
  - Every `kyb-complete-*` bundle (including US, CA, AU, DE, UK, FR, etc.) sets `exampleInput.vat_number = "SE556059030801"`.
  - Every `invoice-verify-*` bundle (including US, CA, AU, which do not use IBAN) sets `exampleInput.iban = "SE4550000000058398257466"` and `exampleInput.bic = "ESSESESS"`.
- **Dead `vat_number` input on 6 non-EU bundles** (`apps/api/scripts/seed-kyb-solutions.ts:431, 615`):
  - `kyb-complete-{us,ca,au}` and `invoice-verify-{us,ca,au}` declare `vat_number` in `inputSchema` even though `c.isEU === false` omits the `vat-validate` / `vat-format-validate` steps — caller-supplied `vat_number` is silently ignored.
- **Hardcoded Ethereum chain in `web3-protocol-health`** (`apps/api/src/db/solution-catalogue.ts:2411`): Step 3 (`stablecoin-flow-check`) hardcodes `inputMap: { chain: "Ethereum" }` regardless of which protocol/chain the user queries.
- **GDPR coverage omitted for `geography: "us-uk-eu"`** (`apps/api/src/db/seed-solutions.ts:14, 75` + `solution-catalogue.ts:1411`): `company-intelligence-sdr` uses `geography: "us-uk-eu"`, which matches neither `isEU` (`["eu", "eu-global", "nordic"]`) nor `geo === "us-global" || geo === "global"`, omitting GDPR rows from its `complianceCoverage`.

#### 12. Seed pipeline failures, broken queries, and source-of-truth drift
- **`seed-kyb-solutions.ts` aborts unhandled at country #5 (`kyb-essentials-uk`)** (`apps/api/scripts/seed-kyb-solutions.ts:714-719` + `apps/api/src/lib/onboarding-gates.ts:131-138`):
  - `kyb-essentials-{uk,de,fr,at,ie}` and `kyb-complete-{uk,de,fr,at,ie}` map `{ vat_number: "$steps[0].vat_number" }`, but none of `manifests/{uk,german,french,austrian,irish}-company-data.yaml` declare `vat_number` in `output_schema.properties` (`french-company-data` gets `vat_number` at runtime via `enrichCompanyOutput` in `apps/api/src/capabilities/lib/enrich-company-output.ts:19`, which `validateSolution` does not know about; `uk`, `de`, `at`, `ie` never produce `vat_number` at all).
  - Unlike `seed-solutions.ts:214-222`, `seed-kyb-solutions.ts:719` calls `enforceGates(gateViolations)` with **no `try/catch`**, so running the script throws on `kyb-essentials-uk` and never seeds the remaining 16 countries.
- **`seed-solutions.ts` skips 3 bundles (`lead-email-verify`, `lead-enrich`, `prospect-brief`) on Gate 4a** (`apps/api/src/db/seed-solutions.ts:209-222`, `manifests/email-validate.yaml:33-43`, `apps/api/src/capabilities/email-validate.ts:151`):
  - All three map `$steps[0].domain` from `email-validate`. `email-validate.ts:151` emits `domain` at runtime (and `manifests/email-validate.yaml:25` shows it in `example`), **but** `manifests/email-validate.yaml:33-43` omits `domain` from `output_schema.properties`. Whenever DB `output_schema` matches the manifest, `validateSolution` rejects all three bundles.
- **Orphaned live Singapore bundles & stale country-count comments:**
  - `seed-kyb-solutions.ts:2` says `"60 new solutions ... across 20 countries"`; line `93` says `"Singapore retired 2026-04-21 (DEC-20260421-I). Country count now 19."`; actual `COUNTRIES` array has **21 countries (63 solutions)**.
  - Meanwhile, `singapore-company-data` was reactivated on 2026-04-29 (`auto-register.ts:156`), block `0121` put `kyb-essentials-sg`, `kyb-complete-sg`, and `invoice-verify-sg` onto x402 (`0121-phase0-catalogue-repairs.ts:63-65, 179-187`), and `apps/api/src/startup-migrations/data/catalogue-copy-0123.ts:2400, 2708, 3016` confirms all three existed in the live production snapshot (`source: "snapshot"`) — yet **no seed definition for Singapore exists anywhere in the repo** (and `kyb-complete-sg` in that snapshot had only 10 checks, lacking `gleif-l2-ubo-lookup`).
- **Deprecation conflict for 5 legacy bundles:** `seed-kyb-solutions.ts:647-653` explicitly sets `isActive = false` on `kyc-sweden`, `kyc-norway`, `kyc-denmark`, `kyc-finland`, and `verify-us-company`, yet `solution-catalogue.ts:75, 147, 219, 288, 547` still defines and seeds all 5, and `0161-drop-company-name-pep-steps.ts:8-10` confirms 4 of them were still live in `GET /v1/solutions` on 2026-12-21.
- **Broken `displayOrder` query in `seed-kyb-solutions.ts:690-693`:**
  ```ts
  const [maxOrder] = await db.select({ max: solutions.displayOrder }).from(solutions);
  ```
  Missing `max(...)` aggregation and `orderBy()`, so it reads an arbitrary row's `displayOrder` rather than the maximum.
- **`seed-kyb-solutions.ts:739-795` never writes `complianceCoverage`:** Unlike `seed-solutions.ts:198, 303, 337`, `seed-kyb-solutions.ts` omits `complianceCoverage` on both INSERT and UPDATE.

---

### P3 — Low: Schema-vs-Executor Drift & Minor Runtime Imperfections

These do **not** crash at runtime (executors handle them via undocumented aliases or normalization), except `web3-wallet-snapshot` silently ignoring its `limit` parameter:

1. **`web3-wallet-snapshot` silently ignores `limit: "10"`** (`solution-catalogue.ts:2477` vs `apps/api/src/capabilities/wallet-transactions-lookup.ts:40`): Passes `"10"` as a string literal (`input_map` values are strings); executor checks `typeof input.limit === "number" ? input.limit : 20`, so it silently uses `20` instead of `10`. (`nl-property-check` `:2611` passes `months: "12"` as a string, which `nl-housing-price-index.ts:11` coerces via `Number()`.)
2. **`adverse-media-check` mapped via non-required alias `entity_name` in 42 KYB/Invoice bundles** (`seed-kyb-solutions.ts:302, 506` vs `manifests/adverse-media-check.yaml` `required: ["name"]`): Works at runtime because `adverse-media-check.ts:286-292` falls back to `input.entity_name`, but fails strict JSON-schema validation.
3. **`ssl-certificate-chain` mapped via undeclared key `domain` in `website-health`** (`solution-catalogue.ts:820` vs `manifests/ssl-certificate-chain.yaml` `required: ["host"]`): Works at runtime (`ssl-certificate-chain.ts:6` reads `input.domain`), but fails strict schema validation.
4. **`insolvency-check` omits schema-required `company_name` in `kyb-complete-uk` and `invoice-verify-uk`** (`seed-kyb-solutions.ts:392, 543` vs `manifests/insolvency-check.yaml` `required: ["company_name", "country_code"]`): Works at runtime (`insolvency-check.ts:23` accepts `company_name || company_number`), but fails strict schema validation.
5. **URL↔domain semantic mismatches in 13 catalogue bundles** (`gdpr-audit` `:988`, `website-security-audit` `:1294, 1308`, `prospect-profile` `:1390`, `defi-risk-check` `:2051, 2052, 2054`, `crypto-counterparty-kyb` `:2095-2098`, `web3-dapp-trust` `:2378-2380`, `web3-vasp-check` `:2511`, `website-health` `:834`, `vendor-risk-assess` `:1165`, `domain-trust` `:1588`, `token-project-dd` `:2151, 2153`, `defi-protocol-risk` `:2193, 2196`, `web3-counterparty-kyb` `:2244`): Verified in all 8 target executors (`ssl-check.ts:13`, `dns-lookup.ts:23`, `domain-reputation.ts:21`, `whois-lookup.ts:85`, `email-deliverability-check.ts:38-41`, `header-security-check.ts:27`, `page-speed-test.ts:34`, `tech-stack-detect.ts:57`) — every executor normalizes URLs/domains at runtime, so none crash.
6. **Step-visibility filter inconsistency in `routes/solutions.ts`:** `GET /v1/solutions` (`routes/solutions.ts:62-68`) and `GET /v1/solutions/:slug` (`:165-171`) filter joined steps on `capabilities.visible = true` only, whereas `extends_with` (`:194-195`) filters on `isActive = true && visible = true` and `solution-executor.ts:511-515` checks `isServableCapability` (`isActive && visible && lifecycleState`). A capability that is `visible = true` but `is_active = false` or quarantined would still be advertised as a step on `/v1/solutions` while being refused at execution time.
7. **Officer PEP mapping (`OFFICER_LIST_FIELD`) verification:** Verified against all 21 `*-company-data.yaml` manifests (`seed-kyb-solutions.ts:54-62` and `0162-kyb-officer-pep-screen.ts:70-78`). All 7 mapped countries (`no`, `uk`, `at`, `es` → `legal_representatives`; `de`, `fr`, `gr` → `directors`) emit the exact field named, and none of the other 14 countries emit officer arrays (`canadian-company-data` only emits `director_limits`, min/max counts). No bug here.

---

## Full Pricing Summary (Catalogue — 47 Solutions)

| Slug | Tier | Price (c) | Declared sum (c) | True sum (c) | Ratio | Formula (c) | Status |
|---|---|---:|---:|---:|---:|---:|---|
| `kyc-sweden` | verification | 150 | 140 | 47 | 3.19× | 66 | Sum drift; >3×; deprecated in KYB seed |
| `kyc-norway` | verification | 150 | 140 | 47 | 3.19× | 66 | Sum drift; >3×; deprecated in KYB seed |
| `kyc-denmark` | verification | 150 | 140 | 47 | 3.19× | 66 | Sum drift; >3×; delisted (block 0121) |
| `kyc-finland` | verification | 150 | 140 | 47 | 3.19× | 66 | Sum drift; >3×; deprecated in KYB seed |
| `payment-validate` | verification | 25 | 15 | 7 | 3.57× | 10 | Sum drift; >3× |
| `sepa-readiness` | data-lookup | 30 | 17 | 9 | 3.33× | 12 | Sum drift; >3× |
| `lead-email-verify` | data-lookup | 20 | 11 | 11 | 1.82× | 14 | OK (matches growth-bundle target ~1.8×) |
| `verify-us-company` | verification | 130 | 130 | 45 | 2.89× | 63 | Sum drift; >2.5×; deprecated in KYB seed |
| `domain-intel` | data-lookup | 35 | 21 | 16 | 2.19× | 20 | Sum drift |
| `web-extract-clean` | data-lookup | 30 | 20 | 8 | 3.75× | 10 | Sum drift; >3× |
| `email-audit` | verification | 25 | 16 | 11 | 2.27× | 16 | Sum drift |
| `website-health` | data-lookup | 40 | 25 | 15 | 2.67× | 19 | Sum drift; >2.5× |
| `ai-act-assess` | compliance | 80 | 45 | 45 | 1.78× | 79 | Deactivated step (`gdpr-fine-lookup`) |
| `gdpr-audit` | compliance | 100 | 63 | 63 | 1.59× | 111 | OK |
| `competitor-snapshot` | compliance | 140 | 110 | 88 | 1.59× | 154 | Sum drift |
| `vendor-risk-assess` | verification | 180 | 129 | 46 | 3.91× | 65 | Sum drift; >3× |
| `lead-enrich` | verification | 65 | 46 | 19 | 3.42× | 27 | Sum drift; >3× |
| `website-security-audit` | verification | 45 | 29 | 14 | 3.21× | 20 | Sum drift; >3× |
| `prospect-profile` | data-lookup | 180 | 140 | 43 | 4.19× | 54 | Sum drift; >3× |
| `company-intelligence-sdr` | verification | 250 | 200 | 63 | 3.97× | 89 | Sum drift; >3×; deactivated step |
| `domain-trust` | data-lookup | 40 | 29 | 21 | 1.90× | 27 | Sum drift |
| `enhanced-due-diligence` | compliance | 300 | 145 | 70 | 4.29× | 123 | Sum drift; >3×; UK-hardcoded |
| `customer-risk-screen` | compliance | 100 | 45 | 45 | 2.22× | 79 | Above formula (1.75×) |
| `contact-verify` | verification | 25 | 8 | 8 | 3.12× | 12 | >3× |
| `invoice-process` | verification | 50 | 23 | 59 | **0.85×** | 83 | **Below step sum**; Step 1 crashes |
| `vendor-onboard` | compliance | 150 | 104 | 35 | 4.29× | 62 | Sum drift; >3×; SE-hardcoded + crashes |
| `hr-candidate-screen` | verification | 80 | 30 | 60 | 1.33× | 84 | Sum drift (+30c) |
| `defi-risk-check` | compliance | 150 | 43 | 33 | 4.55× | 58 | Sum drift; >3×; duplicate name |
| `crypto-counterparty-kyb` | compliance | 180 | 53 | 38 | 4.74× | 67 | Sum drift; >3×; no registry step |
| `token-project-dd` | verification | 62 | 52 | 44 | 1.41× | 62 | Sum drift (price matches formula) |
| `defi-protocol-risk` | data-lookup | 50 | 32 | 19 | 2.63× | 24 | Sum drift; >2.5×; duplicate name |
| `web3-counterparty-kyb` | verification | 70 | 49 | 41 | 1.71× | 58 | Sum drift |
| `web3-counterparty-dd` | compliance | 15 | 12 | 51 | **0.29×** | 90 | **Below step sum**; deactivated step |
| `web3-token-safety` | verification | 8 | 8 | 11 | **0.73×** | 16 | **Below step sum**; 2 deactivated steps |
| `web3-pre-tx-gate` | compliance | 15 | 10 | 28 | **0.54×** | 49 | **Below step sum**; 3 deactivated steps |
| `web3-dapp-trust` | verification | 8 | 8 | 18 | **0.44×** | 26 | **Below step sum**; deactivated step |
| `web3-protocol-health` | data-lookup | 8 | 8 | 14 | **0.57×** | 18 | **Below step sum** (all active) |
| `web3-pre-trade` | data-lookup | 12 | 12 | 15 | **0.80×** | 19 | **Below step sum**; 3 deactivated steps |
| `web3-wallet-snapshot` | data-lookup | 5 | 5 | 13 | **0.38×** | 17 | **Below step sum**; deactivated step |
| `web3-vasp-check` | compliance | 10 | 8 | 29 | **0.34×** | 51 | **Below step sum** (all active — arbitrage) |
| `web3-wallet-identity` | data-lookup | 10 | 8 | 8 | 1.25× | 10 | Deactivated step (`wallet-risk-score`) |
| `nl-property-check` | data-lookup | 19 | 19 | 19 | 1.00× | 24 | Zero markup (at component cost) |
| `dependency-risk-check` | verification | 25 | 20 | 10 | 2.50× | 14 | Sum drift; Step 2 crashes |
| `competitor-read` | data-lookup | 20 | 11 | 11 | 1.82× | 14 | OK (growth bundle) |
| `page-seo-check` | data-lookup | 30 | 16 | 16 | 1.88× | 20 | OK (growth bundle) |
| `prospect-brief` | data-lookup | 30 | 16 | 16 | 1.88× | 20 | OK (growth bundle) |
| `keyword-scout` | data-lookup | 55 | 28 | 28 | 1.96× | 35 | Deactivated step (`keyword-suggest`) |

## Full Pricing Summary (KYB / Invoice Families — 63 Solutions)

| Family & Country Group | Count | Price (c) | Declared sum (c) | True sum (c) | Ratio | Formula (c) | Key Issues |
|---|---:|---:|---:|---:|---:|---:|---|
| `kyb-essentials-{se,no,dk,fi,uk,fr,be,at,ie,es,ch,pl,hr,gr}` | 14 | 150 | 120 | 32 | **4.69×** | 45 | Sum drift (-88c); >4.6×; NO/UK/CH non-EU; UK/AT/IE/FR fail Gate 4a |
| `kyb-essentials-pt` | 1 | 150 | 120 | 33 | **4.55×** | 47 | **Step 1 crashes**; sum drift (-87c) |
| `kyb-essentials-it` | 1 | 150 | 120 | 39 | **3.85×** | 55 | **Step 1 crashes**; sum drift (-81c) |
| `kyb-essentials-nl` | 1 | 150 | 120 | 43 | **3.49×** | 61 | **Step 1 crashes**; sum drift (-77c) |
| `kyb-essentials-de` | 1 | 150 | 120 | 47 | **3.19×** | 66 | Sum drift (-73c); fails Gate 4a |
| `kyb-essentials-{us,au}` | 2 | 150 | 100 | 30 | **5.00×** | 42 | Sum drift (-70c); **5.0× markup** |
| `kyb-essentials-ca` | 1 | 150 | 100 | 105 | 1.43× | 147 | Sum drift (+5c; `canadian-company-data` = 80c) |
| `kyb-complete-{se,dk,fi,be,ie,ch,pl,hr}` | 8 | 250 | 170 | 86 | 2.91× | 151 | Sum drift (-84c); CH non-EU; `extendsWith` deactivated |
| `kyb-complete-pt` / `it` / `nl` | 3 | 250 | 170 | 87 / 93 / 97 | 2.58–2.87× | 153–170 | **Step 1 crashes**; sum drift |
| `kyb-complete-{at,es,gr}` (with `officer-pep-screen`) | 3 | 250 | 195 | 111 | 2.25× | 195 | Sum drift (-84c); AT fails Gate 4a |
| `kyb-complete-uk` (with `officer-pep-screen` + `insolvency-check`) | 1 | 250 | 195 | 113 | 2.21× | 198 | Non-EU marked `isEU`; UK VAT unconfigured; fails Gate 4a |
| `kyb-complete-{no,fr}` (with `officer-pep-screen` + bonus) | 2 | 250 | 195 | 116 | 2.16× | 203 | Sum drift (-79c); NO non-EU; FR fails Gate 4a |
| `kyb-complete-de` (with `officer-pep-screen`) | 1 | 250 | 195 | 126 | 1.98× | 221 | Sum drift (-69c); fails Gate 4a |
| `kyb-complete-{us,au}` | 2 | 250 | 150 | 84 | 2.98× | 147 | Sum drift (-66c); unused `vat_number` input |
| `kyb-complete-ca` | 1 | 250 | 150 | 159 | 1.57× | 279 | Sum drift (+9c); unused `vat_number` input |
| `invoice-verify-{se,dk,fi,be,at,ie,es,ch,pl,hr,gr}` | 11 | 250 | 180 | 87 | 2.87× | 153 | **Step 8 crashes** on `invoice_data`; sum drift (-93c) |
| `invoice-verify-pt` / `it` / `nl` | 3 | 250 | 180 | 88 / 94 / 98 | 2.55–2.84× | 154–172 | **Step 1 AND Step 8 crash**; sum drift |
| `invoice-verify-uk` / `no` / `fr` | 3 | 250 | 180 | 89 / 92 / 92 | 2.72–2.81× | 156–161 | **Step 8 crashes**; bonus step undocumented; UK/NO non-EU |
| `invoice-verify-de` | 1 | 250 | 180 | 102 | 2.45× | 179 | **Step 8 crashes**; sum drift (-78c) |
| `invoice-verify-{us,au}` | 2 | 250 | 150 | 83 | **3.01×** | 146 | **Step 8 crashes**; unused `vat_number` input; >3× |
| `invoice-verify-ca` | 1 | 250 | 150 | 158 | 1.58× | 277 | **Step 8 crashes**; unused `vat_number` input; sum drift (+8c) |
