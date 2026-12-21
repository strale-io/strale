---
doc_type: research
type: vendor
topic: paid-vendor-source-alternatives
question: Which official sources or cheaper licensed vendors can replace paid third-party vendors and commercial data aggregators across Strale's capabilities, and how do they rank by likely savings and quality gain?
date: "2026-12-21"
status: current
sources:
  - "config/env-manifest.yaml"
  - "config/vendors.yaml"
  - "apps/api/src/lib/dependency-manifest.ts"
  - "apps/api/src/lib/vendor-terms.data.json"
  - "apps/api/src/capabilities/auto-register.ts"
  - "apps/api/src/capabilities/lib/openapi-resolver.ts"
  - "docs/research/2026-10-26-serp-vendor-replacement.md"
  - "docs/research/2026-04-29-be-kbo-open-data-ingest-spec.md"
  - "docs/research/2026-04-28-us-ein-match-cheaper-alternatives.md"
  - "docs/research/2026-05-07-gap-recovery-synthesis.md"
  - "docs/research/2026-05-06-ro-registry-build-path.md"
  - "docs/research/2026-05-07-nl-registry-build-path-verify.md"
  - "docs/research/2026-05-07-it-registry-build-path-verify.md"
  - "docs/research/2026-05-07-pt-registry-build-path-verify.md"
  - "docs/research/2026-05-06-mt-registry-build-path.md"
  - "docs/research/2026-10-29-registercheck-coverage-comparison.md"
  - "docs/decisions/records/DEC-20260429-A.md"
  - "docs/security/2026-09-06-vendor-terms-audit.md"
  - "docs/security/2026-09-10-vendor-terms-audit-batch-2.md"
  - "https://www.sec.gov/search-filings/edgar-application-programming-interfaces"
  - "https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data"
  - "https://www.sec.gov/files/company_tickers_exchange.json"
  - "https://sec-api.io/pricing"
  - "https://dilisense.com/en/terms"
  - "https://www.opensanctions.org/api/"
  - "https://www.opensanctions.org/licensing/"
  - "https://www.gov.uk/government/publications/the-uk-sanctions-list"
  - "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/"
  - "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32011D0833"
  - "https://www.seco.admin.ch/en/searching-for-subjects-sanctions"
  - "https://gdeltproject.org/about.html"
  - "https://db-ip.com/db/lite.php"
  - "https://ipinfo.io/lite"
  - "https://ipinfo.io/pricing"
  - "https://www.maxmind.com/en/geolite/eula"
  - "https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises/services-everyone/public-data-available-reuse/cbe-open-data"
  - "https://cbeapi.be/en/pricing"
  - "https://www.boe.es/datosabiertos/api/api.php"
  - "https://openmercantil.es/"
  - "https://developers.kvk.nl/pricing"
  - "https://data.gov.cy/"
  - "https://data.gov.ro/"
  - "https://dados.gov.br/"
  - "https://receitaws.com.br/"
  - "https://brasilapi.com.br/"
  - "https://cvrapi.dk/"
  - "https://datafordeler.dk/"
  - "https://esortcode.com/pricing"
  - "https://einsearch.com/pricing/"
  - "https://www.irs.gov/charities-non-profits/exempt-organizations-business-master-file-extract-eo-bmf"
  - "https://www.dol.gov/agencies/ebsa/about-ebsa/our-activities/public-disclosure/foia/form-5500-datasets"
  - "https://serper.dev/"
  - "https://serper.dev/terms"
  - "https://dataforseo.com/pricing"
  - "https://dataforseo.com/terms-of-service"
  - "https://www.scrapingdog.com/pricing/"
  - "https://www.scrapingdog.com/terms/"
  - "https://www.mojeek.com/about/legal/api-terms.html"
  - "https://api-portal.charitycommission.gov.uk/"
  - "https://sslmate.com/ct_search_api/"
  - "https://www.upcitemdb.com/wp/docs/main/development/getting-started/"
  - "https://world.openfoodfacts.org/terms-of-use"
  - "https://world.openproductsfacts.org/"
  - "https://www.alchemy.com/pricing"
  - "https://api-docs.defillama.com/"
  - "https://gdprhub.eu/index.php?title=GDPRhub:Copyrights"
  - "https://www.data.gouv.fr/datasets"
  - "https://aviationstack.com/pricing"
  - "https://www.flightaware.com/commercial/aeroapi/"
  - "https://www.tiingo.com/about/pricing"
  - "https://twelvedata.com/pricing"
  - "https://www.alphavantage.co/premium/"
  - "https://finnhub.io/pricing"
  - "https://docs.coinpaprika.com/"
  - "https://github.com/MetaMask/eth-phishing-detect/blob/main/LICENSE"
decisions:
  - "DEC-20261023-A"
  - "DEC-20260429-A"
  - "DEC-20260428-B"
---

# Official & Cheaper Data Source Alternatives for Paid-Vendor and Commercial-Aggregator Tools

**Date:** 2026-12-21  
**Scope:** Full audit of all 359 manifests in `manifests/*.yaml` and all matching executors in `apps/api/src/capabilities/` (plus shared helpers in `apps/api/src/capabilities/lib/` and `apps/api/src/lib/`).  
**Method:** Every capability was audited directly against its manifest and TypeScript executor. All external pricing and terms claims below were checked on **2026-12-21** against public vendor/government documentation or verified web search summaries. Where a vendor's public page was unreachable, returned HTTP 403/404, or omitted pricing/resale terms, that gap is explicitly marked rather than guessed.  
**Hard exclusions:** Any source requiring HTML scraping, CAPTCHAs, website logins, or bypassing blocks is excluded.  
**Out of scope:** Pure LLM compute/inference (`ANTHROPIC_API_KEY`, ~85 synthesis capabilities), self-hosted Chromium rendering (`BROWSERLESS_URL`), payment infrastructure (Stripe, Coinbase CDP), and capabilities already reading official free government/open-data APIs directly (e.g., UK Companies House, Bolagsverket, Brreg, PRH, KRS, ARES, GEMI, JustizOnline, Sudreg, NTA Houjin, ABR, SEC EDGAR direct, VIES, GLEIF, OpenAlex, arXiv, NCBI, NVD, USGS, Eurostat, SCB/SSB/StatFin, Overture Maps).

---

## 1. Bottom Line & Top Recommendations

Out of 359 capabilities, **52 capabilities across 22 external paid vendors or commercial data aggregators** fall in scope:

- **25 capabilities (9 vendors)** are wired to **paid subscription or metered data vendors** (Dilisense, Serper.dev, Openapi.com, OpenRegister, CBEAPI.be, eSortcode, Cobalt Intelligence, Liberty Data / EINsearch, sec-api.io).
- **17 active capabilities (7 aggregators)** call **commercial or third-party data aggregators on free, freemium, or undocumented endpoints** (cvrapi.dk, ReceitaWS, OpenMercantil.es, Yahoo Finance, SSLMate Cert Spotter, UPCitemdb, Alchemy, DefiLlama, plus findthatcharity.uk).
- **10 deactivated capabilities (6 commercial vendors)** remain in `manifests/*.yaml` and `apps/api/src/capabilities/` after being switched off because their free tiers forbid commercial use (ip-api.com, CoinGecko, AviationStack, Shodan InternetDB, GoPlus Security, CMS Enforcement Tracker).

### Biggest Wins

1. **Immediate zero-cost, zero-signup official replacements (10 capabilities):**
   - `us-sec-filings-extended`: Replace paid `sec-api.io` ($49–$239+/mo; resale prohibited below Enterprise) with official **SEC EDGAR** (`data.sec.gov` + `efts.sec.gov/LATEST/search-index`) — **$0, public domain, 10 req/s, zero sign-up**.
   - `ticker-lookup` (US equities) & urgent compliance fix for `stock-quote`: Both currently hit undocumented `query1.finance.yahoo.com` (commercial use prohibited). US ticker resolution can move immediately to official **SEC EDGAR `company_tickers_exchange.json`** ($0, public domain). For `stock-quote`, no free or cheap developer stock API allows external resale — it should be withheld or narrow-scoped until an exchange-licensed vendor is funded.
   - `ip-geolocation` & `ip-risk-score` (currently deactivated): Rebuild on **DB-IP Lite** (CC BY 4.0, city/country/ASN MMDB) + **IPinfo Lite** (CC BY-SA 4.0, unlimited free API + daily country/ASN DB) — **$0/mo, commercial reuse permitted with attribution**, reactivating both tools with local sub-millisecond lookups.
   - `bulgarian-company-data`, `cypriot-company-data`, `romanian-company-data` (gated off on Openapi.com pending case 151296): Replace Openapi.com WW-Top with official free bulk open data (**BG BRRA `data.egov.bg` CC0**, **CY DRCOR `data.gov.cy` CC BY**, **RO ONRC `data.gov.ro` CC BY 4.0**) — **$0/call and unblocks 3 EU countries immediately**.
   - `brazilian-company-data`: Replace third-party `receitaws.com.br` (3 req/min free cap, unverified resale) with official **Receita Federal CNPJ Open Data** (`dados.gov.br`, monthly bulk CSV, public government data).
   - `barcode-lookup` fallback: Drop `api.upcitemdb.com/prod/trial/lookup` (100/day trial tier) and fall back to **Open Products Facts / Open Beauty Facts** (ODbL, free commercial with attribution/share-alike).
   - `adverse-media-check` fallback: Replace the paid **Serper.dev** fallback leg with **GDELT Project DOC 2.0 API** ($0, unrestricted commercial use with attribution) if a free fallback is wanted (note: GDELT is headline/URL-only and does not replace Dilisense as primary).

2. **Free-registration official replacements (founder sign-up / email required under Charter):**
   - `belgian-company-data`: Replace `CBEAPI.be` (€9/mo Daily Plan; resale terms unverified) with official **FPS Economy CBE Open Data daily SFTP CSVs** — **$0 for commercial reuse** of active entities (separate from the €30,000/yr historical complete file).
   - `charity-lookup-uk`: Replace third-party `findthatcharity.uk` (broken name search) with official **UK Charity Commission API** (`api-portal.charitycommission.gov.uk`) — **$0, Open Government Licence v3.0, restores official name search**.
   - `danish-company-data`: Replace `cvrapi.dk` (50/day IP quota errors) with official **Erhvervsstyrelsen CVR / Datafordeleren** — **$0 (*frie data*)**, pending confirmation of foreign EU entity onboarding without Danish MitID Erhverv.
   - `sanctions-check` (core statutory lists): Official free XML feeds exist for **US OFAC** (public domain), **EU FSF** (Decision 2011/833/EU), **UK FCDO Sanctions List** (OGL v3.0), and **Swiss SECO** (free public). Moving `sanctions-check` off Dilisense would eliminate per-call cost (~€0.03–€0.10/call) and Dilisense's unresolved reseller-contract risk — **at the cost of shrinking coverage from 120 lists to ~5–10 major statutory lists and taking on DEC-20260428-B engineering/matching obligations** (UN SC commercial redistribution also needs confirmation).

