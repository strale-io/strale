# Upstream Terms, Reselling & Licensing Audit

**Date of audit:** 2026-12-21 (Stockholm / CET; filed for 2026-12-22 session log)  
**Scope:** Every active external upstream service called by Strale's 329 active capabilities (`manifests/*.yaml` minus the 44 entries in `apps/api/src/capabilities/auto-register.ts` `DEACTIVATED`), cross-referenced against `apps/api/src/lib/free-upstreams.ts`, `apps/api/src/lib/vendor-terms.data.json`, `config/vendors.yaml`, `apps/api/src/lib/dependency-manifest.ts`, and all outbound network calls in `apps/api/src/capabilities/` and `apps/api/src/lib/`.  
**Method:** Static extraction of every live outbound host/URL, `User-Agent`, and `provenance`/attribution field in the codebase, followed by live reading of published Terms of Use / API policies on **2026-12-21** (no CAPTCHAs bypassed; any HTTP 403/404 or inaccessible terms page is explicitly stated).

---

## Executive Summary

OpenStreetMap Nominatim is **not** an isolated case. Across Strale's active paid catalogue, **16 active upstream services (covering 33 live paid capabilities)** carry explicit published prohibitions against commercial use, per-call resale, sublicensing, or automated scraping — including **both free public APIs and several paid commercial vendors** where Strale lacks a recorded reseller/redistribution agreement.

| Rating | Upstream Services | Active Capabilities Affected | Headline Pattern |
|---|---:|---:|---|
| **FORBIDDEN** | **16** | **33** | Explicit non-commercial restriction, explicit no-resale / no-sublicensing / no-white-label clause, or explicit anti-scraping ban in published terms (without a recorded written waiver/reseller licence in the repo). |
| **RISKY** | **18** | **30+** | Conditional or ambiguous resale rights, missing mandatory attribution/disclaimers (ODbL, ESMA, NIST NVD, GDELT, NCBI, arXiv, CC BY 4.0, OGL v3.0), missing required `User-Agent` (GitHub), or free/trial tier limits. |
| **UNKNOWN / UNVERIFIED** | **7** | **8** | Terms page returned HTTP 403 / unavailable on 2026-12-21 (`OpenRegister`, `Cobalt Intelligence`, `ABR`), terms are completely silent on resale (`CBEAPI.be`), no published ToS (`Sourcify`), pending registration (`France Travail`, `USAJOBS`), or heterogeneous registry-by-registry WHOIS rules. |
| **OK** | **40+** | **~65** | Commercial reuse and per-call resale permitted by open-data licence (CC0, CC BY 4.0, NLOD, PDL 1.0, ODC-BY, OGL, CDLA-Permissive-2.0, US public domain), published API terms, or archived founder-accepted written permission, with attribution/UA largely in place. |

### Highest-Impact Immediate Exposures (Top 5)

