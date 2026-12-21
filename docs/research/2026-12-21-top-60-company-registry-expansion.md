---
doc_type: research
type: registry
topic: top-60-company-registry-expansion
question: Which official company registries among the 60 largest economies not yet covered by Strale offer a usable non-scraping API, and in what order should Strale add them next?
date: "2026-12-21"
status: current
sources:
  - https://api.worldbank.org/v2/country/all/indicator/NY.GDP.MKTP.CD?date=2023:2025&format=json
  - https://www.imf.org/external/datamapper/NGDPD@WEO/TWN
  - https://data.gov.tw/license
  - https://data.gcis.nat.gov.tw/od/rule
  - https://data.gov.il/api/3/action/package_show?id=ica_companies
  - https://data.gov.hk/en/terms-and-conditions
  - https://data.gov.hk/en-data/api/3/action/package_show?id=hk-cr-crdata-list-addr
  - https://portal.api.business.govt.nz/
  - https://www.nzbn.govt.nz/terms-of-use/
  - https://www.data.go.kr/data/15081808/openapi.do
  - https://engopendart.fss.or.kr/
  - https://www.datos.gov.co/d/c82u-588k
  - https://creativecommons.org/licenses/by-sa/4.0/
  - https://datos.jus.gob.ar/api/3/action/package_show?id=registro-nacional-de-sociedades
  - https://creativecommons.org/licenses/by/4.0/
  - https://www.data.gov.in/government-open-data-license-india
  - https://developer.cipc.co.za/terms_conditions
  - https://developer.cipc.co.za/service_level_agreement
  - https://data.gov.ua/
  - https://developer.wathq.sa/
  - https://www.dbd.go.th/
  - https://www.mydata-ssm.com.my/
  - https://www.cac.gov.ng/
  - https://www.sunat.gob.pe/descargaPRR/mrc137_padron_reducido.html
  - https://data.egov.uz/
  - https://www.inegi.org.mx/servicios/api_denue.html
  - docs/research/2026-04-28-india-kyc-kyb-data-landscape.md
  - manifests/company-status-check.yaml
---

# Top 60 Economies: Official Company Registry Expansion Audit

**Date:** 2026-12-21  
**Scope:** Official national company registries across the 60 largest economies by nominal GDP, skipping jurisdictions already covered in `manifests/*.yaml`, excluding anything that requires web scraping, CAPTCHAs, or website logins.

## Summary & Recommended Next Additions

Auditing all 359 manifests under `manifests/*.yaml` on 2026-12-21 shows Strale already covers **36 countries** for company data — **26 of the 60 largest economies** plus 10 smaller EU economies outside the top 60.