3. **Keep current vendor or keep deactivated (no cheaper compliant official source exists):**
   - `pep-check` & `adverse-media-check` (primary): No free official global PEP or adverse media API exists; OpenSanctions charges €0.03–€0.10/query for hosted API (and requires a paid Reseller/OEM agreement for bulk/wholesale resale). Keep Dilisense until formal reseller terms or volume triggers in [DEC-20260429-A.md](../decisions/records/DEC-20260429-A.md) fire.
   - `google-search`, `google-news-search`, `serp-analyze`, `serp-related-questions`, `keyword-rank-check`, `brand-mention-search`, `backlink-check`: Serper.dev ($1.00/1k credits, written resale permission received 2026-10-27) is already cheaper than compliant alternatives (DataForSEO $2.00/1k live + silent on resale; Scrapingdog $40/mo subscription; Mojeek £2–3/1k web-only).
   - `uk-cop-check` (eSortcode): Direct Pay.UK CoP participation is restricted to regulated PSPs; eSortcode's PAYG credits (15p–28p/check, 3-yr validity, no monthly fee, Enterprise SLA required) remain the lowest-commitment compliant path.
   - `us-company-data-cobalt` (Cobalt Intelligence) & `us-ein-match` (Liberty Data / EINsearch): No unified free 50-state SoS API exists; IRS TIN Matching is legally restricted to 1099 payers. Official free EIN datasets (IRS EO BMF + DOL Form 5500 + SEC EDGAR) cover only ~3.0–3.2M of 33M+ US businesses (~10% broad hit rate), useful only as a future pre-filter cache at high volume.
   - `dutch-company-data`, `italian-company-data`, `portuguese-company-data`, `hungarian-company-data`, `luxembourgish-company-data`, `maltese-company-data` (Openapi.com): No free commercial-resale-permitted official API exists across these six EU states (KVK's €6.40/mo + €0.02/call Basisprofiel prohibits raw forwarding without partner status, which KVK closed to foreign EU entities).
   - `german-company-data` (OpenRegister): Germany still lacks a free, high-throughput official Handelsregister REST API with bulk/resale rights; OpenRegister's free tier (500 credits/mo) + paid plans remain practical, though OpenRegister's resale terms still need written verification.
   - `crypto-price`, `flight-status`, `host-exposure-lookup`, `GoPlus Web3` (4 tools), `gdpr-fine-lookup`: Keep deactivated unless narrowed (e.g., `gdpr-fine-lookup` rebuilt strictly on CNIL Licence Ouverte 2.0 + UK ICO OGL v3.0) or paid commercial redistribution plans are approved.

---

## 2. Ranked Priority Matrix (by Likely Saving + Quality/Compliance Gain)

| Rank | Tool(s) | Current Vendor & Status | Best Official / Cheaper Source | Likely Cost Saving | Quality / Compliance Gain | Confidence | Action Type |
|---:|---|---|---|---|---|---|---|
| 1 | `us-sec-filings-extended` | sec-api.io (active in code, key unset) | **SEC EDGAR APIs** (`data.sec.gov` + `efts.sec.gov`) | **$49–$239+/mo -> $0** (eliminates Enterprise license need) | **High:** removes resale violation; official US govt public domain; adds real full-text search | High | Direct code migration (no signup) |
| 2 | `ip-geolocation`, `ip-risk-score` | ip-api.com (deactivated) | **DB-IP Lite (CC BY 4.0)** + **IPinfo Lite (CC BY-SA 4.0)** | **€13+/mo -> $0** | **High:** reactivates 2 paid tools legally; local MMDB gives <1ms latency, unlimited throughput | High | Direct code migration (free DB/API) |
| 3 | `bulgarian-company-data`, `cypriot-company-data`, `romanian-company-data` | Openapi.com WW-Top (gated off) | **Official open data:** `data.egov.bg` (CC0), `data.gov.cy` (CC BY), `data.gov.ro` (CC BY 4.0) | **~€0.05–€0.15/call -> $0** | **High:** unblocks 3 EU countries from Openapi case 151296; authoritative govt primary data | High | Bulk ingest pipeline (no signup) |
| 4 | `ticker-lookup`, `stock-quote` | Yahoo Finance undocumented (active — **ToS risk**) | **SEC EDGAR `company_tickers_exchange.json`** (US tickers only); withhold `stock-quote` | $0 (avoids $500–$2,500/mo exchange-licensed plans) | **High (compliance):** eliminates active commercial ToS violation on `query1.finance.yahoo.com` | High | Migrate US `ticker-lookup`; gate/withhold `stock-quote` |
| 5 | `belgian-company-data` | CBEAPI.be (active, paid/freemium) | **FPS Economy CBE Open Data** (daily SFTP CSV) | **€9/mo+ -> $0** | **High:** direct statutory registry, written Belgian re-use terms, removes unverified wrapper | High | Founder email registration + ingest |
| 6 | `charity-lookup-uk` | findthatcharity.uk (active, third-party) | **UK Charity Commission API** (`api-portal.charitycommission.gov.uk`) | $0 -> $0 | **High:** official UK govt OGL v3.0; fixes broken name search; adds full register depth | High | Free developer signup + migration |
| 7 | `brazilian-company-data` | ReceitaWS (active, 3 req/min free cap) | **Receita Federal CNPJ Open Data** (`dados.gov.br`) | **R$149/mo (~€25/mo) -> $0** | **High:** removes 3 req/min cache-only cap & unverified resale terms; full 50M+ CNPJ corpus | High | Monthly bulk ingest (no signup) |
| 8 | `danish-company-data` | cvrapi.dk (active, 50/day IP cap) | **Erhvervsstyrelsen CVR / Datafordeleren** (*frie data*) | Avoids paid proxy fees ($0 govt data) | **High:** eliminates `QUOTA_EXCEEDED` outages & single-hit name mis-matches; authoritative CVR | Moderate (foreign EU onboarding to confirm) | Founder inquiry to Erhvervsstyrelsen |
| 9 | `sanctions-check` | Dilisense (active, paid) | **Official statutory XML feeds** (OFAC + EU FSF + UK FCDO + SECO) | **€0.03–€0.10/call -> $0** (major saving at scale) | **Mixed:** eliminates vendor resale gap & adds replayable audit trail, but narrows 120 lists -> ~4–5 major regimes; requires DEC-20260428-B bar | Moderate | Strategic build (only if narrower list scope is acceptable) |
| 10 | `spanish-company-data` | OpenMercantil.es (active, 200/day free) | **BOE BORME Open Data API** (`boe.es/datosabiertos`) OR keep OpenMercantil (CC BY 4.0 datasets / €19/mo Starter) | **€19–€97/mo -> $0** (if self-ingested) | **Moderate:** BOE is official primary source (Ley 37/2007), but raw BORME requires event-log replay ETL; OpenMercantil already publishes CC BY 4.0 bulk CSV/Parquet | High | Keep OpenMercantil free/CC BY 4.0 bulk until volume warrants BOE ETL |
| 11 | `barcode-lookup` (fallback) | UPCitemdb trial (active fallback, 100/day) | **Open Products Facts + Open Beauty Facts** (ODbL) | Avoids **$99/mo** UPCitemdb DEV plan | **Moderate:** removes fragile trial endpoint; keeps open-data licensing consistent with Open Food Facts (note ODbL share-alike) | High | Direct code swap (no signup) |
| 12 | `adverse-media-check` (fallback) | Serper.dev fallback (active, metered) | **GDELT Project DOC 2.0 API** (free commercial) | **$0.001/fallback call -> $0** | **Low–Moderate:** free unrestricted commercial terms (with attribution), but noisy headline-only matching and 1 req/5s pacing | High | Optional fallback swap (keep Dilisense primary) |
| 13 | `gdpr-fine-lookup` | CMS Enforcement Tracker (deactivated, NC) | **CNIL (`data.gouv.fr`, Licence Ouverte 2.0) + UK ICO (OGL v3.0)** + EDPB register | Avoids commercial CMS license | **Moderate:** legally reactivates tool for FR/UK/EDPB cross-border cases, but narrower EU-wide coverage than CMS | Moderate | Narrow-scope rebuild (if demand warrants) |
| 14 | `cert-transparency-search` | SSLMate Cert Spotter (free 100/hr) + crt.sh | Keep **Cert Spotter free** (or **crt.sh** primary) — no cheaper commercial CT API | $0 currently (avoids $50/mo Medium tier) | **Low:** `crt.sh` is free but slow/502-prone; Cert Spotter Small ($0) is faster for low volume; confirm Opsmate resale terms before scaling | High | Keep current hybrid; confirm terms |
| 15 | `protocol-tvl-lookup`, `protocol-fees-lookup`, `stablecoin-flow-check`, Alchemy 6 Web3 tools | DefiLlama free API; Alchemy free tier (30M CU/mo) | **Keep Alchemy** (PAYG $0.50/1M CU, explicit commercial backend integration); **verify DefiLlama** commercial terms | $0 currently (DefiLlama API tier is $300/mo if commercial use requires it) | **Moderate (compliance):** Alchemy terms already vetted in repo; DefiLlama free API resale terms are unverified and API tier is expensive ($300/mo) | Moderate | Verify DefiLlama terms; keep Alchemy |
| 16 | **No cheaper official replacement:** `pep-check`, `adverse-media-check` (primary), 7 Serper SERP tools, `german-company-data`, `uk-cop-check`, `us-company-data-cobalt`, `us-ein-match`, 6 Openapi EU states (`NL`, `IT`, `PT`, `HU`, `LU`, `MT`), `crypto-price`, `flight-status`, `host-exposure-lookup`, 4 GoPlus tools | Paid/commercial vendors (Dilisense, Serper, OpenRegister, eSortcode, Cobalt, EINsearch, Openapi.com, CoinGecko, AviationStack, Shodan, GoPlus) | Keep current licensed vendors (where resale is permitted/resolved) or stay deactivated | None without losing required coverage or violating ToS | Preserves compliance and avoids sunk engineering on legally blocked/fragmented sources | High | Keep / resolve pending vendor addenda |

---

## 3. Complete Inventory of In-Scope Tools (52 Capabilities)

### 3.1 Tier A — Paid Subscription or Metered Third-Party Vendors (25 capabilities, 9 vendors)

| Capability Slug | Price | Runtime Status | Current Vendor / Host | Code File |
|---|---:|---|---|---|
| `sanctions-check` | €0.20 | Active | Dilisense (`api.dilisense.com`) | [sanctions-check.ts](../../apps/api/src/capabilities/sanctions-check.ts) |
| `pep-check` | €0.05 | Active | Dilisense (`api.dilisense.com`) | [pep-check.ts](../../apps/api/src/capabilities/pep-check.ts) |
| `adverse-media-check` | €0.20 | Active | Dilisense primary + Serper.dev fallback | [adverse-media-check.ts](../../apps/api/src/capabilities/adverse-media-check.ts) |
| `google-search` | €0.10 | Active | Serper.dev (`google.serper.dev`) | [google-search.ts](../../apps/api/src/capabilities/google-search.ts) |
| `google-news-search` | €0.10 | Active | Serper.dev (`google.serper.dev`) | [google-news-search.ts](../../apps/api/src/capabilities/google-news-search.ts) |
| `serp-analyze` | €0.15 | Active | Serper.dev (`google.serper.dev`) | [serp-analyze.ts](../../apps/api/src/capabilities/serp-analyze.ts) |
| `serp-related-questions` | €0.10 | Active | Serper.dev (`google.serper.dev`) | [serp-related-questions.ts](../../apps/api/src/capabilities/serp-related-questions.ts) |
| `keyword-rank-check` | €0.15 | Active | Serper.dev (`google.serper.dev`) | [keyword-rank-check.ts](../../apps/api/src/capabilities/keyword-rank-check.ts) |
| `brand-mention-search` | €0.30 | Active | Serper.dev + Anthropic Claude | [brand-mention-search.ts](../../apps/api/src/capabilities/brand-mention-search.ts) |
| `backlink-check` | €0.15 | Active | Serper.dev (sole source since PR #1017) | [backlink-check.ts](../../apps/api/src/capabilities/backlink-check.ts) |
| `bulgarian-company-data` | €0.16 | Gated (`OPENAPI_ENABLED=false`) | Openapi.com WW-Top | [bulgarian-company-data.ts](../../apps/api/src/capabilities/bulgarian-company-data.ts) |
| `cypriot-company-data` | €0.16 | Gated (`OPENAPI_ENABLED=false`) | Openapi.com WW-Top + `data.gov.cy` CSV | [cypriot-company-data.ts](../../apps/api/src/capabilities/cypriot-company-data.ts) |
| `dutch-company-data` | €0.16 | Gated (`OPENAPI_ENABLED=false`) | Openapi.com WW-Top | [dutch-company-data.ts](../../apps/api/src/capabilities/dutch-company-data.ts) |
| `hungarian-company-data` | €0.16 | Gated (`OPENAPI_ENABLED=false`) | Openapi.com WW-Top | [hungarian-company-data.ts](../../apps/api/src/capabilities/hungarian-company-data.ts) |
| `italian-company-data` | €0.12 | Gated (`OPENAPI_ENABLED=false`) | Openapi.com IT-Advanced | [italian-company-data.ts](../../apps/api/src/capabilities/italian-company-data.ts) |
| `luxembourgish-company-data` | €0.16 | Gated (`OPENAPI_ENABLED=false`) | Openapi.com WW-Top | [luxembourgish-company-data.ts](../../apps/api/src/capabilities/luxembourgish-company-data.ts) |
| `maltese-company-data` | €0.16 | Gated (`OPENAPI_ENABLED=false`) | Openapi.com WW-Top | [maltese-company-data.ts](../../apps/api/src/capabilities/maltese-company-data.ts) |
| `portuguese-company-data` | €0.06 | Gated (`OPENAPI_ENABLED=false`) | Openapi.com PT-Advanced | [portuguese-company-data.ts](../../apps/api/src/capabilities/portuguese-company-data.ts) |
| `romanian-company-data` | €0.16 | Gated (`OPENAPI_ENABLED=false`) | Openapi.com WW-Top | [romanian-company-data.ts](../../apps/api/src/capabilities/romanian-company-data.ts) |
| `german-company-data` | €0.20 | Active | OpenRegister (`api.openregister.de`, freemium + paid) | [german-company-data.ts](../../apps/api/src/capabilities/german-company-data.ts) |
| `belgian-company-data` | €0.05 | Active | CBEAPI.be (`cbeapi.be`, freemium + paid) | [belgian-company-data.ts](../../apps/api/src/capabilities/belgian-company-data.ts) |
| `uk-cop-check` | €0.25 | Active | eSortcode (`wsp.esortcode.com`, PAYG) | [uk-cop-check.ts](../../apps/api/src/capabilities/uk-cop-check.ts) |
| `us-company-data-cobalt` | €2.00 | Active in code (key unset) | Cobalt Intelligence (`apigateway.cobaltintelligence.com`) | [us-company-data-cobalt.ts](../../apps/api/src/capabilities/us-company-data-cobalt.ts) |
| `us-ein-match` | €0.75 | Active in code (key unset) | Liberty Data / EINsearch (`einsearch.com`) | [us-ein-match.ts](../../apps/api/src/capabilities/us-ein-match.ts) |
| `us-sec-filings-extended` | €0.25 | Active in code (key unset) | sec-api.io (`api.sec-api.io`) | [us-sec-filings-extended.ts](../../apps/api/src/capabilities/us-sec-filings-extended.ts) |

### 3.2 Tier B — Active Commercial / Third-Party Aggregators on Free, Freemium, or Undocumented Tiers (17 capabilities, 9 vendors/aggregators)

| Capability Slug | Price | Runtime Status | Current Aggregator / Host | Code File |
|---|---:|---|---|---|
| `danish-company-data` | €0.05 | Active | cvrapi.dk (`cvrapi.dk/api`, third-party wrapper) | [danish-company-data.ts](../../apps/api/src/capabilities/danish-company-data.ts) |
| `brazilian-company-data` | €0.05 | Active | ReceitaWS (`receitaws.com.br`, freemium wrapper) | [brazilian-company-data.ts](../../apps/api/src/capabilities/brazilian-company-data.ts) |
| `spanish-company-data` | €0.05 | Active | OpenMercantil.es (`openmercantil.es/api/v1`, freemium BORME aggregator) | [spanish-company-data.ts](../../apps/api/src/capabilities/spanish-company-data.ts) |
| `stock-quote` | €0.05 | Active | Yahoo Finance (`query1.finance.yahoo.com`, undocumented) | [stock-quote.ts](../../apps/api/src/capabilities/stock-quote.ts) |
| `ticker-lookup` | €0.05 | Active | Yahoo Finance (`query1.finance.yahoo.com`, undocumented) | [ticker-lookup.ts](../../apps/api/src/capabilities/ticker-lookup.ts) |
| `cert-transparency-search` | €0.05 | Active | SSLMate Cert Spotter (`api.certspotter.com`) + `crt.sh` fallback | [cert-transparency-search.ts](../../apps/api/src/capabilities/cert-transparency-search.ts) |
| `barcode-lookup` | €0.05 | Active | Open Food Facts + UPCitemdb (`api.upcitemdb.com/prod/trial/lookup`) | [barcode-lookup.ts](../../apps/api/src/capabilities/barcode-lookup.ts) |
| `charity-lookup-uk` | €0.05 | Active | findthatcharity.uk (nonprofit third-party aggregator) | [charity-lookup-uk.ts](../../apps/api/src/capabilities/charity-lookup-uk.ts) |
| `ens-resolve` | €0.02 | Active | Alchemy (`eth-mainnet.g.alchemy.com`, free/PAYG) | [ens-resolve.ts](../../apps/api/src/capabilities/ens-resolve.ts) |
| `ens-reverse-lookup` | €0.02 | Active | Alchemy (`eth-mainnet.g.alchemy.com`, free/PAYG) | [ens-reverse-lookup.ts](../../apps/api/src/capabilities/ens-reverse-lookup.ts) |
| `gas-price-check` | €0.02 | Active | Alchemy multi-chain JSON-RPC | [gas-price-check.ts](../../apps/api/src/capabilities/gas-price-check.ts) |
| `wallet-age-check` | €0.02 | Active | Alchemy multi-chain JSON-RPC + transfers | [wallet-age-check.ts](../../apps/api/src/capabilities/wallet-age-check.ts) |
| `wallet-balance-lookup` | €0.02 | Active | Alchemy multi-chain JSON-RPC | [wallet-balance-lookup.ts](../../apps/api/src/capabilities/wallet-balance-lookup.ts) |
| `wallet-transactions-lookup` | €0.02 | Active | Alchemy multi-chain transfer index | [wallet-transactions-lookup.ts](../../apps/api/src/capabilities/wallet-transactions-lookup.ts) |
| `protocol-tvl-lookup` | €0.02 | Active | DefiLlama (`api.llama.fi`, freemium) | [protocol-tvl-lookup.ts](../../apps/api/src/capabilities/protocol-tvl-lookup.ts) |
| `protocol-fees-lookup` | €0.02 | Active | DefiLlama (`api.llama.fi`, freemium) | [protocol-fees-lookup.ts](../../apps/api/src/capabilities/protocol-fees-lookup.ts) |
| `stablecoin-flow-check` | €0.02 | Active | DefiLlama (`stablecoins.llama.fi`, freemium) | [stablecoin-flow-check.ts](../../apps/api/src/capabilities/stablecoin-flow-check.ts) |

*(Note: Four additional free third-party APIs already have verified, commercial-permitted terms recorded in `apps/api/src/lib/vendor-terms.data.json` and need no replacement: **Have I Been Pwned** `/breaches` for `breach-exposure-check` [CC BY 4.0], **Alternative.me** for `fear-greed-index` [commercial permitted with attribution], **Frankfurter** v2 blended rates for `exchange-rate`/`currency-convert`/`forex-history`, and **Algolia HN** for `hacker-news-search`.)*

### 3.3 Tier C — Deactivated Capabilities Blocked on Commercial / Non-Commercial Vendor Terms (10 capabilities, 6 vendors)

| Capability Slug | Price | Runtime Status | Current Vendor / Host | Code File |
|---|---:|---|---|---|
| `ip-geolocation` | €0.02 | Deactivated (2026-09-06) | ip-api.com (free tier non-commercial) | [ip-geolocation.ts](../../apps/api/src/capabilities/ip-geolocation.ts) |
| `ip-risk-score` | €0.03 | Deactivated (2026-09-10) | ip-api.com (free tier non-commercial) | [ip-risk-score.ts](../../apps/api/src/capabilities/ip-risk-score.ts) |
| `crypto-price` | €0.05 | Deactivated (2026-09-06) | CoinGecko Demo (free tier non-commercial) | [crypto-price.ts](../../apps/api/src/capabilities/crypto-price.ts) |
| `flight-status` | €0.05 | Deactivated (2026-09-10) | AviationStack (free tier non-commercial) | [flight-status.ts](../../apps/api/src/capabilities/flight-status.ts) |
| `host-exposure-lookup` | €0.05 | Deactivated (2026-09-06) | Shodan InternetDB (non-commercial) | [host-exposure-lookup.ts](../../apps/api/src/capabilities/host-exposure-lookup.ts) |
| `approval-security-check` | €0.02 | Deactivated (2026-09-10) | GoPlus Security (commercial requires written permission) | [approval-security-check.ts](../../apps/api/src/capabilities/approval-security-check.ts) |
| `phishing-site-check` | €0.02 | Deactivated (2026-09-10) | GoPlus Security | [phishing-site-check.ts](../../apps/api/src/capabilities/phishing-site-check.ts) |
| `token-security-check` | €0.02 | Deactivated (2026-09-10) | GoPlus Security | [token-security-check.ts](../../apps/api/src/capabilities/token-security-check.ts) |
| `wallet-risk-score` | €0.02 | Deactivated (2026-09-10) | GoPlus Security | [wallet-risk-score.ts](../../apps/api/src/capabilities/wallet-risk-score.ts) |
| `gdpr-fine-lookup` | €0.20 | Deactivated (2026-11-11) | CMS Enforcement Tracker (CC BY-NC-SA 4.0 + §87c UrhG) | [gdpr-fine-lookup.ts](../../apps/api/src/capabilities/gdpr-fine-lookup.ts) |

---

## 4. Detailed Source-by-Source Research

### 4.1 `us-sec-filings-extended` (Current: sec-api.io) — Rank 1

- **Current setup:** Calls `https://api.sec-api.io` (`SEC_API_IO_TOKEN`, currently unset in production). Despite the manifest/comment mentioning "full-text search across filing bodies", [us-sec-filings-extended.ts](../../apps/api/src/capabilities/us-sec-filings-extended.ts) only filters by `cik`, `company_name`, `form_type`, `since_date`, and `limit` — metadata fields already present in SEC EDGAR directly.
- **Current vendor price & terms:** Free trial is 100 lifetime calls (non-commercial); Personal ~$49–$55/mo; Business Internal Use ~$199–$239/mo. On [sec-api.io/pricing](https://sec-api.io/pricing) (read 2026-12-21), external API resale and paywalled products are restricted to custom **Enterprise & Institutions** agreements: *"For custom agreements, redistribution, multiple API keys, unlimited volume ... Providers reselling data through APIs or file delivery; Products showing the data behind a paywall or a per-seat licence."*
- **Official replacement: SEC EDGAR APIs (`data.sec.gov` + `efts.sec.gov/LATEST/search-index`)**
  - **Cost:** **$0** (free US federal government API). Cited: [sec.gov/search-filings/edgar-application-programming-interfaces](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) (read 2026-12-21).
  - **Sign-up needs:** **None.** Requires only a declared `User-Agent` header (`SampleCompany AdminContact@domain.com`), which Strale already sends in `sec-edgar-filings.ts`.
  - **Rate limits:** **10 requests/second** per IP/entity under SEC Fair Access rules. Cited: [sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data](https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data) (read 2026-12-21).
  - **Data coverage:** 100% of SEC EDGAR submissions (10-K, 10-Q, 8-K, S-1, Form 4, 13F, etc.), nightly `submissions.zip` bulk archive, and full-text search via `efts.sec.gov/LATEST/search-index`.
  - **Terms on automated per-request use & reselling:** **Permitted.** US federal government works are public domain (17 U.S.C. § 105) and commercial redistribution is standard, provided Strale obeys the 10 req/s Fair Access limit and User-Agent declaration. Already recorded as `permitted` in `config/vendors.yaml` (`sec-edgar`).
- **Verdict (High confidence):** **Migrate immediately.** Eliminates both a $49–$239+/mo (or Enterprise) vendor fee and a resale-terms blocker while restoring an official primary source.

---

### 4.2 `ip-geolocation` & `ip-risk-score` (Current: ip-api.com, Deactivated) — Rank 2

- **Current setup:** Both capabilities are deactivated (`auto-register.ts`) because `ip-api.com`'s free endpoint prohibits commercial use. `ip-api.com` Pro is a paid monthly subscription.
- **Official / open-licensed replacements: DB-IP Lite + IPinfo Lite (dual local `.mmdb` / API)**
  - **Option A — DB-IP Lite (`db-ip.com/db/lite.php`):**
    - **Cost:** **$0.** Monthly downloadable CSV and MMDB files (Country Lite, City Lite, ASN Lite). Verified December 2026 release live at [db-ip.com/db/lite.php](https://db-ip.com/db/lite.php) (read 2026-12-21).
    - **Sign-up needs:** **None** for direct monthly download.
    - **Rate limits:** **Unlimited** (local `.mmdb` lookup in Node.js — zero outbound HTTP calls per request, sub-millisecond latency).
    - **Data coverage:** Country, region/state, city, latitude/longitude, ASN, and ISP/organization across IPv4 and IPv6. Reduced accuracy vs paid DB-IP Commercial; does not include proprietary proxy/VPN flags (though Strale's `ip-risk-score` already combines ASN/datacenter classification locally).
    - **Terms on automated per-request use & reselling:** **Permitted.** Licensed under **CC BY 4.0** (no ShareAlike clause). Verbatim from [db-ip.com/db/lite.php](https://db-ip.com/db/lite.php) (read 2026-12-21): *"The free DB-IP Lite database by DB-IP is licensed under a Creative Commons Attribution 4.0 International License. You are free to use this database in your application, provided you give attribution to DB-IP.com for the data."* Emit `IP Geolocation by DB-IP (https://db-ip.com)` in output provenance.
  - **Option B — IPinfo Lite (`ipinfo.io/lite`):**
    - **Cost:** **$0** forever, no credit card. Verified at [ipinfo.io/lite](https://ipinfo.io/lite) (read 2026-12-21).
    - **Sign-up needs:** Free account/token for API or daily database download.
    - **Rate limits:** **Unlimited API requests** and daily-updated CSV/MMDB/JSON/Parquet downloads. Cited: [ipinfo.io/lite](https://ipinfo.io/lite) (read 2026-12-21).
    - **Data coverage:** Country, continent, `asn`, `as_name`, `as_domain` (7 attributes). **No city, coordinates, or VPN/proxy flags** on Lite (those start at paid plans on [ipinfo.io/pricing](https://ipinfo.io/pricing), read 2026-12-21).
    - **Terms on automated per-request use & reselling:** **Permitted** under **CC BY-SA 4.0** with attribution (`IP address data powered by IPinfo`). Commercial embedding/use is explicitly allowed; note ShareAlike applies if redistributing adapted database copies.
- **Excluded alternative:** **MaxMind GeoLite2** — **EXCLUDED for commercial resale.** Although associated with CC BY-SA 4.0, [maxmind.com/en/geolite/eula](https://www.maxmind.com/en/geolite/eula) (read 2026-12-21) restricts free GeoLite2 from commercial redistribution/embedding; MaxMind's commercial redistribution licenses cost ~$5,000–$10,000/yr.
- **Verdict (High confidence):** **Rebuild both tools on DB-IP Lite (City + ASN MMDB, CC BY 4.0)** — optionally cross-checked with IPinfo Lite ASN for `ip-risk-score` — at **$0/mo**. Keep hosting/proxy risk clearly scoped to ASN/datacenter heuristics rather than claiming commercial VPN intelligence.

---

### 4.3 Openapi.com EU Company Registries (9 Capabilities, Gated Off) — Rank 3 (BG/CY/RO) & Rank 16 (NL/IT/PT/HU/LU/MT)

All 9 capabilities route through [openapi-resolver.ts](../../apps/api/src/capabilities/lib/openapi-resolver.ts) and are currently **blocked in production (`OPENAPI_ENABLED=false`)** pending Openapi.com resale addendum countersignature (case 151296). Prior Openapi.com pricing recorded in repo research ([it-registry-build-path-verify.md](2026-05-07-it-registry-build-path-verify.md), [pt-registry-build-path-verify.md](2026-05-07-pt-registry-build-path-verify.md)) is ~€0.03–€0.10+/call depending on product (`IT-Advanced`, `PT-Advanced`, `WW-Top`).

#### 4.3.1 Immediate Official Open-Data Replacements: Bulgaria, Cyprus, Romania (Rank 3)

| Country & Tool | Official Source | Cost & Sign-Up | Rate Limit / Format | Data Coverage | Reuse / Resale Terms (Verified 2026-12-21) |
|---|---|---|---|---|---|
| **Bulgaria** (`bulgarian-company-data`) | **BRRA Open Data** on `data.egov.bg` | **$0**, no sign-up | Bulk XML downloads (no per-query API limit) | ~1M+ companies: UIC, legal name, legal form, address, status, managers/shareholders | **CC0 (Public Domain)** — unrestricted commercial reuse and resale. *(Note: `data.egov.bg` returned HTTP 403 to our automated probe on 2026-12-21; verify egress accessibility from Railway before build, as noted in [2026-05-07-gap-recovery-synthesis.md](2026-05-07-gap-recovery-synthesis.md).)* |
| **Cyprus** (`cypriot-company-data`) | **DRCOR Open Data** on [data.gov.cy](https://data.gov.cy/) | **$0**, no sign-up | CKAN CSV bulk downloads (already partially ingested by Strale for `cy_directors`!) | ~250–300k entities: reg no., name, status, registration date, registered office, officials/directors | **CC BY** (confirm exact dataset license string per resource at ingest) — commercial reuse permitted with attribution. Unifies Tier-1 identity with Strale's existing `cy_directors` ingest! |
| **Romania** (`romanian-company-data`) | **ONRC Open Data** on [data.gov.ro](https://data.gov.ro/) | **$0**, no sign-up | Monthly CKAN CSV dumps (`OD_FIRME.CSV` ~655MB, `OD_STARE_FIRMA.CSV`, `OD_CAEN_AUTORIZAT.CSV`) | Full Trade Register: CUI, EUID, reg no., name, legal form, address, status, CAEN codes. No directors/UBO in bulk CSV. | **CC BY 4.0** (and legacy OGL-ROU-1.0) — commercial reuse and resale permitted with attribution. Verified live portal 200 OK on 2026-12-21; detailed build spec in [2026-05-06-ro-registry-build-path.md](2026-05-06-ro-registry-build-path.md). |

- **Excluded sources for BG/CY/RO:** ONRC RECOM portal (paid RON 20–100/extract + Romanian e-signature + HTML/PDF); `onrc.ro` / `efiling.drcor.mcit.gov.cy` web scraping.
- **Verdict (High confidence):** **Build bulk-ingest pipelines for BG, CY, RO.** Eliminates Openapi.com dependency and unblocks 3 EU countries at $0 marginal cost.

#### 4.3.2 No Cheaper Compliant Official API Today: NL, IT, PT, HU, LU, MT (Rank 16)

| Country & Tool | Official Source Status (Verified 2026-12-21) | Cost & Sign-Up | Rate Limit | Resale / Redistribution Terms | Verdict |
|---|---|---|---|---|---|
| **Netherlands** (`dutch-company-data`) | **KVK Developer Portal** ([developers.kvk.nl/pricing](https://developers.kvk.nl/pricing), read 2026-12-21) | **€6.40/mo** + **€0.02/query** (`Basisprofiel`, `Vestigingsprofiel`, `Naamgeving`; `Zoeken` €0), VAT-exempt. Registration required. | 100 req/s; 300,000 req/mo standard cap | **Prohibits raw forwarding/resale** under KVK *Gebruiksvoorwaarden* & *Databankenwet* without a commercial data-vending / partner contract. Per `auto-register.ts` (`DEC-20260512-A`), KVK confirmed partner status is closed to foreign EU entities. Also omits directors/UBO. | **Blocked on resale terms.** Keep Openapi.com (pending case 151296) or evaluate licensed EU aggregator with resale rights. |
| **Italy** (`italian-company-data`) | **InfoCamere / Registro Imprese** (`accessoallebanchedati.registroimprese.it`) | Quote-gated enterprise contract; public web certificates €5–€20/doc. Aggregate HVD stats on `dati.gov.it` do not provide per-company lookup. | Contract-defined | Contract-defined; Italian registry resale may be TULPS-constrained (open under case 151296). | **Keep Openapi.com** (IT-Advanced ~€0.03–€0.10/call) once resale addendum clears; no cheaper official per-company API. |
| **Portugal** (`portuguese-company-data`) | **IRN / Registo Comercial** (`dados.gov.pt`, Certidão Permanente €20–€25/company) | No free per-company JSON API. `publicacoes.mj.pt` is an ASP.NET HTML portal (excluded — scraping). Certidão Permanente is €20–€25 per entity (1–3 yr manual certificate). | N/A | N/A for API | **Keep Openapi.com** (PT-Advanced ~€0.055/call) once resale addendum clears. |
| **Hungary** (`hungarian-company-data`) | **MoJ OCCR / e-cegjegyzek.hu** | No free govt API or open-data dump. Commercial HU wrappers (`companyapi.hu` ~€42–100/mo, OPTEN enterprise) require fixed monthly subscriptions. | N/A | Commercial contract required | **Keep Openapi.com** once resale clears; no free official source. |
| **Luxembourg** (`luxembourgish-company-data`) | **LBR (Registre de Commerce et des Sociétés)** | Enterprise paid API only (pricing unpublished); no CC0/CC-BY bulk dump. | Unpublished | Contract-defined | **Keep Openapi.com** once resale clears; no free official source. |
| **Malta** (`maltese-company-data`) | **Malta Business Registry (MBR)** paid APIs launched March 2026 ([2026-05-06-mt-registry-build-path.md](2026-05-06-mt-registry-build-path.md)) | Paid, agreement-gated via `ictsupport.mbr@mbr.mt`; pricing unpublished; targeted at AML "Subject Persons". No `data.gov.mt` bulk dump. | Unpublished | Unpublished (agreement-gated) | **Keep Openapi.com** unless MBR confirms non-Subject-Person PAYG eligibility and resale rights. |

---

### 4.4 `stock-quote` & `ticker-lookup` (Current: Yahoo Finance Undocumented) — Rank 4

- **Current setup:** Both capabilities are **ACTIVE** and billed at €0.05/call against undocumented endpoints `query1.finance.yahoo.com/v8/finance/chart` and `/v1/finance/search`.
- **Compliance issue (High confidence):** Yahoo does not offer an official public market-data API; automated commercial use and redistribution of Yahoo Finance endpoints violate Yahoo's Terms of Service.
- **Official replacement for US `ticker-lookup`: SEC EDGAR `company_tickers_exchange.json`**
  - **Cost:** **$0.** Live 200 OK verified at [sec.gov/files/company_tickers_exchange.json](https://www.sec.gov/files/company_tickers_exchange.json) (read 2026-12-21).
  - **Sign-up needs:** **None** (User-Agent header only, same as `sec-edgar-filings`).
  - **Rate limits:** 10 req/s (single ~1 MB file, cacheable in memory/DB and refreshed daily).
  - **Data coverage:** All SEC-reporting US issuers with `cik`, `name`, `ticker`, and `exchange` (NYSE, Nasdaq, etc.). Does **not** cover non-US-listed stocks (e.g., `VOLV-B.ST`) or ETFs outside SEC issuer tables.
  - **Terms on automated per-request use & reselling:** **Permitted** (US federal public domain).
- **Alternatives evaluated for `stock-quote` (All verified 2026-12-21):**
  - **Tiingo** ([tiingo.com/about/pricing](https://www.tiingo.com/about/pricing)): Free Starter (personal); Power $30/mo (personal); Business/Org $50/mo (**internal commercial use only**). **External redistribution requires custom enterprise quote + exchange licenses.**
  - **Twelve Data** ([twelvedata.com/pricing](https://twelvedata.com/pricing)): Individual plans ($0–$329/mo) are personal/internal only. Commercial display starts at **Venture (~$499/mo)**; external redistribution requires Business/Enterprise agreement + exchange approvals.
  - **Alpha Vantage** ([alphavantage.co/premium](https://www.alphavantage.co/premium/)): Free (25/day) and Premium ($49.99–$249.99/mo) are restricted to **personal/non-commercial use**; commercial redistribution requires custom enterprise contract.
  - **Finnhub** ([finnhub.io/pricing](https://finnhub.io/pricing)): Free and retail plans ($50–$129+/mo) are **personal use only**; commercial display/redistribution requires custom Startup/Enterprise agreement.
  - **Polygon.io / Massive:** Starter–Advanced ($29–$199/mo) are individual/non-pro only; commercial/business stock redistribution starts ~$999–$2,499/mo + exchange fees.
- **Verdict (High confidence):** **Migrate `ticker-lookup` (US scope) immediately to SEC EDGAR `company_tickers_exchange.json` ($0).** For **`stock-quote`**, there is **no free or sub-$499/mo legal source for reselling real-time/EOD stock quotes per call** due to exchange redistribution licensing (NYSE/Nasdaq/Cboe). Flag `stock-quote` for founder decision: deactivate (consistent with the 2026-09-06/10 vendor-terms audits) or fund an exchange-licensed Business API.

---

### 4.5 `belgian-company-data` (Current: CBEAPI.be) — Rank 5

- **Current setup:** Calls `https://cbeapi.be/api/v1/company/...` (`CBEAPI_KEY`). Per [cbeapi.be/en/pricing](https://cbeapi.be/en/pricing) (read 2026-12-21), CBEAPI offers a Free plan (2,500 req/day, non-daily/limited) and a **Daily Plan at €9/month (€90/year, excl. VAT, 2,500 req/day)**. Resale terms are **unverified** (`belgian-company-data.ts` explicitly notes resale terms are not recorded).
- **Official replacement: FPS Economy CBE/KBO Open Data (daily SFTP CSV)**
  - **Cost:** **$0** for both non-commercial and commercial reuse of active entities and establishment units. *(Critical clarification verified 2026-12-21: FPS Economy's **€30,000/yr** commercial fee applies only to the separate "Complete File for Reuse" that includes historical/discontinued entities; the daily **CBE Open Data** active-entity feed is free.)* Cited: [economie.fgov.be/.../cbe-open-data](https://economie.fgov.be/en/themes/enterprises/crossroads-bank-enterprises/services-everyone/public-data-available-reuse/cbe-open-data) (read 2026-12-21).
  - **Sign-up needs:** Free registration on FPS Economy portal + email request to `kbo-bce-webservice@economie.fgov.be` for automated SFTP credentials (draft already in [2026-04-29-be-kbo-open-data-ingest-spec.md](2026-04-29-be-kbo-open-data-ingest-spec.md)).
  - **Rate limits:** **Unlimited local lookups** once daily full/delta ZIPs (7 CSVs, 31-day SFTP retention) are ingested into Postgres.
  - **Data coverage:** All active Belgian enterprises and establishments — enterprise number, multi-language denominations, legal form, status, start date, addresses, NACE codes, establishment counts. Does not include discontinued historical entities or directors/officers (same as CBEAPI).
  - **Terms on automated per-request use & reselling:** **Commercial reuse permitted** under FPS Economy CBE Open Data terms of use, **provided natural-person data (sole proprietors, personal contact info) is never reused for direct marketing**. Confirm exact signed ToU PDF upon registration.
- **Verdict (High confidence):** **Migrate to FPS Economy CBE Open Data SFTP.** Saves €9/mo+ permanently, gives direct primary-source provenance, and resolves CBEAPI's unverified resale status.

---

### 4.6 `charity-lookup-uk` (Current: findthatcharity.uk) — Rank 6

- **Current setup:** Calls `https://findthatcharity.uk/orgid/GB-CHC-{num}.json` (nonprofit aggregator maintained by David Kane). Name search frequently fails and falls back to an error telling callers to visit the Charity Commission website manually.
- **Official replacement: Charity Commission for England and Wales API (`api-portal.charitycommission.gov.uk`)**
  - **Cost:** **$0.** Cited: [api-portal.charitycommission.gov.uk](https://api-portal.charitycommission.gov.uk/) (read 2026-12-21).
  - **Sign-up needs:** Free developer portal account + subscription to the "Register of Charities" API product to obtain a subscription key.
  - **Rate limits:** Per-key throttling enforced by Azure API Management (exact numeric quota is shown inside the developer portal after sign-in — not published on the public landing page). Bulk JSON/CSV register extracts are also published daily for zero-quota local serving.
  - **Data coverage:** Authoritative register for England & Wales charities — supports search by name, charity number, status, registration/removal dates, trustees, income/expenditure, governing documents, and subsidiaries. *(Note: Scottish charities remain under OSCR, and NI under CCNI.)*
  - **Terms on automated per-request use & reselling:** **Permitted.** UK public-sector data published under **Open Government Licence (OGL) v3.0** ([nationalarchives.gov.uk/doc/open-government-licence/version/3/](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/), read 2026-12-21), which expressly permits commercial exploitation and redistribution with attribution (*"Contains public sector information licensed under the Open Government Licence v3.0"*). Keys must remain server-side.
- **Verdict (High confidence):** **Migrate to official Charity Commission API** (requires founder free developer signup). Zero cost, official primary source, restores working name search.

---

### 4.7 `brazilian-company-data` (Current: ReceitaWS) — Rank 7

- **Current setup:** Calls `https://receitaws.com.br/v1/cnpj/{cnpj}` (keyless free tier). Free tier is capped at **3 requests/minute** and returns **cached records only** (errors on cache miss); commercial plans start at **R$ 149/month (~€24/mo)**. Cited: [receitaws.com.br](https://receitaws.com.br/) (read 2026-12-21). ReceitaWS resale terms are unverified and standard terms restrict raw API payload reselling.
- **Official replacement: Receita Federal CNPJ Open Data (`dados.gov.br`)**
  - **Cost:** **$0.** Full monthly CSV dumps of the entire CNPJ register published by Receita Federal do Brasil on [dados.gov.br](https://dados.gov.br/) (read 2026-12-21).
  - **Sign-up needs:** **None.**
  - **Rate limits:** **Unlimited local lookups** after monthly ETL ingestion (~50M+ entities across multi-GB CSVs; can leverage open-source MIT-licensed parsers such as Minha Receita rather than calling shared community endpoints).
  - **Data coverage:** Complete CNPJ database (active, suspended, cancelled): legal name, trade name, legal nature, status, opening date, address, share capital, CNAE primary/secondary activity codes, and QSA partners/administrators. Latency: ~30–45 days behind live registrations.
  - **Terms on automated per-request use & reselling:** **Permitted** under Brazil's Freedom of Information / Open Data legal framework (*Lei nº 12.527/2011* & Decreto 8.777/2016) with source attribution; respect LGPD for natural-person partner data.
- **Alternative official real-time API (paid):** **Serpro Consulta CNPJ** (official government IT provider) offers real-time live lookups at ~R$ 0.65–1.17/call (~€0.10–€0.19/call at low volume), requiring formal contract via Loja Serpro — too expensive for Strale's €0.05 price point.
- **Excluded / not recommended for production resale:** **BrasilAPI** ([brasilapi.com.br](https://brasilapi.com.br/), MIT-licensed code) is a volunteer-hosted community proxy over the same monthly dumps with explicit fair-use limits against heavy commercial traffic; self-ingesting `dados.gov.br` directly avoids both third-party downtime and fair-use risk.
- **Verdict (High confidence):** **Migrate to monthly bulk ingest of Receita Federal CNPJ Open Data** when BR volume justifies the Postgres storage footprint (~15–25 GB indexed), or gate `brazilian-company-data` until ReceitaWS resale terms are clarified.

---

### 4.8 `danish-company-data` (Current: cvrapi.dk) — Rank 8

- **Current setup:** Calls `https://cvrapi.dk/api` (third-party wrapper over Danish CVR). Free keyless usage is strictly IP-throttled (~50 lookups/day per IP, causing frequent `QUOTA_EXCEEDED` failures), returns only one best-guess record on name search, and lacks recorded resale terms ([cvrapi.dk](https://cvrapi.dk/), read 2026-12-21).
- **Official replacement: Erhvervsstyrelsen CVR via Datafordeleren (`datafordeler.dk`) / Virk System-to-System API**
  - **Cost:** **$0.** Under Denmark's Basic Data Programme (*Grunddataprogrammet*), CVR data is **free public data (*frie data*)** with no per-query or subscription fees. Cited: [datafordeler.dk](https://datafordeler.dk/) (read 2026-12-21).
  - **Sign-up needs:** System-to-system account registration on Datafordeleren / Virk to obtain API credentials / OCES certificate. **Key friction:** Self-service administration portals require Danish **MitID Erhverv**; a Swedish AB without a Danish branch must contact Erhvervsstyrelsen (`cvrselvbetjening@erst.dk`) to confirm foreign EU entity onboarding.
  - **Rate limits:** High production system-to-system throughput (GraphQL/REST/Elasticsearch; specific limits assigned per registered system profile — not publicly fixed as a single number).
  - **Data coverage:** Full authoritative Danish Central Business Register (CVR): legal name, CVR number, legal form, status, start/end dates, address, industry codes, employee ranges, ownership/management roles, and ranked multi-result name search.
  - **Terms on automated per-request use & reselling:** **Commercial reuse and integration permitted** under Danish open basic-data rules, **strictly subject to respecting marketing protection flags (*reklamebeskyttelse*) and GDPR** on personal/sole-proprietor records, plus attributing Erhvervsstyrelsen / Datafordeleren.
- **Verdict (Moderate confidence — foreign EU onboarding unverified):** **Have Petter email `cvrselvbetjening@erst.dk` to request foreign EU system-to-system CVR access.** If granted, it removes cvrapi.dk's 50/day cap and name-matching errors at $0.

---

### 4.9 `sanctions-check`, `pep-check`, `adverse-media-check` (Current: Dilisense + Serper Fallback) — Rank 9 / Rank 12 / Rank 16

- **Current setup:** All three call `https://api.dilisense.com/v1` (`DILISENSE_API_KEY`); `adverse-media-check` falls back to `google.serper.dev`.
  - **Dilisense pricing (verified via search summaries on 2026-12-21; `/en/pricing` returned 404):** 100 free calls/mo; Starter PAYG ~€0.10/call; Professional ~€300/mo for 10,000 calls (€0.03/call overage); on-premise DB from ~€1,000/mo.
  - **Dilisense terms (read verbatim at [dilisense.com/en/terms](https://dilisense.com/en/terms) on 2026-12-21):** *"You agree not to reproduce, reverse-engineer, duplicate, copy, sell, resell or in any way commercially exploit any portion of our Service except expressly agreed."* Confirms [DEC-20260429-A.md](../decisions/records/DEC-20260429-A.md): formal written reseller/OEM agreement is required for permanent production resale.

#### A. Official Sources for `sanctions-check` (Rank 9)
No single government aggregates all 120 lists Dilisense queries, **but the 4–5 primary statutory regimes covering >90% of EU/US/UK compliance demand publish official, free, machine-readable XML/CSV feeds**:

| Regime | Official Feed & Format | Cost & Sign-Up | Reuse / Resale Terms (Verified 2026-12-21) |
|---|---|---|---|
| **US OFAC (SDN + Consolidated)** | US Treasury Sanctions List Service (`SDN_ADVANCED.XML`, `CONS_ADVANCED.XML`, CSV) | **$0**, no sign-up | **Public domain** (US federal government data); unrestricted commercial use and resale. *(Note: `ofac.treasury.gov` timed out on our automated check 2026-12-21; confirmed via Treasury documentation summaries.)* |
| **EU Financial Sanctions Files (FSF)** | DG FISMA RSS + XML/CSV feed (public token, no registration) | **$0**, no sign-up | **Commercial reuse permitted with attribution** under Commission Decision 2011/833/EU ([eur-lex.europa.eu/.../CELEX:32011D0833](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32011D0833), checked 2026-12-21). |
| **UK Sanctions List (FCDO)** | Unified UK Sanctions List XML/CSV/ODS on GOV.UK (replaces retired OFSI list) | **$0**, no sign-up | **Commercial reuse & resale permitted with attribution** under **OGL v3.0** ([gov.uk/government/publications/the-uk-sanctions-list](https://www.gov.uk/government/publications/the-uk-sanctions-list), [OGL v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/), read 2026-12-21). |
| **Swiss SECO (SESAM)** | SECO SESAM full XML download + XSD | **$0**, no sign-up | Free public government download ([seco.admin.ch/en/searching-for-subjects-sanctions](https://www.seco.admin.ch/en/searching-for-subjects-sanctions), read 2026-12-21); verify commercial redistribution notice before shipping. |
| **UN Security Council Consolidated List** | `scsanctions.un.org/resources/xml/en/consolidated.xml` | **$0**, no sign-up | **Caution:** UN Website Terms restrict unauthorized commercial redistribution; confirm UN clearance (or note UN designations are largely mirrored in EU FSF, UK, OFAC, SECO). |

- **Trade-off for `sanctions-check`:** Self-hosting these official XML feeds cuts marginal cost to **$0** and gives full dataset replayability, **but** shrinks coverage from 120 lists to 4–5 regimes and triggers the full [DEC-20260428-B](../../AGENTS.md) regulatory-grade engineering bar (name transliteration, fuzzy matching, versioned snapshots, zero false-negative regression testing).

#### B. Cheaper Licensed Vendors for `sanctions-check` & `pep-check` (Rank 16)
No official free global API covers PEPs across 230+ jurisdictions. Evaluated licensed alternatives (verified 2026-12-21):
- **OpenSanctions Hosted API** ([opensanctions.org/api](https://www.opensanctions.org/api/), read 2026-12-21): Prepaid credit bundles valid 1 year — **€50 for 500 queries (€0.10/query)**, €400 for 5,000 (€0.08), €2,000 for 30,000 (€0.067), €5,000 for 100,000 (€0.05), €15,000 for 500,000 (€0.03), excl. VAT. Marked *"In-house or embedded"*; however, bulk/wholesale redistribution and self-hosting `yente` commercially require a separate **Reseller/OEM License** ([opensanctions.org/licensing](https://www.opensanctions.org/licensing/), read 2026-12-21). **Not cheaper than Dilisense** at low-to-medium volume, though transparent on embedded licensing.
- **sanctions.io:** Annual contracts starting ~$999/yr (basic) to $3,660+/yr (~10k screens) — fixed annual commitment, worse than PAYG at low volume.
- **Castellum.AI:** Quote-gated enterprise pricing; standard terms forbid sublicensing/redistribution without written consent.

#### C. `adverse-media-check` Fallback: GDELT Project DOC 2.0 (Rank 12)
- **GDELT Project DOC 2.0 API** ([gdeltproject.org/about.html](https://gdeltproject.org/about.html), read 2026-12-21):
  - **Cost & Sign-up:** **$0**, no API key or sign-up.
  - **Rate limits:** Informal shared-cluster pacing (**~1 request per 5 seconds** recommended; HTTP 429 on bursts).
  - **Coverage:** Global news index across 100+ languages (headlines, URLs, domains, tone scores; no full article text). Already used by Strale's `company-news` capability.
  - **Terms on automated per-request use & reselling:** **Unrestricted commercial use permitted without fee**, requiring citation/link to `https://www.gdeltproject.org/`. (Underlying news articles remain publisher copyright.)
  - **Verdict:** Viable **$0 replacement for the Serper fallback leg** in `adverse-media-check`, but **not** a substitute for Dilisense's structured FATF-categorized adverse media primary leg due to entity-resolution noise and lack of SLA.

---

### 4.10 `spanish-company-data` (Current: OpenMercantil.es) — Rank 10

- **Current setup:** Calls `https://openmercantil.es/api/v1` keyless on the free tier (**200 requests/day per IP**). Paid plans on [openmercantil.es](https://openmercantil.es/) (verified 2026-12-21) start at ~€19/mo (annual) / €39/mo (monthly) for 2,500 req/day, €49–€97/mo Profesional (5,000 req/day), €297/mo MAX. Notably, OpenMercantil also publishes **bulk CSV/Parquet datasets under CC BY 4.0** (attribution to OpenMercantil.es + BOE/BORME).
- **Official source: Agencia Estatal BOE — BORME Open Data API**
  - **Cost & Sign-up:** **$0**, no API key or registration. Endpoint: `https://www.boe.es/datosabiertos/api/borme/sumario/{YYYYMMDD}`. Verified 200 OK at [boe.es/datosabiertos/api/api.php](https://www.boe.es/datosabiertos/api/api.php) (read 2026-12-21).
  - **Rate limits:** No published numeric cap; daily batch ingest (one summary + XML/PDF acts per business day) imposes minimal load.
  - **Data coverage:** Official daily BORME gazette acts (incorporations, officer appointments/resignations, capital changes, dissolutions) from 2009 onward. Same post-2009 limitation as OpenMercantil; requires building an event-replay state builder to reconstruct current company records. (Complemented by `opendata.registradores.org` statistical microdata, though not per-company snapshots.)
  - **Terms on automated per-request use & reselling:** **Permitted** under Spanish Public Sector Information Reuse Law (*Ley 37/2007*), allowing commercial reuse with source attribution.
- **Verdict (High confidence):** **Low urgency.** Keep OpenMercantil while traffic stays below 200 req/day (and verify its in-band API reuse license); if traffic outgrows 200/day, ingest OpenMercantil's **CC BY 4.0 bulk Parquet/CSV** locally ($0) or build a daily BOE BORME XML ingest pipeline.

---

### 4.11 `barcode-lookup` Fallback (Current: Open Food Facts + UPCitemdb Trial) — Rank 11

- **Current setup:** Primary source is **Open Food Facts** (`world.openfoodfacts.org/api/v2`, free, ODbL — commercial use permitted with attribution + ShareAlike on adapted DB, [world.openfoodfacts.org/terms-of-use](https://world.openfoodfacts.org/terms-of-use), read 2026-12-21). On miss, it falls back to **UPCitemdb's trial endpoint** (`https://api.upcitemdb.com/prod/trial/lookup`).
- **UPCitemdb limits & pricing (verified 2026-12-21 at [upcitemdb.com/wp/docs/main/development/getting-started/](https://www.upcitemdb.com/wp/docs/main/development/getting-started/)):** Free trial is capped at **100 requests/day**, 6 req/min burst, 1 req/10s sustained, and intended for evaluation; production DEV plan costs **$99/month** (20k lookups/day) and PRO is **$699/month**; affiliate-sourced marketplace fields carry separate network restrictions.
- **Open-data replacement for fallback: Open Products Facts + Open Beauty Facts**
  - **Cost & Sign-up:** **$0**, no API key (honest `User-Agent` required). Live at [world.openproductsfacts.org](https://world.openproductsfacts.org/) (read 2026-12-21).
  - **Rate limits:** Same community fair-use rate limits as Open Food Facts (100 req/min documented on read endpoints; daily Parquet/JSON bulk dumps available for high volume).
  - **Data coverage:** Non-food consumer goods (Open Products Facts) and cosmetics (Open Beauty Facts). Smaller catalog than UPCitemdb for US retail electronics/general merchandise, so non-food hit rate will drop somewhat.
  - **Terms on automated per-request use & reselling:** **Commercial use permitted under ODbL** with attribution (and ShareAlike if publishing a derivative database).
- **Excluded:** **Verified by GS1** requires paid annual GS1 national-organization membership (varies by turnover; no free API).
- **Verdict (High confidence):** **Replace UPCitemdb trial fallback with Open Products Facts + Open Beauty Facts** to eliminate the $99/mo commercial upgrade cliff and trial-tier fragility, documenting reduced non-food retail coverage in the manifest.

---

### 4.12 `gdpr-fine-lookup` (Current: CMS Enforcement Tracker, Deactivated) — Rank 13

- **Current setup:** Deactivated 2026-11-11 because `enforcementtracker.com` is licensed **CC BY-NC-SA 4.0** and reserves text/data mining rights under §§44b, 87c UrhG.
- **Checked alternative — GDPRhub (NOYB): EXCLUDED.** Read verbatim at [gdprhub.eu/index.php?title=GDPRhub:Copyrights](https://gdprhub.eu/index.php?title=GDPRhub:Copyrights) (2026-12-21): *"noyb.eu shares all content on GDPRhub.eu under a creative commons license (CC BY-NC-SA 4.0). If you want to use content of this page beyond CC BY-NC-SA 4.0, please contact us at info@noyb.eu."* Non-commercial only.
- **Official government alternatives (partial geographic coverage):**
  - **CNIL (France)** on [data.gouv.fr/datasets](https://www.data.gouv.fr/datasets) (read 2026-12-21): Official open datasets of CNIL sanctions under **Licence Ouverte 2.0 (Etalab)** — **$0, no sign-up, commercial reuse & resale permitted with attribution and update date**.
  - **UK ICO (Information Commissioner's Office)** (`ico.org.uk`, "Action we've taken" — note `/global/copyright-and-reuse-of-public-sector-information/` returned HTTP 403 to our automated probe on 2026-12-21, confirmed via search summary): Published under **Open Government Licence v3.0** — **$0, commercial reuse permitted with attribution**.
  - **EDPB Decisions Register** (`edpb.europa.eu`): Covers Article 60/65/66 cross-border decisions. Note: our check of EDPB's legal-notice URL returned 404 on 2026-12-21; verify exact EDPB copyright/reuse terms and robots.txt before automated ingestion.
- **Verdict (Moderate confidence):** **No single official pan-EU API replaces CMS.** Either keep `gdpr-fine-lookup` deactivated, or rebuild a narrower, honest `gdpr-fine-lookup` scoped to official open-licensed DPA datasets (starting with CNIL + UK ICO CSVs) at **$0**.

---

### 4.13 `cert-transparency-search` (Current: SSLMate Cert Spotter + crt.sh) — Rank 14

- **Current setup:** Calls **SSLMate Cert Spotter Certificate Search API** (`api.certspotter.com/v1/issuances`, keyless) with fallback to `crt.sh`.
- **Pricing & limits (verified 2026-12-21 at [sslmate.com/ct_search_api/](https://sslmate.com/ct_search_api/)):**
  - **SSLMate Small:** **$0/mo** (100 single-hostname queries/hr, 10 full-domain queries/hr, 75/min, 5/s, 15s timeout).
  - **SSLMate Medium:** **$50/mo** (1,000 single-hostname/hr, 100 full-domain/hr); **Large:** **$500/mo**; **Firehose:** **$1,000/mo**.
  - **crt.sh (Sectigo):** **$0**, keyless public CT log index; informal ~60 req/min limit and frequent slow responses / HTTP 502 timeouts; no formal commercial SLA.
  - **Official direct RFC 6962 CT logs:** Free and public, but append-only merkle trees cannot be queried by domain without self-indexing billions of certificates (impractical at solo-founder infrastructure cost).
- **Verdict (High confidence):** **Keep current hybrid (`Cert Spotter` Small $0 + `crt.sh` fallback)** while volume stays under 100/hr. Verify SSLMate's exact commercial resale clause in Opsmate's Terms of Service before paying for Medium ($50/mo).

---

### 4.14 DefiLlama (3 Capabilities) & Alchemy (6 Capabilities) — Rank 15

- **Alchemy (`ens-resolve`, `ens-reverse-lookup`, `gas-price-check`, `wallet-age-check`, `wallet-balance-lookup`, `wallet-transactions-lookup`):**
  - **Cost & Limits (verified 2026-12-21 at [alchemy.com/pricing](https://www.alchemy.com/pricing)):** Free tier gives **30M Compute Units/month** at 300 CUPS; PAYG has **$0/mo base fee** and ~$0.50 per 1M CUs (10,000 CUPS).
  - **Terms:** Already vetted in [alchemy-client.ts](../../apps/api/src/capabilities/lib/alchemy-client.ts) and [2026-09-10-vendor-terms-audit-batch-2.md](../security/2026-09-10-vendor-terms-audit-batch-2.md) — permits integration into commercial products that add functionality (forbids only reselling raw Alchemy RPC access). Note Free Tier carries no SLA ("AS IS").
  - **Alternative:** Public free RPCs (PublicNode, Ankr) were **previously removed** because their terms forbid commercial use. Self-hosting archive nodes across 6 chains (Ethereum, Base, Arbitrum, Optimism, Polygon, BNB) would cost thousands/month.
  - **Verdict (High confidence):** **Keep Alchemy.** Already optimal on cost and compliance.
- **DefiLlama (`protocol-tvl-lookup`, `protocol-fees-lookup`, `stablecoin-flow-check`):**
  - **Cost & Limits (verified 2026-12-21 at [api-docs.defillama.com](https://api-docs.defillama.com/)):** Free public API (`api.llama.fi`, `stablecoins.llama.fi`, keyless) vs **Pro ($49/mo — web analytics only, no production API)** vs **API Tier ($300/mo or $3,000/yr — 1,000 req/min, 1M calls/mo)**.
  - **Terms (Low–Moderate confidence — verify):** DefiLlama's free public API has no formal commercial resale grant on record in `config/vendors.yaml` (`redistribution: unknown`), and its commercial API terms restrict unauthorized mass redistribution outside Enterprise agreements.
  - **Official alternative:** Raw on-chain TVL/fee computation requires indexing hundreds of protocol contracts across dozens of chains (no free official registry exists).
  - **Verdict (Moderate confidence):** **Audit DefiLlama's exact Terms of Use for per-call commercial API resale.** If free-tier resale is disallowed, $300/mo is unlikely to pay back at €0.02/call (needs 15,000 paid calls/month just to break even) and these three tools should be withheld.

---

### 4.15 Vendors With No Cheaper Official Replacement Today (Rank 16)

#### A. Serper.dev — 7 Core Search/SEO Tools (`google-search`, `google-news-search`, `serp-analyze`, `serp-related-questions`, `keyword-rank-check`, `brand-mention-search`, `backlink-check`)
- **Current cost & terms (verified 2026-12-21 at [serper.dev](https://serper.dev/) & [serper.dev/terms](https://serper.dev/terms)):** Prepaid credit packs starting **$50 / 50,000 credits ($1.00/1k)** down to $0.30/1k; credits valid 6 months; no monthly fee; 50–300 QPS. **Written resale permission already granted by `support@serper.dev` on 2026-10-27** for value-added processed results in Strale's schema (`apps/api/src/lib/vendor-terms.data.json`, DQ-39).
- **Official / cheaper alternatives checked (2026-12-21):**
  - **Google Programmable Search / Bing Search APIs:** Bing Search APIs retired August 2025; Google Programmable Search is not a general web SERP API.
  - **DataForSEO** ([dataforseo.com/pricing](https://dataforseo.com/pricing), [dataforseo.com/terms-of-service](https://dataforseo.com/terms-of-service)): **$2.00/1k live** (2× more expensive than Serper; $0.60/1k only for ~5-min async queue; 5× multiplier on search operators like `site:` used in `backlink-check`); terms silent on resale.
  - **Scrapingdog** ([scrapingdog.com/pricing](https://www.scrapingdog.com/pricing/), [scrapingdog.com/terms](https://www.scrapingdog.com/terms/)): Explicit commercial redistribution license while subscribed, but **$40/mo fixed subscription** ($1.00/1k Light, $2.00/1k Advance; unused credits expire monthly).
  - **Mojeek** ([mojeek.com/about/legal/api-terms.html](https://www.mojeek.com/about/legal/api-terms.html)): Independent index, explicit search-experience grant, **£2–£3/1k**, organic web only (no Google rank, News, or PAA).
  - **Brave Search API / Exa / Tavily / SearchApi.io:** More expensive ($4–$8/1k) and prohibit resale on standard plans (detailed in [2026-10-26-serp-vendor-replacement.md](2026-10-26-serp-vendor-replacement.md)).
- **Verdict (High confidence):** **Keep Serper.dev.** Lowest unit cost ($1.00/1k, zero fixed monthly fee) with written resale permission already in hand.

#### B. OpenRegister — `german-company-data`
- **Current cost & terms (verified via search summaries 2026-12-21; `openregister.de` returned HTTP 403 to our automated check):** Free tier **500 credits/rolling 30 days** (~45 name lookups/mo at 11 credits each); paid Pro tiers above that. Resale/redistribution terms are currently **`unknown`** in `config/vendors.yaml`.
- **Official source check:** Under EU High-Value Datasets Regulation (EU) 2023/138, `handelsregister.de` made basic manual downloads free, **but Germany still has no free, high-throughput official government REST API for commercial per-call lookup** (the portal caps automated access at 60 req/hr and restricts parallel-register harvesting).
- **Cheaper commercial alternative check:** `registercheck.de` (evaluated in [2026-10-29-registercheck-coverage-comparison.md](2026-10-29-registercheck-coverage-comparison.md)) is also a private copy with unreadable terms behind a security checkpoint and prepaid credit plans — not demonstrably cheaper or cleaner.
- **Verdict (High confidence):** **Keep OpenRegister**, but verify OpenRegister's written resale permission and data-provenance posture (same bar applied to `registercheck.de`).

#### C. eSortcode — `uk-cop-check`
- **Current cost & terms (verified 2026-12-21 at [esortcode.com/pricing](https://esortcode.com/pricing)):** Prepaid PAYG credits valid 3 years, no monthly subscription — **28p/check at low volume scaling down to 15p/check at 100k+ checks** (Etellect Enterprise SLA required; Vocalink data partner).
- **Official source check:** Pay.UK Confirmation of Payee is a closed banking scheme restricted to **FCA/NCA-regulated PSPs** (`wearepay.uk`). Non-PSP software companies cannot connect directly to Pay.UK.
- **Licensed aggregator alternatives (Banfico, SurePay, Bottomline, Yapily, ClearBank):** All require enterprise sales onboarding, KYB vetting, and typically monthly platform/setup fees plus per-check pricing, and restrict unvetted white-label resale.
- **Verdict (High confidence):** **Keep eSortcode** (already the lowest-commitment PAYG path; verify that Strale's exact Etellect SLA covers per-call resale through Strale's API).

#### D. Cobalt Intelligence (`us-company-data-cobalt`) & Liberty Data / EINsearch (`us-ein-match`)
- **US State Registries (`us-company-data-cobalt`, $2/call PAYG per code comment; `cobaltintelligence.com` returned 403 on 2026-12-21):**
  - **Official sources:** US corporate registries are fragmented across 50 states + DC. A minority of states publish free bulk open data or Socrata APIs (e.g., Colorado, New York, Florida SFTP), while many require paid per-record lookups or CAPTCHA-gated portals (excluded). Building and maintaining 50 separate state connectors is prohibitive.
  - **Alternative licensed vendor:** **OpenCorporates** covers all 50 states + DC, but commercial API plans start at **~£2,250/yr** (500 calls/mo = ~£0.38/call if fully used) to **£6,600–£12,000/yr** and **standard commercial terms prohibit raw data resale / competing lookup APIs** without a custom enterprise redistribution contract (verified 2026-12-21).
  - **Verdict:** **Keep Cobalt Intelligence PAYG** (or defer until US demand justifies activation).
- **US EIN Matching (`us-ein-match`, [einsearch.com/pricing/](https://einsearch.com/pricing/), read 2026-12-21):**
  - **Current pricing:** Monthly plans from **$25/mo** (browser/entry) or **$375/yr Startup** (~500 calls = $0.75/call effective) with API access and no long-term lock-in.
  - **Official source check:** **IRS TIN Matching Program** is **legally restricted to authorized US 1099 payers/reporting agents** with prior 1099 filing history (verified 2026-12-21) — Strale (a Swedish AB API vendor) is ineligible. Official public-domain EIN datasets — **IRS EO BMF** ([irs.gov/.../eo-bmf](https://www.irs.gov/charities-non-profits/exempt-organizations-business-master-file-extract-eo-bmf), ~1.95M nonprofits) + **DOL Form 5500** ([dol.gov/.../form-5500-datasets](https://www.dol.gov/agencies/ebsa/about-ebsa/our-activities/public-disclosure/foia/form-5500-datasets), ~1.0–1.2M plan sponsors) + **SEC EDGAR** (~13k filers) — total only **~3.0–3.2M unique EINs** (~10% of the ~33M US business universe, missing small LLCs and sole proprietors), confirming [2026-04-28-us-ein-match-cheaper-alternatives.md](2026-04-28-us-ein-match-cheaper-alternatives.md).
  - **Verdict:** **Keep EINsearch** as baseline; only add the free EO BMF + Form 5500 + EDGAR pre-filter cache if US EIN traffic scales above ~2,000 calls/month.

#### E. Deactivated Commercial Tools With No Free Compliant Equivalent (`crypto-price`, `flight-status`, `host-exposure-lookup`, 4 GoPlus Web3 Tools)

| Tool(s) | Current (Deactivated) | Alternatives Checked (2026-12-21) | Why No Free Compliant Replacement Exists |
|---|---|---|---|
| `crypto-price` | CoinGecko Demo (non-commercial) | **CoinPaprika** ([docs.coinpaprika.com](https://docs.coinpaprika.com/): free is non-commercial; paid starts **$99/mo**); **CoinCap v3** (free 500 credits/mo is non-production); **Coinbase & Kraken** public APIs (forbid unauthorized commercial market-data redistribution); **DefiLlama** `coins.llama.fi` (commercial API $300/mo); **Pyth Network Hermes** (decentralized oracle feeds, API-keyed / custom Pro terms — verify commercial API redistribution before relying). | Free tiers of every major crypto market aggregator forbid commercial resale, and exchange market-data agreements restrict redistribution. Keep deactivated unless Pyth Hermes commercial redistribution is verified in writing or CoinGecko/CoinPaprika paid tier is funded. |
| `flight-status` | AviationStack Free (non-commercial; Basic **$49.99/mo** at [aviationstack.com/pricing](https://aviationstack.com/pricing), read 2026-12-21) | **OpenSky Network** (strictly non-commercial unless custom commercial license); **FlightAware AeroAPI** ([flightaware.com/commercial/aeroapi](https://www.flightaware.com/commercial/aeroapi/): Standard **$100/mo min** B2C/internal; **Premium $1,000/mo min** for B2B redistribution); **AeroDataBox** (commercial/B2B redistribution requires paid tiers, up to ~$499/mo); **FAA SWIM** (US-only, heavy enterprise onboarding/protocol overhead). | No free global commercial flight-status API exists. Keep deactivated; AviationStack Basic ($44.99–$49.99/mo) is the cheapest commercial entry if demand returns (verify B2B API resale clause first). |
| `host-exposure-lookup` | Shodan InternetDB (non-commercial) | **Shodan** paid tiers ($69–$1,099/mo) forbid resale without written agreement; **Censys** commercial ASM/API is quote-gated and restricts raw bulk resale; **GreyNoise** tracks internet scanner noise (different data — not open ports/CVEs) and requires Partner/OEM contract for resale. | No free open dataset of internet-wide port/banner scans permits commercial per-call resale. Keep deactivated. |
| `approval-security-check`, `phishing-site-check`, `token-security-check`, `wallet-risk-score` | GoPlus Security (commercial requires written permission; Growth ~$799/mo) | **MetaMask `eth-phishing-detect`** ([LICENSE](https://github.com/MetaMask/eth-phishing-detect/blob/main/LICENSE), read 2026-12-21): Uses **"Don't Be A Dick Public License v1.2"** — clause 1b explicitly bars *"Selling the unmodified original with no work done what-so-ever"* and upstream feeds (ChainPatrol/PhishFort) carry separate terms; **Scam Sniffer / Blockaid / CertiK**: commercial B2B contracts. | **Partial free rebuild option:** `approval-security-check` can be rebuilt directly on **Alchemy RPC** (`eth_call` to ERC-20 `allowance()` + `Approval` logs) at $0 marginal cost, and `wallet-risk-score` could check **official OFAC crypto addresses** (SDN XML, public domain) — but neither reproduces GoPlus's proprietary honeypot/phishing threat intelligence. Keep GoPlus tools deactivated unless rebuilt with narrower, explicitly labeled on-chain/OFAC scope. |

---

## 5. Recommended Execution Sequence

### Wave 1 — Immediate Engineering Wins (No Founder Sign-Up, Zero Cost)
1. **Migrate `us-sec-filings-extended`** from `sec-api.io` to official SEC EDGAR (`data.sec.gov` + `efts.sec.gov/LATEST/search-index`).
2. **Fix Yahoo Finance ToS exposure:** migrate `ticker-lookup` (US equities) to SEC EDGAR `company_tickers_exchange.json` and flag `stock-quote` for deactivation/withholding.
3. **Reactivate `ip-geolocation` and `ip-risk-score`** using local **DB-IP Lite** (CC BY 4.0) MMDB + **IPinfo Lite** (CC BY-SA 4.0) ASN with required attribution.
4. **Drop `upcitemdb` trial fallback** from `barcode-lookup` and replace with **Open Products Facts / Open Beauty Facts** (ODbL).
5. **Build bulk open-data ingest for `bulgarian-company-data` (CC0), `cypriot-company-data` (CC BY), and `romanian-company-data` (CC BY 4.0)** — unblocking 3 EU countries off Openapi.com at $0/call.
6. *(Optional)* Replace `adverse-media-check`'s Serper fallback with **GDELT DOC 2.0** (free commercial with attribution).

### Wave 2 — Free Official Registrations (Requires Petter's Account / Email Under Charter)
1. **Belgium (`belgian-company-data`):** Register with FPS Economy (`kbo-bce-webservice@economie.fgov.be`) for free CBE Open Data daily SFTP and retire `CBEAPI.be`.
2. **UK Charities (`charity-lookup-uk`):** Register free developer key at `api-portal.charitycommission.gov.uk` (OGL v3.0) and retire `findthatcharity.uk`.
3. **Denmark (`danish-company-data`):** Email `cvrselvbetjening@erst.dk` to request foreign EU entity system-to-system CVR / Datafordeleren access and retire `cvrapi.dk`.

### Wave 3 — Compliance & Strategic Reviews (Founder Decision Required)
1. **DefiLlama & OpenRegister resale verification:** Confirm written commercial API resale permissions for `api.llama.fi` (3 active tools) and `api.openregister.de` (`german-company-data`).
2. **Brazil (`brazilian-company-data`):** Decide whether to invest in monthly `dados.gov.br` CNPJ bulk ingest (~15–25 GB Postgres storage) or withhold until ReceitaWS resale terms are confirmed.
3. **Sanctions (`sanctions-check`):** Re-evaluate self-hosting official OFAC + EU FSF + UK FCDO + SECO XML feeds at the April 2027 review trigger (or earlier if Dilisense formal reseller terms fail to close).