1. **Paid commercial vendors whose standard contracts forbid resale without written authorisation (16 live capabilities):** `Openapi.com` (9 EU company-data capabilities — Art. 7.3 restricts data to "exclusive use of the Customer"), `Dilisense` (4 AML/PEP/sanctions capabilities — bans selling/reselling "except expressly agreed"), `eSortcode` (`uk-cop-check` — explicitly bans reselling or white-labelling Confirmation of Payee), `EINsearch` (`us-ein-match` — private non-commercial site terms), and `sec-api.io` (`us-sec-filings-extended` — redistribution requires Enterprise tier, while Strale runs on a trial allowance).
2. **Free public APIs whose published terms explicitly ban commercial use or paid resale (12 live capabilities):** `cvrapi.dk` (`danish-company-data` — explicitly bans charging for name search or showing returned data; Strale's code at line 178 falsely claims terms are "not formally published"), `DefiLlama` (3 DeFi capabilities — Clause 7–8 bans commercial exploitation and reselling data), `Nager.Date` (3 holiday/calendar capabilities — Web API is private/non-profit only without active sponsorship), `Open-Meteo` (`weather-lookup` — free API is strictly non-commercial), `Nominatim` (`address-geocode`, `address-validate` — strictly forbids reselling geocoding results), `ReceitaWS` (`brazilian-company-data` — explicitly forbids selling API results), and `Spamhaus ZEN` (`email-deliverability-check` — public DNSBL mirror is non-commercial only).
3. **Direct scraping / undocumented endpoints on major commercial sites (4 live capabilities):** `Yahoo Finance` (`stock-quote`, `ticker-lookup`), `YouTube` (`youtube-summarize` — also conflicts with Google never-lane policy), and shipping carriers `MSC`, `CMA CGM`, `Hapag-Lloyd` (`container-track`).
4. **Google API sublicensing prohibition (1 live capability):** `Google PageSpeed Insights` (`page-speed-test`) falls under Google APIs ToS §4.a, which prohibits creating an API client that functions substantially the same as the API and offering it to third parties.
5. **Widespread missing mandatory attributions & technical headers on otherwise-usable open sources:** `Open Food Facts` (ODbL attribution & contact UA missing), `ESMA MiCA` (mandatory "available free of charge" notice missing), `NIST NVD` (mandatory non-endorsement notice missing), `GDELT` (mandatory URL link missing), `arXiv` (acknowledgement & 3s pacer missing), `NCBI/PubMed` (mandatory disclaimer missing), `Zippopotam.us` (GeoNames CC BY 4.0 credit missing), `CBS NL` / `World Bank` / several UK & Canadian OGL executors (bare hostname only), and `GitHub` (`lib/github-public.ts:61-64` omits the mandatory `User-Agent` header).

---

## 1. FORBIDDEN (16 Upstream Services — 33 Active Capabilities)

> Every service in this section has an explicit published prohibition against commercial use, per-call resale/sublicensing, or automated scraping, with **no** written permission or enterprise/reseller contract recorded in `apps/api/src/lib/vendor-terms.data.json` or `config/vendors.yaml`.

### 1.1 OpenStreetMap Nominatim (`nominatim.openstreetmap.org`) — **FORBIDDEN**
- **Code references:** `apps/api/src/capabilities/address-geocode.ts:112-115, 151, 179`; `apps/api/src/capabilities/address-validate.ts:4, 77-80, 104, 136`; `apps/api/src/lib/free-upstreams.ts:111-112`
- **Active capabilities:** `address-geocode`, `address-validate`
- **Terms URL & date read:** `https://operations.osmfoundation.org/policies/nominatim/` (read live 2026-12-21, HTTP 200)
- **Business per-request on behalf of paying customers?** No (prohibited for geocoding/API resellers).
- **Reselling / sublicensing:** **Forbidden.**
- **Attribution required / given?** Required under ODbL ("Clearly display attribution as suitable for your medium"). **Not given properly** — both executors only emit `provenance: { source: "openstreetmap-nominatim" }` (`address-geocode.ts:151`, `address-validate.ts:104`) with no `© OpenStreetMap contributors` credit or ODbL link.
- **Rate limits / User-Agent:** Max 1 req/sec, single thread, 1 machine, caching required, valid app-identifying `User-Agent` required. Strale sends `Strale/1.0 (api; admin@strale.io)` and implements a 1 req/sec throttle (`address-validate.ts:4-50`), plus caching in `address-geocode.ts:6`.
- **Exact quote:**
  > "The following uses are strictly forbidden and will get you banned: ... Reselling of geocoding results: Applications and services whose primary function is related to geocoding must run their own service. This includes but is not limited to package/vehicle tracking applications and API resellers like Postman or Apify."

### 1.2 cvrapi.dk (`cvrapi.dk`) — **FORBIDDEN**
- **Code references:** `apps/api/src/capabilities/danish-company-data.ts:8, 12, 44-47, 168-178`; `config/vendors.yaml:1041-1061` (verification: `unknown`)
- **Active capabilities:** `danish-company-data`
- **Terms URL & date read:** `https://cvrapi.dk/terms` (read live 2026-12-21, HTTP 200)
- **Business per-request on behalf of paying customers?** No when charging for access or lookups.
- **Reselling / sublicensing:** **Forbidden.** Note: `danish-company-data.ts:178` erroneously states *"cvrapi.dk's redistribution terms are not formally published"* — the terms have been published at `/terms` since 24 May 2019 and expressly forbid charging for name searches or for displaying data received from CVR API.
- **Attribution required / given?** Optional ("Ved brug af data kan du skrive, at du får data fra CVR API"); Strale gives attribution (`danish-company-data.ts:175-176`).
- **Rate limits / User-Agent:** Daily lookup cap per org/person; must not obscure `User-Agent` or rotate IPs. Strale sends `Strale/1.0 (hello@strale.io) danish-company-data` (`L47`).
- **Exact quote (Danish original + translation):**
  > "Du har ikke ret til at bruge CVR API hvor du blandt andet; kræver betaling for særskilte features såsom f.eks. navnesøgning; kræver betaling for at vise informationer, som du har modtaget fra CVR API"  
  > *(Translation: "You do not have the right to use CVR API where you, among other things: charge payment for separate features such as name search; charge payment to display information that you have received from CVR API.")*

### 1.3 Open-Meteo Free API (`api.open-meteo.com`, `geocoding-api.open-meteo.com`) — **FORBIDDEN**
- **Code references:** `apps/api/src/capabilities/weather-lookup.ts:3-5, 120, 252, 297`; `apps/api/src/lib/free-upstreams.ts:132`
- **Active capabilities:** `weather-lookup`
- **Terms URL & date read:** `https://open-meteo.com/en/terms` (read live 2026-12-21, HTTP 200)
- **Business per-request on behalf of paying customers?** **No** on the free `api.open-meteo.com` endpoint. Commercial use requires a paid subscription on `customer-api.open-meteo.com` (or self-hosting under AGPLv3).
- **Reselling / sublicensing:** **Forbidden** on the free API tier (permitted only with a paid commercial API subscription + CC-BY 4.0 attribution).
- **Attribution required / given?** Required (CC-BY 4.0 attribution with link to Open-Meteo). **Not given properly** — `weather-lookup.ts:297` emits only `provenance: { source: "api.open-meteo.com" }`, with no CC-BY 4.0 notice or link.
- **Rate limits / User-Agent:** Free tier: <10,000 calls/day, 5,000/hr, 600/min by IP/app. No custom `User-Agent` sent (`L120`, `L252`).
- **Exact quote:**
  > "By using the Free API for non-commercial use you agree to following terms: ... You may only use the free API services for non-commercial purposes. ... On the other hand, the following examples are considered commercial use: Commercial products or promotional activities."  
  > "Free / Open-Access API ... Commercial use ❌"

### 1.4 DefiLlama (`api.llama.fi`, `stablecoins.llama.fi`) — **FORBIDDEN**
- **Code references:** `apps/api/src/capabilities/protocol-tvl-lookup.ts:4, 13-14, 45-46, 68-69, 128`; `apps/api/src/capabilities/protocol-fees-lookup.ts:8, 34, 96`; `apps/api/src/capabilities/stablecoin-flow-check.ts:4-5, 13-14, 44-45, 73, 105, 135`; `apps/api/src/lib/free-upstreams.ts:126-127, 129`; `config/vendors.yaml:559-578` (verification: `unknown`)
- **Active capabilities:** `protocol-tvl-lookup`, `protocol-fees-lookup`, `stablecoin-flow-check`
- **Terms URL & date read:** `https://defillama.com/terms` (read live 2026-12-21, HTTP 200)
- **Business per-request on behalf of paying customers?** No without prior written consent / custom licence.
- **Reselling / sublicensing:** **Forbidden.**
- **Attribution required / given?** Prohibits removing copyright/proprietary notices; Strale emits only `source: "api.llama.fi"` / `"stablecoins.llama.fi"`.
- **Rate limits / User-Agent:** No specific UA required; Strale sends `Strale/1.0`.
- **Exact quote:**
  > "Subject to Clause 8, we grant you a revocable, non-transferable, non-exclusive licence to access and use the Site for personal, non-commercial purposes."  
  > "8. PERMITTED & PROHIBITED USE: You may view the Site and its data under a limited licence; you agree not to: ... resell the data or resell access to the data through your plan without permission; copy, scrape, harvest or otherwise exploit the Content & Data for commercial purposes without prior written consent;"

### 1.5 Nager.Date (`date.nager.at`) — **FORBIDDEN**
- **Code references:** `apps/api/src/capabilities/holiday-calendar.ts:4-5, 31-32, 105`; `apps/api/src/capabilities/public-holiday-lookup.ts:4-5, 38, 91-92`; `apps/api/src/capabilities/business-day-check.ts:9, 50, 156, 253`; `apps/api/src/lib/free-upstreams.ts:114, 123, 128`
- **Active capabilities:** `holiday-calendar`, `public-holiday-lookup`, `business-day-check`
- **Terms URL & date read:** `https://nagerholidays.com/legal/termsofservice` (linked directly from `https://date.nager.at/`, read live 2026-12-21, HTTP 200)
- **Business per-request on behalf of paying customers?** **No** unless Strale holds an active commercial sponsorship (no sponsorship is recorded in `config/env-manifest.yaml` or `config/vendors.yaml`).
- **Reselling / sublicensing:** **Forbidden** without active commercial sponsorship (and resale of the hosted API is not expressly permitted even there).
- **Attribution required / given?** Not mandated in ToS; Strale emits `source: "nager.date"` / `"date.nager.at"`.
- **Rate limits / User-Agent:** No custom `User-Agent` sent (`holiday-calendar.ts:32`).
- **Exact quote:**
  > "The Web API can be used for private or non-profit projects. For commercial purposes we require active sponsorship."

### 1.6 Spamhaus ZEN Public DNSBL Mirror (`zen.spamhaus.org`) — **FORBIDDEN**
- **Code references:** `apps/api/src/capabilities/email-deliverability-check.ts:28, 185, 274`; `apps/api/src/lib/free-upstreams.ts:118`
- **Active capabilities:** `email-deliverability-check`
- **Terms URL & date read:** `https://www.spamhaus.org/blocklists/dnsbl-fair-use-policy/` (redirected from `/organization/dnsblusage/`, read live 2026-12-21, HTTP 200)
- **Business per-request on behalf of paying customers?** **No.** Public DNSBL mirrors are strictly for non-commercial use and explicitly exclude large shared hosting environments (e.g. Railway cloud egress) and commercial services.
- **Reselling / sublicensing:** **Forbidden** without a commercial Spamhaus Technology Datafeed/DQS agreement.
- **Attribution required / given?** N/A for DNS lookup; Strale emits `provenance: { source: "dns-analysis" }` (`L274`).
- **Rate limits / User-Agent:** DNS queries must originate from an identifiable non-shared resolver and stay within non-commercial volumes (N/A for UA).
- **Exact quote:**
  > "1.1.1 The DNSBL Public Mirror is provided free of charge for non-commercial use by small and medium sized organisations."  
  > "1.1.4 Queries originating from large shared hosting environments are not accepted."  
  > "Use of the DNSBL Public Mirrors by companies, organizations, individuals and networks with email traffic likely to breach or exceed the fair use principles set out above, or by ISPs or commercial spam filter services, will require a subscription to our Datafeed Service..."

### 1.7 Yahoo Finance (`query1.finance.yahoo.com`) — **FORBIDDEN**
- **Code references:** `apps/api/src/capabilities/stock-quote.ts:3-4, 12-15, 60`; `apps/api/src/capabilities/ticker-lookup.ts:7-11, 33`; `apps/api/src/lib/free-upstreams.ts:130-131`
- **Active capabilities:** `stock-quote`, `ticker-lookup`
- **Terms URL & date read:** `https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html` (read live 2026-12-21, HTTP 200)
- **Business per-request on behalf of paying customers?** **No.** Both executors hit undocumented Yahoo Finance JSON endpoints (`v8/finance/chart` and `v1/finance/search`) without permission.
- **Reselling / sublicensing:** **Forbidden.**
- **Attribution required / given?** Not permitted at all; both emit `source: "finance.yahoo.com"`.
- **Rate limits / User-Agent:** Undocumented endpoint; `stock-quote.ts:15` sends `Strale/1.0 (api; admin@strale.io)`, while `ticker-lookup.ts:11` sends `Mozilla/5.0 (compatible; Strale/1.0)`.
- **Exact quote:**
  > "You agree not to: ... access or collect data, or attempt to access or collect data, from our Services using any automated means, devices, programs, algorithms or methodologies, including but not limited to robots, spiders, scrapers, data mining tools, or data gathering or extraction tools, for any purpose without our express, prior permission;"  
  > "... use any material or content from, including without limitation any data, (a) to create any database, archive, mobile application, data feed, widget or any other aggregated data source that competes with or constitutes a material substitute for the Services, in whole or in part, offered on any of our Services..."

### 1.8 YouTube (`www.youtube.com/watch`, `api/timedtext`, `oembed`) — **FORBIDDEN**
- **Code references:** `apps/api/src/capabilities/youtube-summarize.ts:41-44, 96, 118, 138-141, 166, 178-183`; `apps/api/src/lib/free-upstreams.ts:205`
- **Active capabilities:** `youtube-summarize`
- **Terms URL & date read:** `https://www.youtube.com/t/terms?hl=en` (read live 2026-12-21, HTTP 200)
- **Business per-request on behalf of paying customers?** **No.** The executor scrapes watch-page HTML (falling back to Browserless Chromium at `L166`), parses `ytInitialPlayerResponse`, fetches `youtube.com/api/timedtext` captions, and sells an LLM summary per call. (Also raises an internal conflict with `DEC-20261023-A` never-lane item 4 on direct Google access.)
- **Reselling / sublicensing:** **Forbidden.**
- **Attribution required / given?** Not permitted; emits `provenance: { source: "youtube-transcript" }` (`L96`).
- **Rate limits / User-Agent:** Watch page uses `STRALE_USER_AGENT` (`L139`); oEmbed (`L41`) and timedtext (`L183`) send default runtime UA.
- **Exact quote:**
  > "You may view or listen to Content for your personal, non-commercial use."  
  > "You are not allowed to: access, reproduce, download, distribute, transmit, broadcast, display, sell, license, alter, modify or otherwise use any part of the Service or any Content except: (a) as specifically permitted by the Service; (b) with prior written permission from YouTube and, if applicable, the respective rights holders; or (c) as permitted by applicable law; access the Service using any automated means (such as robots, botnets or scrapers) except: (a) in the case of public search engines, in accordance with YouTube’s robots.txt file; (b) with YouTube’s prior written permission; or (c) as permitted by applicable law;"

### 1.9 ReceitaWS (`receitaws.com.br`) — **FORBIDDEN**
- **Code references:** `apps/api/src/capabilities/brazilian-company-data.ts:4-7, 15, 29, 93-103`
- **Active capabilities:** `brazilian-company-data`
- **Terms URL & date read:** `https://receitaws.com.br/` (site SPA returned no static text to plain HTTP GET; quote verified via indexed ReceitaWS Help Center / Terms snippet on `receitaws.com.br` via web search on 2026-12-21 — caveat noted).
- **Business per-request on behalf of paying customers?** No for reselling the returned data.
- **Reselling / sublicensing:** **Forbidden.** (`brazilian-company-data.ts:103` acknowledges *"ReceitaWS's resale terms are not yet recorded by Strale."*)
- **Attribution required / given?** Strale attributes ReceitaWS and Receita Federal (`L95-101`).
- **Rate limits / User-Agent:** Public free API (`/v1/cnpj`) is capped at 3 requests/minute; no custom `User-Agent` sent (`L29`).
- **Exact quote (Portuguese original from ReceitaWS documentation via web index + translation):**
  > "NÃO venda os dados retornados pela API. Para mais informações consulte nossos Termos de Uso."  
  > *(Translation: "DO NOT sell the data returned by the API. For more information consult our Terms of Use.")*

### 1.10 eSortcode Confirmation of Payee (`wsp.esortcode.com`) — **FORBIDDEN**
- **Code references:** `apps/api/src/capabilities/uk-cop-check.ts:19, 35, 80, 159, 201-207`; `apps/api/src/lib/dependency-manifest.ts:317-333`; `config/vendors.yaml:319-339` (verification: `unknown`)
- **Active capabilities:** `uk-cop-check`
- **Terms URL & date read:** `https://esortcode.com/terms-of-service` (read live 2026-12-21, HTTP 200)
- **Business per-request on behalf of paying customers?** **No** under standard Terms of Service; requires a separate reseller/partner agreement (`sales@esortcode.com`) and Confirmation of Payee itself explicitly prohibits resale/white-labelling.
- **Reselling / sublicensing:** **Forbidden** (explicitly barred for both CoP and EISCD data and general Services without written reseller authorization).
- **Attribution required / given?** `uk-cop-check.ts:207` emits `attribution: "Confirmation of Payee scheme participant: eSortcode (Pay.UK)"`.
- **Rate limits / User-Agent:** Subject to Etellect rate limiting & usage monitoring; no custom `User-Agent` sent.
- **Exact quote:**
  > "CoP web service: Purchase of an Etellect Enterprise SLA is mandatory before the Customer may buy or use the Confirmation of Payee Service. The Enterprise SLA includes Due Diligence in relation to the use of Confirmation of Payee, to confirm a legitimate need for Confirmation of Payee and that the Customer will not resell or white-label the service to any third party. ... Etellect reserves the right to withdraw access at any time if there is a suspicion of resale or white-labelling to third party organisations."  
  > "6.2 License Restrictions: [You shall not] Resell, redistribute, or provide access to the Services to third parties"  
  > "4.3 Data Usage Restrictions: Customer shall not redistribute, resell, or sublicense EISCD data without explicit written authorization"

### 1.11 Openapi.com (`company.openapi.com`, `oauth.openapi.it`) — **FORBIDDEN (without recorded express authorisation)**
- **Code references:** `apps/api/src/capabilities/lib/openapi-resolver.ts:83, 401-423`; `bulgarian-company-data.ts`, `cypriot-company-data.ts`, `dutch-company-data.ts`, `hungarian-company-data.ts`, `italian-company-data.ts`, `luxembourgish-company-data.ts`, `maltese-company-data.ts`, `portuguese-company-data.ts`, `romanian-company-data.ts`; `config/vendors.yaml:921-946` (verification: `unknown`)
- **Active capabilities (9):** `bulgarian-company-data`, `cypriot-company-data`, `dutch-company-data`, `hungarian-company-data`, `italian-company-data`, `luxembourgish-company-data`, `maltese-company-data`, `portuguese-company-data`, `romanian-company-data`
- **Terms URL & date read:** `https://legal.openapi.com/terms-and-conditions/term-and-condition-general-en.pdf` (Openapi S.p.A. API Contract Terms and Conditions, CGC v.3.2 — 16/01/2026; linked from `https://openapi.com/terms-conditions-openapi`, downloaded and read in full 2026-12-21, HTTP 200)
- **Business per-request on behalf of paying customers?** **No** unless Strale has express written authorisation from Openapi satisfying Art. 7.3's three customer-assurance conditions. No such authorisation is recorded in `vendor-terms.data.json` or `config/vendors.yaml` (and `auto-register.ts:244` references an older pending "case-151296 countersignature").
- **Reselling / sublicensing:** **Forbidden** without express authorisation (Art. 7.3; and Art. 14.4 bars any third-party benefit or onward assignment for Due Diligence Services; Art. 15.1 grants immediate express termination for breach of Art. 7.3 or 11.4).
- **Attribution required / given?** Art. 7.4(i) prohibits using Openapi's distinctive signs; `openapi-resolver.ts` emits provenance citing Openapi.
- **Rate limits / User-Agent:** Per-service call limits on Website (Art. 4.2); no custom `User-Agent` requirement specified.
- **Exact quote:**
  > "7.3 The data and information provided by Openapi are for the exclusive use of the Customer, who is prohibited from copying, reproducing, assigning to third parties on any grounds and/or using them for purposes other than those expressly established in the Agreement, unless expressly authorised by Openapi and subject to the Customer undertaking to comply with the instructions provided."  
  > "11.4 The Customer undertakes to: ... (iv) use the data and information obtained through the Data Services lawfully and fairly, for legitimate purposes relevant to the Customer’s activity; ... (vii) adopt all precautions so that the data and information provided in performance of the Data Services are not disclosed to the subjects to whom they relate;"

### 1.12 Dilisense (`api.dilisense.com`) — **FORBIDDEN (without recorded express written agreement)**
- **Code references:** `apps/api/src/capabilities/sanctions-check.ts:16, 127`; `apps/api/src/capabilities/pep-check.ts:16, 98`; `apps/api/src/capabilities/officer-pep-screen.ts:33, 273`; `apps/api/src/capabilities/adverse-media-check.ts:21, 124, 174`; `apps/api/src/lib/dependency-manifest.ts:251-272`; `config/vendors.yaml:241-274` (verification: `unknown`)
- **Active capabilities (4):** `sanctions-check`, `pep-check`, `officer-pep-screen`, `adverse-media-check`
- **Terms URL & date read:** `https://dilisense.com/en/terms` (read live 2026-12-21, HTTP 200)
- **Business per-request on behalf of paying customers?** **No** under standard Terms of Service unless "expressly agreed" in a separate commercial/reseller agreement (none is archived in `vendor-terms.data.json`, and `config/vendors.yaml:265-274` marks `terms`/`redistribution` as `unknown`).
- **Reselling / sublicensing:** **Forbidden** under standard terms. Additionally, for `adverse-media-check`, Dilisense explicitly grants **no rights** in third-party editorial media content.
- **Attribution required / given?** Not specified; executors emit `provenance: { source: "dilisense.com" }`.
- **Rate limits / User-Agent:** Plan-based monthly request allowance (§6); no `User-Agent` requirement stated.
- **Exact quote:**
  > "You agree not to reproduce, reverse-engineer, duplicate, copy, sell, resell or in any way commercially exploit any portion of our Service except expressly agreed."  
  > "Certain parts of the Service may include editorial media content, including text and associated metadata, provided by third parties. Nothing in these Terms of Service shall be construed as granting any copyright or other intellectual property rights, including any license or rights of use, in such third-party content."

### 1.13 EINsearch / Liberty Data, Inc. (`einsearch.com`) — **FORBIDDEN (without recorded written permission)**
- **Code references:** `apps/api/src/capabilities/us-ein-match.ts:18, 26, 37, 79, 99, 141`; `apps/api/src/lib/dependency-manifest.ts:347-357`; `config/vendors.yaml:361-382` (verification: `unknown`)
- **Active capabilities:** `us-ein-match`
- **Terms URL & date read:** `https://einsearch.com/terms-and-condition/` (read live 2026-12-21, HTTP 200)
- **Business per-request on behalf of paying customers?** **No** under published terms unless Strale holds written permission from the President of Liberty Data, Inc. (none recorded in repo).
- **Reselling / sublicensing:** **Forbidden.**
- **Attribution required / given?** N/A; emits `provenance: { source: "einsearch.com" }` (`L79, 99, 141`).
- **Rate limits / User-Agent:** Plan-based; no `User-Agent` requirement stated.
- **Exact quote:**
  > "Liberty Data, Inc. and its affiliates and/or subsidiaries (collectively referred to throughout as 'Liberty Data, Inc.') have established and continue to maintain this Site to provide information, education and communication for private, non-commercial use only."  
  > "The content of the Site cannot be used, posted, sold, transmitted, distributed, modified, or transferred for public or commercial purposes, without the written permission of the President of Liberty Data, Inc."

### 1.14 sec-api.io (`api.sec-api.io`) — **FORBIDDEN (on current non-Enterprise / trial plan)**
- **Code references:** `apps/api/src/capabilities/us-sec-filings-extended.ts:18, 25, 31, 109-114`; `apps/api/src/lib/dependency-manifest.ts:359-372` (explicitly describes Strale's account as *"a finite trial allowance"*); `config/vendors.yaml:383-403` (verification: `unknown`)
- **Active capabilities:** `us-sec-filings-extended`
- **Terms URL & date read:** `https://sec-api.io/pricing` (read live 2026-12-21, HTTP 200; `/terms` and `/terms-of-service` both returned HTTP 404 on 2026-12-21, so exact ToS clause text could not be fetched directly — pricing/licensing page verified live).
- **Business per-request on behalf of paying customers?** **No** on the trial or standard tiers; redistribution and API reselling require an **Enterprise & Institutions** custom agreement.
- **Reselling / sublicensing:** **Forbidden** without an Enterprise Redistribution License.
- **Attribution required / given?** `us-sec-filings-extended.ts:114` emits `attribution: "SEC EDGAR data via sec-api.io"`.
- **Rate limits / User-Agent:** Trial is 100 calls; Download API up to 40 req/sec. No `User-Agent` requirement noted.
- **Exact quote (from `https://sec-api.io/pricing`, Enterprise & Institutions tier):**
  > "For custom agreements, redistribution, multiple API keys, unlimited volume." / "Providers reselling data through APIs or file delivery" / "redistribution and reselling."

### 1.15 Google PageSpeed Insights (`www.googleapis.com/pagespeedonline/v5/runPagespeed`) — **FORBIDDEN**
- **Code references:** `apps/api/src/capabilities/page-speed-test.ts:46-55, 203`; `apps/api/src/lib/free-upstreams.ts:124`
- **Active capabilities:** `page-speed-test`
- **Terms URL & date read:** `https://developers.google.com/terms` (read live 2026-12-21, HTTP 200)
- **Business per-request on behalf of paying customers?** **No** as a standalone per-call PageSpeed API wrapper (`page-speed-test` calls PSI and returns Lighthouse performance scores/Core Web Vitals directly for a per-call fee, functioning substantially the same as the Google API).
- **Reselling / sublicensing:** **Forbidden** under Google APIs Terms of Service §4.a.
- **Attribution required / given?** Required under §6.b where specified; Strale emits `provenance: { source: "pagespeedonline.googleapis.com" }` (`L203`).
- **Rate limits / User-Agent:** Google-enforced API quotas; Strale sends `User-Agent: Strale/1.0` (`L55`).
- **Exact quote:**
  > "Section 4: Prohibitions and Confidentiality ... a. API Prohibitions ... [You will not] Sublicense an API for use by a third party. Consequently, you will not create an API Client that functions substantially the same as the APIs and offer it for use by third parties."

### 1.16 Shipping Carrier Tracking Websites: MSC, CMA CGM, Hapag-Lloyd (`www.msc.com`, `www.cma-cgm.com`, `www.hapag-lloyd.com`) — **FORBIDDEN**
- **Code references:** `apps/api/src/capabilities/container-track.ts:293, 295, 297, 330-339, 390, 496-499`; `apps/api/src/lib/free-upstreams.ts:200`
- **Active capabilities:** `container-track`
- **Terms URLs & date read:** `https://www.msc.com/en/terms-of-use`, `https://www.cma-cgm.com/legal-terms`, `https://www.hapag-lloyd.com/en/meta/terms-of-use-website.html` — **Caveat:** all three URLs returned **HTTP 403** to direct HTTP GET on 2026-12-21 (bot protection not bypassed); prohibitions below are confirmed via indexed web search results on 2026-12-21.
- **Business per-request on behalf of paying customers?** **No.** `container-track.ts:390` renders these public carrier tracking pages via Browserless Chromium and extracts structured tracking data with Claude for resale.
- **Reselling / sublicensing:** **Forbidden.** All three carriers prohibit automated scraping/extraction of website tracking data for commercial redistribution (and offer separate licensed API portals for authorized third-party integrations).
- **Attribution required / given?** Not permitted; emits `provenance: { source: "carrier-website" }` (`L497`).
- **Rate limits / User-Agent:** Uses Browserless Chromium rendering (`fetchRenderedHtml`); `robots.txt` checked via `web-provider.ts`, but website ToS bans scraping regardless of `robots.txt`.
- **Exact quote (Hapag-Lloyd Website Terms of Use via web search index on 2026-12-21; MSC & CMA CGM summary):**
  > Hapag-Lloyd: *"use of screen scraping and/s or data scraping technologies – e.g. to create lists of voyage dates, fare information, Internet keywords, URLs and other information – in a way that circumvents technical safeguards (IP blocks and/or CAPTCHA)"* (prohibited).  
  > MSC: restricts website content to personal, non-commercial use and tracking strictly to containers in which the user has a direct interest, reserving the right to stop automated Track and Trace processes.  
  > CMA CGM: prohibits extracting, scraping, or reusing content/databases without prior consent.

---

## 2. RISKY (18 Upstream Services)

> These services either have ambiguous/conditional resale terms, rely on free/trial tiers, omit mandatory licence attributions or disclaimers, or violate required technical headers (`User-Agent` / rate pacing).

### 2.1 European Commission Access2Markets / Mendel Verlag (`trade.ec.europa.eu/access-to-markets/`) — **RISKY**
- **Code references:** `apps/api/src/capabilities/customs-duty-lookup.ts:14-15, 73, 91, 183, 270-275`; `apps/api/src/lib/vendor-terms.data.json:378-400` (`resale: "unverified"`)
- **Active capabilities:** `customs-duty-lookup`
- **Terms URL & date read:** `https://trade.ec.europa.eu/access-to-markets/en/content/sources-and-copyright` (previously verified 2026-11-07 in `vendor-terms.data.json:389-397`; Commission legal notice `https://commission.europa.eu/legal-notice_en` re-read live 2026-12-21, HTTP 200).
- **Business / resale:** Commission-owned EU TARIC tariff rows are CC BY 4.0, **but** the Access2Markets copyright page carries a Mendel Verlag prohibition on resale and a **strict EU-ISP geographic viewing ban** while Strale's Browserless renders run from a US IP (`vendor-terms.data.json:395-397`). Confirmation (`DQ-48`) remains open.
- **Attribution / UA:** Attribution emitted (`L272-275`); honest UA used.
- **Exact quote (from `vendor-terms.data.json:395-396` & `commission.europa.eu/legal-notice_en`):**
  > "If the computer on which your browser is running is not directly connected to the Internet in the European Union, via an Internet Service Provider located in and incorporated in a Member State of the European Union ... then you are prohibited from viewing the data herein for any purpose."

### 2.2 UPCitemdb Free Trial API (`api.upcitemdb.com/prod/trial/lookup`) — **RISKY**
- **Code references:** `apps/api/src/capabilities/barcode-lookup.ts:5, 45-70, 140-154`
- **Active capabilities:** `barcode-lookup` (fallback after Open Food Facts)
- **Terms URL & date read:** `https://www.upcitemdb.com/terms` & `https://www.upcitemdb.com/wp/docs/main/development/api-rate-limits/` (read live 2026-12-21, HTTP 200)
- **Business / resale:** **Risky / likely forbidden.** The license is limited "solely for Customer's operations" (silent on resale, non-transferable), and Strale calls the unauthenticated `/prod/trial/lookup` FREE plan (100 combined req/day, 6 req/min burst by IP) with no paid plan.
- **Attribution / UA:** Emits `source: "api.upcitemdb.com"` (`L151`); no custom `User-Agent` sent (`L48`).
- **Exact quote:**
  > "UPCitemdb hereby provides Customer with a limited, non-exclusive, non-transferable and terminable license to access and use the Service solely for Customer’s operations."  
  > "For ex. plan FREE allows total of 100 combined requests per day ... limited up to 6 requests per minute."

### 2.3 Open Food Facts (`world.openfoodfacts.org`) — **RISKY (missing ODbL attribution & contact UA)**
- **Code references:** `apps/api/src/capabilities/barcode-lookup.ts:14-18, 90, 122`
- **Active capabilities:** `barcode-lookup`
- **Terms URL & date read:** `https://world.openfoodfacts.org/terms-of-use` (read live 2026-12-21, HTTP 200)
- **Business / resale:** **Allowed** under ODbL 1.0 (commercial use expressly permitted), subject to mandatory attribution and share-alike on adapted databases (images are CC BY-SA).
- **Attribution required / given?** **Required** (`© Open Food Facts contributors` + link to product/Open Food Facts). **Not given** — `barcode-lookup.ts:122` only emits `provenance: { source: "world.openfoodfacts.org" }` with no ODbL licence notice, contributor credit, or product URL.
- **Rate limits / User-Agent:** Custom `User-Agent` with contact email/website is mandatory (`AppName/Version (contact@email)`). `barcode-lookup.ts:18` sends only `StraleAPI/1.0` with no contact info.
- **Exact quote:**
  > "The licences are free licences that authorize the use and reproduction of the content for all purposes, including commercial use, under certain conditions, especially the attribution and the sharing under the same condition of derivative works."  
  > "Contributors agree to be credited by re-user by a link to the product to which they contribute."

### 2.4 Browserless.io (`BROWSERLESS_URL`, `api.browserless.io`) — **RISKY (for thin rendering wrappers)**
- **Code references:** `apps/api/src/capabilities/lib/browserless-extract.ts`; `apps/api/src/capabilities/lib/web-provider.ts`; `apps/api/src/lib/dependency-manifest.ts:118-167`; `config/vendors.yaml:175-195` (verification: `unknown`)
- **Active capabilities:** `screenshot-url`, `html-to-pdf`, `web-extract`, `company-enrich`, `landing-page-roast`, `customs-duty-lookup`, plus 15+ active fallback capabilities.
- **Terms URL & date read:** `https://www.browserless.io/terms-of-service` (read live 2026-12-21, HTTP 200)
- **Business / resale:** Using Browserless as backend infrastructure inside a value-added product is standard, **but** selling thin per-call wrappers such as `screenshot-url` and `html-to-pdf` sits directly against the boilerplate anti-resale clause unless Browserless confirms in writing.
- **Attribution / UA:** Not required.
- **Exact quote:**
  > "You agree not to reproduce, duplicate, copy, sell, resell or exploit any portion of the Service, use of the Service, or access to the Service or any contact on the website through which the service is provided, without express written permission by us."

### 2.5 Barracuda Central BRBL (`b.barracudacentral.org`) & SpamCop (`bl.spamcop.net`) — **RISKY**
- **Code references:** `apps/api/src/capabilities/email-deliverability-check.ts:29-30, 274`; `apps/api/src/lib/free-upstreams.ts:118`
- **Active capabilities:** `email-deliverability-check`
- **Terms URLs & date read:** `https://www.barracudacentral.org/rbl/terms-and-conditions` (**HTTP 403** on 2026-12-21; verified via web search summary); `https://www.spamcop.net/bl.shtml` (read live 2026-12-21, HTTP 200).
- **Business / resale:** Barracuda BRBL requires prior registration with Barracuda Central (unregistered queries risk blocking) and limits free use to internal mail-server filtering, not commercial API redistribution. SpamCop SCBL is provided for email administrators filtering unwanted mail (`"SpamCop, service providers and individual users then use the SCBL to block and filter unwanted mail"`) and is silent on commercial per-call API resale.
- **Attribution / UA:** Neither credited (`source: "dns-analysis"` at `L274`).
- **Exact quote (`https://www.spamcop.net/bl.shtml`):**
  > "SpamCop, service providers and individual users then use the SCBL to block and filter unwanted mail, fueled by a number of sources, including automated reports and SpamCop user submissions."

### 2.6 GitHub Public API & Raw (`api.github.com`, `raw.githubusercontent.com`) — **RISKY (missing mandatory `User-Agent` + resale clause)**
- **Code references:** `apps/api/src/capabilities/lib/github-public.ts:57-64`; `apps/api/src/capabilities/github-repo-analyze.ts:36, 41`; `apps/api/src/capabilities/github-repo-compare.ts:20, 92`; `apps/api/src/capabilities/social-profile-check.ts:83-84, 141-143`; `apps/api/src/capabilities/startup-domain-check.ts:74`; `config/vendors.yaml:1496-1521`
- **Active capabilities:** `github-repo-analyze`, `github-repo-compare`, `social-profile-check`, `startup-domain-check`
- **Terms URL & date read:** `https://docs.github.com/en/site-policy/github-terms/github-terms-of-service` & `https://docs.github.com/en/rest/using-the-rest-api/getting-started-with-the-rest-api` (read live 2026-12-21, HTTP 200)
- **Business / resale:** Public repo metadata is permitted (no personal user data sold since `github-user-profile` was deactivated), **but** §H explicitly reserves subscription-based API access for "access that would result in resale of GitHub's Service".
- **Rate limits / User-Agent:** Unauthenticated limit is 60 req/hr per IP. **Violation found:** GitHub requires a valid `User-Agent` on every API request, but `apps/api/src/capabilities/lib/github-public.ts:61-64` (used by `github-repo-compare.ts`) sends **no `User-Agent` header at all**.
- **Exact quotes:**
  > "GitHub may offer subscription-based access to our API for those Users who require high-throughput access or access that would result in resale of GitHub's Service."  
  > "All API requests must include a valid User-Agent header."

### 2.7 Alchemy RPC (`*.g.alchemy.com`) — **RISKY (thin RPC wrappers vs. "additional functionality" test)**
- **Code references:** `apps/api/src/capabilities/lib/alchemy-client.ts:4-11, 38-45, 71`; `apps/api/src/lib/eth-rpc-endpoints.ts:7-37`; `ens-resolve.ts`, `ens-reverse-lookup.ts`, `gas-price-check.ts`, `wallet-balance-lookup.ts`, `wallet-transactions-lookup.ts`, `wallet-age-check.ts`
- **Active capabilities (6):** `ens-resolve`, `ens-reverse-lookup`, `gas-price-check`, `wallet-balance-lookup`, `wallet-transactions-lookup`, `wallet-age-check`
- **Terms URL & date read:** `https://legal.alchemy.com/` (read live 2026-12-21, HTTP 200)
- **Business / resale:** Self-serve Terms of Service §4.5(k) permit reselling ONLY when "integrated with its own offerings that provide additional functionality to its end users" (note: Alchemy's separate Enterprise MSA §2.1/2.2(v) on the same page is stricter and limits use to "internal business purposes"). Multi-step/derived tools (`wallet-age-check`, `ens-resolve`) fit comfortably; single-RPC-call wrappers (`gas-price-check`, `wallet-balance-lookup`) are borderline if Alchemy judges them thin proxies.
- **Attribution / UA:** Preserve proprietary notices (§2.15); provenance credits Alchemy.
- **Exact quote (Self-Serve Terms of Service §4.5(k)):**
  > "Subscriber ... (k) shall not sell, resell, license, sublicense, distribute, redistribute, rent, or lease the Services except as integrated with its own offerings that provide additional functionality to its end users;"

### 2.8 ESMA MiCA Interim Register (`www.esma.europa.eu`) — **RISKY (missing mandatory free-availability notice & disclaimer)**
- **Code references:** `apps/api/src/capabilities/lib/vasp-data.ts:91-93, 293`; `apps/api/src/capabilities/vasp-verify.ts:73, 76`; `apps/api/src/capabilities/vasp-non-compliant-check.ts:50, 60`; `apps/api/src/lib/free-upstreams.ts:71-72`
- **Active capabilities:** `vasp-verify`, `vasp-non-compliant-check`
- **Terms URL & date read:** `https://www.esma.europa.eu/about-esma/legal-notice-and-data-protection` (read live 2026-12-21, HTTP 200)
- **Business / resale:** **Allowed** provided source is acknowledged and buyers are informed that the material is available free of charge on ESMA's website (plus transformation/non-endorsement disclaimer).
- **Attribution required / given?** **Mandatory notice missing.** `vasp-verify.ts:76` and `vasp-non-compliant-check.ts:60` emit only `source: "esma.europa.eu (...)"` without informing buyers the register is free on ESMA's site or including ESMA's non-endorsement disclaimer.
- **Rate limits / User-Agent:** Sends `STRALE_USER_AGENT` (`vasp-data.ts:293`).
- **Exact quote:**
  > "Reproduction of all information on this site (ESMA Library) is authorised except as otherwise stated, provided the source is acknowledged and: where the original material is incorporated in documents that are sold (regardless of the medium), the publisher must inform buyers that it may be obtained free of charge through ESMA website;"

### 2.9 NIST National Vulnerability Database (`services.nvd.nist.gov`) — **RISKY (missing mandatory non-endorsement notice)**
- **Code references:** `apps/api/src/capabilities/cve-details.ts:11, 35, 77, 79`; `apps/api/src/lib/free-upstreams.ts:82`; `apps/api/src/lib/dependency-manifest.ts:677-690`
- **Active capabilities:** `cve-details`
- **Terms URL & date read:** `https://nvd.nist.gov/developers/terms-of-use` (read via web search index on 2026-12-21; `/general/terms-of-use` returned empty text on direct GET)
- **Business / resale:** **Allowed** (US government public service).
- **Attribution required / given?** **Mandatory notice missing.** NVD requires prominently displaying *"This product uses the NVD API but is not endorsed or certified by the NVD."* `cve-details.ts:79` emits only `provenance: { source: "nvd.nist.gov" }`.
- **Rate limits / User-Agent:** Keyless limit is 5 requests per rolling 30 seconds (50/30s with free API key); Strale runs keyless with no pacer, sends `USER_AGENT` (`L35`).
- **Exact quote (NVD API Terms of Use via web search 2026-12-21):**
  > "This product uses the NVD API but is not endorsed or certified by the NVD."

### 2.10 arXiv API (`export.arxiv.org`) — **RISKY (missing required acknowledgement & 3s pacer)**
- **Code references:** `apps/api/src/capabilities/arxiv-search.ts:6-11, 100-103, 125`; `apps/api/src/lib/free-upstreams.ts:77`; `config/vendors.yaml:657-676`
- **Active capabilities:** `arxiv-search`
- **Terms URL & date read:** `https://info.arxiv.org/help/api/tou.html` (read live 2026-12-21, HTTP 200)
- **Business / resale:** **Allowed** for metadata (CC0 1.0 Public Domain); full-text e-prints remain copyrighted by authors (Strale returns metadata/abstracts only).
- **Attribution required / given?** arXiv Terms request *"Thank you to arXiv for use of its open access interoperability."* `arxiv-search.ts:125` emits only `provenance: { source: "arxiv.org" }`.
- **Rate limits / User-Agent:** Strict rate limit of **no more than 1 request every 3 seconds**, single connection. `arxiv-search.ts` has **no pacer/throttle** to enforce 1 req / 3s across concurrent callers (`L6-8` comment assumes low traffic). Sends `Strale/1.0 (support@strale.io)` (`L11`).
- **Exact quote:**
  > "metadata about arXiv e-prints [is available] under the terms of the Creative Commons Universal (CC0 1.0) Public Domain Declaration."  
  > "no more than one request every three seconds, and limit requests to a single connection at a time."

### 2.11 GDELT Project (`api.gdeltproject.org`) — **RISKY (missing required website link)**
- **Code references:** `apps/api/src/capabilities/company-news.ts:16, 44-52, 87, 129-130`; `apps/api/src/lib/free-upstreams.ts:116`
- **Active capabilities:** `company-news`
- **Terms URL & date read:** `https://gdeltproject.org/about.html` (read live 2026-12-21, HTTP 200)
- **Business / resale:** **Allowed** (unlimited commercial use and redistribution without fee).
- **Attribution required / given?** **Partially missing.** GDELT mandates both citation AND a link to `https://www.gdeltproject.org/`. `company-news.ts:130` emits `source: "GDELT Project (api.gdeltproject.org)"` without `https://www.gdeltproject.org/`.
- **Rate limits / User-Agent:** GDELT frequently returns HTTP 429; no custom `User-Agent` sent.
- **Exact quote:**
  > "all datasets released by the GDELT Project are available for unlimited and unrestricted use for any academic, commercial, or governmental use of any kind without fee. You may redistribute, rehost, republish, and mirror any of the GDELT datasets in any form. However, any use or redistribution of the data must include a citation to the GDELT Project and a link to this website (https://www.gdeltproject.org/)."

### 2.12 NCBI E-utilities / PubMed (`eutils.ncbi.nlm.nih.gov`) — **RISKY (missing mandatory disclaimer)**
- **Code references:** `apps/api/src/capabilities/pubmed-search.ts:9-12, 37-57, 95-107, 138`; `apps/api/src/lib/free-upstreams.ts:97`
- **Active capabilities:** `pubmed-search`
- **Terms URL & date read:** `https://www.ncbi.nlm.nih.gov/home/about/policies/` (read live 2026-12-21, HTTP 200)
- **Business / resale:** **Allowed** for US-government public-domain bibliographic metadata (individual abstracts may be publisher-copyrighted; `pubmed-search` returns `esummary` metadata, not abstracts).
- **Attribution required / given?** **Mandatory notice missing.** NCBI requires its Disclaimer and Copyright notice to be evident to users. `pubmed-search.ts:138` emits only `provenance: { source: "pubmed.ncbi.nlm.nih.gov" }`.
- **Rate limits / User-Agent:** 3 req/sec keyless; Strale enforces a 350ms pacer (`L37-57`) and passes `tool=strale`, `email=support@strale.io`, and `User-Agent: Strale/1.0 (support@strale.io)` (`L10-12`).
- **Exact quote:**
  > "NCBI's Disclaimer and Copyright notice must be evident to users of your service. NLM does not claim the copyright on the abstracts in PubMed; however, journal publishers or authors may."

### 2.13 Zippopotam.us / GeoNames (`api.zippopotam.us`) — **RISKY (missing GeoNames CC BY 4.0 attribution & no formal ToS)**
- **Code references:** `apps/api/src/capabilities/postal-code-lookup.ts:3, 10-12, 26, 52`; `apps/api/src/lib/free-upstreams.ts:125`
- **Active capabilities:** `postal-code-lookup`
- **Terms URL & date read:** `https://www.zippopotam.us/` (read live 2026-12-21, HTTP 200 — publishes no formal Terms of Use; relies on GeoNames data, which is CC BY 4.0 per web search on 2026-12-21).
- **Business / resale:** GeoNames CC BY 4.0 permits commercial use with attribution, but Zippopotam.us itself publishes no resale terms or SLA.
- **Attribution required / given?** **Missing GeoNames credit.** `postal-code-lookup.ts:26, 52` emits only `source: "zippopotam.us"` with no GeoNames CC BY 4.0 attribution.
- **Rate limits / User-Agent:** Unspecified; no custom `User-Agent` sent (`L12`).
- **Exact quote:** *(Zippopotam.us publishes no formal ToS text; GeoNames CC BY 4.0 requires attribution to GeoNames.)*

### 2.14 OSV.dev (`api.osv.dev`) & deps.dev (`api.deps.dev`) — **RISKY (mixed upstream NC feed + Google APIs ToS / CC BY 4.0 attribution)**
- **Code references:** `apps/api/src/capabilities/cve-lookup.ts:25, 96`; `apps/api/src/capabilities/dependency-audit.ts:98, 137`; `apps/api/src/capabilities/package-security-audit.ts:213, 390, 453, 499, 517`; `apps/api/src/lib/free-upstreams.ts:83, 102, 107`
- **Active capabilities:** `cve-lookup`, `dependency-audit`, `package-security-audit`
- **Terms URLs & date read:** `https://google.github.io/osv.dev/data/` & `https://docs.deps.dev/api/v3/` & `https://developers.google.com/terms` (read live 2026-12-21, HTTP 200)
- **Business / resale:** Generally allowed when integrated into Strale's multi-source security audit, **but** (a) OSV aggregates heterogeneous feeds including `Chainguard / Wolfi (CC-BY-NC-ND 4.0 / Chainguard License for Commercial Scanners)` — Strale does not filter out NC-licensed advisories; (b) `deps.dev` is subject to Google APIs ToS and licenses generated data under **CC BY 4.0**, yet `package-security-audit.ts:213` omits CC BY 4.0 attribution.
- **Rate limits / User-Agent:** No custom `User-Agent` sent on `cve-lookup.ts:25` or `dependency-audit.ts:98`.
- **Exact quote (`https://google.github.io/osv.dev/data/`):**
  > "Chainguard / Wolfi ( CC-BY-NC-ND 4.0 / Chainguard License for Commercial Scanners )"

### 2.15 Cert Spotter / SSLMate (`api.certspotter.com`) & crt.sh / Sectigo (`crt.sh`) — **RISKY**
- **Code references:** `apps/api/src/capabilities/cert-transparency-search.ts:6-10, 95, 111, 138, 146-147, 193`; `apps/api/src/lib/free-upstreams.ts:115`
- **Active capabilities:** `cert-transparency-search`
- **Terms URLs & date read:** `https://sslmate.com/policies/tos` & `https://sslmate.com/help/reference/ct_search_api_v1` & `https://www.sectigo.com/legal` (read live 2026-12-21, HTTP 200)
- **Business / resale:** **Not mentioned / unclear.** SSLMate's ToS are silent on commercial resale of unauthenticated CT Search API results (keyless quota is 100 hostname queries/day per IP). `crt.sh` is an unofficial, best-effort free web tool operated by Sectigo (throttled ~60 req/min/IP) with no commercial API licence. Underlying CT logs are public, so risk is primarily relying on unauthenticated free third-party indices for a paid service.
- **Attribution / UA:** Sends `USER_AGENT` (`L95`); credits Cert Spotter or `crt.sh Certificate Transparency search (Sectigo)` (`L146`).
- **Exact quote (`https://sslmate.com/policies/tos`):**
  > "Opsmate shall not be liable to you or to any third party for any modification, price change, suspension or discontinuance of the Service." *(No express commercial resale licence granted.)*

### 2.16 Hacker News Search via Algolia (`hn.algolia.com`) — **RISKY**
- **Code references:** `apps/api/src/capabilities/hacker-news-search.ts:7, 50`; `apps/api/src/lib/free-upstreams.ts:122`; `config/vendors.yaml:697-716` (verification: `unknown`)
- **Active capabilities:** `hacker-news-search`
- **Terms URL & date read:** `https://hn.algolia.com/api` & `https://hn.algolia.com/about` (read live 2026-12-21, HTTP 200 — JS-only SPA with no static ToS text; Y Combinator / Algolia terms reviewed via web search 2026-12-21).
- **Business / resale:** **Not mentioned / risky.** Algolia hosts `hn.algolia.com` as a free community service under Algolia's Acceptable Use Policy, while Y Combinator's site terms restrict commercial exploitation of Hacker News content; no explicit permission for per-call commercial API resale exists.
- **Rate limits / User-Agent:** Algolia documents 10,000 req/hr per IP.
- **Exact quote:** *(No static terms text served at `hn.algolia.com/api` or `/about` without JS; caveated.)*

### 2.17 DataCite REST API (`api.datacite.org`) — **RISKY (website ToS boilerplate vs. open CC0 metadata)**
- **Code references:** `apps/api/src/capabilities/doi-resolve.ts:9, 89, 130-133`; `apps/api/src/lib/free-upstreams.ts:84`
- **Active capabilities:** `doi-resolve`
- **Terms URL & date read:** `https://datacite.org/terms-and-conditions/` (read live 2026-12-21, HTTP 200)
- **Business / resale:** DataCite DOI metadata is published as open data (CC0) and the Public REST API is intended for discovery/reuse, **but** DataCite's general Website Terms & Conditions contain broad boilerplate prohibiting commercial exploitation and automated collection except for content "expressly made available for redistribution". Low practical risk for DOI resolution, but worth documenting.
- **Attribution / UA:** Sends `USER_AGENT` (`L89`); emits `source: "DataCite REST API"` (`L133`).
- **Exact quote:**
  > "[You must not] reproduce, duplicate, copy or otherwise exploit material on this website for a commercial purpose; redistribute material from this website except for content specifically and expressly made available for redistribution."

### 2.18 Open-Data Government APIs Missing Required Attribution / Licence Notices (CBS NL, World Bank, UK OGL v3.0, Canada OGL) — **RISKY (compliance gap, easily fixed)**
Commercial reuse and resale are **explicitly permitted** by all of these public-sector open licences, **conditional on mandatory attribution** that the current executors omit (emitting only a bare domain/source name):

| Upstream | Code References | Licence (Read 2026-12-21) | Exact Quote & Missing Element |
|---|---|---|---|
| **CBS Netherlands** (`opendata.cbs.nl`) | `nl-housing-price-index.ts:16,82`; `nl-housing-stats.ts:64,68,129`; `nl-woz-value.ts:63,119` | CC BY 4.0 (`https://www.cbs.nl/en-gb/about-us/website/copyright`) | *"Naming of the source is mandatory whenever website content is being reproduced. This means that you are obliged to state that the data were sourced from CBS."* — Executors emit only `opendata.cbs.nl/85773NED` without naming CBS / Statistics Netherlands or CC BY 4.0. |
| **World Bank** (`api.worldbank.org`) | `country-economic-indicators.ts:15,147`; `country-trade-data.ts:950,1102` | CC BY 4.0 (`worldbank.org/en/about/legal/terms-of-use-for-datasets`, timed out directly; verified via web search) | CC BY 4.0 requires appropriate credit + indicating changes. Executors emit only `api.worldbank.org` / `World Bank API` without CC BY 4.0 link or modification note. |
| **UK Companies House / The Gazette / FSA / HMRC** (`api.company-information.service.gov.uk`, `www.thegazette.co.uk`, `api.ratings.food.gov.uk`, `api.service.hmrc.gov.uk`) | `uk-companies-house-officers.ts:4,76`; `beneficial-ownership-lookup.ts:4,134`; `insolvency-check.ts:40,75,131`; `uk-gazette-notice-search.ts:24,124`; `food-safety-rating-uk.ts:4,64` | UK Open Government Licence v3.0 (`https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/`; `https://www.thegazette.co.uk/terms-and-conditions`) | *"All content is available under the Open Government Licence v3.0, except where otherwise stated. However, please note that this licence does not cover the re-use of personal data."* — OGL v3.0 requires acknowledging the source + OGL link; several executors emit only bare hostnames (`api.ratings.food.gov.uk`, `thegazette.co.uk`, `companies-house-uk`), and note the Gazette's personal-data caveat for individual insolvency notices. |
| **Corporations Canada** (`ised-isde.canada.ca`) | `canadian-company-data.ts:42,376-378` | Open Government Licence – Canada (verified via web search; `/important-notices` 404) | Requires *"Contains information licensed under the Open Government Licence – Canada"* + licence link; `canadian-company-data.ts:376-378` omits the OGL-Canada statement. |

---

## 3. UNKNOWN / UNVERIFIED (7 Upstream Services)

> Terms pages were inaccessible (HTTP 403 / temporarily suspended), silent on commercial resale, unpublished, or pending account registration. Under Strale's policy (`DEC-20261023-A`), unverified vendor data must be verified in writing before relying on it for paid resale.

### 3.1 OpenRegister.de (`api.openregister.de`) — **UNKNOWN / UNVERIFIED**
- **Code references:** `apps/api/src/capabilities/german-company-data.ts:6-8, 22, 103, 447-452`; `apps/api/src/lib/dependency-manifest.ts:276-293`; `config/vendors.yaml:275-296` (verification: `unknown`)
- **Active capabilities:** `german-company-data`
- **Terms URL & date read:** `https://openregister.de/agb` returned **HTTP 403** on 2026-12-21 (bot protection not bypassed).
- **Status:** Strale runs on the **500 free credits / rolling 30 days** plan (`german-company-data.ts:103`). No written resale permission is archived in `vendor-terms.data.json`. Attribution is emitted (`L452`). Needs direct confirmation from `founders@openregister.de`.

### 3.2 Cobalt Intelligence (`apigateway.cobaltintelligence.com`) — **UNKNOWN / UNVERIFIED**
- **Code references:** `apps/api/src/capabilities/us-company-data-cobalt.ts:10, 29, 35, 85, 111, 146-151`; `apps/api/src/lib/dependency-manifest.ts:335-345`; `config/vendors.yaml:340-360` (verification: `unknown`)
- **Active capabilities:** `us-company-data-cobalt`
- **Terms URL & date read:** `https://cobaltintelligence.com/terms-of-service` returned **HTTP 403** on 2026-12-21 (not bypassed).
- **Status:** `us-company-data-cobalt.ts:10` comments *"Founder confirmed clean redistribution rights"*, and web search notes Cobalt caters to Tier-2 data platforms, **but** `config/vendors.yaml:350-360` still marks `terms`/`redistribution` as `unknown` and no written permission is archived in `vendor-terms.data.json`. Archive the founder's confirmation or click-through ToS text to move to **OK**.

### 3.3 CBEAPI.be (`cbeapi.be`) — **UNKNOWN / UNVERIFIED (terms silent on resale)**
- **Code references:** `apps/api/src/capabilities/belgian-company-data.ts:6-9, 78-81, 193-203`; `config/vendors.yaml:998-1019` (verification: `unknown`)
- **Active capabilities:** `belgian-company-data`
- **Terms URL & date read:** `https://cbeapi.be/en/legal/terms` (last updated 16 November 2026; read live 2026-12-21, HTTP 200) & `https://cbeapi.be/en`
- **Business / resale:** **Not mentioned.** The published Terms of Service (RETINENS SRL) prohibit creating multiple accounts or circumventing daily quotas (Free: 2,500 req/day monthly snapshot; Pro/Business/Enterprise: daily updates) and state *"The Free plan can also be used to develop, test or evaluate the API before upgrading to a plan suited to your usage volume."* They neither permit nor forbid reselling API results. Attribution is emitted (`L200-203`). Confirm resale in writing or migrate to direct FPS Economy KBO Open Data.
- **Exact quote (`https://cbeapi.be/en/legal/terms`):**
  > "CBEAPI is a REST API providing access to the public data of the Crossroads Bank for Enterprises (BCE/KBO Open Data), published by the FPS Economy. ... The Service is not an official service of the FPS Economy and has no legal value." *(Silent on redistribution/resale.)*

### 3.4 Australian Business Register — ABR XML Web Services (`abr.business.gov.au`) — **UNKNOWN / UNVERIFIED**
- **Code references:** `apps/api/src/capabilities/au-company-data.ts:6, 20, 146, 184`; `apps/api/src/lib/free-upstreams.ts:31`; `config/vendors.yaml:1365-1385` (verification: `unknown`)
- **Active capabilities:** `au-company-data`
- **Terms URL & date read:** `https://abr.business.gov.au/Tools/WebServicesAgreement` (read live 2026-12-21, HTTP 200 — page displayed *"Web service registrations have been temporarily suspended. The bulk ABN Lookup dataset is still available for download on data.gov.au"* instead of the agreement text; `/Help/TermsAndConditions` returned HTTP 404).
- **Status:** While the bulk dataset on `data.gov.au` is CC BY 3.0 AU, the specific ABR XML Web Services Agreement clicked through when obtaining `ABN_LOOKUP_GUID` could not be read on 2026-12-21. No custom `User-Agent` sent.

### 3.5 France Travail (`api.francetravail.io`) & USAJOBS (`data.usajobs.gov`) — **UNKNOWN / UNVERIFIED (gated candidate paths)**
- **Code references:** `apps/api/src/capabilities/job-board-search.ts:71-72, 137, 158-161, 195-202`; `apps/api/src/lib/free-upstreams.ts:89`; `config/vendors.yaml:1323-1364` (state: `candidate`, verification: `unknown`)
- **Active capabilities:** `job-board-search` (`fr` and `us` branches refuse unless credentials are configured; live Sweden `se` branch uses JobTech CC0)
- **Status:** Both reuse licences are explicitly marked unverified in `config/vendors.yaml:1331, 1352` pending credential registration. `job-board-search.ts:161` sends `User-Agent` from `USAJOBS_USER_AGENT` as required by USAJOBS.

### 3.6 Sourcify (`sourcify.dev`) — **UNKNOWN / UNVERIFIED (no published Terms of Use)**
- **Code references:** `apps/api/src/capabilities/contract-verify-check.ts:10-11, 70, 84`; `apps/api/src/lib/dependency-manifest.ts:794-805`; `config/vendors.yaml:850-875` (`conditional`)
- **Active capabilities:** `contract-verify-check`
- **Terms URL & date read:** `https://docs.sourcify.dev/docs/api/` (read live 2026-12-21, HTTP 200)
- **Status:** Publishes no Terms of Use or dataset licence (software is MIT; project describes repository as open data). Strale returns only factual verification metadata (`contract-verify-check.ts:84`), sends `User-Agent: Strale/1.0` (`L70`), and links `https://sourcify.dev`. Low practical risk, but formally unstated.

### 3.7 WHOIS Registry Servers (port 43) & IANA RDAP (`data.iana.org`) — **UNKNOWN / UNVERIFIED (per-registry WHOIS terms)**
- **Code references:** `apps/api/src/capabilities/whois-lookup.ts:15, 27-50`; `apps/api/src/capabilities/domain-age-check.ts:14-20, 125-127, 260`; `apps/api/src/lib/rdap/domain.ts:4`; `apps/api/src/lib/free-upstreams.ts:135, 141`
- **Active capabilities:** `whois-lookup`, `domain-age-check`
- **Terms URL & date read:** `https://www.verisign.com/` (read 2026-12-21); IANA RDAP bootstrap (`https://data.iana.org/rdap/dns.json`) is open public infrastructure.
- **Status:** Over 25 distinct TLD WHOIS servers (`whois.verisign-grs.com`, `whois.pir.org`, `whois.denic.de`, `whois.iis.se`, `whois.nic.uk`, etc.) each return their own in-band Terms of Use restricting automated high-volume querying, repackaging, or commercial data compilation. Single per-request customer lookups are generally tolerated, but terms vary by registry and are not individually recorded.

---

## 4. OK (Commercial Per-Call Resale Permitted)

> All services below permit commercial per-call use on behalf of paying customers via published open-data licences, commercial API terms, or archived written permissions. Minor housekeeping notes are included inline.

### 4.1 Commercial & Community APIs with Permitted Resale

| Service & Host(s) | Code References & Capabilities | Terms URL (Read 2026-12-21) | Basis, Attribution & Technical Notes | Exact Quote |
|---|---|---|---|---|
| **Anthropic Claude API** (`api.anthropic.com`) | `apps/api/src/lib/anthropic-client.ts`; `dependency-manifest.ts:171-219` (~85 AI capabilities) | `https://www.anthropic.com/legal/commercial-terms` (HTTP 200) | **Commercial Terms** permit powering Customer applications/products for end users; forbids reselling raw API access or building competing AI models. Note §D.3 requires notifying users not to rely blindly on factual assertions. | *"Customer may not and must not attempt to (a) access the Services to build a competing product or service, including to train competing AI models or resell the Services except as expressly approved by Anthropic;"* |
| **Serper.dev** (`google.serper.dev`) | `adverse-media-check.ts:22`, `backlink-check.ts:67`, `brand-mention-search.ts:41`, `google-news-search.ts:77`, `google-search.ts:46`, `keyword-rank-check.ts:103`, `serp-analyze.ts:37`, `serp-related-questions.ts:48` | `vendor-terms.data.json:221-262` (`https://serper.dev/terms`, written permission 2026-10-27) | **Written permission** archived (`DQ-39`): value-added processed results in Strale's schema, one search per request, never raw API passthrough. Caveat: Serper grants no third-party Google rights. | *"Using Serper as an upstream source within a value-added commercial service is permitted under our standard terms. This includes returning processed results through your own per-call API."* |
| **OpenMercantil.es** (`openmercantil.es`) | `spanish-company-data.ts:27, 104, 308-319` (`spanish-company-data`) | `https://openmercantil.es/terminos-de-uso` (HTTP 200) | **CC BY 4.0.** Explicit commercial reuse permitted citing `BOE/BORME` + `OpenMercantil`; must not present as official source; max 60 req/min (free tier 200 req/day). Attribution properly emitted (`L308-319`). | *"Reutilización de los datos bajo licencia CC BY 4.0 citando la fuente: BOE/BORME y OpenMercantil como intermediario técnico."* |
| **Overture Maps Foundation (places)** (`overturemaps-us-west-2.s3.us-west-2.amazonaws.com`) | `lib/overture-places/shared.ts:4`; `places-search.ts:3-5`; `vendor-terms.data.json:318-337` (`places-search`) | `https://docs.overturemaps.org/attribution/` (verified in `vendor-terms.data.json:326-333`) | **CDLA-Permissive-2.0 / Apache-2.0 / CC0-1.0** (no OSM/ODbL data in places theme). `places-search.ts` emits per-row attribution, licence links, and NOTICE links. | *"Places is published under the CDLA Permissive 2.0 and Apache 2.0 licenses, depending on the source. It contains no OpenStreetMap data."* |
| **Have I Been Pwned** (`haveibeenpwned.com`) | `breach-exposure-check.ts:16, 114, 176-177`; `vendor-terms.data.json:281-298` (`breach-exposure-check`) | `https://haveibeenpwned.com/API/v3` (verified in `vendor-terms.data.json:289-294`) | **CC BY 4.0**; author confirms commercial bundling is permitted with attribution + link. `breach-exposure-check.ts:176-177` emits both and sends `USER_AGENT` (`L114`). | *"clear and visible attribution with a link to haveibeenpwned.com ... anywhere data from the service is used"* |
| **Alternative.me** (`api.alternative.me`) | `fear-greed-index.ts:4, 10-11, 22, 43`; `vendor-terms.data.json:300-316` (`fear-greed-index`) | `https://alternative.me/crypto/fear-and-greed-index/` (verified in `vendor-terms.data.json:308-313`) | **Permitted with attribution.** `fear-greed-index.ts:11, 43` emits attribution next to data and sends `User-Agent: Strale/1.0`. | *"Commercial use is allowed as long as the attribution is given right next to the display of the data."* |
| **Frankfurter (`api.frankfurter.dev`) & ECB (`www.ecb.europa.eu`)** | `apps/api/src/lib/fx/rates.ts:4, 105, 126, 163`; `apps/api/src/lib/fx/resolve.ts:25, 32`; `forex-history.ts:43`; `vendor-terms.data.json:402-419` (`exchange-rate`, `currency-convert`, `forex-history`) | `https://frankfurter.dev/license/` & `https://www.ecb.europa.eu/services/using-our-site/disclaimer/html/index.en.html` (HTTP 200) | Frankfurter v2 blended rates free to use. ECB allows commercial reuse with free-availability notice (`resolve.ts:25` includes it in output; minor note: ECB says to inform buyers *"both before they pay... and each time they access"*, so consider adding the note to capability descriptions too). | *"Where the information is incorporated in documents that are sold (regardless of the medium), the natural or legal person publishing the information must inform buyers, both before they pay any subscription or fee and each time they access the information taken from this website, that the information may be obtained free of charge through the ECB’s website."* |
| **npm Registry** (`registry.npmjs.org`, `api.npmjs.org`) | `npm-package-info.ts:16,89`, `package-docs.ts:188-205`, `dependency-audit.ts:230`, `package-security-audit.ts:375,543`, `social-profile-check.ts:62`, `startup-domain-check.ts:75`; `vendor-terms.data.json:3-27` | `https://docs.npmjs.com/policies/open-source-terms/` (verified in `vendor-terms.data.json:17-24`) | **Permitted** via Public API (no website crawling; individual package READMEs remain under author licences; Strale returns licence + attribution names). | *"You may replicate data from the Public Registry using the Public APIs per this Agreement."* |
| **PyPI** (`pypi.org`) | `pypi-package-info.ts:9`, `package-docs.ts:252-290`, `dependency-audit.ts:346`, `package-security-audit.ts:376,602`, `social-profile-check.ts:73`, `startup-domain-check.ts:76`; `vendor-terms.data.json:29-56` | `https://policies.python.org/pypi.org/Terms-of-Service/` (verified in `vendor-terms.data.json:45-53`) | **Permitted** via JSON API (individual package content remains under author licences; Strale returns attribution names, no contact details). | *"Registry metadata and API use are permitted subject to API terms."* |
| **OpenAlex** (`api.openalex.org`) | `academic-paper-search.ts:8,98`, `paper-details.ts:7,79-80`, `citation-graph.ts:13,82-83`; `config/vendors.yaml:634-655` | `https://help.openalex.org/` & `docs/security/2026-09-06-vendor-terms-audit.md:41` | **CC0 1.0.** Unlimited commercial reuse; Strale sends `mailto=support@strale.io` and `USER_AGENT`. Note keyless daily IP budget ($0.10/day). | *CC0 1.0 Public Domain Dedication.* |
| **Crossref** (`api.crossref.org`) | `doi-resolve.ts:8, 89, 163` (`doi-resolve`) | `https://www.crossref.org/documentation/retrieve-metadata/rest-api/` (HTTP 200) | **Permitted.** Bibliographic metadata usable for any purpose (abstracts may be publisher-copyrighted). Sends `USER_AGENT`. | *"No sign-up is required to use the REST API, and almost none of the metadata is subject to copyright, and you may use it for any purpose."* |
| **Find That Charity** (`findthatcharity.uk`) | `charity-lookup-uk.ts:23-25, 31-33, 52-54, 72, 103` (`charity-lookup-uk`) | `https://findthatcharity.uk/about` (timed out directly; verified via 360Giving / GitHub MIT + UK OGL via web search) | Aggregates UK Charity Commission / OSCR OGL v3.0 data; MIT code; sends `User-Agent: Strale/1.0`. Minor note: add OGL v3.0 attribution alongside `findthatcharity.uk`. | *Underlying UK regulatory data published under Open Government Licence v3.0; code MIT.* |
| **GLEIF** (`api.gleif.org`) | `lib/gleif.ts:3,9`, `gleif-l2-children-lookup.ts:17`, `gleif-l2-ubo-lookup.ts:16`, `lei-lookup`, `entity-resolve`; `vendor-terms.data.json:199-219` | `https://www.gleif.org/en/meta/lei-data-terms-of-use` (verified in `vendor-terms.data.json:210-216`) | **CC0 1.0.** Commercial reuse permitted; sends `STRALE_REGISTRY_USER_AGENT` (`lib/gleif.ts:9`). | *"Section II permits individual lookups through the Access Service, free of charge; data are licensed CC0 1.0."* |

### 4.2 Official Government Registries, EU Institutions & Public-Sector Open Data (All **OK**)

| Service & Host(s) | Code References & Active Capabilities | Licence / Authority (Checked 2026-12-21) | Attribution / UA / Rate-Limit Notes |
|---|---|---|---|
| **SEC EDGAR** (`data.sec.gov`, `www.sec.gov`, `efts.sec.gov`) | `us-company-data.ts:10,15-16,146`, `company-fundamentals.ts:15-16,126`, `sec-edgar-filings.ts:10-11,25,67`, `sec-filing-events.ts:128-130`, `lib/sec-ticker-map.ts:42` | US Public Domain (`https://www.sec.gov/about/webmaster-frequently-asked-questions` — *"All Government-created content on sec.gov and EDGAR public filing content are free to access and reuse."*). | Max 10 req/sec (`https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data`); Strale sends required contact `User-Agent`. |
| **openFDA** (`api.fda.gov`) | `fda-safety-search.ts:10,100` | **CC0 1.0** (`https://open.fda.gov/license/` — *"content, data, documentation, code, and related materials on openFDA is public domain and made available with a Creative Commons CC0 1.0 Universal dedication"*). | Exception: GMDN Content requires separate licence if extracted; Strale sends `USER_AGENT`. |
| **ClinicalTrials.gov** (`clinicaltrials.gov`) | `clinical-trials-search.ts:8,101` | US Federal Public Domain (`docs/security/2026-09-06-vendor-terms-audit.md:37`). | Sends `USER_AGENT` (`L101`). |
| **CPSC SaferProducts.gov** (`www.saferproducts.gov`) | `us-product-recall-search.ts:15,101` | US Federal Public Domain (CPSC open recall API). | Emits `source: "saferproducts.gov"` + primary reference (`L106`). |
| **USGS Earthquake** (`earthquake.usgs.gov`) | `usgs-earthquake-search.ts:7,54,92` | US Federal Public Domain (USGS FDSN web service). | Sends `USER_AGENT` (`L54`). |
| **FMCSA / data.transportation.gov** (`data.transportation.gov`) | `us-carrier-check.ts:44,60,162,644` | US Federal Open Data / Public Domain. | Emits `ATTRIBUTION` (`L60,644`) and sends `STRALE_REGISTRY_USER_AGENT` (`L162`). |
| **Eurostat** (`ec.europa.eu/eurostat/`) | `eurostat-data.ts:118-119,633,662-665`; `vendor-terms.data.json:78-101` | Commission Decision 2011/833/EU & CC BY 4.0 (`https://commission.europa.eu/legal-notice_en` — *"content owned by the EU on this website is licensed under the Creative Commons Attribution 4.0 International (CC BY 4.0) licence"*). | Curated allowlist enforces all third-party, non-EU geo, and trade exceptions; full DOI + disclaimer emitted (`L662`). |
| **EU VIES & EORI** (`ec.europa.eu/taxation_customs/...`), **EUR-Lex** (`publications.europa.eu`), **TED** (`api.ted.europa.eu`) | `lib/vat-providers/vies.ts:15`, `eori-validate.ts:7`, `eu-regulation-search.ts:25`, `ted-procurement.ts:6` | Commission Decision 2011/833/EU / CC BY 4.0 (`https://commission.europa.eu/legal-notice_en`). | Permitted with source credit; minor recommendation: include explicit EU/CC BY 4.0 notice in `ted-procurement.ts` and `eu-regulation-search.ts`. |
| **Brønnøysundregistrene — Brreg (Norway)** (`data.brreg.no`) | `lib/brreg-fetch.ts:14,188`, `norwegian-company-data.ts:168`, `no-bankruptcy-check.ts:72`, `lib/vat-providers/brreg.ts:14`; `vendor-terms.data.json:103-121` | **NLOD 2.0** (commercial reuse with attribution). | Attribution + `license_url` emitted via `brregProvenance`. |
| **PRH (Finland)** (`avoindata.prh.fi`) | `finnish-company-data.ts:9,42,281-288`; `vendor-terms.data.json:163-179` | **CC BY 4.0**. | Sends `STRALE_REGISTRY_USER_AGENT`; emits `license: "CC BY 4.0"` + attribution. |
| **Bolagsverket HVD (Sweden)** (`gw.api.bolagsverket.se`, `portal.api.bolagsverket.se`) | `swedish-company-data.ts:10-11,289-293` | EU High-Value Datasets Regulation (2023/138) / Swedish open data. | Emits `attribution: "Källa: Bolagsverket"` (`L293`). |
| **JobTech / Arbetsförmedlingen (Sweden)** (`jobsearch.api.jobtechdev.se`) | `job-board-search.ts:51,189-190` | **CC0 1.0**. | Emits `attribution: "Job ads from Arbetsförmedlingen (JobTech, CC0)."` (`L190`). |
| **SCB (Sweden), SSB (Norway), StatFin (Finland)** (`api.scb.se`, `data.ssb.no`, `pxdata.stat.fi`) | `nordic-statistics.ts:35-36,50-51,65-66`; `vendor-terms.data.json:339-376` | **CC0** (SCB) & **CC BY 4.0** (SSB, StatFin). | Full per-agency licence & reshaping notices emitted (`L36,51,66`). |
| **INSEE Recherche d'entreprises & BODACC (France)** (`recherche-entreprises.api.gouv.fr`, `bodacc-datadila.opendatasoft.com`) | `french-company-data.ts:8,173`, `fr-bodacc-lookup.ts:20,161`, `french-insolvency-check.ts:23,123-128` | French Open Licence (Licence Ouverte / Etalab 2.0 — commercial reuse with attribution). | Minor note: ensure Licence Ouverte 2.0 attribution string is present alongside `source`. |
| **JustizOnline Firmenbuch (Austria)** (`justizonline.gv.at`) | `austrian-company-data.ts:35,510-517` | EU HVD / IWG API, **CC BY 4.0** (token issued to Moonlighter AB 2026-08-27). | Emits `license: "CC BY 4.0"` + attribution (`L516`). |
| **Zefix & Swiss UID (Switzerland)** (`www.zefix.admin.ch`, `www.uid-wse.admin.ch`) | `providers/swiss-company-data.ts:16,91-92,223`, `lib/vat-providers/uid-ch.ts:16`; `vendor-terms.data.json:439-505` | **Written permissions** (Zefix 2026-03-20; FSO UID 2026-11-13, OPEN-BY, 20 req/min). | Attribution emitted (`swiss-company-data.ts:92`). |
| **ARES & ADIS (Czech Republic)** (`ares.gov.cz`, `adisrws.mfcr.cz`) | `cz-company-data.ts:8,13,108,293-299`, `cz-unreliable-vat-payer.ts:18,215,240`; `vendor-terms.data.json:141-161` | Czech Open Data Act 106/1999 & MF ČR written confirmation 2026-10-29. | Max 500 req/min on ARES; attribution & `User-Agent` sent (`cz-company-data.ts:108,299`). |
| **KRS (Poland)** (`api-krs.ms.gov.pl`) | `polish-company-data.ts:6,31,203-209`; `vendor-terms.data.json:123-139` | KRS Act art. 4b(2) & Polish Open Data Act art. 24(1). | Sends `STRALE_REGISTRY_USER_AGENT`; strips personal data; emits attribution (`L209`). |
| **CRO Open Data (Ireland)** (`opendata.cro.ie`) | `irish-company-data.ts:18,228-235` | **CC BY 4.0**. | Emits `source_url` & `license: "CC-BY 4.0"` (`L230,234`). |
| **Ariregister / e-Business Register (Estonia)** (`ariregister.rik.ee`) | `estonian-company-data.ts:17,171,340-346` | **CC BY 4.0**. | Sends `STRALE_USER_AGENT` (`L171`); emits `license: "CC BY 4.0"` (`L346`). |
| **Latvian Open Data & SDDA** (`data.gov.lv`, `api.viss.gov.lv`) | `latvian-company-data.ts:19,312-319`, `providers/latvian-company-data-sdda.ts:32-33,136-142` | **CC0 1.0** (`data.gov.lv`) / Latvian official free API. | Emits `license: "CC0 1.0"` & Latvian attribution (`L140,318`). |
| **Sudski registar / Sudreg (Croatia)** (`sudreg-data.gov.hr`) | `croatian-company-data.ts:11-12,185` | Croatian Open Data / EU HVD (OAuth2 free registration). | Official public register API. |
| **GEMI Open Data (Greece)** (`opendata-api.businessportal.gr`) | `greek-company-data.ts:8,76,260`; `vendor-terms.data.json:181-197` | **ODC-BY-1.0**. | Sends `STRALE_REGISTRY_USER_AGENT` (`L76`); 8 req/min quota. |
| **RPO (Slovakia)** (`api.statistics.sk`) | `slovak-company-data.ts:12,244-251` | **CC BY 4.0**. | Emits `license: "CC BY 4.0"` (`L250`). |
| **OPSI / AJPES (Slovenia)** (`podatki.gov.si`) | `slovenian-company-data.ts:20,185-192` | **CC BY 4.0**. | Emits `license: "CC BY 4.0"` (`L191`). |
| **DRCOR Open Data (Cyprus)** (`data.gov.cy`) | `cypriot-company-data.ts:229` (Tier-2 augmentation only; primary call is Openapi.com) | **CC BY 4.0** (Cyprus Open Data portal). | Note: primary call still goes through **FORBIDDEN** Openapi.com (§1.11). |
| **Kadaster BAG & RVO EP-Online (Netherlands)** (`api.bag.kadaster.nl`, `public.ep-online.nl`) | `nl-bag-address.ts:41,106`, `nl-energy-label.ts:36,41,98` | **CC Public Domain Mark 1.0** (`https://www.kadaster.nl/zakelijk/producten/adressen-en-gebouwen/bag-api-individuele-bevragingen` — *"Voor het gebruik van de gegevens uit de BAG geldt de Creative Commons Public Domain Mark v1.0"*); RVO Dutch government open data. | Free API keys; commercial reuse permitted. |
| **Singapore data.gov.sg / ACRA** (`data.gov.sg`) | `singapore-company-data.ts:19,174-182` | **Singapore Open Data Licence v1.0** (`https://data.gov.sg/open-data-licence` — *"worldwide, perpetual, royalty-free, non-exclusive licence to Use the datasets"*). | Emits `license` + `license_url` (`L181-182`). |
| **Japan NTA Corporate Number Web-API** (`api.houjin-bangou.nta.go.jp`) | `apps/api/src/lib/nta-corporate.ts:32-35,193,226,318`; `vendor-terms.data.json:58-76` | **Digital Agency Public Data License 1.0 (PDL1.0)** (commercial use permitted with Art. 6 disclaimer). | Emits exact Article 6 Japanese credit + Strale processing note (`L35,318`) and sends `STRALE_USER_AGENT` (`L226`). |

---

## Appendix: Out-of-Scope / Already Deactivated or Internal Infrastructure

1. **Already deactivated & guarded in `PROHIBITED_UPSTREAM_HOSTS` / `DEACTIVATED` (`apps/api/src/lib/vendor-terms.ts:25-49`, `auto-register.ts:33-395`):** `suggestqueries.google.com`, `api.coingecko.com`, `ip-api.com`, `internetdb.shodan.io`, `api.etherscan.io`, `api.gopluslabs.io`, `api.aviationstack.com`, `api.adzuna.com`, `hub.docker.com`, `ethereum-rpc.publicnode.com`, `rpc.ankr.com`, `eth.llamarpc.com`, `cloudflare-eth.com`, `r.jina.ai`, `enforcementtracker.com`, `patents.google.com`, `trustpilot.com`, `glassdoor.com`, `linkedin.com`, `allabolag.se`, `pricerunner.*`, `euipo.europa.eu`, `courtlistener.com`, `curia.europa.eu`, `hudoc.echr.coe.int`, `get.data.gov.lt`, `api.opensanctions.org`. (Note: `api.gopluslabs.io` and `api.etherscan.io` still receive reachability health probes from `dependency-manifest.ts:481,516`, serving no data.)
2. **Internal / platform infrastructure (not capability data upstreams):** `api.notion.com` (daily digest), `api.resend.com` (email delivery), `api.cdp.coinbase.com` & `x402.org` & `mainnet.base.org` / `sepolia.base.org` (x402 settlement), `pypistats.org` (daily ecosystem digest), `httpbin.org` & `jsonplaceholder.typicode.com` (auto-remediation probes).
3. **Caller-supplied URLs / local computation:** ~55 capabilities in `free-upstreams.ts:143-198` fetch a single URL/host/document named by the caller (`the caller's URL` / DNS / TLS / bundled SPDX & port data) and have no Strale-chosen third-party data vendor.

---

## Methodology & Caveats

- All live URL checks were performed on **2026-12-21** using honest HTTP GET requests without bypassing bot checks or CAPTCHAs.
- Pages that returned **HTTP 403** (`openregister.de/agb`, `cobaltintelligence.com/terms-of-service`, `barracudacentral.org/rbl/terms-and-conditions`, `msc.com/en/terms-of-use`, `cma-cgm.com/legal-terms`, `hapag-lloyd.com/en/meta/terms-of-use-website.html`), **HTTP 404** (`sec-api.io/terms`, `abr.business.gov.au/Help/TermsAndConditions`), **timeouts** (`worldbank.org`, `findthatcharity.uk/about`), or **JS-only/empty shells** (`receitaws.com.br`, `hn.algolia.com/about`, `nvd.nist.gov/general/terms-of-use`) are explicitly flagged wherever web-search summaries or secondary official pages were relied upon.
- This report audits **published public terms and repository records only**. If Moonlighter AB holds offline signed reseller/enterprise addenda for `Openapi.com`, `Dilisense`, `eSortcode`, `EINsearch`, `sec-api.io`, `OpenRegister`, `Cobalt Intelligence`, or `Browserless`, those agreements override the standard published clauses quoted above and should be archived in `docs/operations/vendor-permissions/` and `apps/api/src/lib/vendor-terms.data.json`.
- This is a technical compliance audit, not formal legal advice.
