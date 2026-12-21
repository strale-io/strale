---
doc_type: research
type: market
topic: developer-search-content-gap
question: Which 25 developer-search pages should strale.io publish to win organic discovery across its active tool catalogue without making unsupported or forbidden claims?
date: 2026-12-22
status: current
sources:
  - apps/api/src/capabilities/auto-register.ts
  - docs/company/claims.yaml
  - docs/company/VOICE.md
  - apps/web/src/pages/company-data/[country].astro
  - apps/web/src/pages/guides/[slug].astro
  - apps/web/src/pages/docs/mcp.astro
  - apps/web/src/pages/docs/x402.astro
  - apps/web/src/content/guide-fates.ts
  - apps/web/src/content/countries.ts
  - apps/web/src/lib/guides.ts
  - https://strale.io/sitemap.xml
  - https://strale.io/llms.txt
  - https://api.strale.io/v1/platform/facts
  - https://api.strale.io/x402/catalog
  - https://recherche-entreprises.api.gouv.fr
  - https://abr.business.gov.au/
  - https://handelsregister.ai
  - https://openregister.de
  - https://justizonline.gv.at
  - https://www.zefix.admin.ch/ZefixPublicREST/swagger-ui/index.html
  - https://ares.gov.cz/swagger-ui/
  - https://openbris.eu
  - https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number
  - https://euvatrates.com/rates.json
  - https://api.vatcomply.com/rates
  - https://openiban.com
  - https://ibancodecheck.com
  - https://apyhub.com
  - https://xmlvalid.com
  - https://xmldation.com
  - https://ofaclookup.com
  - https://dilisense.com
  - https://amlpro.io
  - https://smarty.com
  - https://parseaddr.com
  - https://api.pdok.nl/bzk/locatieserver/v3/
  - https://firecrawl.dev
  - https://tavily.com
  - https://tabstack.ai
  - https://docuparseapi.com
  - https://x402.apidirect.io/.well-known/x402
  - https://x402-list.com
  - https://aisenseapi.com/mcp
  - https://api-krs.ms.gov.pl
  - https://avoindata.prh.fi/opendata-ytj-api/v3
  - https://opendata.cro.ie/api/3/action/datastore_search
---

# Developer search content gap analysis: 25 pages `strale.io` should write

Date researched: 21 December 2026 (live SERPs and `strale.io` endpoints read on `2026-12-21`). Read-only research: no paid APIs, sign-ups, accounts, forms or database reads were used.

## 1. Answer first