Of the **34 uncovered economies** inside the top 60:
- **16 have an official API or official open-data feed** that does not require scraping, CAPTCHAs, or a website login.
- **18 are excluded** because the official registry offers no usable public API (web portals requiring scraping, CAPTCHAs, domestic e-ID/website logins, institutional-only G2G gateways, and/or comprehensive international sanctions). One additional boundary country (#61 Kuwait, which is #60 in World Bank data alone because the World Bank omits Taiwan) is also excluded.

**Three registries stand out as immediate, zero-cost, keyless additions (Tier 1):**

1. **Taiwan (TW, #22, USD 920.6B)** — **Best overall next addition.** MOEA's GCIS Open API (`data.gcis.nat.gov.tw`) returned live HTTP 200 JSON on 2026-12-21 with no API key and no sign-up, covering both full company master data and directors/supervisors with shareholdings. Taiwan's Open Government Data License v1.0 explicitly grants a perpetual, royalty-free copyright license for commercial products, services, and sublicensing, conditioned on attribution.
2. **Israel (IL, #27, USD 616.6B)** — **Best CKAN drop-in (same pattern as SG/IE/LV/SI).** The Israeli Corporations Authority dataset on `data.gov.il` (`ica_companies`, 735,348 records, updated daily — last modified 2026-12-20) exposes a live, free, keyless CKAN `datastore_search` JSON API with 30 fields including Hebrew and English names, status, incorporation date, address, and compliance/violation flags. One precondition: visually confirm the `data.gov.il` Terms of Use page in a browser before launch (the HTML terms URL returned HTTP 403 to our automated client on 2026-12-21).
3. **Hong Kong SAR (HK, #42, USD 427.1B)** — **Cleanest English/Chinese hub API, identity-only scope.** The Companies Registry exposes live, free, keyless JSON search endpoints on `data.cr.gov.hk` (via `data.gov.hk`) for both live local companies and registered non-Hong Kong companies, returning BRN, English and Chinese names, registered office address, company type, and incorporation date. `data.gov.hk` Terms and Conditions explicitly permit commercial reuse and distribution free of charge with attribution and indemnification. Trade-off: no dissolved companies, directors, or shareholders (those remain paid via ICRIS e-Services).

**Next wave after Tier 1 (Tier 2 — free official data, each with one solvable friction):**
4. **New Zealand (NZ, #54, USD 264.1B)** — Free official MBIE REST APIs (NZBN + Companies Register), but requires account sign-up (RealMe) and reviewing/signing the MBIE API Access Agreement (full agreement text sits behind portal login and must be checked for resale terms before launch).
5. **South Korea (KR, #13, USD 1,881.8B)** — Huge economy with two free official APIs: OpenDART (full corporate profile and filings for listed/externally audited companies) and NTS Business Registration API (real-time status/authenticity for all businesses, 1M calls/day, "no restriction on scope of permitted use"). Friction: `data.go.kr` registration typically requires Korean identity verification (Korean mobile or I-PIN), and NTS status lookup alone omits company names and addresses.
6. **Colombia (CO, #37, USD 457.1B)** — Live, free Socrata SODA JSON API (`datos.gov.co/resource/c82u-588k.json`, updated monthly, 22+ fields), but licensed under **CC BY-SA 4.0**. Legal review is needed before shipping to confirm whether Strale's per-call JSON normalization triggers ShareAlike.
7. **Argentina (AR, #24, USD 685.2B)** — Clean **CC BY 4.0** (no ShareAlike) national Registry of Companies (`datos.jus.gob.ar`, updated monthly), but `datastore_active` is `false` — requires bulk ZIP/CSV ingest and local indexing rather than a stateless live HTTP call.

---

## Methodology & Top-60 Baseline

### Baseline Economy List
Economies are ranked by 2025 nominal GDP (current USD) from the **World Bank Open Data API** (`NY.GDP.MKTP.CD`, queried 2026-12-21 at `https://api.worldbank.org/v2/country/all/indicator/NY.GDP.MKTP.CD?date=2023:2025&format=json`, excluding regional/income aggregates where `region.id == "NA"`). Because the World Bank does not publish Taiwan as a separate country entry, **Taiwan** is included using the **IMF World Economic Outlook** 2025 nominal GDP figure (~USD 920.6B, placing it #22; checked 2026-12-21 via `https://www.imf.org/external/datamapper/NGDPD@WEO/TWN`). To prevent boundary ambiguity, **Kuwait** (#60 in World Bank alone, #61 with Taiwan included, USD 157.2B) is also audited in the Excluded section.

### Existing Strale Coverage (Skipped — 26 of Top 60)
Inspection of all 359 files in `manifests/*.yaml` on 2026-12-21 identified **36 covered countries**. The **26 inside the top 60** are skipped from expansion research:

| GDP Rank | Country | 2025 GDP (USD B) | Existing Manifest(s) |
|---:|---|---:|---|
| 1 | United States (US) | 30,769.7 | `us-company-data`, `us-company-data-cobalt` |
| 3 | Germany (DE) | 5,118.5 | `german-company-data` |
| 4 | Japan (JP) | 4,435.2 | `japanese-company-data` |
| 5 | United Kingdom (GB) | 4,008.8 | `uk-company-data` |
| 7 | France (FR) | 3,379.8 | `french-company-data` |
| 9 | Italy (IT) | 2,559.4 | `italian-company-data` |
| 10 | Canada (CA) | 2,321.2 | `canadian-company-data` |
| 11 | Brazil (BR) | 2,279.9 | `brazilian-company-data` |
| 12 | Spain (ES) | 1,909.7 | `spanish-company-data` |
| 15 | Australia (AU) | 1,804.9 | `au-company-data` (`australian-company-data` currently unavailable) |
| 18 | Netherlands (NL) | 1,322.7 | `dutch-company-data` |
| 20 | Switzerland (CH) | 1,043.5 | `swiss-company-data` |
| 21 | Poland (PL) | 1,041.2 | `polish-company-data` |
| 23 | Belgium (BE) | 725.5 | `belgian-company-data` |
| 25 | Ireland (IE) | 680.8 | `irish-company-data` |
| 26 | Sweden (SE) | 676.5 | `swedish-company-data` |
| 29 | Singapore (SG) | 603.9 | `singapore-company-data` |
| 30 | Austria (AT) | 585.6 | `austrian-company-data` |
| 32 | Norway (NO) | 530.8 | `norwegian-company-data` |
| 36 | Denmark (DK) | 471.0 | `danish-company-data` |
| 41 | Romania (RO) | 431.7 | `romanian-company-data` |
| 44 | Czechia (CZ) | 391.0 | `cz-company-data` |
| 47 | Portugal (PT) | 348.6 | `portuguese-company-data` |
| 49 | Finland (FI) | 318.4 | `finnish-company-data` |
| 53 | Greece (GR) | 280.6 | `greek-company-data` |
| 55 | Hungary (HU) | 246.5 | `hungarian-company-data` |

*(Covered outside top 60, 10 countries: Slovakia, Bulgaria, Croatia, Slovenia, Lithuania [currently unavailable], Latvia, Estonia, Luxembourg, Cyprus, Malta.)*

### Ranking Criteria
The 16 non-excluded candidates are ranked on two equal-weight dimensions (each scored 1–5, combined max 10):
- **Ease of Addition (1–5):** 5 = live free per-request JSON API, zero sign-up, clear commercial resale license verified; 4 = live free API needing minor verification or free sign-up; 3 = free official data requiring bulk ingest, ShareAlike review, or foreign-signup workaround; 2 = official API exists but requires manual institutional approval, unclear/restrictive license, or per-call fees; 1 = requires local corporate entity, local payment rails, or restricted to regulated institutions.
- **Value (1–5):** Combines nominal GDP, international B2B/KYB demand, English/Latin-script usability, and field richness (status, address, directors/shareholders).

---

## Ranked Candidates (16 Economies with Official APIs or Open-Data Feeds)

| Rank | Country (GDP Rank, USD B) | Official Registry & Access Type | Cost | Sign-up | Automated Use & Resale Terms | Ease | Value | Score | Tier |
|---:|---|---|---|---|---|---:|---:|---:|---|
| 1 | **Taiwan** (#22, $920.6B) | MOEA GCIS Open API (live OData REST JSON) | Free | None (IP whitelist only for high-volume system-integration tier) | Open Gov Data License v1.0: commercial products/services & sublicensing explicitly permitted with attribution | 5 | 5 | **10** | Tier 1 |
| 2 | **Israel** (#27, $616.6B) | Corporations Authority via `data.gov.il` (live CKAN Datastore JSON) | Free | None | `other-open`; standard `data.gov.il` terms allow commercial use with attribution (HTML terms page returned 403 — confirm in browser) | 4 | 5 | **9** | Tier 1 |
| 3 | **Hong Kong SAR** (#42, $427.1B) | Companies Registry via `data.cr.gov.hk` / `data.gov.hk` (live REST JSON) | Free | None | `data.gov.hk` Terms explicitly permit free commercial distribution/reuse with attribution & indemnification (live entities only; no officers) | 5 | 4 | **9** | Tier 1 |
| 4 | **New Zealand** (#54, $264.1B) | MBIE NZBN API + Companies Register API (live REST JSON) | Free (reads) | Required (RealMe + signed MBIE API Access Agreement) | Designed for automated integration; exact third-party resale clauses sit behind portal login (unverified) | 4 | 4 | **8** | Tier 2 |
| 5 | **South Korea** (#13, $1,881.8B) | FSS OpenDART + NTS Business Reg API via `data.go.kr` (live REST JSON) | Free | Required (API key; `data.go.kr` requires KR mobile/I-PIN) | NTS: "no restriction on scope of permitted use", auto-approved, 1M/day; OpenDART: open to all, covers listed/audited firms only | 3 | 5 | **8** | Tier 2 |
| 6 | **Colombia** (#37, $457.1B) | Confecámaras RUES via `datos.gov.co` (live SODA JSON API) | Free | Optional (free `X-App-Token` raises rate limits) | **CC BY-SA 4.0**: commercial reuse allowed, **ShareAlike** risk on adapted material requires legal check | 4 | 3 | **7** | Tier 2 |
| 7 | **Argentina** (#24, $685.2B) | Registro Nacional de Sociedades via `datos.jus.gob.ar` (CKAN metadata + monthly ZIP/CSV bulk) | Free | None | **CC BY 4.0** (clean commercial resale with attribution, no ShareAlike); `datastore_active: false` so bulk ingest required | 3 | 4 | **7** | Tier 2 |
| 8 | **India** (#6, $3,909.0B) | MCA21 via `data.gov.in` (OGD API / monthly per-RoC CSVs) + GSTN (via GSPs) | Free (OGD); paid via GSP | Free API key (`data.gov.in`); GSP contract for GSTN | GODL-India allows commercial use, but MCA 2018 bulk-data guideline creates resale ambiguity; `data.gov.in` returned 403 on 2026-12-21 | 2 | 5 | **7** | Tier 3 |
| 9 | **South Africa** (#39, $449.7B) | CIPC APIVerse Hub (`developer.cipc.co.za`, OAuth 2.0 REST JSON) | Undisclosed (sandbox free) | Required + manual CIPC approval (`Basic Access`) | Terms grant a **"non-sublicensable"** license "for your benefit"; production resale requires written CIPC agreement | 2 | 4 | **6** | Tier 3 |
| 10 | **Ukraine** (#58, $214.2B) | Ministry of Justice / NAIS EDR via `data.gov.ua` (CKAN bulk XML/ZIP) | Free | None | CC BY 4.0 / CMU Res. 835; bulk dump only; wartime security redactions for defense entities; portal API returned 403 on 2026-12-21 | 2 | 3 | **5** | Tier 3 |
| 11 | **Saudi Arabia** (#19, $1,273.6B) | MoC / Thiqah Wathq CR API (`developer.wathq.sa`, REST JSON) | Paid (prepaid / monthly) | Required + **Saudi local CR/VAT entity** | Automated KYB permitted; raw data resale/redistribution prohibited; SADAD / bank payment | 1 | 4 | **5** | Tier 3 |
| 12 | **Thailand** (#31, $577.0B) | DBD BDEX / Open API (`dbd.go.th`, REST JSON) | Paid (~5 THB/item reported on BDEX) | Required (formal DBD approval + Thai ID verification) | Institutional exchange terms + PDPA; public `openapi.dbd.go.th` returned HTTP 403 on 2026-12-21; resale terms unverified | 1 | 4 | **5** | Tier 3 |
| 13 | **Malaysia** (#35, $472.7B) | SSM via MyData SSM (`mydata-ssm.com.my`, B2B API) | Paid (~RM 1–3/table; ~RM 15.30/profile) | Required (corporate onboarding & enterprise contract) | B2B KYC/onboarding use; strict Malaysia PDPA restrictions on reselling raw data/PII; resale requires enterprise agreement | 1 | 4 | **5** | Tier 3 |
| 14 | **Nigeria** (#51, $290.8B) | CAC VAS API (`cac.gov.ng`, REST JSON) | Paid (pay-per-call / institutional MoU) | Required (vetted regulated entities: banks, fintechs, CRAs, PSPs) | Strict NDPA compliance & legitimate KYB purpose; direct institutional access not open to unvetted foreign APIs | 1 | 3 | **4** | Tier 3 |
| 15 | **Peru** (#48, $334.9B) | SUNAT RUC Padrón Reducido (bulk ZIP; legal registry SUNARP has no public API) | Free | None | Tax-status bulk file only (no directors or legal form); explicit commercial resale license not published on download page | 2 | 2 | **4** | Tier 3 |
| 16 | **Uzbekistan** (#60, $169.1B) | Agency of Statistics USREO via `data.egov.uz` (open datasets; live API is inter-agency) | Free (open data) | Optional/portal key for some datasets | Open government data terms (attribution); no keyless live per-entity lookup API (commercial wrapper `orginfo.uz` requires local Payme/Click/Uzum) | 2 | 2 | **4** | Tier 3 |

---

## Detailed Findings by Ranked Candidate

### 1. Taiwan (TW) — Rank #1 (GDP #22, USD 920.6B)
- **Official Registry & API:** Administration of Commerce, Ministry of Economic Affairs (MOEA) — Government Commerce Industrial Service (GCIS) Open Data API (`https://data.gcis.nat.gov.tw/od/rule`, read 2026-12-21). Exposes public OData REST JSON/XML endpoints, including Company Basic Info (`5F64D864-61CB-4D0D-8AD9-492047CC1EA6`) and Directors & Supervisors (`4E5F7653-1B91-4DDC-99D5-468530FAE396`). Both returned HTTP 200 JSON on live test on 2026-12-21.
- **Cost:** Free (`https://data.gov.tw/license`, read 2026-12-21).
- **Sign-up:** None required for the public Open Data API endpoints. GCIS also operates a separate "System Integration API" (`系統介接API`) tier with higher quota guarantees that requires emailing a usage notification form (`資料介接使用告知書`) with an external static IP address for IP whitelisting (`https://data.gcis.nat.gov.tw/od/rule`, read 2026-12-21).
- **Terms (Automated Use & Resale):** Governed by Taiwan's **Open Government Data License, version 1.0** (`https://data.gov.tw/license`, read 2026-12-21). Section 2.1 grants *"a perpetual, worldwide, non-exclusive, irrevocable, royalty-free copyright license to reproduce, distribute, publicly transmit... compile, adapt to the Open Data provided for any purpose, including but not limited to making all kinds of Derivative Works either as products or services."* Section 2.2 explicitly permits **sublicensing**. Section 3.2 mandates explicit source attribution (failure voids the license *ab initio*). System-integration tier enforces documented rate and concurrency limits (`https://data.gcis.nat.gov.tw/od/rule`, read 2026-12-21).
- **Fields Returned (verified live 2026-12-21):**
  - *Company Basic Info:* `Business_Accounting_NO` (8-digit unified business number), `Company_Name`, `Company_Status_Desc`, `Capital_Stock_Amount`, `Paid_In_Capital_Amount`, `Share_Val`, `Equity_Amt`, `Responsible_Name`, `Company_Location` (full address), `Register_Organization_Desc`, `Company_Setup_Date` (ROC calendar), `Change_Of_Approval_Data`, `Revoke_App_Date`, `Case_Status`, `Case_Status_Desc`, `Sus_App_Date`, `Sus_Beg_Date`, `Sus_End_Date`.
  - *Directors & Supervisors:* `Person_Position_Name`, `Person_Name`, `Juristic_Person_Name`, `Person_Shareholding`.
  - *(Note: Field values are in Traditional Chinese and dates use the ROC calendar year; Strale should convert ROC dates to ISO-8601 and preserve original names.)*

### 2. Israel (IL) — Rank #2 (GDP #27, USD 616.6B)
- **Official Registry & API:** Israeli Corporations Authority (Registrar of Companies, Ministry of Justice) via `data.gov.il` CKAN API (`https://data.gov.il/api/3/action/package_show?id=ica_companies`, resource `f004176c-b85f-4542-8901-7b3176f9a054`, verified live 2026-12-21). `datastore_active: true`, containing **735,348 records**, updated daily (last modified 2026-12-20). Matches the exact CKAN `datastore_search` pattern Strale already runs for Singapore, Ireland, Latvia, and Slovenia.
- **Cost:** Free (`https://data.gov.il/api/3/action/package_show?id=ica_companies`, read 2026-12-21).
- **Sign-up:** None required. Keyless public REST JSON API.
- **Terms (Automated Use & Resale):** Package metadata reports license `Other (Open)` (`other-open`, checked via `https://data.gov.il/api/3/action/license_list`, read 2026-12-21). Secondary summaries of `data.gov.il`'s standard Terms of Use state that commercial use and value-added products are explicitly permitted with source attribution, subject to privacy laws and no misrepresentation. **Verification gap:** `https://data.gov.il/he/terms` and `https://data.gov.il/en/terms` returned HTTP 403 to our automated HTTP client on 2026-12-21, so we could not verify the verbatim terms text directly. Confirm the exact terms page in a browser before shipping.
- **Fields Returned (30 fields verified live 2026-12-21 via `datastore_search`):** 9-digit company number (`מספר חברה`), Hebrew name (`שם חברה`), English name (`שם באנגלית`), entity type (`סוג תאגיד`), status (`סטטוס חברה`), sub-status (`תת סטטוס`), description (`תאור חברה`), purpose (`מטרת החברה`), incorporation date (`תאריך התאגדות`), government company flag (`חברה ממשלתית`), restrictions (`מגבלות`), violating-company flag (`מפרה`), last annual report year (`שנה אחרונה של דוח שנתי (שהוגש)`), city, street, house number, postal code, PO box, country, care-of (`אצל`), plus 10 numeric code columns. *(Does not include directors or shareholders; those require paid extracts from the Ministry of Justice.)*

### 3. Hong Kong SAR (HK) — Rank #3 (GDP #42, USD 427.1B)
- **Official Registry & API:** Hong Kong Companies Registry open APIs listed on `data.gov.hk` (`https://data.gov.hk/en-data/api/3/action/package_show?id=hk-cr-crdata-list-addr`, read 2026-12-21):
  - Live local companies: `https://data.cr.gov.hk/cr/api/api/v1/api_builder/json/local/search` (verified HTTP 200 JSON on 2026-12-21)
  - Registered non-Hong Kong companies: `https://data.cr.gov.hk/cr/api/api/v1/api_builder/json/foreign/search`
- **Cost:** Free (`https://data.gov.hk/en/terms-and-conditions`, read 2026-12-21). *(Deep searches, director particulars, and certified filings via the separate ICRIS e-Services portal remain paid statutory searches, typically HKD 11–22 per search per `https://www.cr.gov.hk/`, read 2026-12-21.)*
- **Sign-up:** None required. Keyless public JSON API.
- **Terms (Automated Use & Resale):** Verbatim `https://data.gov.hk/en/terms-and-conditions` (read 2026-12-21): *"You are allowed to browse, download, distribute, reproduce, hyperlink to, and print the Data for both commercial and non-commercial purposes on a free-of-charge basis"* subject to: (1) complying with the Terms of Use, (2) identifying the source and acknowledging HKSAR Government / Relevant Organisations' IP ownership, (3) indemnifying the Government and Relevant Organisations against claims arising from use/reproduction/distribution, and (4) attributing the Government, Companies Registry, and `DATA.GOV.HK`. No clause prohibits commercial resale or API distribution.
- **Fields Returned (verified live 2026-12-21):** `Brn` (8-digit Business Registration Number / Unique Business Identifier), `Chinese_Company_Name`, `English_Company_Name`, `Address_of_Registered_Office`, `Company_Type`, `Date_of_Incorporation`, `Re-domiciliation_Date`. *(Scope caveat: returns **live** registered companies only; does not return dissolved companies, directors, or shareholders.)*

### 4. New Zealand (NZ) — Rank #4 (GDP #54, USD 264.1B)
- **Official Registry & API:** Ministry of Business, Innovation and Employment (MBIE) API Developer Portal (`https://portal.api.business.govt.nz/`, HTTP 200 verified 2026-12-21), hosting the **NZBN API** (all New Zealand businesses) and **Companies Register API** (incorporated companies, directors, shareholders).
- **Cost:** Free for API access and read/search queries (`https://www.nzbn.govt.nz/`, `https://www.companiesoffice.govt.nz/`, read 2026-12-21). Statutory filing fees apply only to transactional write operations (e.g., incorporations, annual returns).
- **Sign-up:** Required — RealMe login (`https://www.nzbn.govt.nz/terms-of-use/`, read 2026-12-21), developer portal subscription, OAuth / API subscription key, and a signed **MBIE API Access Agreement**.
- **Terms (Automated Use & Resale):** Explicitly designed for automated system-to-system queries. **Verification gap:** The full MBIE API Access Agreement text sits behind portal login (`https://portal.api.business.govt.nz/`), and the public support link returned HTTP 404 on 2026-12-21. Public summaries note that MBIE updated its Access Agreement clauses covering "supplying MBIE Content to third parties" and Privacy Act 2020 compliance, so founder/legal review of the agreement text during sign-up is mandatory before treating resale as cleared.
- **Fields Returned (documented, not live-tested without key):**
  - *NZBN API:* NZBN, NZCN, legal name, trading names, entity type, entity status, registered/physical/postal addresses, registration and cessation dates, ANZSIC industry codes, public contact channels.
  - *Companies Register API:* Adds company directors, shareholders, and filing metadata.

### 5. South Korea (KR) — Rank #5 (GDP #13, USD 1,881.8B)
- **Official Registry & API:** South Korea's corporate court registry (Supreme Court Internet Registry / IROS) has no free public API, so official programmatic coverage splits across two government REST APIs:
  1. **National Tax Service (NTS) Business Registration Verification & Status API** on `data.go.kr` (`https://www.data.go.kr/data/15081808/openapi.do`, HTTP 200 verified 2026-12-21).
  2. **Financial Supervisory Service (FSS) OpenDART API** (`https://engopendart.fss.or.kr/` and `https://opendart.fss.or.kr/`, HTTP 200 verified 2026-12-21), covering all listed companies (KOSPI, KOSDAQ, KONEX) and major unlisted companies subject to external audit.
- **Cost:** Both APIs are **free** (`https://www.data.go.kr/data/15081808/openapi.do`, read 2026-12-21; `https://engopendart.fss.or.kr/`, read 2026-12-21).
- **Sign-up:** Required for both.
  - *NTS (`data.go.kr`):* Auto-approved for both development and production (`개발단계: 자동승인 / 운영단계: 자동승인`), up to **1,000,000 requests/day** (`일 100만건 제한`, read 2026-12-21). **Major practical hurdle:** `data.go.kr` account creation relies on South Korean domestic identity verification (Korean mobile carrier authentication or I-PIN), which can block an overseas founder without a Korean partner or local entity.
  - *OpenDART:* Issues a 40-character `crtfc_key`; English portal exists (`https://engopendart.fss.or.kr/`), though foreign applicants without Korean verification may need to email `opendart@fss.or.kr`.
- **Terms (Automated Use & Resale):**
  - *NTS:* Metadata on `https://www.data.go.kr/data/15081808/openapi.do` (modified 2026-05-13, read 2026-12-21) explicitly lists `이용허락범위: 이용허락범위 제한 없음` ("no restriction on scope of permitted use") and real-time updates (`실시간`). Personal data of sole proprietors remains subject to Korea's Personal Information Protection Act (PIPA).
  - *OpenDART:* Open to individuals, corporations, and institutions for commercial software integration, subject to fair-use rate limits (`https://engopendart.fss.or.kr/`, read 2026-12-21). Exact verbatim redistribution/resale wording for raw API passthrough should be confirmed during `crtfc_key` registration.
- **Fields Returned:**
  - *NTS Status API (`상태조회`):* Business registration number, operating status (active / suspended / closed), tax type (general / simplified / exempt), closure date. *(Does not return company name, address, or directors.)*
  - *NTS Verification API (`진위확인`):* Boolean match confirmation given business number + opening date + representative name.
  - *OpenDART:* Corporate overview (Korean/English name, CEO name, corporate registration number, business registration number, address, homepage, incorporation date, industry code), officers/executives, major shareholders, periodic financial statements, and filings — but only for listed and externally audited corporations.

### 6. Colombia (CO) — Rank #6 (GDP #37, USD 457.1B)
- **Official Registry & API:** Confecámaras RUES (*Registro Único Empresarial y Social*) published on Colombia's Socrata open data portal (`https://www.datos.gov.co/d/c82u-588k`, live SODA JSON endpoint `https://www.datos.gov.co/resource/c82u-588k.json`, verified HTTP 200 on 2026-12-21; updated 2026-12-11). *(The separate interactive web portal `rues.org.co` has no direct real-time API.)*
- **Cost:** Free (`https://www.datos.gov.co/d/c82u-588k`, read 2026-12-21).
- **Sign-up:** None required for low-volume SODA queries; a free Socrata `X-App-Token` is recommended for higher rate limits.
- **Terms (Automated Use & Resale):** Published under **Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)** (`https://www.datos.gov.co/d/c82u-588k` and `https://creativecommons.org/licenses/by-sa/4.0/`, read 2026-12-21). Commercial use and redistribution are explicitly permitted with attribution to Confecámaras / `datos.gov.co`, **but ShareAlike requires any "Adapted Material" to be released under CC BY-SA 4.0**. Because Strale previously avoided ShareAlike datasets where possible (see [2026-10-29-open-places-data-licences.md](2026-10-29-open-places-data-licences.md)), confirm legally whether returning raw/lightly mapped JSON fields with a CC BY-SA 4.0 notice is acceptable before shipping.
- **Fields Returned (22 fields verified live 2026-12-21):** `codigo_camara`, `camara_comercio`, `matricula`, `inscripcion_proponente`, `razon_social`, `codigo_clase_identificacion`, `clase_identificacion`, `numero_identificacion`, `nit`, `digito_verificacion`, `cod_ciiu_act_econ_pri`, `fecha_matricula`, `ultimo_ano_renovado`, `fecha_vigencia`, `fecha_cancelacion`, `codigo_tipo_sociedad`, `tipo_sociedad`, `codigo_organizacion_juridica`, `organizacion_juridica`, `codigo_categoria_matricula`, `categoria_matricula`, `codigo_estado_matricula`, `estado_matricula`, `fecha_actualizacion`. *(No street addresses beyond chamber jurisdiction, and monthly batch freshness rather than real-time.)*

### 7. Argentina (AR) — Rank #7 (GDP #24, USD 685.2B)
- **Official Registry & API:** Ministry of Justice — **Registro Nacional de Sociedades (RNS)** on `datos.jus.gob.ar` (`https://datos.jus.gob.ar/api/3/action/package_show?id=registro-nacional-de-sociedades`, verified HTTP 200 on 2026-12-21; last updated 2026-12-16). *(IGJ for Buenos Aires has no public API; ARCA/AFIP web services require Argentine CUIT and fiscal digital certificates.)*
- **Cost:** Free (`https://datos.jus.gob.ar/api/3/action/package_show?id=registro-nacional-de-sociedades`, read 2026-12-21).
- **Sign-up:** None required.
- **Terms (Automated Use & Resale):** Licensed under **Creative Commons Attribution 4.0 International (CC BY 4.0)** (`https://creativecommons.org/licenses/by/4.0/`, verified in CKAN package metadata on 2026-12-21). Clean commercial reuse and resale permitted with attribution — no ShareAlike obligation. Personal data handling remains subject to Argentina's Ley 25.326.
- **Architecture Caveat (Why Tier 2, not Tier 1):** Verified `datastore_active: false` on all RNS resources on 2026-12-21. There is no live per-entity query endpoint; Strale would need to schedule a monthly bulk download of the ZIP/CSV file via the CKAN metadata API and index it in Postgres (similar to [2026-04-29-be-kbo-open-data-ingest-spec.md](2026-04-29-be-kbo-open-data-ingest-spec.md)).
- **Fields Returned (documented in RNS schema):** CUIT (11-digit tax/entity ID), `razon_social`, `tipo_societario` (S.A., S.R.L., etc.), legal/tax status, fiscal/legal address (street, province, locality, postal code), CLAE economic activity codes, and incorporation/contract date.

### 8. India (IN) — Rank #8 (GDP #6, USD 3,909.0B)
- **Official Registry & API:** Ministry of Corporate Affairs (**MCA21**) publishes per-RoC Company Master Data datasets on `data.gov.in` (OGD platform API + monthly CSVs). GSTN operates an official API portal (`developer.gst.gov.in/apiportal`), but production access is gated through accredited Indian GSPs (GST Suvidha Providers). The live `mca.gov.in` portal has no open public API and prohibits scraping/CAPTCHA bypassing. See Strale's prior deep dive: [2026-04-28-india-kyc-kyb-data-landscape.md](2026-04-28-india-kyc-kyb-data-landscape.md).
- **Cost:** Free for `data.gov.in` OGD API; GSTN via GSPs typically costs ~INR 0.50–2 per call (`docs/research/2026-04-28-india-kyc-kyb-data-landscape.md`, re-checked 2026-12-21).
- **Sign-up:** Free API key on `data.gov.in`; commercial contract with an Indian GSP for GSTN.
- **Terms (Automated Use & Resale):** `data.gov.in` datasets are published under the **Government Open Data License - India (GODL)**, which permits commercial use and value-added products with attribution (`https://www.data.gov.in/government-open-data-license-india`, note: returned HTTP 403 to our automated client on 2026-12-21). However, as documented in [2026-04-28-india-kyc-kyb-data-landscape.md](2026-04-28-india-kyc-kyb-data-landscape.md), MCA's 2018 bulk-data guideline introduces ambiguity around commercial redistribution of MCA master data, requiring written confirmation from MCA/NIC before shipping a paid derivative API. GSTN API terms restrict use to GST-compliance workflows rather than pure third-party verification resale.
- **Fields Returned (MCA Master Data):** CIN (21-char), company name, status, Registrar of Companies (RoC), category/class, authorized & paid-up capital, incorporation date, registered office address, principal business activity. *(No live director/charge updates in bulk snapshots; monthly lag.)*

### 9. South Africa (ZA) — Rank #9 (GDP #39, USD 449.7B)
- **Official Registry & API:** Companies and Intellectual Property Commission (**CIPC**) — **CIPC APIVerse Hub** (`https://developer.cipc.co.za/`, verified HTTP 200 on 2026-12-21). Currently exposes live OAuth 2.0 `Authorisation API`, `Companies API` (read-only search & retrieval), and `BO API` (beneficial ownership); Filing, XBRL, DDR, Streaming, Documents, and IPS APIs are marked "Coming Soon" (`https://developer.cipc.co.za/`, read 2026-12-21).
- **Cost:** Sandbox is free; production commercial API pricing is **not publicly disclosed** on the portal (read 2026-12-21; enquiries routed to `Data@cipc.co.za` per `https://developer.cipc.co.za/service_level_agreement`).
- **Sign-up:** Required — self-service sandbox registration, followed by manual CIPC review and approval for live production `"Basic Access"` (`https://developer.cipc.co.za/terms_conditions`, §1.7, read 2026-12-21).
- **Terms (Automated Use & Resale):** Verbatim `https://developer.cipc.co.za/terms_conditions` (§2, read 2026-12-21): CIPC grants *"a royalty-free, limited, non-exclusive, non-transferable, **non-sublicensable**, revocable license to access, copy and use the API(s) to develop, test, connect with, and support your Application **for your benefit**."* Section 5.7 prohibits unauthorized automated retrieval/indexing; the published terms even retain an unedited `[Drafting note: Please confirm how users can access the Sandbox.]` in §4.1. Commercial API resale is **not cleared** under published terms and requires written CIPC authorization.
- **Fields Returned:** Exact JSON response schema for `Companies API` is behind `guide.cipc.co.za` (SSL handshake failed on 2026-12-21) / authenticated portal login; **unverified**.

### 10. Ukraine (UA) — Rank #10 (GDP #58, USD 214.2B)
- **Official Registry & API:** Ministry of Justice / State Enterprise NAIS — **Unified State Register (EDR / USR)** published on `data.gov.ua` (CKAN portal, `https://data.gov.ua/`, read 2026-12-21). Note: the `data.gov.ua` API returned HTTP 403 to our automated client on 2026-12-21.
- **Cost:** Free (`https://data.gov.ua/`, read 2026-12-21).
- **Sign-up:** None required for CKAN open-data bulk downloads.
- **Terms (Automated Use & Resale):** Published under **CC BY 4.0** / CMU Resolution No. 835, allowing commercial reuse with attribution. However, EDR is published as bulk XML/ZIP dumps (not a stateless per-entity API), and wartime martial-law security rules withhold exact addresses, contacts, and activity codes for defense-sector and critical-infrastructure entities (verified via secondary 2026 legal reports, read 2026-12-21).
- **Fields Returned:** EDRPOU (8-digit code), legal name, short name, legal form, status, registered address (redacted for restricted entities), authorized representative/director, KVED economic activity codes, founders/UBOs (subject to martial-law filtering).

### 11. Saudi Arabia (SA) — Rank #11 (GDP #19, USD 1,273.6B)
- **Official Registry & API:** Ministry of Commerce (MoC) Commercial Registration API via **Wathq** (`https://developer.wathq.sa/`, operated by Thiqah Business Services; HTTP 200 verified 2026-12-21).
- **Cost:** **Paid** — Trial tier with limited free test calls; production uses **Basic** (monthly metered billing), **Prepaid** balance bundles, or **Enterprise** tiers, paid via bank transfer or Saudi SADAD (`https://developer.wathq.sa/`, read 2026-12-21). Exact per-call SAR prices are not publicly listed without portal login (**unknown**).
- **Sign-up:** Required — production onboarding requires a **locally registered Saudi entity** (Saudi CR + local tax/VAT registration), blocking direct sign-up by a Swedish company without a Saudi subsidiary.
- **Terms (Automated Use & Resale):** Built for automated per-request KYB/onboarding queries with strict rate limits (HTTP 429). Terms restrict use to legitimate business verification and **prohibit unauthorized resale or redistribution** of raw government registry feeds (`https://wathq.sa/`, read 2026-12-21).
- **Fields Returned (documented):** 10-digit Unified National Number (`700xxxxxxx`), main/branch CR numbers, Arabic and English trade names, status, legal form, issue dates (Gregorian/Hijri), registered capital, ISIC activity codes, owners/partners with equity percentages (`/owners/{id}`), managers/board/signatories, headquarters city and National Address.

### 12. Thailand (TH) — Rank #12 (GDP #31, USD 577.0B)
- **Official Registry & API:** Department of Business Development (**DBD**, Ministry of Commerce) operates **BDEX** (Business Data Exchange) and `openapi.dbd.go.th` (`https://www.dbd.go.th/`, read 2026-12-21). **Live test result:** `https://openapi.dbd.go.th/api/v1/juristic_person/0107544000108` returned **HTTP 403 Forbidden** on 2026-12-21.
- **Cost:** Private-sector BDEX API access is **paid** (reported at **5 THB per item/query** for modular extracts in Thai press/DBD announcements, read 2026-12-21; exact current rate card requires DBD onboarding). The public web portal (`datawarehouse.dbd.go.th`) is free for manual human lookup only and blocks bots.
- **Sign-up:** Required — formal organizational application, DBD IT Center approval, and administrator identity verification (Thai ID/laser code).
- **Terms (Automated Use & Resale):** Governed by DBD data governance rules and Thailand's PDPA; commercial resale to third-party API consumers is **not publicly documented as permitted (unverified)** and requires DBD approval.
- **Fields Returned (documented for DBD/BDEX):** 13-digit juristic person ID, Thai and English names, entity type, registration date, status, business objectives, registered address, registered and paid-up capital, authorized directors and signing conditions, shareholders (privileged tier), and multi-year financial statements.

### 13. Malaysia (MY) — Rank #13 (GDP #35, USD 472.7B)
- **Official Registry & API:** Suruhanjaya Syarikat Malaysia (**SSM**) via **MyData SSM** (`https://www.mydata-ssm.com.my/`, HTTP 200 verified 2026-12-21) and SSM Corporate Subscription Data (CSD).
- **Cost:** **Paid** — per-call / token deduction or corporate subscription. Published statutory reference fees are roughly **RM 1.00 per modular data table** (~RM 3.00 per bundled entity package) and **RM 15.30** for a non-CTC company profile (`https://www.mydata-ssm.com.my/` and `https://www.ssm.com.my/`, read 2026-12-21; enterprise API volume pricing is custom-quoted). Note: RM 15.30 (~EUR 3.20) exceeds Strale's standard €0.02–€1.00 band (see `docs/company/CHARTER.md`).
- **Sign-up:** Required — corporate account registration, B2B API agreement via MyData SSM sales, OAuth/token credentials, and prepaid wallet.
- **Terms (Automated Use & Resale):** Permitted for automated internal KYC/KYB, vendor onboarding, and compliance; **strict Malaysia PDPA restrictions** apply to reselling raw personal/director data, and third-party API resale requires explicit enterprise licensing (`https://www.mydata-ssm.com.my/`, read 2026-12-21).
- **Fields Returned (documented):** Registration number (12-digit new / legacy), company name, entity type, status, incorporation date, registered/business address, nature of business, share capital, officers/directors, shareholders, charges, and financial statement summaries (depending on paid table/profile tier).

### 14. Nigeria (NG) — Rank #14 (GDP #51, USD 290.8B)
- **Official Registry & API:** Corporate Affairs Commission (**CAC**) Value Added Services (**VAS**) API (`https://www.cac.gov.ng/`, read 2026-12-21), operated directly and via infrastructure switch partners (e.g., NIBSS).
- **Cost:** **Paid** — direct institutional MoUs are custom-priced; developer-facing VAS gateways typically charge **NGN 70–100** for basic lookup and **NGN 400–500** for full records including officers/PSCs (read 2026-12-21; official CAC direct VAS rate card not publicly posted — **exact direct price unknown**).
- **Sign-up:** Required — restricted to vetted corporate entities (banks, licensed fintechs, PSPs, credit reference agencies, super-agents) with KYB vetting, IP whitelisting, and Nigeria Data Protection Act (NDPA) compliance.
- **Terms (Automated Use & Resale):** Built for automated merchant/loan KYB verification; resale to external API consumers requires explicit CAC/switch authorization (**unverified / restricted**).
- **Fields Returned (documented):** RC/BN number, company name, company type, incorporation date, status, registered address/state, share capital, directors/officers/affiliates, Persons with Significant Control (PSC), and annual-return filing status.

### 15. Peru (PE) — Rank #15 (GDP #48, USD 334.9B)
- **Official Registry & API:** Peru's legal corporate registry (**SUNARP**) has **no open public API** (programmatic access is restricted to state PIDE interoperability and institutional subscribers; web lookups require fees for certified records). However, the tax authority **SUNAT** publishes the **Padrón Reducido del RUC** as a free bulk download (`https://www.sunat.gob.pe/descargaPRR/mrc137_padron_reducido.html`, HTTP 200 verified 2026-12-21).
- **Cost:** Free for SUNAT Padrón Reducido (`https://www.sunat.gob.pe/descargaPRR/mrc137_padron_reducido.html`, read 2026-12-21).
- **Sign-up:** None required.
- **Terms (Automated Use & Resale):** Published under Peru's Transparency and Access to Public Information framework, but the SUNAT download page does **not** carry a standardized open license (such as CC BY 4.0) explicitly clearing commercial API resale (**unclear — requires confirmation**). Also requires bulk ZIP ingest rather than live per-request API calls.
- **Fields Returned (documented):** 11-digit RUC, legal name (`Nombre o Razón Social`), taxpayer status (`Activo`, `Baja Definitiva`), domicile condition (`Habido`, `No Habido`), `Ubigeo` location code, fiscal address, and annexed branch addresses. *(No legal form, incorporation date, capital, directors, or shareholders.)*

### 16. Uzbekistan (UZ) — Rank #16 (GDP #60, USD 169.1B)
- **Official Registry & API:** Agency of Statistics maintains the Unified State Register of Enterprises and Organizations (**USREO / KTYDR**), with public open datasets hosted on `https://data.egov.uz/` (HTTP 200 verified 2026-12-21). Live per-request USREO/STIR APIs are restricted to inter-agency government platforms (`inter.egov.uz`); live REST lookup APIs are offered by private commercial aggregators such as `orginfo.uz` (paid per request via local Uzbek payment rails Payme/Click/Uzum).
- **Cost:** Free for `data.egov.uz` open datasets (`https://data.egov.uz/`, read 2026-12-21).
- **Sign-up:** None for public file downloads; portal token may be required for certain API endpoints.
- **Terms (Automated Use & Resale):** Open government data terms permit reuse with attribution to the Agency of Statistics / `data.egov.uz`, though exact per-dataset commercial resale wording varies by dataset and should be confirmed on the specific USREO dataset page before ingest (**partially verified**).
- **Fields Returned (documented):** 9-digit STIR/TIN, legal name (Uzbek/Russian), short name, status, registration date, OKED economic activity code, ownership/entrepreneurship codes (SOATO/IFEE/KFS), director full name, region/district, and registered address.

---

## Excluded Economies (18 of Top 60 + 1 Boundary Country)

Every economy below is **excluded** under the task rules because its official company registry has **no usable public API** and would require web scraping, CAPTCHAs, a website/e-ID login, an inaccessible institutional-only gateway, and/or carries comprehensive international sanctions. All portal statuses were checked on **2026-12-21**.

| GDP Rank | Country (2025 GDP) | Official Company Registry | Exclusion Reason | Source Checked (2026-12-21) |
|---:|---|---|---|---|
| 2 | **China** ($19,498.0B) | SAMR — NECIPS / GSXT (`gsxt.gov.cn`) | No official public API; website requires Chinese `+86` real-name login, behavioral CAPTCHAs (GeeTest), and routinely blocks non-Mainland IPs. | `https://www.gsxt.gov.cn/` (secondary verification 2026-12-21) |
| 8 | **Russia** ($2,561.3B) | Federal Tax Service (FNS) — EGRUL (`egrul.nalog.ru`) | No official public REST API; portal uses CAPTCHAs/anti-bot controls; state-mandated record redactions for sanctioned entities; comprehensive EU/US/UK sanctions exposure. | `https://egrul.nalog.ru/`, `https://ofac.treasury.gov/` (read 2026-12-21) |
| 14 | **Mexico** ($1,835.0B) | Secretaría de Economía — SIGER / RPC (`rpc.economia.gob.mx`) | **Legal registry excluded:** no public API; requires website login, 32 separate state fee schedules, and forbids automated extraction. *(Caveat: INEGI's **DENUE API** at `https://www.inegi.org.mx/servicios/api_denue.html` [HTTP 200 on 2026-12-21] is a free official JSON API with free token, but it is a statistical directory of physical establishments — no RFC, no legal registration status, no officers — not a company registry.)* | `https://www.inegi.org.mx/servicios/api_denue.html` (read 2026-12-21) |
| 16 | **Türkiye** ($1,602.9B) | Ministry of Trade MERSİS / TOBB TTSG (`ticaretsicil.gov.tr`) | No self-serve public API; web portal uses CAPTCHAs and login; TOBB institutional bulk/web-service feeds are high fixed-cost contracts (reportedly TRY 480,000+/year). | `https://www.ticaretsicil.gov.tr/` (read 2026-12-21) |
| 17 | **Indonesia** ($1,445.6B) | Kemenkumham — AHU Online (`ahu.go.id`) & BKPM OSS (`oss.go.id`) | No official public API; web search uses CAPTCHAs; profile downloads cost IDR 100,000–500,000 via local Indonesian payment vouchers/NPWP. | `https://ahu.go.id/`, `https://oss.go.id/` (read 2026-12-21) |
| 28 | **United Arab Emirates** ($614.4B) | Ministry of Economy NER (`ner.economy.ae`), DED Dubai, ADGM, DIFC | No public self-serve lookup APIs; NER, ADGM, and DIFC offer manual web portals only; UAE API Marketplace and Dubai Digital iPaaS require formal UAE government/enterprise onboarding. | `https://ner.economy.ae/`, `https://www.adgm.com/`, `https://www.difc.com/` (read 2026-12-21) |
| 33 | **Vietnam** ($514.7B) | MPI — National Business Registration Portal (`dangkykinhdoanh.gov.vn`) | No self-serve public API; APIs are G2G via NDXP; web portal uses manual lookup/VNeID; commercial bulk accounts cost ~VND 4.5M/month via formal BRSC agreement. | `https://dangkykinhdoanh.gov.vn/` (read 2026-12-21) |
| 34 | **Philippines** ($487.1B) | SEC Philippines (`sec.gov.ph`, `secexpress.ph`) | No official public API; manual web search (eSPARC/SEC Check) and paid manual document ordering (PHP 375–625 per digital copy) only; scraping prohibited. | `https://www.sec.gov.ph/`, `https://secexpress.ph/` (read 2026-12-21) |
| 38 | **Bangladesh** ($456.3B) | RJSC — eBRS (`app.roc.gov.bd`) | No official public API; manual web portal only with statutory document/filing fees. | `https://app.roc.gov.bd/` (read 2026-12-21) |
| 40 | **Iran** ($443.2B) | SSAA — ILENC (`ilenc.ssaa.ir` / `kateb.ir`) | No public international API; domestic authentication/anti-bot controls; comprehensive EU/US/OFAC sanctions and FATF blacklist jurisdiction. | `https://ilenc.ssaa.ir/` (secondary verification 2026-12-21) |
| 43 | **Pakistan** ($408.6B) | SECP (`secp.gov.pk`, eZfile) | No self-serve public API; direct API integration is restricted to institutional MoUs with banks and credit bureaus; public access is manual web portal only. | `https://www.secp.gov.pk/` (read 2026-12-21) |
| 45 | **Egypt** ($365.3B) | ITDA / Commercial Registry Authority & GAFI (`itda.gov.eg`) | No public developer API; web portals require local authentication/National ID and paid transactional extracts (~EGP 120–140). | `https://www.itda.gov.eg/` (read 2026-12-21) |
| 46 | **Chile** ($357.4B) | Ministry of Economy RES (*Tu Empresa en un Día*) & SII (`sii.cl`) | No open public lookup API; RES web search is behind CAPTCHAs and ClaveÚnica; SII web services require taxpayer digital certificates. | `https://www.registrodeempresasysociedades.cl/`, `https://www.sii.cl/` (read 2026-12-21) |
| 50 | **Kazakhstan** ($306.3B) | Ministry of Justice / Bureau of National Statistics (`stat.gov.kz`, `egov.kz`) | `data.egov.kz` failed DNS resolution on 2026-12-21; live BIN queries on `stat.gov.kz`, `egov.kz`, and Smart Bridge require a Kazakh Electronic Digital Signature (EDS) and NITEC approval. | `https://data.egov.kz/` (DNS error 2026-12-21), `https://stat.gov.kz/` |
| 52 | **Algeria** ($287.0B) | CNRC — SIDJILCOM (`sidjilcom.cnrc.dz`) | No official public API; paid human-user web portal subscriptions (DZD 3,000–36,000/year, non-transferable, local CIB payment). | `https://sidjilcom.cnrc.dz/` (read 2026-12-21) |
| 56 | **Iraq** ($229.2B) | Ministry of Trade Registrar of Companies (*Tasjeel*) / UR Portal (`ur.gov.iq`) | No official public API; split federal + Kurdistan Region registries; manual portal login required. | `https://tasjeel.mot.gov.iq/`, `https://ur.gov.iq/` (read 2026-12-21) |
| 57 | **Qatar** ($215.6B) | MOCI Single Window (`moci.gov.qa`) & QFC (`qfc.qa`) | No public company registry API; `data.gov.qa` publishes macro statistics rather than entity-level registry lookups; web portals only. | `https://www.moci.gov.qa/`, `https://data.gov.qa/`, `https://www.qfc.qa/` (read 2026-12-21) |
| 59 | **Morocco** ($184.0B) | OMPIC — DirectInfo (`directinfo.ma`, `ompic.ma`) | No self-serve public API; paid web portal login with credit-card/CMI basket fees per profile/document. | `https://www.directinfo.ma/`, `https://www.ompic.ma/` (read 2026-12-21) |
| 61* | **Kuwait** ($157.2B) | MOCI Kuwait (`moci.gov.kw`, Kuwait Business Center) | *(World Bank #60 boundary check.)* No official public API; e-services portal requires local Civil ID / Mobile ID login; scraping intersects Kuwait Cybercrime Law No. 63 of 2015. | `https://www.moci.gov.kw/` (read 2026-12-21) |

---

## Practical Next Steps (Decision Inputs)

This document is research evidence, not a decision record. Under `docs/company/CHARTER.md` (DEC-20260815-A), adding new capabilities requires founder approval. If approved, the lowest-friction build sequence is:

1. **Immediate keyless builds (zero vendor accounts, zero marginal cost):**
   - **Taiwan (`tw-company-data`):** Build directly against MOEA GCIS Open Data APIs (Company Basic Info + Directors/Supervisors), with required Open Government Data License v1.0 attribution and ROC-to-ISO date conversion.
   - **Hong Kong (`hk-company-data`):** Build directly against `data.cr.gov.hk` local + foreign search endpoints, explicitly documenting live-companies-only / no-officers scope and `data.gov.hk` attribution.
   - **Israel (`il-company-data`):** Confirm `data.gov.il` Terms of Use in a browser (blocked by HTTP 403 to our automated client on 2026-12-21), then build on the existing CKAN `datastore_search` pattern against resource `f004176c-b85f-4542-8901-7b3176f9a054`.
2. **Next-wave founder sign-offs (only after Tier 1):**
   - **New Zealand:** Create an MBIE developer account to read the full MBIE API Access Agreement before committing to build.
   - **Colombia:** Confirm whether CC BY-SA 4.0 ShareAlike is acceptable for per-call JSON normalization.
   - **Argentina:** Decide whether to invest in a monthly bulk-ingest Postgres table for clean CC BY 4.0 coverage of a USD 685B economy.
   - **South Korea:** Decide whether OpenDART alone (listed + externally audited corporations, similar in scope to `us-company-data` on SEC EDGAR) justifies a capability while `data.go.kr` foreign-signup remains a barrier for NTS.