- **`strale.io` has 497 URLs in its live sitemap (`2026-12-21`), including 59 guides, yet misses plain REST, comparison and country-API developer queries across almost every high-intent category.** Existing guides skew heavily toward framework-specific tutorials (`LangChain`, `CrewAI`, `Pydantic AI`) rather than the neutral REST/JSON, protocol, and pricing-comparison queries developers actually type into search.
- **Zero guides exist today for address validation/parsing, Dutch Kadaster BAG, SEPA XML validation, EU VAT rates, company-officer PEP screening, structured webpage JSON extraction, PDF/invoice extraction, VS Code Copilot/Windsurf MCP setup, or solving MCP tool-context bloat** — even though Strale sells live, active tools for all of them.
- **17 of Strale's 25 live company-registry countries have no guide at all** (only templated `/company-data/:country` reference sheets). Live search results for France (SIRENE), Australia (ABR), Austria (Firmenbuch), Switzerland (Zefix), Czechia (ARES/unreliable VAT), and pan-European registry APIs are dominated by small indie blogs, Apify actors and single-country wrappers — winnable SERPs where Strale has an active €0.05/call JSON tool.
- **Strale's strongest immediate wins are free/keyless entry wedges and friction-removing wrappers:**
  1. `free iban validation api rest json` (`iban-validate`, free up to the monthly IP allowance, no key; today's guides are all LangChain/CrewAI/MCP).
  2. `remote mcp server streamable http free no api key` (`https://api.strale.io/mcp`, zero install, no key; currently beaten in search by `aisenseapi.com/mcp` and a weather demo).
  3. `url to markdown api for llm` (`url-to-markdown`, free up to the monthly IP allowance, no key; positioned strictly under DEC-20261023-A as per-call reading of public pages).
  4. `abn lookup api json` (`au-company-data`, €0.05; replaces official ABR XML/SOAP + GUID registration).
  5. `kadaster bag api dutch address lookup` (`nl-bag-address`, €0.05; `strale.io` already surfaced in live search on `2026-12-21` via its tool page alone — a dedicated guide comparing BAG vs PDOK Locatieserver can lock in the query).
- **Four proof/code blockers were caught before recommending copy:** `address-parse` claims "Algorithmic" in its manifest while its executor calls Claude (`apps/api/src/capabilities/address-parse.ts:17-47`); `polish-company-data` claims name search in its manifest while its executor accepts 10-digit KRS numbers only (`apps/api/src/capabilities/polish-company-data.ts:18-25`); `sepa-xml-validate` validates `pain.001.001.03` and `pain.008.001.02` only, not `pain.001.001.09` (`apps/api/src/capabilities/sepa-xml-validate.ts:4`); and Strale's Python `x402[httpx]` snippet has not yet been tested live against `/x402/v2/`. Each is flagged below.

---

## 2. Catalogue vs site inventory (ground truth on 2026-12-21)

Every opportunity in this report is cross-checked against three live and repository sources so no deactivated, hidden or unbuilt tool is ever recommended:

| Surface | Count (2026-12-21) | Source |
| --- | --- | --- |
| Manifests in repo (`manifests/*.yaml`) | 361 | Fresh clone at commit `d05a24f` |
| Deactivated in `DEACTIVATED` map | 32 | `apps/api/src/capabilities/auto-register.ts:33-395` |
| Manifests not deactivated, not live in sitemap (DB-inactive/hidden) | 32 | Cross-check of `manifests/*.yaml` vs `https://strale.io/sitemap.xml` |
| Active visible tools (`/tools/:slug`) | 297 | `https://api.strale.io/v1/platform/facts` (`2026-12-21`) and `sitemap.xml` |
| Free-tier tools (no API key, 300 calls/month per IP) | 11 | `platform/facts` (`capability_counts.free_tier_slugs`, `static.free_tier_monthly_limit: 300`) |
| x402-eligible capabilities | 273 | `https://api.strale.io/x402/catalog` (`2026-12-21`) |
| Active bundled checks (`/solutions/:slug`) | 94 | `platform/facts` and `sitemap.xml` |
| Live country coverage pages (`/company-data/:country`) | 25 | `sitemap.xml` and `apps/web/src/pages/company-data/[country].astro:18-21` |
| Existing guides (`/guides/:slug`) | 59 | `apps/web/src/data/guides/` and `sitemap.xml` |
| Docs & use-case pages (`/docs/*`, `/use-cases/*`) | 5 docs, 7 use cases | `apps/web/src/pages/docs/` and `apps/web/src/content/use-cases.ts` |

### Explicitly excluded tools (never write acquisition pages for these today)

1. **32 deactivated capabilities** (`apps/api/src/capabilities/auto-register.ts:33-395`), including `keyword-suggest`, `ip-geolocation`, `ip-risk-score`, `crypto-price`, `email-finder`, `patent-search`, `trustpilot-score`, `salary-benchmark`, `employer-review-summary`, `linkedin-url-validate`, `eu-court-case-search`, `lithuanian-company-data`, `indian-company-data`, `hong-kong-company-data`, `australian-company-data` (use `au-company-data` instead), `us-court-search`, `eu-trademark-search`, `gdpr-fine-lookup`, `price-compare`, `token-security-check`, `wallet-risk-score`, `approval-security-check`, `phishing-site-check`, `annual-report-extract`, `business-license-check-se`, `credit-report-summary`, and the 9 parked UK property tools.
2. **32 non-deactivated manifests absent from live `strale.io/sitemap.xml`** (DB-inactive or withheld), crucially including: `dutch-company-data`, `italian-company-data`, `portuguese-company-data`, `danish-company-data`, `bulgarian-company-data`, `cypriot-company-data`, `hungarian-company-data`, `luxembourgish-company-data`, `maltese-company-data`, `romanian-company-data`, `us-company-data-cobalt`, `us-ein-match`, `us-carrier-check`, `uk-cop-check`, `uk-gazette-notice-search`, `container-track`, `google-news-search`. No page in this report recommends Dutch, Italian, Portuguese, Danish or US private-LLC/EIN registry claims until those tools are live.
3. **Pruned historical pages** (`apps/web/src/content/guide-fates.ts:32-40`): `/learn/web-scraping-agent-anti-bot` was intentionally pruned under DEC-20261023-A (anti-bot bypass is prohibited), and guides tied to yanked framework packages (`pydantic-ai-strale`, `openai-agents-strale`, `google-adk-strale`) were redirected. Do not recreate them.

---

## 3. Claims guardrails & proof blockers

Every page written from this backlog must pass `docs/company/claims.yaml` (`npm run claims:check`), `docs/company/VOICE.md` (British English, confident plain prose, limits disclosed honestly), and build-time token resolution in `apps/web/src/lib/guides.ts:8-11` (`{{price:slug}}`, `{{cost:slug}}`, `{{name:slug}}`, `{{fact:free_limit}}`).

### Hard rules from `docs/company/claims.yaml`

- **No static catalogue/country totals in listing copy** (`claims.yaml:301-308`, `static-distribution-counts`): read counts dynamically from platform facts or `getSiteData()` at build time rather than typing "297 tools" or "25 countries" into prose.
- **Never call Strale a scraper or claim bulk crawling / CAPTCHA bypass** (`claims.yaml:175-204`, `strale-operates-scrapers`, `bulk-crawling-claim`, `captcha-bypass-claim`): describe `url-to-markdown`, `web-extract` and `structured-scrape` as **per-call reading of public pages that honours `robots.txt` and stops at blocks, logins and CAPTCHAs** (DEC-20261023-A).
- **Never claim `iban-validate` proves an account is open or active** (`claims.yaml:132-138`, `iban-proves-account-active`): format and ISO 13616 MOD-97 checksum only.
- **Never claim `vat-format-validate` performs VIES verification** (`claims.yaml:140-151`, `full-vies-verification-implied`): direct readers to `vat-validate` for live VIES checks.
- **Never claim all tools accept x402** (`claims.yaml:95-101`, `all-x402-coverage`): x402 is a dynamic subset (read from `/x402/catalog`); `"no account required"` applies only to x402 (`claims.yaml:255-262`) and anonymous free-tier tools within the monthly IP allowance.
- **Name each country tool's actual `data_source`** (`claims.yaml:264-278`, `official-records-company-data`): US is SEC EDGAR public filers only (`manifests/us-company-data.yaml:107`), while DE (OpenRegister), ES (OpenMercantil.es), BE (CBEAPI.be) and BR (ReceitaWS) come through vendor wrappers.
- **No SOC 2, uptime SLA, customer-count social proof, average latency, SQS scores or EU-only processing claims** (`claims.yaml:26-94,280-299`; `platform/facts` shows `processing_region: us-east4-eqdc4a`, `processing_jurisdiction: US`).

### Repo proof/fix blockers discovered during verification

| Tool | Issue found in repo | Required action before publishing its page |
| --- | --- | --- |
| `address-parse` | `manifests/address-parse.yaml:48` says `Algorithmic (address component extraction, no external data)` while `apps/api/src/capabilities/address-parse.ts:17-47` calls Claude (`MODELS.capability_default.id`, `source: "claude-haiku"`). | Update manifest `data_source` / `transparency_tag` so the guide and tool page accurately describe LLM-backed parsing, never "algorithmic". |
| `polish-company-data` | `manifests/polish-company-data.yaml:6,19` claim `"by its 10-digit KRS number or name"`, while `apps/api/src/capabilities/polish-company-data.ts:18-25` accepts 10-digit KRS numbers only (and `address` / `registration_date` were downgraded to `common` at `manifests/polish-company-data.yaml:109-121`). | Held out of Top 25 (listed in Runner-Ups). Fix manifest description before writing a Poland KRS guide. |
| `sepa-xml-validate` | `apps/api/src/capabilities/sepa-xml-validate.ts:4` validates `pain.001.001.03` and `pain.008.001.02` only — not SEPA 2.0 `pain.001.001.09`; `manifests/sepa-xml-validate.yaml:109` has a typo listing `pain.002` instead of `pain.008`. | State `pain.001.001.03` / `pain.008.001.02` scope explicitly; do not claim `pain.001.001.09` structured-address support until implemented. |
| `vat-rate-lookup` | `manifests/vat-rate-lookup.yaml:50,96` is a hand-kept static table last checked against EC TEDB on `2026-11-06`. | Disclose last-checked date dynamically or re-verify rates before claiming up-to-date 2027 statutory rates. |
| Python `x402[httpx]` | `apps/web/src/pages/docs/x402.astro:43-68` only publishes a TypeScript script (`@x402/core`); no verified Python `x402[httpx]` example exists in the repo. | Run and record one live test of `x402[httpx]` against `/x402/v2/` before publishing the Python section of Opportunity #21. |

---

## 4. The 25 best developer-search opportunities

### Master summary table

| # | Cluster | Primary search phrase | Winning format | Proposed page (`strale.io`) | Backed Strale tool(s) | Proof / fix needed? |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Registry | `france company registry api siren siret` | Country guide + code | `/guides/french-company-lookup-api` | `french-company-data` (€0.05, x402) | None |
| 2 | Registry | `abn lookup api json` | Country guide + code | `/guides/australian-abn-lookup-api` | `au-company-data` (€0.05, x402) | None |
| 3 | Registry | `germany handelsregister api` | Comparison + country guide | `/guides/german-handelsregister-api` | `german-company-data` (€0.20, x402) | Disclose OpenRegister freshness/quota |
| 4 | Registry | `austria firmenbuch api` | Country guide + comparison | `/guides/austrian-firmenbuch-api` | `austrian-company-data` (€0.05, x402) | None (include CC BY 4.0 attribution) |
| 5 | Registry | `switzerland zefix api` | Country guide + code | `/guides/swiss-zefix-api` | `swiss-company-data` (€0.05, x402) | None |
| 6 | Registry | `czech ares api unreliable vat payer` | Country guide + code | `/guides/czech-ares-unreliable-vat-api` | `cz-company-data`, `cz-unreliable-vat-payer` (€0.05 ea, x402) | None |
| 7 | Registry | `european company registry api comparison` | Comparison | `/guides/european-company-registry-apis` | Live EU registry tools + `vat-validate` + `gleif-l2-ubo-lookup` | Dynamic country list only |
| 8 | VAT | `eu vies api downtime fallback rest json` | How-to + comparison | `/guides/vies-api-downtime-fallback` | `vat-validate`, `vat-format-validate` (€0.02 ea, x402) | Disclose GB HMRC pending caveat |
| 9 | VAT | `eu vat rate api by country json` | Code example + comparison | `/guides/eu-vat-rate-lookup-api` | `vat-rate-lookup` (€0.03), `country-tax-rates` (€0.02), x402 | Confirm/date TEDB check (`2026-11-06`) |
| 10 | IBAN | `free iban validation api rest json` | Comparison + code | `/guides/free-iban-validation-api` | `iban-validate` (Free 300/mo, no key; x402) | Format/checksum only (`claims.yaml`) |
| 11 | IBAN/SEPA | `sepa xml validator api pain.001` | How-to + code | `/guides/sepa-xml-validator-api` | `sepa-xml-validate` (€0.02, x402) | Scope to `.03`/`.02`; fix manifest typo |
| 12 | Sanctions | `ofac sanctions screening api pay per call` | Comparison + code | `/guides/ofac-sanctions-screening-api` | `sanctions-check` (€0.20, x402) | Disclose no match score / human review |
| 13 | PEP | `pep screening api company directors` | How-to + code | `/guides/company-officer-pep-screening-api` | `officer-pep-screen` (€0.25), `pep-check` (€0.05, x402) | State 5-officer cap + human review |
| 14 | KYB | `kyb api europe pricing comparison` | Comparison | `/guides/kyb-api-pricing-europe` | `kyb-essentials-*`, `kyb-complete-*` + registry tools | Disclose US processing (`us-east4`) |
| 15 | Address | `address validation api openstreetmap vs google smarty` | Comparison + how-to | `/guides/address-validation-api-comparison` | `address-validate` (€0.03), `address-geocode` (€0.02), x402 | Disclose 1 req/s + non-CASS limits |
| 16 | Address | `address parser api free form string to json` | How-to + code | `/guides/address-parser-api-json` | `address-parse` (€0.05, x402) | **Fix manifest** (calls Claude, not algorithmic) |
| 17 | Address | `kadaster bag api dutch address lookup` | Country guide + code | `/guides/dutch-kadaster-bag-address-api` | `nl-bag-address` (€0.05; API key/MCP only) | Verify `BAG_API_KEY` active in prod |
| 18 | Web/Agents | `url to markdown api for llm firecrawl jina alternative` | Comparison + code | `/guides/url-to-markdown-api-comparison` | `url-to-markdown` (Free 300/mo, no key; x402) | DEC-20261023-A wording only |
| 19 | Web/Agents | `extract structured json from webpage api ai agent` | How-to + code | `/guides/structured-webpage-json-extraction-api` | `structured-scrape` (€0.20), `web-extract` (€0.15), x402 | DEC-20261023-A wording only |
| 20 | Web/Agents | `invoice pdf to json extraction api pricing` | Comparison + how-to | `/guides/invoice-pdf-to-json-api` | `invoice-extract` (€0.50), `pdf-extract` (€0.30), `invoice-verify-*` | Disclose 8 MiB cap + verify totals |
| 21 | x402 | `x402 client example typescript python` | How-to + code | `/guides/x402-client-typescript-python` | `/x402/v2/{slug}` (USDC on Base) | **Test Python `x402[httpx]` live first** |
| 22 | x402 | `x402 api directory live endpoints usdc base` | Directory / reference | `/guides/x402-live-api-endpoints` (or `/x402`) | `GET /x402/catalog`, `/.well-known/x402.json` | Build-generated counts; never "all tools" |
| 23 | MCP | `remote mcp server streamable http free no api key` | How-to + code | `/guides/free-remote-mcp-server-streamable-http` | `https://api.strale.io/mcp` + 11 free tools | Dynamic free-tool list (`{{fact:free_tools}}`) |
| 24 | MCP | `mcp server vs code copilot windsurf remote http setup` | How-to | `/guides/mcp-server-vscode-windsurf-setup` | `https://api.strale.io/mcp` (`strale_search`, `strale_execute`) | Test current VS Code/Windsurf JSON schema |
| 25 | MCP | `mcp server too many tools context bloat meta tools` | Comparison + how-to | `/guides/solve-mcp-tool-bloat-search-execute` | Strale 9-meta-tool MCP (`strale_search`, `strale_execute`) | Measure real token count before quoting figures |

---

### Cluster A: Country company-registry APIs (7 opportunities)

#### 1. `france company registry api siren siret` (also `insee sirene api`)
- **Who ranks today (`2026-12-21`):** `insee.fr`, `recherche-entreprises.api.gouv.fr`, `prometiam.com`, `otwarteapi.pl`, `fragments-studio.com`, `companydata.com`, `apify.com`. `strale.io` does not appear.
- **What wins:** Country guide + code example comparing official INSEE Sirene (OAuth2, 30 req/min, no directors) and `recherche-entreprises.api.gouv.fr` with a copy-paste cURL/TypeScript/Python lookup by 9-digit SIREN, 14-digit SIRET or name.
- **Page to write:** `/guides/french-company-lookup-api` (linked from `/company-data/france` via `countries: [FR]`). Title: *"French company lookup API: SIREN, SIRET, status and directors as JSON"*.
- **Backed tools & claims:** `french-company-data` (€0.05, x402; `manifests/french-company-data.yaml:6-74,124-141`). Accepts `siren` (9-digit SIREN or 14-digit SIRET) or `company_name`; returns guaranteed `company_name`, `siren`, `siret`, `status`, `address`, `activity_code` and up to 50 `directors` (`directors_truncated` / `total_directors` when capped) via `api.gouv.fr` (INSEE/SIRENE). Explicitly state limitation: financial statements require separate INPI access.
- **Needs proof:** None.

#### 2. `abn lookup api json` (also `australian business register api`)
- **Who ranks today (`2026-12-21`):** `abr.business.gov.au`, `sbr.gov.au`, `auo.com.au`, `businessapi.com.au`, `vigil.sh`, `github.com` (XML wrapper libraries), `postman.com`.
- **What wins:** Country guide + code example solving the exact developer frustration: the official ABR web service returns XML/SOAP and requires registering for a developer GUID.
- **Page to write:** `/guides/australian-abn-lookup-api` (`countries: [AU]`). Title: *"Australian ABN lookup API in JSON: query ABR without XML or a GUID"*.
- **Backed tools & claims:** `au-company-data` (€0.05, x402; `manifests/au-company-data.yaml:3-152`, `apps/api/src/capabilities/au-company-data.ts:5-64`). Calls official ABR `ABRSearchByABN` using Strale's GUID and returns clean JSON: ABN, ACN, status, entity type, GST registration, business names, state and postcode. State limits clearly: 11-digit ABN only (no name search), address is state + postcode only (not full street), and current status only (no historical changes).
- **Needs proof:** None.

#### 3. `germany handelsregister api`
- **Who ranks today (`2026-12-21`):** `handelsregister.ai`, `openregister.de`, `businessdataguide.com`, `apify.com`, `github.com` (`@companydata/companydata-sdk`), `ycombinator.com`. Strale's existing `/guides/german-company-data-agent` is LangChain-specific and absent from general developer SERPs.
- **What wins:** Comparison + country guide explaining why `handelsregister.de` has no public REST API and comparing developer wrappers (`handelsregister.ai`, `openregister.de`, bulk court extracts, and Strale pay-per-call).
- **Page to write:** `/guides/german-handelsregister-api` (`countries: [DE]`). Title: *"German Handelsregister API: compare developer options and call it per request"*.
- **Backed tools & claims:** `german-company-data` (€0.20, x402; `manifests/german-company-data.yaml:3-180`). Uses OpenRegister (`api.openregister.de`) to return company identity, court (`Registergericht`), legal form, status, address and directors where available under one Strale key or x402 wallet alongside other European countries. State honestly: data comes via OpenRegister (not directly from the courts), stored registry data can be up to four weeks old, UBO data is not included, and HRB/HRA lookups require the court name.
- **Needs proof:** Confirm OpenRegister quota headroom before driving heavy traffic (`manifests/german-company-data.yaml:154-155` notes provider credit/rate-limit dependency).

#### 4. `austria firmenbuch api`
- **Who ranks today (`2026-12-21`):** `justizonline.gv.at`, `data.gv.at`, `compass.at`, `wirtschaftscompass.at`, `auszug.at`, `firmafind.at`, `kyckr.com`, `dev.to`.
- **What wins:** Country guide + comparison explaining JustizOnline's EU High-Value Dataset (IWG/HVD) SOAP 1.2 interface vs commercial clearing houses (`Wirtschafts-Compass`, `auszug.at`) vs lightweight JSON APIs.
- **Page to write:** `/guides/austrian-firmenbuch-api` (`countries: [AT]`). Title: *"Austrian Firmenbuch API in JSON: query JustizOnline without SOAP or ID Austria"*.
- **Backed tools & claims:** `austrian-company-data` (€0.05, x402; `manifests/austrian-company-data.yaml:3-364`, `apps/api/src/capabilities/austrian-company-data.ts:1-35`). Calls the official Firmenbuch JustizOnline IWG/HVD SOAP 1.2 endpoint directly (`SUCHEFIRMAREQUEST` + `AUSZUG_V2_REQUEST`) and returns clean JSON with core identity, legal form, court, EUID and current officers (`Kurzinformation` scope). Disclose limits: name search must resolve to one unique entry, status is derived, no UBO data, VAT numbers (`ATU`) are not accepted as input, and CC BY 4.0 attribution applies.
- **Needs proof:** None.

#### 5. `switzerland zefix api`
- **Who ranks today (`2026-12-21`):** `zefix.admin.ch`, `strainovic-it.ch`, `prospex.ch`, `zazuko.com` (LINDAS SPARQL), `globaldatabase.com`, `apify.com`, `github.com`.
- **What wins:** Country guide + code example highlighting the official Zefix PublicREST credential hurdle (emailing `zefix@bj.admin.ch` for Basic Auth) and showing instant UID (`CHE-...`) lookup in JSON.
- **Page to write:** `/guides/swiss-zefix-api` (`countries: [CH]`). Title: *"Swiss Zefix API: look up UID and EHRA company records without credential approval"*.
- **Backed tools & claims:** `swiss-company-data` (€0.05, x402; `manifests/swiss-company-data.yaml:3-143`, `apps/api/src/capabilities/swiss-company-data.ts:1-18`). Wraps the official Federal Office of Justice Zefix PublicREST API by UID, EHRA ID or name. Pair with `vat-validate` for Swiss UID VAT validity (`apps/web/src/data/guides/vat-number-validation-api.md:49,65`). State limits: no financial statements, purpose field may be absent, registered office address only.
- **Needs proof:** None.

#### 6. `czech ares api unreliable vat payer` (also `czech ares api company lookup ico`)
- **Who ranks today (`2026-12-21`):** `ares.gov.cz`, `mf.gov.cz`, `entityfeed.com`, `otwarteapi.pl`, `prometiam.com`, `apify.com`.
- **What wins:** Country guide + code example combining ARES IČO lookup with the Czech Ministry of Finance's SOAP-only unreliable VAT payer (`nespolehlivý plátce DPH`) and published bank account check.
- **Page to write:** `/guides/czech-ares-unreliable-vat-api` (`countries: [CZ]`). Title: *"Czech company & unreliable VAT payer API: ARES and MF ČR as JSON"*.
- **Backed tools & claims:** `cz-company-data` (€0.05, x402; `manifests/cz-company-data.yaml:3-157`) + `cz-unreliable-vat-payer` (€0.05, x402; `manifests/cz-unreliable-vat-payer.yaml:3-123`, `apps/api/src/capabilities/cz-unreliable-vat-payer.ts:4-36`). Explains why Czech invoice verification checks both IČO (ARES) and §109 VAT Act unreliable-payer + published bank account status (replacing MF ČR's Axis2 SOAP `rozhraniCRPDPH` envelope with JSON). State limits: DIČ is required for the unreliable-payer check (not inferred from IČO), ARES data is informative only, and published-account lookup is not a live bank-account check.
- **Needs proof:** None.

#### 7. `european company registry api comparison`
- **Who ranks today (`2026-12-21`):** `open-automation.io`, `datarade.ai`, `openbris.eu`, `hithorizons.com`, `openapi.com`, `zylalabs.com`, `openregister.de`.
- **What wins:** Comparison table mapping direct official portals vs Open BRIS vs commercial multi-country aggregators vs pay-per-call developer APIs, with concrete schema normalisation examples.
- **Page to write:** `/guides/european-company-registry-apis`. Title: *"European company registry APIs compared: official portals, aggregators and pay-per-call"*.
- **Backed tools & claims:** All currently live European `<country>-company-data` tools (19 European countries live on `2026-12-21`: AT, BE, CH, CZ, DE, EE, ES, FI, FR, GB, GR, HR, IE, LV, NO, PL, SE, SI, SK — 16 EU member states plus GB, CH and NO; render dynamically from `getSiteData()` so counts never go stale per `claims.yaml:301-308`), plus `vat-validate` and `gleif-l2-ubo-lookup`. Honestly state which major European markets are *not* currently live in Strale's catalogue (Netherlands, Italy, Portugal, Denmark) and name vendor wrappers (`DE`, `ES`, `BE`) per `claims.yaml:264-278`.
- **Needs proof:** None, provided the country table is generated dynamically or uses build-checked tokens.

---

### Cluster B: VAT & tax APIs (2 opportunities)

#### 8. `eu vies api downtime fallback rest json`
- **Who ranks today (`2026-12-21`):** `nordlet.com`, `dev.to`, `avatcado.com`, `viesapi.eu`, `postman.com`, `reddit.com`. Strale's existing `/guides/vat-number-validation-api` does not target VIES outage resilience, `MS_MAX_CONCURRENT_REQ`, or `GR`→`EL` error handling in its title/headings.
- **What wins:** How-to + comparison showing the official EC VIES REST endpoint quirks (`GR`→`EL`, `"---"` withheld names, member-state timeouts) and a production fallback blueprint (local syntax check → cached live lookup → stale fallback).
- **Page to write:** `/guides/vies-api-downtime-fallback`. Title: *"Handling EU VIES API downtime: caching, stale fallback and multi-country routing"*.
- **Backed tools & claims:** `vat-format-validate` (€0.02, x402; `manifests/vat-format-validate.yaml:6-92`) for pre-flight format checks + `vat-validate` (€0.02, x402; `manifests/vat-validate.yaml:20-103`, `apps/web/src/data/guides/vat-number-validation-api.md:40-66`) for live VIES + NO (Brønnøysundregistrene) + CH/LI (Swiss UID) routing with 48-hour caching (`cache_hit`, `cache_age_hours`) and `stale: true` outage fallback. Follow `claims.yaml:140-151` strictly (never imply `vat-format-validate` checks VIES) and disclose that GB HMRC checks require configured credentials.
- **Needs proof:** None.

#### 9. `eu vat rate api by country json`
- **Who ranks today (`2026-12-21`):** `euvatrates.com`, `vatcomply.com`, `apilayer.com` (`vatlayer`), `euvatapi.com`, `api-ninjas.com`, `github.com`.
- **What wins:** Code example + comparison showing JSON payloads for standard, reduced, super-reduced and category-specific EU/EEA VAT rates, with transparency on how rates are sourced from EC TEDB.
- **Page to write:** `/guides/eu-vat-rate-lookup-api`. Title: *"EU VAT rate lookup API: standard, reduced and category rates as JSON"*.
- **Backed tools & claims:** `vat-rate-lookup` (€0.03, x402; `manifests/vat-rate-lookup.yaml:6-96`) and `country-tax-rates` (€0.02, x402). Returns standard, reduced, zero and category VAT rates across EU and EEA countries alongside MCP and x402 access.
- **Needs proof:** `manifests/vat-rate-lookup.yaml:50,96` is a static reference table last checked against the European Commission TEDB on `2026-11-06`, and VAT-exempt categories fall back to the country's standard rate. Disclose both limitations verbatim and re-verify against TEDB if any 2027 EU VAT rate changes take effect before publication.

---

### Cluster C: IBAN & SEPA validation APIs (2 opportunities)

#### 10. `free iban validation api rest json`
- **Who ranks today (`2026-12-21`):** `openiban.com`, `ibancodecheck.com`, `apyhub.com`, `aisense.no`. Strale has four IBAN guides (`iban-validation-langchain-python`, `iban-validation-crewai`, `iban-validation-mcp`, `multi-currency-iban-validation`), all tied to agent frameworks — zero plain REST/comparison page!
- **What wins:** Comparison + code example comparing keyless free IBAN REST endpoints (`OpenIBAN`, `IbanCodeCheck`, `AI Sense`, `ApyHub`) with copy-paste cURL, TypeScript and Python examples.
- **Page to write:** `/guides/free-iban-validation-api`. Title: *"Free IBAN validation API: REST JSON checksum and bank-code parsing with no API key"*.
- **Backed tools & claims:** `iban-validate` (Free, no API key or signup, 300 calls/month per IP across free tools via `{{fact:free_limit}}`; also €0.05 authenticated / x402; `manifests/iban-validate.yaml:6-80`, `platform/facts`). Checks ISO 13616 length, structure and MOD-97 checksum and splits country, bank and branch codes. Strictly obey `claims.yaml:132-138`: state upfront that IBAN validation never confirms an account is open or active, and non-SEPA bank lookup can be incomplete.
- **Needs proof:** None.

#### 11. `sepa xml validator api pain.001` (also `sepa xml validator api iso 20022`)
- **Who ranks today (`2026-12-21`):** `xmlvalid.com`, `xmldation.com`, `dev.to`, `github.com` (`sepa-xml-validator`), `sebgroup.com`, `sepakit.com`, `finance-loop.net`. Strale has zero SEPA XML guides.
- **What wins:** How-to + code example validating `pain.001` credit transfer and `pain.008` direct debit files before uploading them to a bank, with clear error paths (`GrpHdr/MsgId`, `PmtInf`, IBAN/BIC/amount checks) and honest coverage of schema versions.
- **Page to write:** `/guides/sepa-xml-validator-api`. Title: *"SEPA XML validator API: check pain.001 and pain.008 files before bank upload"*.
- **Backed tools & claims:** `sepa-xml-validate` (€0.02, x402; `manifests/sepa-xml-validate.yaml:6-115`, `apps/api/src/capabilities/sepa-xml-validate.ts:4-120`). Pure algorithmic validation returning structured `errors`, `warnings`, `total_amount`, `payment_count`, `creditor_count` and `debtor` fields.
- **Needs proof / fix first:** `apps/api/src/capabilities/sepa-xml-validate.ts:4` validates `pain.001.001.03` and `pain.008.001.02` only — **not** SEPA 2.0 `pain.001.001.09` (which requires structured address tags and `<BICFI>`). Also fix the typo in `manifests/sepa-xml-validate.yaml:109` (`pain.002` → `pain.008`). Do not promise `pain.001.001.09` support until the executor supports it.

---

### Cluster D: Sanctions, PEP & KYB APIs (3 opportunities)

#### 12. `ofac sanctions screening api pay per call`
- **Who ranks today (`2026-12-21`):** `ofaclookup.com`, `sandbase.ai`, `payapi.market`, `apify.com`, `ofac-api.com`, `sanctionsanalyzer.com`, `primeguardia.com`, `ofacscreen.com`, `apiverve.com`. Strale's `/guides/sanctions-check-langchain` targets LangChain only and `/guides/sanctions-pep-adverse-media-comparison` does not target OFAC or pay-per-call pricing comparisons.
- **What wins:** Comparison + code example contrasting per-call APIs (with zero monthly minimum) against $60–$99+/mo tiered subscriptions, comparing lists covered (OFAC-only vs consolidated global lists) and audit records.
- **Page to write:** `/guides/ofac-sanctions-screening-api`. Title: *"OFAC and global sanctions screening API: pay-per-call pricing without monthly minimums"*.
- **Backed tools & claims:** `sanctions-check` (€0.20, x402; `manifests/sanctions-check.yaml:3-211`). Screens against Dilisense's 120 consolidated sanctions and restrictive-measure lists (OFAC SDN, EU FSF, UN SC, UK Sanctions List, CH SECO, BIS) via API key, MCP or x402. State limits clearly: no match confidence score is returned, `country` is echoed back rather than filtering upstream, per-list update timestamps are absent (Dilisense states 60-minute refresh), and matches require human review.
- **Needs proof:** None (keep any competitor pricing references explicitly dated or described by model, as in `sanctions-pep-adverse-media-comparison.md:74`).

#### 13. `pep screening api company directors` (also `pep screening api pay per call`)
- **Who ranks today (`2026-12-21`):** `dilisense.com`, `amlpro.io`, `verilexdata.com`, `checklynx.com`, `namescan.io`. Strale has zero guide for its newly added `officer-pep-screen` capability!
- **What wins:** How-to + code example showing the real KYB pipeline developers struggle with: taking a company's registry officer list, filtering out corporate directors/auditors, and PEP-screening the natural persons cleanly.
- **Page to write:** `/guides/company-officer-pep-screening-api`. Title: *"PEP screening API for company directors: screen registry officers pay per call"*.
- **Backed tools & claims:** `officer-pep-screen` (€0.25; API key/MCP, not x402; `manifests/officer-pep-screen.yaml:3-261`, `apps/api/src/capabilities/officer-pep-screen.ts:9-49`) + `pep-check` (€0.05, x402; `manifests/pep-check.yaml:3-205`). Both query Dilisense's consolidated PEP database (230+ territories, EU C/2023/724-aligned, RCAs included). `officer-pep-screen` strips corporate entities, prioritises directors/board members/managers, screens up to 5 people, reports `all_people_screened` and `skipped` reasons, and fails the whole call unbilled if the upstream vendor errors. State limits: max 5 officers per call, common-name false positives require human review, and officer lists are only as current as the source registry.
- **Needs proof:** None.

#### 14. `kyb api europe pricing comparison`
- **Who ranks today (`2026-12-21`):** `trustbystrike.com`, `sixtyfour.ai`, `thekyb.com`, `voveid.com`, `complycube.com`, `uprdata.com`, `zephira.ai`. Almost every ranked vendor hides prices behind "Contact sales".
- **What wins:** Comparison breaking down European KYB pricing models (pay-as-you-go vs volume commitments vs modular add-ons vs platform fees) and hidden costs (failed lookups, UBO cascades, sandbox access).
- **Page to write:** `/guides/kyb-api-pricing-europe`. Title: *"European KYB API pricing compared: transparent per-call checks vs enterprise contracts"*.
- **Backed tools & claims:** Strale's live `kyb-essentials-*` and `kyb-complete-*` bundled checks (`sitemap.xml`: 18 countries live on `2026-12-21` — AT, AU, BE, CA, CH, DE, ES, FI, FR, GR, HR, IE, NO, PL, SE, SG, UK, US) plus individual registry + VAT + sanctions + PEP + adverse media tools, with no monthly platform fee and no charge on failed calls (`claims.yaml:239-245`).
- **Needs proof / critical disclosures:** Never claim EU-only data residency — `platform/facts` records `processing_region: us-east4-eqdc4a` (`processing_jurisdiction: US`). Also note honestly that Strale offers one-off per-call checks rather than continuous subscription monitoring, and does not cover NL, IT, PT or DK registries today.

---

### Cluster E: Address validation, parsing & Dutch BAG (3 opportunities)

#### 15. `address validation api openstreetmap vs google smarty`
- **Who ranks today (`2026-12-21`):** `geopostcodes.com`, `smarty.com`, `google.com`, `continuuiti.com`, `reddit.com`, `trustradius.com`. Strale has **zero** address-validation guides on the entire site.
- **What wins:** Comparison + how-to explaining the difference between map/geocoding standardisation (OpenStreetMap Nominatim) and postal-deliverability certification (USPS CASS / Royal Mail PAF via Smarty or Google Address Validation).
- **Page to write:** `/guides/address-validation-api-comparison`. Title: *"Address validation APIs compared: OpenStreetMap Nominatim vs Google vs Smarty"*.
- **Backed tools & claims:** `address-validate` (€0.03, x402; `manifests/address-validate.yaml:3-86`), `address-geocode` (€0.02, x402; `manifests/address-geocode.yaml:3-78`) and `postal-code-lookup` (€0.02, x402; `manifests/postal-code-lookup.yaml:3-73`). Honest fit: use Strale when an agent needs lightweight standardisation and coordinates under the same key/x402 wallet with no Google Maps display lock-in; use Smarty/Google when shipping physical parcels requiring CASS/PAF deliverability. Disclose Nominatim's shared 1 req/sec rate limit (8-second queue timeout, unbilled if refused) and approximate matching.
- **Needs proof:** None.

#### 16. `address parser api free form string to json`
- **Who ranks today (`2026-12-21`):** `parseaddr.com`, `goshippo.com`, `interzoid.com`, `precisely.com`, `geoapify.com`, `gkomninos.com`, `github.com` (`libpostal` Docker wrappers), `strictjson.com`. Strale has zero guide.
- **What wins:** How-to + code example comparing self-hosted `libpostal` (2–4 GB RAM C build) vs hosted REST parsers vs LLM-structured extraction, with messy international address examples returning clean JSON.
- **Page to write:** `/guides/address-parser-api-json`. Title: *"Address parser API: split free-form postal strings into structured JSON"*.
- **Backed tools & claims:** `address-parse` (€0.05, x402; `apps/api/src/capabilities/address-parse.ts:8-48`). Accepts any free-form address string and returns `street`, `street_number`, `street_name`, `apartment`, `postal_code`, `city`, `state_province`, `country`, `country_code`, `formatted` and `confidence` — with no 1 req/sec Nominatim throttle and no 2–4 GB `libpostal` container to host.
- **Needs proof / fix first (BLOCKER):** `manifests/address-parse.yaml:48` currently says `data_source: Algorithmic (address component extraction, no external data)` while `apps/api/src/capabilities/address-parse.ts:17-47` calls Claude (`MODELS.capability_default.id`, `provenance.source: "claude-haiku"`). Correct the manifest and transparency tag first; describe the tool honestly as LLM-backed parsing in the guide.

#### 17. `kadaster bag api dutch address lookup`
- **Who ranks today (`2026-12-21`):** `pdok.nl`, `appfront.nl`, `geo-ict.nl`, `datastruct.co`, `outsystems.com`, `apify.com` — **and `strale.io` itself already surfaced at citation [7]** via `/tools/nl-bag-address`!
- **What wins:** Country guide + code example comparing the free two-step PDOK Locatieserver → BAG OGC workflow against a single-call postcode + house-number lookup returning official building metadata.
- **Page to write:** `/guides/dutch-kadaster-bag-address-api`. Title: *"Kadaster BAG API: look up Dutch addresses and building data without a BAG API key"*.
- **Backed tools & claims:** `nl-bag-address` (€0.05; API key/MCP only — not x402; `manifests/nl-bag-address.yaml:3-120`, `apps/api/src/capabilities/nl-bag-address.ts:9-70`). Calls `api.bag.kadaster.nl/lvbag/individuelebevragingen/v2/adressenuitgebreid` directly with `postcode` (`1234AB`) + `huisnummer` (+ optional `huisletter`, `toevoeging`), returning official street, city, construction year, floor area, intended use and EPSG:28992 coordinates with no Kadaster key registration for the caller. State clearly: Dutch addresses only, requires exact postcode + house number (use PDOK Locatieserver if you need free-text autocomplete).
- **Needs proof:** Confirm `BAG_API_KEY` is provisioned and passing live health checks in production before publishing (cannot verify env vars in read-only mode).

---

### Cluster F: Web & document reading for AI agents (3 opportunities — strictly DEC-20261023-A compliant)

#### 18. `url to markdown api for llm` (also `firecrawl jina reader alternative`)
- **Who ranks today (`2026-12-21`):** `tavily.com`, `firecrawl.dev`, `microlink.io`, `showcase-app.co`, `taku.ai`, `anysite.io`, `context.dev`, `alterlab.io`. Strale's existing `/guides/url-to-markdown-langchain` and `/guides/url-to-markdown-mcp` miss plain REST and Firecrawl/Jina comparison traffic.
- **What wins:** Comparison + code example comparing URL-to-Markdown APIs (Jina Reader, Firecrawl, Tavily Extract, Crawl4AI, Microlink, Strale) on free allowance, auth friction, JS rendering and compliance posture.
- **Page to write:** `/guides/url-to-markdown-api-comparison`. Title: *"URL to Markdown API for LLMs: free per-call public-page reading compared"*.
- **Backed tools & claims:** `url-to-markdown` (Free, no API key, 300 calls/month per IP via `{{fact:free_limit}}`; €0.05 authenticated / x402; `manifests/url-to-markdown.yaml:6-104`). Strictly follow `claims.yaml:175-204`: frame as per-call reading of public pages, explicitly stating what Strale does *not* do (no bulk crawling, no login/paywall bypass, no CAPTCHA bypass, honours `robots.txt`, 16 MiB HTML cap — and tell readers cleanly when to pick Firecrawl/Crawl4AI instead).
- **Needs proof:** None.

#### 19. `extract structured json from webpage api ai agent`
- **Who ranks today (`2026-12-21`):** `firecrawl.dev`, `cloudflare.com` (Browser Run `/json`), `tabstack.ai`, `tinyfish.ai`, `apify.com`, `reddit.com`. Strale has **zero** guide for `structured-scrape` or `web-extract` (only the pruned `/learn/web-scraping-agent-anti-bot` redirect).
- **What wins:** How-to + code example showing a target URL + JSON schema request returning typed JSON without fragile CSS selectors.
- **Page to write:** `/guides/structured-webpage-json-extraction-api`. Title: *"Extract structured JSON from a public web page for AI agents"*.
- **Backed tools & claims:** `structured-scrape` (€0.20, x402; `manifests/structured-scrape.yaml:6-79`), `web-extract` (€0.15, x402; `manifests/web-extract.yaml:6-105`) and `pricing-page-extract` (€0.30, x402; `manifests/pricing-page-extract.yaml:6-118`). Renders JS pages via Browserless.io and maps content to caller-defined fields using Claude, billed only when usable data is returned. Strictly avoid forbidden `"we scrape"` / `"our scrapers"` wording (`claims.yaml:175-187`); disclose single-page scope, 16 MiB HTML limit, and refusal on logins/CAPTCHAs/blocked sites.
- **Needs proof:** Review `manifests/structured-scrape.yaml:36` and `manifests/pricing-page-extract.yaml:47` (`data_source` fields still use the phrase "web scraping") — keep guide copy strictly compliant with DEC-20261023-A and `claims.yaml`.

#### 20. `invoice pdf to json extraction api pricing`
- **Who ranks today (`2026-12-21`):** `docuparseapi.com`, `digiparser.com`, `parseflow.dev`, `valitract.com`, `noxus.ai`, `deepread.tech`, `invoicexml.com`, `parserbee.com`, `reddit.com`. Strale has zero guide for `invoice-extract` or `pdf-extract` (only `/use-cases/reading-documents`).
- **What wins:** Comparison + how-to contrasting hyperscalers (AWS Textract, Google Document AI, Azure Document Intelligence), enterprise AP minimums (Veryfi), and zero-setup per-call JSON APIs.
- **Page to write:** `/guides/invoice-pdf-to-json-api`. Title: *"Invoice and PDF to JSON API: extract fields and verify the issuer per call"*.
- **Backed tools & claims:** `invoice-extract` (€0.50, x402; `manifests/invoice-extract.yaml:6-160`), `pdf-extract` (€0.30, x402; `manifests/pdf-extract.yaml:6-87`), and Strale's unique follow-up step: `invoice-verify-*` bundles (`apps/web/src/content/use-cases.ts:205-234`) that check the extracted supplier's registry record, VAT, IBAN, sanctions and sender domain in one next call. Disclose honestly: 8 MiB decoded input cap, scanned/handwritten layouts reduce accuracy, encrypted PDFs are rejected, and AI-extracted totals/tax figures must be checked before payment.
- **Needs proof:** None.

---

### Cluster G: x402 protocol (2 opportunities)

#### 21. `x402 client example typescript python` (also `x402 protocol tutorial`)
- **Who ranks today (`2026-12-21`):** `metamask.com`, `tacnode.io`, `solana.com`, `abs.xyz`, `2s.io`, `dev.to`, `browser-use.com`. Strale's `/docs/x402` (`apps/web/src/pages/docs/x402.astro:43-68`) covers TypeScript only, and `/guides/x402-pay-per-call-api` is cURL-only — zero Python `x402[httpx]` example!
- **What wins:** How-to + code example with complete, copy-paste TypeScript (`@x402/core` / `@x402/fetch` + `viem`) and Python (`x402[httpx]` + `eth_account`) clients calling a live HTTP 402 endpoint on Base USDC, showing the `PAYMENT-REQUIRED` and `PAYMENT-SIGNATURE` headers.
- **Page to write:** `/guides/x402-client-typescript-python`. Title: *"x402 client tutorial in TypeScript and Python: call live pay-per-request APIs"*.
- **Backed tools & claims:** Strale's `/x402/v2/{slug}` gateway (`apps/web/src/pages/docs/x402.astro:19-177`) — zero-gas EIP-3009 USDC signing on Base, no account or API key required on x402-eligible tools (`claims.yaml:255-262`), and settlement only after a usable result (`claims.yaml:239-245`, failed calls return `charged: false`).
- **Needs proof (BLOCKER for Python section):** Test a runnable Python `x402[httpx]` script live against `https://api.strale.io/x402/v2/<slug>` (and commit it beside `examples/x402-autonomous-buyer`) before shipping the Python code block.

#### 22. `x402 api directory live endpoints usdc base`
- **Who ranks today (`2026-12-21`):** `apidirect.io`, `x402-list.com`, `coingecko.com`, `influship.com`, `apify.com`, `mcpservers.org`, `coinbase.com`, `dev.to`. Strale has 273 live x402 endpoints on Base USDC (`https://api.strale.io/x402/catalog`, `2026-12-21`) and does not appear in x402 directory searches.
- **What wins:** Directory / reference page listing live, callable x402 endpoints grouped by job (company registries, VAT/IBAN, sanctions/PEP, web reading, PDF extraction) with exact USD prices, HTTP methods (`GET`/`POST`), and machine-readable `/.well-known/x402.json` discovery.
- **Page to write:** `/guides/x402-live-api-endpoints` (or a dedicated index linked from `/docs/x402` and `/tools?x402=1`). Title: *"Live x402 API endpoints on Base (USDC): company data, compliance and web tools"*.
- **Backed tools & claims:** Generated from `getSiteData().x402` at build time (linking `https://api.strale.io/x402/catalog` and `https://api.strale.io/.well-known/x402.json`, `apps/web/src/pages/docs/x402.astro:142-158`). Never hardcode counts and never claim all Strale tools support x402 (`claims.yaml:95-101,301-308`).
- **Needs proof:** None (build-time data binding already exists in `apps/web/src/pages/docs/x402.astro:12-17`).

---

### Cluster H: MCP — Model Context Protocol (3 opportunities)

#### 23. `remote mcp server streamable http free no api key`
- **Who ranks today (`2026-12-21`):** `aisense.no` (`https://aisenseapi.com/mcp`), `reddit.com` (`demo-weather.sidetrip.ai/mcp`), `github.com` (`punkpeye/awesome-remote-mcp-servers`), `mcp.so`, `mcpservers.org`, `claude.com`, `dev.to`. Almost no real production remote Streamable HTTP MCP servers exist with no auth and no install!
- **What wins:** How-to + code example giving a live `https://.../mcp` URL, a 5-line JSON config, a `claude mcp add --transport http` one-liner, and the exact free tools callable without an API key.
- **Page to write:** `/guides/free-remote-mcp-server-streamable-http`. Title: *"Free remote MCP server over Streamable HTTP: connect with no API key or install"*.
- **Backed tools & claims:** Hosted endpoint `https://api.strale.io/mcp` (`apps/web/src/pages/docs/mcp.astro:15-28,62,109`) + the 11 free tools (`{{fact:free_tools}}`, `{{fact:free_limit}}` calls/month per IP, no key: `iban-validate`, `url-to-markdown`, `email-validate`, `dns-lookup`, `json-repair` and 6 crypto-address validators), plus optional upgrade to API key with per-call `max_price_cents` ceiling (`mcp.astro:34,141`).
- **Needs proof:** None. (Also submit `https://api.strale.io/mcp` to `awesome-remote-mcp-servers` — note: outward submission is founder-gated under DEC-20260815-A.)

#### 24. `mcp server vs code copilot windsurf remote http setup`
- **Who ranks today (`2026-12-21`):** `fusiora.com`, `tempreon.com`, `contextbolt.com`, `wireflow.ai`, `liblab.com`, `medium.com`. Strale currently has setup guides for Claude Code (`/guides/mcp-server-claude-code-setup`) and Cursor (`/guides/mcp-server-cursor-setup`), and **zero** guides for VS Code GitHub Copilot Agent Mode or Windsurf Cascade.
- **What wins:** How-to with exact config file paths (`~/.copilot/mcp-config.json` / `.vscode/mcp.json`, `~/.codeium/windsurf/mcp_config.json`), Command Palette steps (`MCP: Add Server` → `HTTP`), `${env:STRALE_API_KEY}` header config, and troubleshooting (Agent Mode toggle).
- **Page to write:** `/guides/mcp-server-vscode-windsurf-setup`. Title: *"Add a remote HTTP MCP server to VS Code Copilot and Windsurf"*.
- **Backed tools & claims:** Hosted Streamable HTTP endpoint `https://api.strale.io/mcp` (keyless for free tools; `Authorization: Bearer` header for paid tools) and local `npx -y strale-mcp` stdio fallback (`apps/web/src/pages/docs/mcp.astro:16-18,62-85`).
- **Needs proof:** Verify the exact current JSON keys accepted by VS Code (`servers` vs `mcpServers`, `type: "http"`) and Windsurf (`serverUrl` vs `url`) in live client builds before publishing screenshots or snippets.

#### 25. `mcp server too many tools context bloat meta tools`
- **Who ranks today (`2026-12-21`):** `localskills.sh`, `redis.io`, `writer.com`, `fabricgateway.ai`, `apagiaro.it`, `github.com` (`MetaMCP`), `medium.com`.
- **What wins:** Architecture comparison + how-to explaining why exposing 100+ raw MCP tool schemas wastes tens of thousands of prompt tokens and degrades tool selection, and comparing the Search-and-Execute meta-tool pattern against server splitting and RAG gateways.
- **Page to write:** `/guides/solve-mcp-tool-bloat-search-execute`. Title: *"Fixing MCP tool bloat: how search-and-execute meta-tools keep your context small"*.
- **Backed tools & claims:** Strale's MCP server exposes **9 meta-tools** (`strale_search`, `strale_execute`, `strale_execute_batch`, `strale_getting_started`, `strale_trust_profile`, `strale_methodology`, `strale_transaction`, `strale_balance`, `strale_ping`; `apps/web/src/pages/docs/mcp.astro:32-42,116`) to search and execute across the entire catalogue without dumping hundreds of tool schemas into `tools/list`.
- **Needs proof:** Measure the exact token count of Strale's `tools/list` payload (e.g. using a tokenizer on live `tools/list` JSON) before citing any specific token number in the article; never guess a percentage reduction.

---

## 5. Recommended publishing order & runner-up opportunities

### Publishing order (3 waves)

- **Wave 1 — Fastest organic wins & zero-signup conversion (7 pages, no code blockers):** #10 (`free-iban-validation-api`), #23 (`free-remote-mcp-server-streamable-http`), #18 (`url-to-markdown-api-comparison`), #17 (`dutch-kadaster-bag-address-api`, after verifying prod `BAG_API_KEY`), #2 (`australian-abn-lookup-api`), #1 (`french-company-lookup-api`), #22 (`x402-live-api-endpoints`). All seven either offer a free keyless tool or solve an immediate auth/XML hurdle on low-competition SERPs.
- **Wave 2 — High-intent commercial & compliance comparisons (10 pages, no code blockers):** #7 (`european-company-registry-apis`), #14 (`kyb-api-pricing-europe`), #12 (`ofac-sanctions-screening-api`), #13 (`company-officer-pep-screening-api`), #8 (`vies-api-downtime-fallback`), #4 (`austrian-firmenbuch-api`), #5 (`swiss-zefix-api`), #6 (`czech-ares-unreliable-vat-api`), #15 (`address-validation-api-comparison`), #20 (`invoice-pdf-to-json-api`).
- **Wave 3 — After proof/manifest fixes (8 pages):** #16 (`address-parser-api-json`, after fixing `manifests/address-parse.yaml`), #11 (`sepa-xml-validator-api`, after scoping `.03`/`.02` and fixing manifest typo), #21 (`x402-client-typescript-python`, after live-testing Python `x402[httpx]`), #24 (`mcp-server-vscode-windsurf-setup`, after verifying client config keys), #25 (`solve-mcp-tool-bloat-search-execute`, after measuring `tools/list` tokens), #9 (`eu-vat-rate-lookup-api`, after confirming TEDB date), #3 (`german-handelsregister-api`, after checking OpenRegister quota), #19 (`structured-webpage-json-extraction-api`).

### Five runner-up opportunities (next batch once Wave 1–3 ship)

1. **`poland krs api company lookup`** (`polish-company-data`, €0.05, x402): `api-krs.ms.gov.pl`, `companydata.com`, `otwarteapi.pl`, `outreachpilot.pl`, `szopalabs.com`, `transparentdata.pl` ranked on `2026-12-21`. Held out of Top 25 until `manifests/polish-company-data.yaml:6,19` drops its inaccurate `"or name"` claim (executor requires 10-digit KRS number only, `apps/api/src/capabilities/polish-company-data.ts:18-25`) and address/registration-date extraction is improved.
2. **`finland prh company registry api y-tunnus`** (`finnish-company-data`, €0.05, x402): `prh.fi`, `datastruct.co`, `apievangelist.com`, `apivom.com` ranked on `2026-12-21`. Official PRH YTJ v3 API is already free keyless JSON, so Strale's angle is unified multi-country schema + status/bankruptcy (`KONK`/`SELTILA`/`SANE`) parsing.
3. **`ireland cro company lookup api json`** (`irish-company-data`, €0.05, x402): `cro.ie`, `data.gov.ie`, `apyhub.com`, `apivom.com`, `kyckr.com`, `apify.com` ranked on `2026-12-21`. Official CRO Open Data uses CKAN `datastore_search` with changing resource IDs; Strale wraps it cleanly.
4. **`iban to bic lookup api`** (`iban-to-bank` €0.02 + `bank-bic-lookup` €0.05, x402): `apyhub.com`, `iban-bic.com`, `api-ninjas.com`, `iban.com`, `swiftref.com` ranked on `2026-12-21`. Useful follow-up to #10, provided the guide clearly discloses it uses a built-in major-bank table, not SWIFT SwiftRef (`manifests/bank-bic-lookup.yaml:43`).
5. **`swift mt103 mt940 parser api json`** (`swift-message-parse`, €0.02, x402): `prowidesoftware.com`, `github.com` (`mt940js`, `prowide-core`), `apache.org`, `docs.rs`, `dev.to` ranked on `2026-12-21`. Almost no hosted pay-per-call REST parser exists for MT103/MT940/MT202; must note ISO 20022 MX XML is not supported (`manifests/swift-message-parse.yaml:114-115`).

---

## 6. Caveats & methodology

- **Live SERP evidence:** All 26 search queries were executed on `2026-12-21` via web search; cited domains reflect the pages returned on that date. No paid keyword-volume tool (Ahrefs/Semrush/Google Ads API) was used, so opportunities are ranked by live SERP weakness, product fit, free/friction-removal wedge strength and conversion proximity rather than estimated monthly search volume.
- **No production DB or env inspection:** Capabilities marked live were verified via `https://strale.io/sitemap.xml`, `https://api.strale.io/v1/platform/facts`, and `https://api.strale.io/x402/catalog` on `2026-12-21` plus static repo inspection (`manifests/*.yaml`, `auto-register.ts`, and selected executors). Whether an upstream secret like `BAG_API_KEY` is currently active in Railway production cannot be confirmed without live execution.
- **Research index (`docs/research/README.md`):** Per report-only task isolation, `docs/research/README.md` was intentionally not modified in this branch; regenerate it with `npm run research:index` when merging to `main`.
