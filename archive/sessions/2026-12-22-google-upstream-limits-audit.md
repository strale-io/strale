# Upstream Technical Limits, User-Agent, Attribution & Overload-Handling Audit

- **Audit date:** 2026-12-21 (Stockholm / CET; report dated `2026-12-22` per Round 2 schedule)
- **Repository snapshot:** `strale-io/strale` (`main` @ `db10acc`, fresh isolated clone)
- **Scope:** Every active outside service called from `apps/api/src/capabilities/` and `apps/api/src/lib/` (329 active capabilities out of 361 manifests; 44 deactivated capabilities in `apps/api/src/capabilities/auto-register.ts:33-395` are excluded from active findings and noted separately in §6).
- **Method:** Static inspection of all 703 non-test TypeScript files under `apps/api/src/capabilities/` and `apps/api/src/lib/`, all 361 `manifests/*.yaml`, and official vendor/registry documentation verified via web search on **2026-12-21**. No `.env` files, keys, databases, or paid endpoints were touched.

---

## Executive Summary

Across **72 distinct active outside services** (called from 249 non-test files in `apps/api/src/capabilities/` and `apps/api/src/lib/`), Strale has strong building blocks in a few places (`takeUpstreamSlot`, `UpstreamUnavailableError`, `STRALE_USER_AGENT`, `ResultCache`), **but adoption is fragmented and five systemic defects affect most of the fleet**:

1. **Customers can be charged full price when an upstream returns HTTP 429 or 5xx (5 active capabilities swallow partial or multi-leg 429/5xx into a billable 200 response):** `citation-graph.ts:127-154` (OpenAlex), `country-economic-indicators.ts:68-70,118-137` (World Bank), `nl-housing-stats.ts:73-91` (CBS), `uk-filing-events.ts:116-122` (Companies House), and `latvian-company-data.ts:153-156` (data.gov.lv). Several more (`uk-filing-events.ts:39`, `charity-lookup-uk.ts:36-39,58-81`, `youtube-summarize.ts:184`) convert 429/5xx into a non-retryable "not found" / caller-input error.
2. **Platform-wide `429` and `Retry-After` handling is broken across almost all HTTP upstreams:**
   - `apps/api/src/lib/execution-outcome.ts:478-496` omits `429` / `rate limit` from its `transient` check, so every executor throwing a plain `Error("... HTTP 429 ...")` (40+ capabilities) is classified as `failure_class: "provider_rejected"`, **`retryable: false`** (unbilled, but marked non-retryable).
   - `apps/api/src/lib/retry.ts:114` reads `Retry-After` **only** for `@anthropic-ai/sdk` `APIError`. Every other HTTP upstream ignores `Retry-After` and blindly retries ~1.0–1.2 s later (even when the upstream asked for 60 s or enforces 3–20 s spacing).
   - `apps/api/src/lib/retry.ts:30-43` omits `HTTP 500` and requires the literal token `HTTP 429` (not `status 429`, `returned 429`, or prose `"rate-limiting"`). Twelve active capabilities throw custom 429 prose without `"HTTP 429"` and without `UpstreamUnavailableError`, so `withRetry()` **never retries them at all**.
3. **Outbound rate capping exists for only 4 of 72 active services (and only 1 is cross-replica):**
   - `takeUpstreamSlot()` (`apps/api/src/lib/db-rate-limit.ts:112-119`) is wired to **one** upstream: Swiss UID (`apps/api/src/capabilities/lib/vat-providers/rate-limit.ts:44-46`).
   - Three services have in-process-only pacers: Nominatim (`address-validate.ts:21-51`), PubMed (`pubmed-search.ts:37-59`), and `company-fundamentals.ts:99-121` (SEC XBRL only — not shared with the other 4 SEC EDGAR files). `nta-corporate.ts:21-25` caps in-flight concurrency (`MAX_IN_FLIGHT = 4`) and sets a 60 s cooldown.
   - `manifests/*.yaml` declares `known_rate_limit` on **22 active capabilities**, but it is **metadata-only** (`capability-manifest-types.ts:209`, `onboarding-gates.ts:580-590`) — zero runtime enforcement exists for any of them (SEC EDGAR, Companies House, arXiv, NVD, ReceitaWS 3/min, CVRAPI 50/day, GDELT 1/5s, GEMI 8/min, French SIRENE 7/s, OpenAlex $0.10/day anonymous pool, GLEIF 60/min, HMRC 3/s, OpenMercantil 200/day, Slovak RPO 60/min, SCB/SSB/StatFin, GitHub 60/hr unauth, etc.).
4. **Live active capabilities still hit strictly non-commercial or unpermitted free/trial tiers:** `weather-lookup.ts` calls Open-Meteo's free non-commercial host (`api.open-meteo.com`, `geocoding-api.open-meteo.com`), `barcode-lookup.ts:48` calls UPCitemdb's `/prod/trial/lookup` (100/day, 6/min), `stock-quote.ts` & `ticker-lookup.ts` call undocumented Yahoo Finance (`query1.finance.yahoo.com`), and `academic-paper-search.ts` / `paper-details.ts` / `citation-graph.ts` run keyless on OpenAlex's $0.10/day anonymous test budget instead of a free $1.00/day API key.
5. **Mandatory User-Agent, contact email, caching, and open-data attribution obligations are missed across dozens of active capabilities:**
   - **GitHub API** (mandatory `User-Agent`) is called with **no `User-Agent`** in 4 files (`github-public.ts:61-64`, `github-issues.ts:27-37`, `daily-digest/fetch-ecosystem.ts:33-41`, `daily-digest/fetch-shiplog.ts:190`).
   - **Open Food Facts** (`barcode-lookup.ts:18`) and **Sourcify** (`contract-verify-check.ts:70`) omit the mandatory contact URL/email from `User-Agent`.
   - **SEC EDGAR** uses three different contact emails across five files (`support@`, `admin@`, `hello@`). Three files still send retiring `https://strale.dev` (`cz-company-data.ts:85,108,137`, `eurostat-data.ts:633`). `dependency-health.ts:111-113` probes ~25+ upstreams with Node's default `User-Agent: node`.
   - **Mandatory attribution/licence notices are omitted** for: OpenStreetMap Nominatim (ODbL `"© OpenStreetMap contributors"`), Open Food Facts (ODbL), Open-Meteo (CC BY 4.0), openFDA (mandatory medical disclaimer + licence), arXiv (acknowledgment), Greek GEMI (ODC-BY-1.0), UK Companies House / FSA FHRS / The Gazette (Open Government Licence v3.0), World Bank WDI (CC BY 4.0), Dutch CBS (CC BY 4.0), French SIRENE/BODACC (Licence Ouverte 2.0), and `vat-validate` for Swiss UID (OPEN-BY modification/licence notice) and Norwegian Brreg (NLOD 2.0).
   - **Mandatory caching is missing** on `address-validate.ts` (Nominatim requires caching repeated queries; `address-geocode.ts` caches, `address-validate.ts` does not).

---

## Ranked Findings (Most Serious First)

### Severity Legend
- **P0 — Critical:** Customer billed for upstream 429/5xx failure, active non-commercial/trial tier violation, or systemic platform defect breaking 429/5xx retryability and `Retry-After` across the fleet.
- **P1 — High:** Missing outbound rate caps on strict-quota/banning upstreams, missing mandatory `User-Agent` / contact headers, or missing mandatory licence attribution (ODbL / CC BY 4.0 / ODC-BY / OGL / FDA disclaimer).
- **P2 — Medium:** Retry amplification (stacked retry loops), `429`/`5xx` misclassified as "not found" or `config`, missing caching on rate-limited/daily-budget upstreams, or missing `User-Agent` on non-strict APIs and health probes.
- **P3 — Low:** Inconsistent contact emails, stale `strale.dev` URLs in `User-Agent`, internal-only digest/alert client gaps.

---

### P0 — Critical Findings

#### P0-1. Five active capabilities swallow upstream `429`/`5xx` into a billable 200 response (customers charged for failed upstream legs)

In `apps/api/src/lib/execution-outcome.ts:261-297`, any executor that resolves with a non-error object is marked `billable: true` and charged. The following five active capabilities catch or ignore non-OK responses (`429`, `5xx`) on data-bearing upstream calls and return a billable output:

| Capability | File & Lines | Upstream | What Happens on HTTP 429 / 5xx |
|---|---|---|---|
| `citation-graph` | `apps/api/src/capabilities/citation-graph.ts:127-154` | OpenAlex (`api.openalex.org`) | Single-record `/works/{id}` costs \$0, while `/works?filter=cites:...` and `/works?filter=openalex_id:...` cost \$0.0001 and return `429` once the \$0.10/day anonymous IP budget is spent (`dependency-manifest.ts:576-586`). Lines 129 and 132 wrap both list calls in `.catch(() => null)`, swallowing `429`/`5xx` and returning billable `citations: [], references: [], citations_unavailable: true, references_unavailable: true`. |
| `country-economic-indicators` | `apps/api/src/capabilities/country-economic-indicators.ts:68-70, 118-137` | World Bank (`api.worldbank.org`) | `fetchIndicator()` returns `{ value: null, year: null, unavailable_reason: "HTTP 429" }` on any `!response.ok`. If even 1 of 5 parallel indicators succeeds while 4 return `429`/`5xx`, `anyAvailable` is `true` and the customer is charged full price. If all 5 fail with `429`/`5xx`, line 134 throws `"No World Bank data available... Verify the ISO country code is valid"` — non-retryable and blaming the caller. |
| `nl-housing-stats` | `apps/api/src/capabilities/nl-housing-stats.ts:73-91` | CBS OpenData (`opendata.cbs.nl`) | Checks `if (priceResp.ok)` (line 74) and `if (stockResp.ok)` (line 82) with no `else`. If one dataset returns `429`/`5xx`, the customer is charged full price with `sale_prices.history: []` or `housing_stock: null`. If both return `429`/`5xx`, line 90 throws `"No housing data found for municipality..."` (matched as caller-input `not found`, never retried). |
| `uk-filing-events` | `apps/api/src/capabilities/uk-filing-events.ts:116-122` | Companies House (`api.company-information.service.gov.uk`) | `const profile = profileResp.ok ? await profileResp.json() : null;` swallows `429`/`5xx` on the company profile leg and charges full price with `company_status: null`, `company_type: null`, `registered_address: null`, `sic_codes: null`. |
| `latvian-company-data` | `apps/api/src/capabilities/latvian-company-data.ts:153-156` | Latvian Open Data (`data.gov.lv`) | `if (!res.ok) { logWarn(...); return null; }` swallows `429`/`5xx` on the officers datastore call and resolves billably without legal representatives. |

- **Sources verified 2026-12-21:**
  - OpenAlex rate limits & budgets: `https://docs.openalex.org/how-to-use-the-api/rate-limits-and-authentication`
  - World Bank API: `https://datahelpdesk.worldbank.org/knowledgebase/articles/889392`
  - CBS OpenData: `https://www.cbs.nl/en-gb/our-services/open-data`
  - Companies House rate limiting: `https://developer-specs.company-information.service.gov.uk/guides/rateLimiting`

---

#### P0-2. Platform-wide `execution-outcome.ts` classifies plain `HTTP 429` errors (including Anthropic SDK 429s) as `provider_rejected`, `retryable: false`

- **Code:** `apps/api/src/lib/execution-outcome.ts:478-496`
  ```ts
  const transient =
    message.includes("timeout") ||
    message.includes("timed out") ||
    message.includes("aborted") ||
    message.includes("econnreset") ||
    message.includes("econnrefused") ||
    message.includes("enotfound") ||
    message.includes("socket hang up") ||
    /(?:^|\s)5\d\d\b/.test(message);
  return {
    ...base,
    failure_class: transient ? "provider_unavailable" : "provider_rejected",
    billable: false,
    retryable: transient,
    ...
  };
  ```
- **Gap:** `429`, `rate limit`, `too many requests`, and `@anthropic-ai/sdk` `APIError` (status `429`) are **absent** from `transient`. While `billable` is still `false` (not charged), any executor that throws a plain `Error` on HTTP 429 (over 40 active capabilities — including Nominatim, SEC EDGAR, Companies House, OpenAlex, arXiv, NVD, openFDA, Crossref, GDELT, Open-Meteo, ReceitaWS, CVRAPI, GEMI, HMRC, French SIRENE, GLEIF, OpenRegister, Serper, Dilisense, Sourcify, DeFiLlama, Nordic Statistics, and Anthropic SDK `RateLimitError` after retry exhaustion) is recorded as `failure_class: "provider_rejected"`, **`retryable: false`** — and `counts_against_capability: true`, which pushes healthy tools toward quality-floor quarantine on upstream throttling.
- **Additionally:** `/(?:^|\s)5\d\d\b/` fails to match parenthesised or prefixed statuses like `(503)` or `status:503`.

---

#### P0-3. Platform-wide `withRetry()` ignores `Retry-After` for every HTTP upstream except Anthropic, omits `HTTP 500`, and fails to retry 12 active capabilities on `429`

- **Code:**
  - `apps/api/src/lib/retry.ts:114-122`: `const retryAfter = error instanceof APIError ? error.headers?.get("retry-after") : null;` (`APIError` is from `@anthropic-ai/sdk`, line 9). **Every other upstream's `Retry-After` / `X-RateLimit-Reset` header is discarded.** On `429`/`503`, `withRetry()` retries after ~1.0–1.2 s regardless of whether the server sent `Retry-After: 60` (GitHub, HIBP, Resend, Notion, SCB/SSB, Companies House, OpenAlex, Sourcify).
  - `apps/api/src/lib/retry.ts:30-43`: `DEFAULT_RETRYABLE` matches `/HTTP 429/i`, `/HTTP 502/i`, `/HTTP 503/i`, `/HTTP 504/i`. **`HTTP 500` is missing**, and errors must contain the exact literal `HTTP 429` (unless throwing `UpstreamUnavailableError`).
  - `apps/api/src/lib/retry.ts:45-54`: `NON_RETRYABLE` (`/required/i`, `/invalid/i`, `/missing/i`, `/unauthorized/i`, `/api.key/i`, `/forbidden/i`, `/not found/i`, `/bad request/i`) is checked **before** `DEFAULT_RETRYABLE`, so any 429/5xx message embedding an upstream error body mentioning `"API key"` or `"invalid"` (e.g., `page-speed-test.ts:82`, `adverse-media-check.ts:330`, `google-search.ts:58`) is never retried.
- **12 active capabilities whose explicit `429` (or `5xx`) error messages do NOT match `withRetry()` and do NOT throw `UpstreamUnavailableError` (never retried on 429):**
  1. `academic-paper-search.ts:101` (`"OpenAlex is rate-limiting requests right now. Retry shortly."`)
  2. `paper-details.ts:84` (`"OpenAlex is rate-limiting requests right now. Retry shortly."`)
  3. `citation-graph.ts:87` (`"OpenAlex is rate-limiting requests right now. Retry shortly."`)
  4. `doi-resolve.ts:137` (`"Crossref is rate-limiting requests right now. Retry shortly."`)
  5. `fda-safety-search.ts:127` (`"openFDA is rate-limiting requests right now (keyless allowance is 240/minute per IP). Retry shortly."`)
  6. `clinical-trials-search.ts:105` (`"ClinicalTrials.gov is rate-limiting requests right now. Retry shortly."`)
  7. `hacker-news-search.ts:37` (`"Hacker News search (Algolia) is rate-limiting requests right now. Retry shortly."`)
  8. `breach-exposure-check.ts:118` (`"Have I Been Pwned is rate-limiting requests right now. Retry shortly."`)
  9. `danish-company-data.ts:56` (`"The Danish business registry (cvrapi.dk) is temporarily rate-limiting requests..."`)
  10. `greek-company-data.ts:83` (`"GEMI API rate limit exceeded (8 req/min). Retry after a short wait."`)
  11. `singapore-company-data.ts:63` (`"Singapore registry lookup is currently rate-limited (data.gov.sg)..."`)
  12. `slovak-company-data.ts:116` (`"Slovak RPO platform rate limit reached (60 req/min..."`)
  13. Plus `lib/vat-providers/hmrc.ts:152` (`"HMRC rate limit exceeded (3 req/sec)..."`), `nordic-statistics.ts:172,174,188,190` (`NordicStatisticsError` extends `Error`, not `UpstreamUnavailableError`, and omits `HTTP 429`/`HTTP 5xx`), `ticker-lookup.ts:17` (`"Yahoo Finance API returned ${resp.status}"` — missing `"HTTP"` so neither 429 nor 502/503/504 retries!), `lib/vat-providers/vies.ts:27-35` (`MS_MAX_CONCURRENT_REQ` / `SERVER_BUSY` / `MS_UNAVAILABLE` humanized without `HTTP 5xx`/`429`), and `lib/nta-corporate.ts:261` (`"(status ${response.status})"` — missing `"HTTP"` so 502/503/504 does not retry).

---

#### P0-4. Active commercial capabilities calling strictly non-commercial, trial, or undocumented upstream endpoints

| Capability | File & Lines | Upstream | Documented Rule (read 2026-12-21) | Gap in Code |
|---|---|---|---|---|
| `weather-lookup` | `apps/api/src/capabilities/weather-lookup.ts:3-5, 120, 252` | Open-Meteo (`api.open-meteo.com`, `geocoding-api.open-meteo.com`) | Free tier (10k/day, 5k/hr, 600/min) is **strictly non-commercial** (`https://open-meteo.com/en/terms`, `https://open-meteo.com/en/pricing`). Commercial use requires a paid plan on `customer-api.open-meteo.com` + CC BY 4.0 attribution. | Line 3 comment falsely states `"free, no key required, no rate limit for reasonable use"`. Calls free non-commercial hosts with no API key, no rate cap, no caching, no User-Agent, and no CC BY 4.0 attribution. |
| `barcode-lookup` (fallback) | `apps/api/src/capabilities/barcode-lookup.ts:48-51` | UPCitemdb (`api.upcitemdb.com/prod/trial/lookup`) | Free `/trial/` tier is capped at **100 req/day** and **6 req/min** (HTTP `429 TOO_FAST`); commercial production requires a paid DEV/PRO plan on `/v1/` with `user_key` (`https://www.upcitemdb.com/wp/docs/main/development/getting-started/`). | Hardcodes `/prod/trial/lookup` with no `user_key`, no rate cap (6/min or 100/day), no User-Agent, and no caching. |
| `stock-quote`, `ticker-lookup` | `apps/api/src/capabilities/stock-quote.ts:4, 13-21`; `ticker-lookup.ts:7-17` | Yahoo Finance (`query1.finance.yahoo.com`) | Undocumented internal Yahoo Finance API; no published rate limit or resale/commercial licence (`https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html`). | Active commercial capabilities hitting undocumented endpoint with no rate cap, no caching, inconsistent UAs (`Strale/1.0 (api; admin@strale.io)` vs `Mozilla/5.0 (compatible; Strale/1.0)`), and `ticker-lookup.ts:17` not retrying 429/5xx. |
| `academic-paper-search`, `paper-details`, `citation-graph` | `academic-paper-search.ts:8-10, 88-102`; `paper-details.ts:7-9, 79-85`; `citation-graph.ts:13-15, 80-89` | OpenAlex (`api.openalex.org`) | Keyless anonymous IP pool is limited to **\$0.10/day** (~100 searches/day); a **free API key** gives **\$1.00/day** (10× higher) and higher RPS (`https://docs.openalex.org/how-to-use-the-api/rate-limits-and-authentication`). | Sends `mailto=support@strale.io` only — **no `api_key`** (`dependency-manifest.ts:576-586` documents a real outage where anonymous budget exhausted by 02:15 UTC and returned 429 all day). No rate cap, no caching, no `X-RateLimit-*` tracking. |

---

### P1 — High Findings

#### P1-1. Outbound rate limiting is missing on 68 of 72 active services (including all 22 active manifests declaring `known_rate_limit`)

- **Code:** `apps/api/src/lib/db-rate-limit.ts:112-119` (`takeUpstreamSlot`) is called **only** for `uid-ch` (`apps/api/src/capabilities/lib/vat-providers/rate-limit.ts:44-46`). Three other services have in-process-only pacers (`address-validate.ts:21-51` for Nominatim; `pubmed-search.ts:37-59` for NCBI E-utilities; `company-fundamentals.ts:99-121` for SEC XBRL only — **not shared** with the other 4 SEC EDGAR files). `manifests/*.yaml` `known_rate_limit` is validated at onboarding (`apps/api/src/lib/onboarding-gates.ts:580-590`) but **never read at runtime**.
- **Highest-risk uncapped services with hard documented limits (verified 2026-12-21):**

| Upstream Service | Documented Limit & Consequence | Source URL (read 2026-12-21) | Active Files Calling It Without Shared Cap |
|---|---|---|---|
| **ReceitaWS** (BR) | **3 req/min** free tier → HTTP `429` | `https://receitaws.com.br/api` | `brazilian-company-data.ts:29` |
| **arXiv API** | **1 req / 3 s**, single connection → HTTP `503`/block | `https://info.arxiv.org/help/api/tou.html` | `arxiv-search.ts:100` |
| **NIST NVD CVE 2.0** | **5 req / 30 s** keyless (50/30 s with free key); 6 s sleep advised → `403`/`429` | `https://nvd.nist.gov/developers/start-here` | `cve-details.ts:34` (also no free API key!) |
| **UPCitemdb Trial** | **6 req/min**, **100 req/day** → `429 TOO_FAST` | `https://www.upcitemdb.com/wp/docs/main/development/getting-started/` | `barcode-lookup.ts:48` |
| **GEMI Open Data** (GR) | **8 req/min** → `429` | `https://opendata-api.businessportal.gr/opendata/docs/` (and `greek-company-data.ts:7`) | `greek-company-data.ts:75` |
| **SEC EDGAR** (`data.sec.gov`, `www.sec.gov`, `efts.sec.gov`) | **10 req/s combined per IP** → 10-min IP block (`403`/`429`) | `https://www.sec.gov/os/webmaster-faq#developers`, `https://www.sec.gov/os/accessing-edgar-data` | `sec-edgar-filings.ts:25,66`, `sec-filing-events.ts:129`, `us-company-data.ts:78`, `lib/sec-ticker-map.ts:148` (only `company-fundamentals.ts:99-121` paces itself in-process!) |
| **GDELT Doc 2.0** | **~1 req / 5 s** (12/min) → `429` | `https://blog.gdeltproject.org/ukraine-api-rate-limiting-web-ngrams-3-0/` | `company-news.ts:45` |
| **CVRAPI.dk** (DK) | **50 req/day** free tier → `429` / `QUOTA_EXCEEDED` | `https://cvrapi.dk/documentation` | `danish-company-data.ts:44` |
| **GitHub REST API (unauth)** | **60 req/hr per IP** (5,000/hr auth) → `403`/`429` | `https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api` | `github-repo-analyze.ts:45` (**6 calls per invocation!**), `lib/github-public.ts:61` (`github-repo-compare.ts` = 2 calls/invocation) |
| **HMRC VAT API** | **3 req/s** → `429` | `https://developer.service.hmrc.gov.uk/api-documentation/docs/reference-guide#rate-limiting` | `lib/vat-providers/hmrc.ts:130` (explicitly excluded in `vat-validate.ts:65`) |
| **French SIRENE (`recherche-entreprises`)** | **7 req/s** → `429` (caused 2026-10-05 incident in `retry.ts:155`) | `https://recherche-entreprises.api.gouv.fr/docs/` | `french-company-data.ts:32` |
| **OpenMercantil** (ES) | **200 req/day** free tier → `429` | `https://openmercantil.es/` (and `spanish-company-data.ts:110`) | `spanish-company-data.ts:104` (2 calls per invocation!) |
| **SCB / SSB / StatFin** | SCB **10 req / 10 s**; SSB **30 req/min**; StatFin conservative PxWeb → `429` | `https://www.scb.se/en/services/open-data-api/`, `https://www.ssb.no/en/api` | `nordic-statistics.ts:169` (2 calls per invocation!) |
| **GLEIF API** | **60 req/min** → `429` | `https://www.gleif.org/en/lei-data/gleif-api` | `lib/gleif.ts`, `gleif-l2-ubo-lookup.ts:39,54,99` (up to 4 calls/invocation!), `gleif-l2-children-lookup.ts:34,49,95` |
| **Slovak RPO** | **60 req/min** → `429` | `https://api.statistics.sk/rpo/v1` (and `slovak-company-data.ts:116`) | `slovak-company-data.ts:107` (2 calls per invocation!) |
| **Bolagsverket HVD** (SE) | **60 req/min** (20 req/s burst) → `429` | `https://bolagsverket.se/apierochoppna/vardefulladatamangder` | `swedish-company-data.ts:198` |
| **PRH YTJ v3** (FI) | **~60 req/min** soft limit → `429` | `https://avoindata.prh.fi/opendata-ytj-api/v3/schema?lang=en` | `finnish-company-data.ts:41,143` |
| **Companies House** (UK) | **600 req / 5 min** (2 req/s avg) → `429` | `https://developer-specs.company-information.service.gov.uk/guides/rateLimiting` | 6 capabilities (`uk-company-data.ts` = 3 calls/inv, `uk-filing-events.ts` = 3 calls/inv, `uk-companies-house-officers.ts`, `uk-disqualified-director-check.ts`, `beneficial-ownership-lookup.ts`, `insolvency-check.ts`) |
| **Cert Spotter / crt.sh** | Cert Spotter **100 req/hr** free; crt.sh **~60 req/min** → `429`/`502` | `https://sslmate.com/help/reference/ct_search_api_v1` | `cert-transparency-search.ts:111,138` |
| **openFDA** | **240 req/min**, **1,000 req/day** keyless (120k/day w/ free key) → `429` | `https://open.fda.gov/apis/authentication/` | `fda-safety-search.ts:99` (no free API key!) |
| **ClinicalTrials.gov v2** | **~50 req/min** soft guideline → `429` | `https://clinicaltrials.gov/data-api/api` | `clinical-trials-search.ts:100` |
| **Estonian Äriregister** | **1 concurrent query**, 50k/day (20/min docs) | `https://ariregister.rik.ee/eng` | `estonian-company-data.ts:170` |
| **ARES** (CZ) | **500 req/min**, warns against parallel automated bursts | `https://ares.gov.cz/stranky/vyvojar-info` (`vendor-terms.data.json:156`) | `cz-company-data.ts:84,107,136` |
| **Notion API** (`lib/`) | **3 req/s** avg (180/min) → `429` + `Retry-After` | `https://developers.notion.com/reference/request-limits` | `lib/daily-digest/fetch-notion.ts:55,83,138,161`, `fetch-shiplog.ts:58,86` |
| **Resend API** (`lib/`) | **10 req/s** per team (no burst) → `429` + `Retry-After` | `https://resend.com/docs/api-reference/rate-limit` | `lib/daily-digest/send.ts:19` + 5 SDK callers (`activation-emails.ts`, `alerting.ts`, etc.) |
| **Nominatim & PubMed (in-process only)** | Nominatim **1 req/s**; PubMed **3 req/s** | `https://operations.osmfoundation.org/policies/nominatim/`, `https://www.ncbi.nlm.nih.gov/books/NBK25497/` | `address-validate.ts:21-51` and `pubmed-search.ts:37-59` pace in-process only (not DB-backed via `takeUpstreamSlot`, so multiple replicas double the rate). |

---

#### P1-2. Mandatory `User-Agent` (or required contact email/URL inside `User-Agent`) is missing on 6 strict upstreams

| Upstream | Documented Rule (read 2026-12-21) | Source URL | File & Line | Actual Header Sent |
|---|---|---|---|---|
| **GitHub REST API** | **Mandatory `User-Agent`** (app name or GitHub username; requests without one are rejected). | `https://docs.github.com/en/rest/using-the-rest-api/getting-started-with-the-rest-api#user-agent` | `capabilities/lib/github-public.ts:61-64` (`github-repo-compare`), `lib/github-issues.ts:27-37`, `lib/daily-digest/fetch-ecosystem.ts:33-41`, `lib/daily-digest/fetch-shiplog.ts:190` | **NONE** (Node sends default `User-Agent: node`). |
| **Open Food Facts** | **Mandatory custom `User-Agent`** with contact email or URL (`AppName/Version (contact@...)`); unidentified UAs risk blocking. | `https://openfoodfacts.github.io/openfoodfacts-server/api/` | `capabilities/barcode-lookup.ts:18` | `"StraleAPI/1.0"` (**no contact email or URL**). |
| **Sourcify** | **Mandatory descriptive `User-Agent`** with project identity, version, and contact URL/email; generic UAs risk blocking. | `https://docs.sourcify.dev/docs/api/` | `capabilities/contract-verify-check.ts:70` & `lib/dependency-health.ts:111-113` | `"Strale/1.0"` (**no contact URL/email**); probe sends **NONE**. |
| **PyPI JSON API** | Recommends identifying `User-Agent` on API requests (`vendor-terms.data.json:51`). | `https://docs.pypi.org/api/` | `capabilities/pypi-package-info.ts:11`, `dependency-audit.ts:346`, `package-security-audit.ts:602` | **NONE** (only `package-docs.ts:72` & `social-profile-check.ts:143` send `STRALE_USER_AGENT`). |
| **npm Registry API** | Same public API hygiene; `package-docs.ts` and `dependency-manifest.ts` send `STRALE_USER_AGENT`, others do not. | `https://docs.npmjs.com/policies/open-source-terms/` | `capabilities/npm-package-info.ts:16,89`, `dependency-audit.ts:230`, `package-security-audit.ts:543`, `lib/daily-digest/fetch-ecosystem.ts:80` | **NONE**. |
| **USAJOBS API** | Requires `User-Agent` set to the **registered email address** (`Authorization-Key` + `Host: data.usajobs.gov` + `User-Agent: <email>`). | `https://developer.usajobs.gov/api-reference/` | `capabilities/job-board-search.ts:158-163` | Reads `process.env.USAJOBS_USER_AGENT ?? ""` (good if env is set to exact registered email; verify env var matches registration, and note `Host` header is omitted — HTTP/1.1 fetch sets `Host` automatically from URL). |

---

#### P1-3. Mandatory attribution / licence / disclaimer text is missing in active capability outputs

| Upstream | Required Attribution / Licence / Disclaimer | Source URL (read 2026-12-21) | Active Files Missing It |
|---|---|---|---|
| **OpenStreetMap Nominatim** | **ODbL**: `"© OpenStreetMap contributors"` + licence link wherever data is presented. | `https://operations.osmfoundation.org/policies/nominatim/` | `address-geocode.ts:177-180`, `address-validate.ts:117-137` (only `provenance.source: "openstreetmap-nominatim"`). |
| **Open Food Facts** | **ODbL**: Credit Open Food Facts + ODbL licence reference. | `https://world.openfoodfacts.org/terms-of-use` | `barcode-lookup.ts:97-123` (only `source: "open_food_facts"` / `provenance.source: "world.openfoodfacts.org"`). |
| **Open-Meteo** | **CC BY 4.0**: Visible Open-Meteo credit + CC BY 4.0 licence link. | `https://open-meteo.com/en/terms` | `weather-lookup.ts:281-298` (only `provenance.source: "api.open-meteo.com"`). |
| **openFDA** | **Mandatory FDA disclaimer** (`"Do not rely on openFDA to make decisions regarding medical care..."`, returned in `meta.disclaimer`) + `meta.license`. | `https://open.fda.gov/license/` | `fda-safety-search.ts:43-47, 150-163` discards `meta.disclaimer` and `meta.license`. |
| **arXiv API** | Requested acknowledgment: `"Thank you to arXiv for use of its open access interoperability."` | `https://info.arxiv.org/help/api/tou.html` | `arxiv-search.ts:117-126` (only `provenance.source: "arxiv.org"`). |
| **GEMI Open Data (Greece)** | **ODC-BY-1.0**: Commercial reuse requires attributing GEMI / ΓΕΜΗ and linking ODC-BY-1.0 (`vendor-terms.data.json:193`). | `https://opendata.businessportal.gr/license/` | `greek-company-data.ts:258-265` emits **no** `attribution` or `license` field (only `source: "opendata-api.businessportal.gr"`). |
| **UK Companies House, FSA FHRS, The Gazette** | **Open Government Licence v3.0 (OGL)**: Must acknowledge source and link OGL v3.0 (`Contains public sector information licensed under the Open Government Licence v3.0`). | `https://developer-specs.company-information.service.gov.uk/guides/gettingStarted`, `https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/` | `uk-company-data.ts:232-238`, `uk-companies-house-officers.ts:76`, `uk-disqualified-director-check.ts:74,111,148`, `uk-filing-events.ts:157`, `beneficial-ownership-lookup.ts:134,184`, `insolvency-check.ts:71,95,131`, `food-safety-rating-uk.ts:64`, `uk-gazette-notice-search.ts:123` (none emit OGL v3.0). |
| **World Bank WDI** | **CC BY 4.0**: Credit World Bank + CC BY 4.0 link + indicate modifications. | `https://datacatalog.worldbank.org/public-licenses#cc-by` | `country-economic-indicators.ts:146-152`, `country-trade-data.ts:1101` (no CC BY 4.0 licence/link). |
| **CBS OpenData (Netherlands)** | **CC BY 4.0**: Credit Statistics Netherlands (CBS) + CC BY 4.0 licence link. | `https://www.cbs.nl/en-gb/our-services/open-data` | `nl-housing-price-index.ts:82`, `nl-housing-stats.ts:129`, `nl-woz-value.ts:119` (no CC BY 4.0 licence/link). |
| **Swiss UID Register (`vat-validate`)** | **OPEN-BY written permission condition** (`vendor-terms.data.json:452,461`): name UID register (FSO) as source **and indicate any modification / OPEN-BY**. | `https://statistik.admin.ch/en/asset/24605175` | `vat-validate.ts:207-216` & `vat-providers/uid-ch.ts:94` emit `source: "uid-wse.admin.ch (Swiss Federal Statistical Office)"` but omit `license: "OPEN-BY"` and modification notice. |
| **Brønnøysundregistrene (`vat-validate`)** | **NLOD 2.0**: Credit Brreg + NLOD 2.0 licence (`vendor-terms.data.json:117`). | `https://www.brreg.no/en/use-of-data-from-the-bronnoysund-register-centre/datasets-and-api/` | `vat-providers/brreg.ts:88-96` & `vat-validate.ts:207-216` omit NLOD 2.0 licence/link (whereas `lib/brreg-fetch.ts:187-189` includes it for company/bankruptcy lookups). |
| **French SIRENE & BODACC** | **Licence Ouverte 2.0 (Etalab)**: Attribute source + date of last update. | `https://www.etalab.gouv.fr/licence-ouverte-open-licence/` | `french-company-data.ts:173-176`, `fr-bodacc-lookup.ts:161`, `french-insolvency-check.ts:123` (only hostname/URL, no Etalab licence or INSEE/DILA credit). |

*(Positive examples already done well: `lib/nta-corporate.ts:33-35,318`, `eurostat-data.ts:120,662`, `nordic-statistics.ts:36,51,66,194`, `places-search.ts:86-94,120-130`, `swedish-company-data.ts:293-295`, `finnish-company-data.ts:287-291`, `lib/brreg-fetch.ts:187-189`, `austrian-company-data.ts:516-518`, `estonian-company-data.ts:346-348`, `irish-company-data.ts:234-236`, `slovak-company-data.ts:250-252`, `slovenian-company-data.ts:191-193`, `singapore-company-data.ts:181-183`, `spanish-company-data.ts:315-318`, `breach-exposure-check.ts:176-177`, `fear-greed-index.ts:11,43`, `package-docs.ts:249,290`, `us-carrier-check.ts:60,644`.)*

---

### P2 — Medium Findings

#### P2-1. Upstream `429`/`5xx` misclassified as "not found" or `config` error (non-retryable, wrong fault)

1. **`uk-filing-events.ts:39, 80-83`:** `searchCompany()` does `if (!resp.ok) return null;`. A Companies House `429` or `503` throws `"No UK company found matching..."`, classified as `caller_input` and never retried.
2. **`charity-lookup-uk.ts:36-39, 58-81`:** On Scottish charity fallback (line 36) and name search (line 58), any `429`/`5xx` falls through to `"Charity not found..."` or `"Name search is not available via free APIs"` — never retried, misreported to caller.
3. **`youtube-summarize.ts:184, 35`:** `if (!captionRes.ok) return null;` converts YouTube `429`/`5xx` into `"Could not fetch transcript. The video may not have captions available."` — never retried.
4. **`adverse-media-check.ts:330`:** When both Dilisense and Serper fail with `429`/`5xx`, throws `"Adverse media screening unavailable: both Dilisense and Serper APIs failed. Configure DILISENSE_API_KEY or SERPER_API_KEY."` — hits `retry.ts:50` `NON_RETRYABLE` (`/api.key/i`) and `transaction-failure-taxonomy.ts:127` (`CONFIG_ENV_RE`), suppressing retry and filing a transient outage as `config`.
5. **`sec-filing-events.ts:134-136`:** On `429`/`5xx`, throws `"SEC EDGAR returned HTTP 429 for CIK ... The company may not exist in the SEC database."` — misleading caller message + `outcomeFromError()` marks `429` non-retryable.
6. **`sec-edgar-filings.ts:71`:** SEC EDGAR signals fair-access throttling with `403` as well as `429`. Line 71 puts `"HTTP 403"` in a plain `Error` message — which the circuit breaker reads as `auth_expired` (30-min suspension, per `upstream-result.ts:192`) and `withRetry` does not retry. (`company-fundamentals.ts:223-229` already fixed this exact bug — `sec-edgar-filings.ts` did not.)
7. **`vat-providers/uid-ch.ts:66-70`:** Throws plain `Error("Swiss UID register returned an error: HTTP 429.")` — `outcomeFromError()` classifies `429` as `provider_rejected`, `retryable: false`.

---

#### P2-2. Missing caching where upstreams require or strongly recommend it

1. **Nominatim — `address-validate.ts` has ZERO caching** (`address-validate.ts:57-138`), even though Nominatim's Usage Policy explicitly requires caching repeated queries to avoid automatic blocks (`https://operations.osmfoundation.org/policies/nominatim/`). Sibling `address-geocode.ts:28-32` caches for 15 min via `ResultCache`, and the two don't share a cache.
2. **Daily-quota / strict-rate registries with ZERO caching:**
   - `danish-company-data.ts` (CVRAPI: 50 req/day)
   - `spanish-company-data.ts` (OpenMercantil: 200 req/day)
   - `brazilian-company-data.ts` (ReceitaWS: 3 req/min)
   - `greek-company-data.ts` (GEMI: 8 req/min)
   - `croatian-company-data.ts` (Sudreg refreshes only once daily — `https://sudreg-data.gov.hr/` explicitly advises against repeated same-day queries)
   - `nordic-statistics.ts` (re-fetches table metadata GET on **every single call** before the data POST, doubling load against SCB's 10 req/10s and SSB's 30 req/min limits!)
   - `cve-details.ts` (NVD 5 req/30s keyless; CVE records change slowly)
   - `academic-paper-search.ts`, `paper-details.ts`, `citation-graph.ts` (OpenAlex \$0.10/day budget)
   - `weather-lookup.ts` (`resolvePlace` geocoding makes up to 8 uncached geocoder calls per invocation)
   - `pypi-package-info.ts`, `npm-package-info.ts`, `package-docs.ts` (PyPI recommends conditional requests / `ETag` caching per `vendor-terms.data.json:51` — none sent).
3. **Triplicated SEC `company_tickers.json` caches:** `lib/sec-ticker-map.ts:45` (24h), `sec-edgar-filings.ts:16` (24h), and `company-fundamentals.ts:42` (1h) each maintain independent caches of the same ~800 KB file instead of sharing `lib/sec-ticker-map.ts`.
4. **Unbounded cache in `vat-validate.ts:50`:** `new Map<string, CachedResult>()` has a 48h sweep but no `maxEntries` bound (unlike `ResultCache`).

---

#### P2-3. Retry amplification (stacked retries doubling load on throttled upstreams)

1. **`us-company-data.ts:71-89`:** Inner `withRetry(maxRetries: 1, baseDelayMs: 400)` stacks under outer `executeWithTransientRetry(maxRetries: 1, baseDelayMs: 1000)` → up to **4 attempts in <2 s** against SEC EDGAR on `429`/`502`/`503`/`504`.
2. **`vat-providers/vies.ts:67-107`:** Inner 2-attempt loop (2 s delay) stacks under outer `executeWithTransientRetry` → up to **4 attempts** on VIES `502`/`503`/`504` or `429`.
3. **`lib/openapi-resolver.ts:717-728`:** Inner 2-attempt loop (200 ms delay on `5xx`) stacks under outer `executeWithTransientRetry` → up to **4 attempts** on Openapi.com `5xx` (while `429` gets 0 inner retries and ignores `Retry-After`).
4. **`capabilities/lib/web-provider.ts:694-748`:** Inner `maxRetries = 2` loop retries Browserless `429` and `5xx` without reading `Retry-After`, stacked under outer `executeWithTransientRetry` → up to **4 Browserless attempts**.
5. **`lib/dependency-health.ts:60-68, 169-172`:** Comment on line 28 says `"rate limit. Don't retry on these"`, yet line 60 only marks `401`/`403` fatal — **not `429`**. A `429` probe therefore sleeps 5 s and fires a second probe against the throttled upstream.

---

#### P2-4. Missing `User-Agent` across 40+ active non-strict upstream APIs and `dependency-health.ts` probes

While these upstreams do not formally reject missing `User-Agent` headers today, `apps/api/src/lib/user-agent.ts:4-5` states Strale's own standard: *"Every request we make to a registry, vendor or customer-named site says who we are and where to read about us."* The following active files send **no `User-Agent`** (falling back to Node's default `User-Agent: node`):

- **Health probes (`lib/dependency-health.ts:111-113`):** Only 4 of ~29 active providers (`npm`, `pypi`, `sec-edgar`, `sec-ticker-index`) pass `extraProbeHeaders["User-Agent"]` in `dependency-manifest.ts`. The other ~25 (including Sourcify, arXiv, NVD, OpenAlex, PubMed, Companies House, GLEIF, Brreg, USGS) are probed without a Strale `User-Agent`.
- **Company / tax registries:** All 6 Companies House files (`uk-company-data.ts`, `uk-companies-house-officers.ts`, `uk-disqualified-director-check.ts`, `uk-filing-events.ts`, `beneficial-ownership-lookup.ts`, `insolvency-check.ts`), `swedish-company-data.ts`, `french-company-data.ts`, `fr-bodacc-lookup.ts`, `french-insolvency-check.ts`, `brazilian-company-data.ts`, `german-company-data.ts`, `spanish-company-data.ts`, `irish-company-data.ts`, `latvian-company-data.ts`, `providers/latvian-company-data-sdda.ts`, `singapore-company-data.ts`, `slovak-company-data.ts`, `slovenian-company-data.ts`, `croatian-company-data.ts`, `austrian-company-data.ts`, `belgian-company-data.ts`, `canadian-company-data.ts`, `au-company-data.ts`, `providers/swiss-company-data.ts`, `lib/openapi-resolver.ts`, `cz-unreliable-vat-payer.ts`, `eori-validate.ts`, all 4 `lib/vat-providers/{vies,hmrc,uid-ch,brreg}.ts`.
- **Other public APIs:** `gleif-l2-ubo-lookup.ts` & `gleif-l2-children-lookup.ts` (despite `lib/gleif.ts:9` existing!), `weather-lookup.ts`, `company-news.ts` (GDELT), `cve-lookup.ts` & `dependency-audit.ts` & `package-security-audit.ts` (OSV / deps.dev / npm / PyPI), `nl-bag-address.ts`, `nl-energy-label.ts`, `nl-housing-price-index.ts`, `nl-housing-stats.ts`, `nl-woz-value.ts`, `food-safety-rating-uk.ts`, `uk-gazette-notice-search.ts`, `us-product-recall-search.ts`, `ted-procurement.ts`, `eu-regulation-search.ts`, `postal-code-lookup.ts`, `holiday-calendar.ts`, `business-day-check.ts`, `country-economic-indicators.ts`, `country-trade-data.ts`, `lib/fx/rates.ts` (ECB & Frankfurter), `lib/rdap/domain.ts` (IANA & TLD RDAP), `lib/overture-places/shared.ts` (AWS S3).
- **Commercial / infra APIs:** All 4 Dilisense files, all 8 Serper files + `lib/serper-links.ts`, `us-company-data-cobalt.ts`, `us-ein-match.ts`, `us-sec-filings-extended.ts`, `uk-cop-check.ts`, `lib/x402-chain-status.ts` (Base public RPC), `lib/daily-digest/fetch-notion.ts`, `lib/daily-digest/fetch-shiplog.ts`, `lib/daily-digest/send.ts`.

---

#### P2-5. Missing `Idempotency-Key` on Resend email sends & broken 429 retry in daily digest

- **`apps/api/src/lib/daily-digest/send.ts:19-36`:** Calls `POST https://api.resend.com/emails` with no `Idempotency-Key` (recommended by Resend to prevent duplicate emails on retry: `https://resend.com/docs/api-reference/emails/send-email`), no `Retry-After` handling, and no 10 req/s cap.
- **`apps/api/src/lib/daily-digest/fetch-ecosystem.ts:103-107`:** On `pypistats.org` HTTP `429`, comments `// Rate limited — wait and try once more`, sleeps 2 s, and then runs `continue;` — **skipping the package without retrying**.
- **`apps/api/src/lib/daily-digest/fetch-notion.ts:89,147,175` & `fetch-shiplog.ts:98`:** Silently return `[]` on Notion `429`/`5xx` without reading `Retry-After` or pacing below Notion's 3 req/s cap.

---

### P3 — Low Findings

#### P3-1. Inconsistent contact emails and retiring `strale.dev` domain in `User-Agent` headers

`apps/api/src/lib/user-agent.ts:5-7` explicitly notes that `strale.dev` is retiring in favour of `strale.io`, yet:
- **Retiring `https://strale.dev` still sent:** `cz-company-data.ts:85,108,137` (`"Strale/1.0 (+https://strale.dev)"`) and `eurostat-data.ts:633` (`"Strale/1.0 (+https://strale.dev)"`).
- **Three different contact emails across SEC EDGAR & public APIs:**
  - `support@strale.io`: `sec-edgar-filings.ts:12`, `company-fundamentals.ts:17`, `academic-paper-search.ts:9`, `paper-details.ts:8`, `citation-graph.ts:14`, `arxiv-search.ts:11`, `pubmed-search.ts:11`, `doi-resolve.ts:10`, `cve-details.ts:12`, `fda-safety-search.ts:11`, `clinical-trials-search.ts:9`, `usgs-earthquake-search.ts:8`, `hacker-news-search.ts:8`, `cert-transparency-search.ts:11`, `breach-exposure-check.ts:114`
  - `admin@strale.io`: `us-company-data.ts:10`, `address-geocode.ts:115`, `address-validate.ts:80`, `stock-quote.ts:15`
  - `hello@strale.io`: `lib/sec-ticker-map.ts:41`, `sec-filing-events.ts:14`, `danish-company-data.ts:47`
- **Bare `"Strale/1.0"` (no URL or email):** `github-repo-analyze.ts:39`, `charity-lookup-uk.ts:25,33,54`, `page-speed-test.ts:55`, `fear-greed-index.ts:22`, `protocol-tvl-lookup.ts:14,46,69`, `protocol-fees-lookup.ts:34`, `stablecoin-flow-check.ts:14,45`, `contract-verify-check.ts:70`, `lib/alchemy-client.ts:112`.

#### P3-2. `robots.txt` `Crawl-delay` not consulted & public Base RPC used for x402 verification

- `apps/api/src/lib/robots-txt.ts:33`: Explicitly skips `Crawl-delay` on the grounds that Strale fetches one page per call (note: several capabilities such as `privacy-policy-analyze`, `terms-of-service-extract`, `return-policy-extract`, `company-enrich` fetch multiple paths on the same host per call without pacing).
- `apps/api/src/lib/x402-chain-status.ts:44-45, 98`: Uses public `https://mainnet.base.org` / `https://sepolia.base.org` RPC endpoints (not recommended by Base for production load, subject to strict IP throttling) with no `User-Agent`, no rate cap, and plain `Error("rpc http ${res.status}")` (missing `"HTTP "` casing isn't an issue since `/HTTP 429/i` is case-insensitive, but no `Retry-After` or failover to Alchemy).

---

## Complete Service-by-Service Compliance Matrix (All 72 Active Outside Services)

> **Columns:** **UA?** = sends required/identifying `User-Agent` (or email/tool params); **Cap?** = outbound rate limiter in code; **429/5xx?** = `Retry` (retried by `withRetry` / `UpstreamUnavailableError`), `Outcome` (`outcomeFromError` marks retryable & unbilled), `Swallowed?` (risk of billing on failure); **Attr?** = emits required attribution/licence; **Cache?** = caches responses.
> **Note:** Platform-wide defect **P0-3** (`Retry-After` ignored everywhere except Anthropic SDK) and **P0-2** (plain `Error("... HTTP 429 ...")` classified `retryable: false` in `outcomeFromError`) apply to every row marked `Plain Err` below.

### 1. Strict-Policy Public, Scholarly & Open-Data APIs (17 services)

| # | Service & Host(s) | Documented Rules (URL, read 2026-12-21) | Active Code Location(s) | UA? | Cap? | 429 / 5xx & Billing | Attr? | Cache? |
|---|---|---|---|---|---|---|---|---|
| 1 | **OSM Nominatim** (`nominatim.openstreetmap.org`) | Max **1 req/s**; custom UA w/ contact; **caching required**; ODbL `"© OpenStreetMap contributors"`; blocks w/ 403/429/629 (`https://operations.osmfoundation.org/policies/nominatim/`) | `address-geocode.ts:112-124`, `address-validate.ts:21-88` | Yes (`admin@strale.io`) | In-process only (1.1 s); 3 calls/inv in geocode | Unbilled; Plain Err (429 `retryable:false`; 629 unhandled) | **NO** (ODbL missing) | Geocode 15 m; **Validate: NONE** |
| 2 | **SEC EDGAR** (`data.sec.gov`, `www.sec.gov`, `efts.sec.gov`) | Max **10 req/s** combined/IP (10-min block w/ 403/429); mandatory UA `Org email@domain` (`https://www.sec.gov/os/webmaster-faq#developers`) | `sec-edgar-filings.ts:10-73`, `sec-filing-events.ts:14,128-136`, `company-fundamentals.ts:15-231`, `us-company-data.ts:9-89`, `lib/sec-ticker-map.ts:41-154` | Yes (3 diff emails) | **Partial**: `company-fundamentals` only (120 ms in-proc); other 4 **NONE** | `company-fundamentals`: good (`UpstreamUnavailableError`); others: Plain Err (429 `retryable:false`; `sec-edgar-filings` 403 trips breaker; `us-company-data` 4× retry amplification) | Public domain (OK) | Ticker map cached 3 separate ways; submissions uncached |
| 3 | **OpenAlex** (`api.openalex.org`) | \$0.10/day keyless vs \$1.00/day free key; 10–30 RPS; `mailto` polite pool; CC0; 429 + `X-RateLimit-*` (`https://docs.openalex.org/how-to-use-the-api/rate-limits-and-authentication`) | `academic-paper-search.ts:8-102`, `paper-details.ts:7-85`, `citation-graph.ts:13-154` | Yes (`mailto` + UA), **no API key** | **NO** | **CRITICAL**: `citation-graph.ts:127-154` **swallows 429/5xx & bills**; all 3 throw 429 prose w/o `HTTP 429` → never retried, `retryable:false` | CC0 (OK) | **NO** |
| 4 | **arXiv API** (`export.arxiv.org`) | **1 req / 3 s**, single connection; acknowledgment `"Thank you to arXiv..."`; 503/429 (`https://info.arxiv.org/help/api/tou.html`) | `arxiv-search.ts:10-115` | Yes (`support@strale.io`) | **NO** | Unbilled; Plain Err on 429 (`retryable:false`); retries after 1 s (< 3 s rule) | **NO** (missing acknowledgment) | **NO** |
| 5 | **NCBI E-utilities / PubMed** (`eutils.ncbi.nlm.nih.gov`) | **3 req/s** keyless (10/s w/ free key); mandatory `tool` & `email` params; 429 (`https://www.ncbi.nlm.nih.gov/books/NBK25497/`) | `pubmed-search.ts:9-108` | Yes (`tool`, `email`, UA); no API key | In-process pacer (350 ms; not cross-replica) | Good (`UpstreamUnavailableError` on 429/5xx); queue-full sets `retryable:false` | Public domain (OK) | **NO** |
| 6 | **Crossref** (`api.crossref.org`) | Polite pool (10 req/s single, 3/s list) via `mailto:` in UA; 429 (`https://api.crossref.org/swagger-ui/index.html`) | `doi-resolve.ts:8-139` | Yes (`mailto:support@strale.io`) | **NO** | Unbilled; line 137 omits `HTTP 429` → **never retried**, `retryable:false` | CC0 metadata (OK) | **NO** |
| 7 | **DataCite** (`api.datacite.org`) | **3,000 req / 5 min** per IP; 429 (`https://support.datacite.org/docs/api`) | `doi-resolve.ts:9,99-106` | Yes | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | CC0 metadata (OK) | **NO** |
| 8 | **Open Food Facts** (`world.openfoodfacts.org`) | Mandatory custom UA w/ **contact email/URL**; ODbL attribution; 100/min read, 10/min search (`https://openfoodfacts.github.io/openfoodfacts-server/api/`) | `barcode-lookup.ts:14-37, 97-123` | **INCOMPLETE** (`StraleAPI/1.0`, no contact) | **NO** | Good (`httpUnavailable` on 429/5xx; unbilled & retryable) | **NO** (ODbL missing) | **NO** |
| 9 | **UPCitemdb** (`api.upcitemdb.com`) | Trial `/prod/trial/lookup`: **100/day, 6/min** (`429 TOO_FAST`); paid `/v1/` w/ `user_key` for commercial (`https://www.upcitemdb.com/wp/docs/main/development/getting-started/`) | `barcode-lookup.ts:45-71` | **NO** | **NO** | Good (`httpUnavailable` on 429/5xx; unbilled & retryable); **trial endpoint used commercially** | N/A | **NO** |
| 10 | **Open-Meteo** (`api.open-meteo.com`, `geocoding-api.open-meteo.com`) | Free tier **non-commercial only** (10k/day, 5k/hr, 600/min); **CC BY 4.0** attribution (`https://open-meteo.com/en/terms`, `https://open-meteo.com/en/pricing`) | `weather-lookup.ts:4-5, 118-298` | **NO** | **NO** (up to 8+ geo calls/inv) | Unbilled; Plain Err on 429 (`retryable:false`); **non-commercial tier used commercially** | **NO** (CC BY 4.0 missing) | **NO** |
| 11 | **NIST NVD CVE 2.0** (`services.nvd.nist.gov`) | **5 req / 30 s** keyless (50/30 s w/ free key); 6 s sleep advised; 403/429/503 (`https://nvd.nist.gov/developers/start-here`) | `cve-details.ts:11-41` | Yes (`support@strale.io`); no API key | **NO** | Unbilled; Plain Err on 429 (`retryable:false`); 1 s retry violates 6 s advice | Public domain (OK) | **NO** |
| 12 | **openFDA** (`api.fda.gov`) | **240 req/min**, **1,000/day** keyless (120k/day w/ free key); **mandatory FDA medical disclaimer** + licence (`https://open.fda.gov/apis/authentication/`, `https://open.fda.gov/license/`) | `fda-safety-search.ts:10-163` | Yes; no API key | **NO** | Unbilled; line 127 omits `HTTP 429` → **never retried**, `retryable:false` | **NO** (`meta.disclaimer` & `meta.license` discarded) | **NO** |
| 13 | **ClinicalTrials.gov v2** (`clinicaltrials.gov`) | ~**50 req/min** soft limit; source attribution (`https://clinicaltrials.gov/data-api/api`) | `clinical-trials-search.ts:8-131` | Yes | **NO** | Unbilled; line 105 omits `HTTP 429` → **never retried**, `retryable:false` | Provenance names NLM (OK) | **NO** |
| 14 | **GDELT Doc 2.0** (`api.gdeltproject.org`) | **~1 req / 5 s** (12/min); 429; cite GDELT Project (`https://blog.gdeltproject.org/ukraine-api-rate-limiting-web-ngrams-3-0/`) | `company-news.ts:16, 44-92` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`); retries after 1 s (< 5 s window) | Provenance only | **NO** |
| 15 | **USGS Earthquake FDSN** (`earthquake.usgs.gov`) | No fixed public quota; 429/503 on load (`https://earthquake.usgs.gov/fdsnws/event/1/`) | `usgs-earthquake-search.ts:7-60` | Yes | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | Public domain (OK) | **NO** |
| 16 | **Hacker News Algolia** (`hn.algolia.com`) | **10,000 req/hr per IP** (~166/min); 429 (`https://hn.algolia.com/api`) | `hacker-news-search.ts:7-39` | Yes | **NO** | Unbilled; line 37 omits `HTTP 429` → **never retried**, `retryable:false` | Provenance only (OK) | **NO** |
| 17 | **Overture Maps S3** (`overturemaps-us-west-2.s3.us-west-2.amazonaws.com`) | AWS Open Data anonymous S3; CDLA-Permissive-2.0 / Apache-2.0 / CC0 per-source attribution (`https://docs.overturemaps.org/attribution/`) | `capabilities/lib/overture-places/*`, `places-search.ts` | **NO** (S3 listing) | **NO** | Unbilled; Plain Err on non-OK (`shared.ts:81`) | **YES** (excellent per-row attribution + licence URLs) | Yes (6 h release list) |

---

### 2. Company, Tax, VAT & Legal-Entity Registries (30 services)

| # | Service & Host(s) | Documented Rules (URL, read 2026-12-21) | Active Code Location(s) | UA? | Cap? | 429 / 5xx & Billing | Attr? | Cache? |
|---|---|---|---|---|---|---|---|---|
| 18 | **UK Companies House** (`api.company-information.service.gov.uk`) | **600 req / 5 min** (`429` + `X-Ratelimit-*`); **OGL v3.0** attribution (`https://developer-specs.company-information.service.gov.uk/guides/rateLimiting`) | `uk-company-data.ts`, `uk-companies-house-officers.ts`, `uk-disqualified-director-check.ts`, `uk-filing-events.ts`, `beneficial-ownership-lookup.ts`, `insolvency-check.ts` | **NO** (all 6) | **NO** | `insolvency-check.ts`: good (`UpstreamUnavailableError`); **`uk-filing-events.ts:39` swallows search 429/5xx as "not found" & `:122` swallows profile 429/5xx & bills**; other 4: Plain Err (429 `retryable:false`) | **NO** (OGL v3.0 missing on all 6) | **NO** |
| 19 | **Swiss UID Register** (`www.uid-wse.admin.ch`) | **20 req/min** public tier; **OPEN-BY** attribution + modification notice (`https://statistik.admin.ch/en/asset/24605175`, `vendor-terms.data.json:452`) | `vat-validate.ts:196`, `lib/vat-providers/rate-limit.ts:45`, `lib/vat-providers/uid-ch.ts:16-70` | **NO** | **YES** (DB-backed `takeUpstreamSlot`: 3/15 s ≤ 15/min) | Unbilled; `uid-ch.ts:69` Plain Err on 429 (`retryable:false`) | **PARTIAL** (names FSO, omits `OPEN-BY` & mod notice) | Yes (48 h, unbounded Map) |
| 20 | **EU VIES** (`ec.europa.eu/.../checkVatService`) | Unspecified per-MS concurrency (`MS_MAX_CONCURRENT_REQ`, `SERVER_BUSY`, `MS_UNAVAILABLE`) (`https://ec.europa.eu/taxation_customs/vies/`) | `vat-validate.ts`, `lib/vat-providers/vies.ts:15-123` | **NO** | **NO** | Unbilled; stacked 2×2 retries; humanized overload prose lacks `429`/`5xx` → `outcomeFromError` marks `retryable:false` | N/A | Yes (48 h) |
| 21 | **HMRC VAT API** (`api.service.hmrc.gov.uk`) | **3 req/s** → `429` (`https://developer.service.hmrc.gov.uk/api-documentation/docs/reference-guide#rate-limiting`) | `lib/vat-providers/hmrc.ts:19-157` | **NO** | **NO** | Unbilled; line 152 omits `HTTP 429` → **never retried**, `retryable:false` | N/A | Token + 48 h VAT |
| 22 | **EU EORI Validation** (`ec.europa.eu/.../validation`) | EU TAXUD SOAP service; no published numeric quota (`https://ec.europa.eu/taxation_customs/dds2/eos/eori_validation.jsp`) | `eori-validate.ts:7-116` | **NO** | **NO** | Good (`UpstreamUnavailableError` on 429/5xx) | N/A | **NO** |
| 23 | **Swedish Bolagsverket HVD** (`gw.api.bolagsverket.se`, `portal.api.bolagsverket.se`) | **60 req/min** (20/s burst); CC BY 4.0 `"Källa: Bolagsverket"` (`https://bolagsverket.se/apierochoppna/vardefulladatamangder`) | `swedish-company-data.ts:10-221` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | **YES** (CC BY 4.0) | OAuth token only |
| 24 | **Norwegian Brreg** (`data.brreg.no`) | No hard public quota; **NLOD 2.0** attribution (`https://www.brreg.no/en/use-of-data-from-the-bronnoysund-register-centre/datasets-and-api/`) | `lib/brreg-fetch.ts:14-189`, `norwegian-company-data.ts`, `no-bankruptcy-check.ts`, `lib/vat-providers/brreg.ts` | `brreg-fetch`: Yes; **`vat-providers/brreg`: NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | `brreg-fetch`: **YES**; **`vat-providers/brreg`: NO** | VAT 48 h only |
| 25 | **Finnish PRH YTJ v3** (`avoindata.prh.fi`) | ~**60 req/min** soft limit; **CC BY 4.0** attribution (`https://avoindata.prh.fi/opendata-ytj-api/v3/schema?lang=en`) | `finnish-company-data.ts:9-148` | Yes (`STRALE_REGISTRY_USER_AGENT`) | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | **YES** (CC BY 4.0) | **NO** |
| 26 | **Danish CVRAPI.dk** (`cvrapi.dk`) | **50 req/day** free tier; **mandatory descriptive UA**; 429 / `QUOTA_EXCEEDED` (`https://cvrapi.dk/documentation`) | `danish-company-data.ts:12-75` | Yes (`hello@strale.io`) | **NO** | Unbilled; line 56 omits `HTTP 429` → **never retried**, `retryable:false` | Yes (provenance) | **NO** |
| 27 | **French SIRENE** (`recherche-entreprises.api.gouv.fr`) | **7 req/s** → `429`; **Licence Ouverte 2.0** attribution (`https://recherche-entreprises.api.gouv.fr/docs/`) | `french-company-data.ts:8-39` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | **NO** (Licence Ouverte 2.0 missing) | **NO** |
| 28 | **French BODACC** (`bodacc-datadila.opendatasoft.com`) | Opendatasoft IP rate limits → `429`; Licence Ouverte 2.0 (`https://bodacc-datadila.opendatasoft.com/`) | `fr-bodacc-lookup.ts:20-58`, `french-insolvency-check.ts:23-95` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | **NO** (Licence Ouverte 2.0 missing) | **NO** |
| 29 | **Greek GEMI Open Data** (`opendata-api.businessportal.gr`) | **8 req/min** → `429`; **ODC-BY-1.0** attribution (`https://opendata.businessportal.gr/license/`) | `greek-company-data.ts:8-92, 258-265` | Yes (`STRALE_REGISTRY_USER_AGENT`) | **NO** | Unbilled; line 83 omits `HTTP 429` → **never retried**, `retryable:false` | **NO** (ODC-BY-1.0 missing) | **NO** |
| 30 | **Polish KRS** (`api-krs.ms.gov.pl`) | Open Data Act reuse w/ attribution; no published numeric rate limit (`https://prs.ms.gov.pl/krs/openApi`) | `polish-company-data.ts:6-60, 203-214` | Yes (`STRALE_REGISTRY_USER_AGENT`) | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | **YES** | **NO** |
| 31 | **Czech ARES** (`ares.gov.cz`) | **500 req/min**, no parallel bursts; cite ARES / MF ČR (`https://ares.gov.cz/stranky/vyvojar-info`) | `cz-company-data.ts:8-153, 293-304` | Stale `strale.dev` (`:85,108,137`) | **NO** | Primary BE: Plain Err (429 `retryable:false`); VR leg gracefully degrades w/ explicit `tier_2_status: "upstream_unavailable"` | **YES** | **NO** |
| 32 | **Czech MF ČR ADIS VAT** (`adisrws.mfcr.cz`) | Public SOAP service; no published numeric quota (`https://adisreg.mfcr.cz/`) | `cz-unreliable-vat-payer.ts:18-198` | **NO** | **NO** | Good (`httpUnavailable` on 429/5xx) | Provenance OK | **NO** |
| 33 | **Estonian Äriregister** (`ariregister.rik.ee`) | **1 concurrent query**, 50k/day (20/min docs); **CC BY 4.0** (`https://ariregister.rik.ee/eng`) | `estonian-company-data.ts:17, 170-185, 340-352` | Yes (`STRALE_USER_AGENT`) | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | **YES** (CC BY 4.0) | DB directors cache |
| 34 | **Irish CRO Open Data** (`opendata.cro.ie`) | CKAN open data; **CC BY 4.0**; no published numeric quota (`https://opendata.cro.ie/`) | `irish-company-data.ts:18-70, 228-239` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | **YES** (CC BY 4.0) | **NO** |
| 35 | **Latvian Open Data & SDDA** (`data.gov.lv`, `api.viss.gov.lv`) | CKAN CC0 1.0 (`data.gov.lv`); SDDA OAuth free tier (`https://www.ur.gov.lv/en/get-information/free-of-charge-services/api-web-services/`) | `latvian-company-data.ts:19-165`, `providers/latvian-company-data-sdda.ts:32-144` | **NO** | **NO** | **CRITICAL**: `latvian-company-data.ts:153-156` **swallows officers 429/5xx & bills**; primary: Plain Err | **YES** (CC0 / UR credit) | SDDA token only |
| 36 | **Singapore ACRA (`data.gov.sg`)** | Free CKAN API, IP throttled (`429`); Singapore Open Data Licence v1.0 (`https://data.gov.sg/open-data-licence`) | `singapore-company-data.ts:19-72, 174-187` | **NO** | **NO** | Unbilled; line 63 omits `HTTP 429` → **never retried**, `retryable:false` | **YES** | **NO** |
| 37 | **Slovak RPO** (`api.statistics.sk`) | **60 req/min** per IP → `429`; **CC BY 4.0** (`https://api.statistics.sk/rpo/v1`) | `slovak-company-data.ts:12, 106-124, 244-255` | **NO** | **NO** | Unbilled; line 116 omits `HTTP 429` → **never retried**, `retryable:false` | **YES** (CC BY 4.0) | **NO** |
| 38 | **Slovenian Open Data** (`podatki.gov.si`) | CKAN API; **CC BY 4.0**; no published numeric quota (`https://podatki.gov.si/`) | `slovenian-company-data.ts:20-73, 185-197` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | **YES** (CC BY 4.0) | **NO** |
| 39 | **Croatian Sudski Registar** (`sudreg-data.gov.hr`) | OAuth2; refreshed once daily (avoid repeated same-day queries) (`https://sudreg-data.gov.hr/`) | `croatian-company-data.ts:11-140` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | Provenance only | OAuth token only (**no data cache**) |
| 40 | **Austrian JustizOnline Firmenbuch** (`justizonline.gv.at`) | IWG/HVD SOAP API (`X-API-KEY`); **CC BY 4.0** (`https://justizonline.gv.at/`) | `austrian-company-data.ts:35-102, 510-524` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | **YES** (CC BY 4.0) | **NO** |
| 41 | **Belgian CBEAPI** (`cbeapi.be`) | Commercial/third-party KBO wrapper; rate limits vary by plan (`https://cbeapi.be/`) | `belgian-company-data.ts:78-88, 193-204` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | **YES** | **NO** |
| 42 | **Canadian Corporations Canada** (`ised-isde.canada.ca`) | Public API; no published numeric limit (`https://ised-isde.canada.ca/`) | `canadian-company-data.ts:42-95, 230-235` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | Provenance OK | **NO** |
| 43 | **Australian ABR XML** (`abr.business.gov.au`) | Free GUID-authenticated SOAP API; fair use (`https://abr.business.gov.au/Tools/WebServices`) | `au-company-data.ts:6, 170-185` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | Provenance OK | **NO** |
| 44 | **Swiss Zefix** (`www.zefix.admin.ch`) | No fixed numeric limit (shared infra, may block abuse); **mandatory origin + modification notice** (`vendor-terms.data.json:485-495`) | `providers/swiss-company-data.ts:16, 91-92, 133-165, 223-228` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | **PARTIAL** (origin named; modification notice omitted) | **NO** |
| 45 | **Brazilian ReceitaWS** (`receitaws.com.br`) | **3 req/min** free tier → `429` (`https://receitaws.com.br/api`) | `brazilian-company-data.ts:15, 29-39` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`); 1 s retry violates 20 s spacing | **YES** | **NO** |
| 46 | **Japanese NTA Corporate Number** (`api.houjin-bangou.nta.go.jp`) | No numeric quota; prohibits concentrated load; **mandatory verbatim Art. 6 credit + Strale credit** (`https://www.houjin-bangou.nta.go.jp/webapi/riyokiyaku.html`) | `lib/nta-corporate.ts:20-35, 190-279, 318` | Yes (`STRALE_USER_AGENT`) | In-process `MAX_IN_FLIGHT=4` + 60 s cooldown on 403/429 | Good on 429 (`SourceBlockedError` w/ `Retry after 60 seconds`); 5xx uses `(status 503)` w/o `HTTP` so `withRetry` misses it | **YES** (verbatim Art. 6 + PDL1.0) | **NO** |
| 47 | **GLEIF LEI API** (`api.gleif.org`) | **60 req/min** → `429`; **CC0 1.0** (`https://www.gleif.org/en/lei-data/gleif-api`) | `capabilities/lib/gleif.ts:3-13`, `gleif-l2-ubo-lookup.ts:16-113`, `gleif-l2-children-lookup.ts:17-101` | `lib/gleif.ts`: Yes; **L2 files: NO** | **NO** (L2 UBO fires 3–4 calls/inv) | Unbilled; Plain Err on 429 (`retryable:false`) | CC0 (OK) | **NO** |

---

### 3. Government, Civic, Statistical & Regulatory APIs (14 services)

| # | Service & Host(s) | Documented Rules (URL, read 2026-12-21) | Active Code Location(s) | UA? | Cap? | 429 / 5xx & Billing | Attr? | Cache? |
|---|---|---|---|---|---|---|---|---|
| 48 | **Eurostat** (`ec.europa.eu/eurostat/...`) | Commission Decision 2011/833/EU (attribution + non-responsibility + DOI); payload size 413 (`https://ec.europa.eu/eurostat/help/copyright-notice`) | `eurostat-data.ts:118-120, 633-666` | Stale `strale.dev` (`:633`) | **NO** | Unbilled; custom error handling (check 429: falls into generic error, not `UpstreamUnavailableError`) | **YES** (excellent) | **NO** |
| 49 | **Nordic Statistics (SCB, SSB, StatFin)** (`api.scb.se`, `data.ssb.no`, `pxdata.stat.fi`) | SCB **10 req/10 s** (CC0); SSB **30 req/min** (CC BY 4.0); StatFin PxWeb (CC BY 4.0); `429` + `Retry-After` (`https://www.scb.se/en/services/open-data-api/`, `https://www.ssb.no/en/api`, `https://stat.fi/en/services/statistical-data-services/open-data-and-interfaces`) | `nordic-statistics.ts:32-78, 151-202` | Yes (`strale.io`, `:169`) | **NO** (2 calls/inv: metadata + data) | Unbilled; reads `Retry-After` into `NordicStatisticsError`, **but** neither `withRetry` nor `outcomeFromError` recognises `NordicStatisticsError` → **never retried, `retryable:false`** | **YES** (excellent) | **NO** (metadata uncached!) |
| 50 | **EU Access2Markets** (`trade.ec.europa.eu`) | Commission CC BY 4.0 (EU TARIC); non-EU Mendel rows prohibited + geo-restricted (`vendor-terms.data.json:378-400`) | `customs-duty-lookup.ts:73-276` | Via `web-provider.ts` (`STRALE_USER_AGENT`) | Browserless max 2 concurrent | Unbilled via `web-provider.ts` | **YES** (CC BY 4.0) | 5 m (`web-provider`) |
| 51 | **EU TED Procurement** (`api.ted.europa.eu`) | EU Publications Office API v3; fair use (`https://docs.ted.europa.eu/`) | `ted-procurement.ts:6, 75-79` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | Provenance only | **NO** |
| 52 | **EU Publications Office SPARQL** (`publications.europa.eu`) | Public SPARQL endpoint; fair use (`https://op.europa.eu/en/web/eu-vocabularies/sparql-endpoint`) | `eu-regulation-search.ts:25, 120-122` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | Provenance only | **NO** |
| 53 | **ESMA MiCA CASP Registers** (`www.esma.europa.eu`) | Public CSV downloads (`CASPS.csv`, `NCASP.csv`); fair use (`https://www.esma.europa.eu/`) | `capabilities/lib/vasp-data.ts:91-541` | Yes (`STRALE_USER_AGENT`) | **NO** (mitigated by 6 h cache) | Good (`UpstreamUnavailableError`, stale cache fallback) | Provenance OK | **YES** (6 h + stale fallback) |
| 54 | **Dutch Kadaster BAG** (`api.bag.kadaster.nl`) | Requires `X-Api-Key`; individual queries only, strict req/s & daily quotas (`https://www.kadaster.nl/zakelijk/producten/adressen-en-gebouwen/bag-api-individuele-bevragingen`) | `nl-bag-address.ts:27-58` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | Provenance only | **NO** |
| 55 | **Dutch EP-Online** (`public.ep-online.nl`) | Requires `EP_ONLINE_API_KEY`; fair use (`https://apikey.ep-online.nl/`) | `nl-energy-label.ts:29-63` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | Provenance only | **NO** |
| 56 | **Dutch CBS OpenData** (`opendata.cbs.nl`) | Fair use (max 10k cells/req); **CC BY 4.0** attribution (`https://www.cbs.nl/en-gb/our-services/open-data`) | `nl-housing-price-index.ts`, `nl-housing-stats.ts`, `nl-woz-value.ts` | **NO** | **NO** | **CRITICAL**: `nl-housing-stats.ts:73-91` **swallows 429/5xx & bills**; other 2: Plain Err | **NO** (CC BY 4.0 missing) | **NO** |
| 57 | **UK FSA FHRS** (`api.ratings.food.gov.uk`) | Mandatory `x-api-version: 2`; IP rate limiting; **OGL v3.0** attribution (`https://api.ratings.food.gov.uk/help`) | `food-safety-rating-uk.ts:4-65` | **NO** (`x-api-version: 2` IS sent) | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | **NO** (OGL v3.0 missing) | **NO** |
| 58 | **UK The Gazette** (`www.thegazette.co.uk`) | Public JSON feed; **OGL v3.0** attribution (`https://www.thegazette.co.uk/data`) | `uk-gazette-notice-search.ts:24, 89-91, 123-129` | **NO** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | **NO** (OGL v3.0 missing) | **NO** |
| 59 | **UK FindThatCharity** (`findthatcharity.uk`) | Community open charity index; fair use (`https://findthatcharity.uk/`) | `charity-lookup-uk.ts:23-81` | Bare `"Strale/1.0"` | **NO** | **BUG**: `:36-39` & `:58-81` swallow 429/5xx into "not found" / "not available" | Provenance only | **NO** |
| 60 | **Job Boards: JobTech (SE), France Travail (FR), USAJOBS (US)** (`jobsearch.api.jobtechdev.se`, `api.francetravail.io`, `data.usajobs.gov`) | JobTech: CC0; France Travail: OAuth2, 10 req/s default; USAJOBS: mandatory `User-Agent: <registered email>` + `Authorization-Key` (`https://developer.usajobs.gov/api-reference/`, `https://francetravail.io/`) | `job-board-search.ts:51-238` | USAJOBS via env; JobTech & France Travail: **NO UA** | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | **YES** (`attribution` field emitted for all 3) | FT OAuth token only |
| 61 | **US DOT FMCSA Socrata (`data.transportation.gov`) & CPSC (`www.saferproducts.gov`)** | Socrata: keyless shared IP throttle pool (free `X-App-Token` avoids strict throttling), 429 (`https://dev.socrata.com/docs/app-tokens.html`); CPSC: public REST | `us-carrier-check.ts:44-184`, `us-product-recall-search.ts:15-71` | `us-carrier-check`: Yes (no `X-App-Token`); `cpsc`: **NO** | **NO** | `us-carrier-check`: good (`UpstreamUnavailableError`); `cpsc`: Plain Err | `us-carrier-check`: **YES**; `cpsc`: provenance | **NO** |

---

### 4. Developer, Package, Security, Finance & Web3 APIs (13 services)

| # | Service & Host(s) | Documented Rules (URL, read 2026-12-21) | Active Code Location(s) | UA? | Cap? | 429 / 5xx & Billing | Attr? | Cache? |
|---|---|---|---|---|---|---|---|---|
| 62 | **GitHub REST API** (`api.github.com`, `raw.githubusercontent.com`) | **Mandatory `User-Agent`**; 60 req/hr unauth, 5,000/hr auth; `403`/`429` + `Retry-After` / `x-ratelimit-reset` (must wait before retry) (`https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api`) | `github-repo-analyze.ts:36-282`, `lib/github-public.ts:57-93`, `social-profile-check.ts:83-173`, `lib/alert-bus.ts:48-165`, `lib/github-issues.ts:17-149`, `lib/daily-digest/fetch-ecosystem.ts:33-41`, `fetch-shiplog.ts:190` | **MISSING in 4 files** (`github-public.ts`, `github-issues.ts`, `fetch-ecosystem.ts`, `fetch-shiplog.ts`); bare `"Strale/1.0"` in `github-repo-analyze.ts` | **NO** (`github-repo-analyze` fires 6 parallel calls/inv!) | Capabilities: `UpstreamUnavailableError` (good, unbilled), **but** ignores `Retry-After`/`x-ratelimit-reset` and retries 1 s later! Digest/issues: swallow silently | N/A | `alert-bus` issue # 1 h only |
| 63 | **npm & PyPI & pypistats** (`registry.npmjs.org`, `api.npmjs.org`, `pypi.org`, `pypistats.org`) | npm: no unreasonable load, stop on 403/429, preserve package author/licence attribution; PyPI: identify UA, ETag/cache, no excessive requests (`vendor-terms.data.json:1-56`) | `npm-package-info.ts`, `pypi-package-info.ts`, `package-docs.ts`, `dependency-audit.ts`, `package-security-audit.ts`, `social-profile-check.ts`, `lib/daily-digest/fetch-ecosystem.ts` | `package-docs` & `social-profile-check`: Yes; **others: NO** | **NO** | `package-docs.ts:80` stops on 403/429; `npm-package-info` / `pypi-package-info`: Plain Err; `fetch-ecosystem.ts:103-107` 429 retry bug (`continue` skips) | `package-docs`: **YES**; `npm/pypi-package-info`: partial (`license` field) | **NO** (no ETag) |
| 64 | **OSV & deps.dev** (`api.osv.dev`, `api.deps.dev`) | OSV: no hard limit; deps.dev: dynamic `429` + exponential backoff, 5k/batch (`https://google.github.io/osv.dev/api/`, `https://docs.deps.dev/api/v3/`) | `cve-lookup.ts`, `dependency-audit.ts`, `package-security-audit.ts` | **NO** | **NO** | `dependency-audit` & `package-security-audit`: `UpstreamUnavailableError` (good); `cve-lookup.ts:37`: Plain Err | Provenance OK | **NO** |
| 65 | **Have I Been Pwned v3** (`haveibeenpwned.com`) | **Mandatory `User-Agent`**; subscription RPM + `429`/`Retry-After`; **CC BY 4.0** attribution (`https://haveibeenpwned.com/API/v3`) | `breach-exposure-check.ts:16, 114-125, 176-177` | Yes (`support@strale.io`) | **NO** | Unbilled; line 118 omits `HTTP 429` → **never retried**, `retryable:false`; ignores `Retry-After` | **YES** (CC BY 4.0 + URL) | **NO** (public `/breaches` list is ideal to cache!) |
| 66 | **Cert Spotter & crt.sh** (`api.certspotter.com`, `crt.sh`) | Cert Spotter: **100 req/hr** free; crt.sh: ~**60 req/min** (502/blocks on burst) (`https://sslmate.com/help/reference/ct_search_api_v1`) | `cert-transparency-search.ts:9-145` | Yes (`support@strale.io`) | **NO** | Unbilled; falls back to crt.sh on Spotter 429; Plain Err if crt.sh fails | Provenance OK | **NO** |
| 67 | **Alternative.me Fear & Greed** (`api.alternative.me`) | Commercial use allowed with attribution next to data (`vendor-terms.data.json:312`) | `fear-greed-index.ts:4-69` | Bare `"Strale/1.0"` | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | **YES** (inline `attribution`) | **NO** (index updates once/day!) |
| 68 | **DeFi Llama** (`api.llama.fi`, `stablecoins.llama.fi`) | Free public tier rate-limited (`429`); Pro tier 1,000/min (`https://defillama.com/docs/api`) | `protocol-tvl-lookup.ts`, `protocol-fees-lookup.ts`, `stablecoin-flow-check.ts` | Bare `"Strale/1.0"` | **NO** | `protocol-fees`: `httpUnavailable` (good); `protocol-tvl` & `stablecoin-flow`: Plain Err | Provenance only | 5 m / 10 m list caches |
| 69 | **Sourcify** (`sourcify.dev`) | Per-IP rate limits (`429`/`5xx`, `Retry-After`); **mandatory descriptive UA w/ contact URL/email** (`https://docs.sourcify.dev/docs/api/`) | `contract-verify-check.ts:10-85` | **INCOMPLETE** (`"Strale/1.0"`, no contact) | **NO** | Unbilled; Plain Err on 429 (`retryable:false`) | Provenance OK | **NO** |
| 70 | **Alchemy RPC** (`*.g.alchemy.com`) | Token-bucket **CU/s** limit (10 s window) → HTTP `429` or JSON-RPC `-32005` (`https://docs.alchemy.com/reference/throughput`) | `capabilities/lib/alchemy-client.ts`, `lib/eth-rpc-endpoints.ts` | Bare `"Strale/1.0"` | **NO** | **GOOD**: maps HTTP 429 & JSON-RPC 429/`-32005` to `httpUnavailable(..., 429)` | N/A | **NO** |
| 71 | **World Bank, Frankfurter, ECB, Nager.Date, Zippopotam, Google PSI, Yahoo Finance, YouTube** | World Bank: **CC BY 4.0**; Frankfurter: blended v2 free; ECB: daily XML; Nager.Date: public; Zippopotam: public; Google PSI: 25k/day w/ key, heavily throttled keyless (`https://developers.google.com/speed/docs/insights/v5/get-started`); Yahoo Finance: undocumented; YouTube: anti-bot/oEmbed | `country-economic-indicators.ts`, `country-trade-data.ts`, `lib/fx/rates.ts`, `holiday-calendar.ts`, `business-day-check.ts`, `postal-code-lookup.ts`, `page-speed-test.ts`, `stock-quote.ts`, `ticker-lookup.ts`, `youtube-summarize.ts` | Mixed (WB, FX, Nager, Zippopotam: **NO**; PSI: bare `Strale/1.0`; YT: `STRALE_USER_AGENT`) | **NO** | **CRITICAL**: `country-economic-indicators.ts:68-70` **swallows 429/5xx & bills**; `ticker-lookup.ts:17` omits `HTTP` (no retry); `youtube-summarize.ts:184` swallows caption 429/5xx; `country-trade-data` & `business-day-check`: `UpstreamUnavailableError` (good) | **WB: CC BY 4.0 missing**; others OK | FX: 1 h / 24 h; Nager: 24 h; others: **NO** |

---

### 5. Paid Commercial Vendors, Infrastructure & Protocol Services (13 services — continuing numbering from 72+)

*(Note: 13 commercial/infra/protocol upstreams below; combined with the 59 distinct services above = 72+ total outside services — some grouped rows above contain multiple hosts.)*

| Service & Host(s) | Documented Rules (URL, read 2026-12-21) | Active Code Location(s) | UA? | Cap? | 429 / 5xx & Billing | Attr? | Cache? |
|---|---|---|---|---|---|---|---|
| **Anthropic Claude API** (`api.anthropic.com`) | Org tier RPM / ITPM / OTPM; `429` (`rate_limit_error` + `retry-after`), `529` (`overloaded_error`) (`https://docs.anthropic.com/en/api/rate-limits`) | `lib/anthropic-client.ts`, `lib/retry.ts:65-67, 114-122` (76 active caps) | SDK default UA | Daily USD spend breaker (`ai-spend-breaker.ts`); **no RPM/TPM cap** | `withRetry` retries 429/529 & **reads `Retry-After`** (good!); **BUG**: `outcomeFromError()` classifies exhausted 429 as `provider_rejected`, `retryable:false` | N/A | **NO** |
| **Serper.dev** (`google.serper.dev`) | Prepaid credit tiers; written resale permission requires Strale schema, 1 search/req (`vendor-terms.data.json:221-262`) | 8 caps (`google-search`, `google-news-search`, `serp-analyze`, `serp-related-questions`, `keyword-rank-check`, `brand-mention-search`, `backlink-check`, `adverse-media-check`) + `lib/serper-links.ts` | **NO** | Control-tower credit guard (`meteredVendorFetch`); no RPS cap | `backlink-check.ts:76`: `httpUnavailable` (good); `adverse-media-check.ts:330`: **misclassified as `config`**, non-retryable; other 6: Plain Err | N/A | **NO** |
| **Dilisense** (`api.dilisense.com`) | Commercial AML screening; rate/credit limits by plan (`https://dilisense.com/`) | `sanctions-check.ts`, `pep-check.ts`, `officer-pep-screen.ts`, `adverse-media-check.ts` | **NO** | Control-tower guard (`meteredVendorFetch`); no RPS cap | Unbilled; Plain Err `"Dilisense screening API unavailable: HTTP 429"` (`outcomeFromError`: 429 `retryable:false`) | Provenance OK | **NO** |
| **OpenRegister** (`api.openregister.de`) | 500 free credits / rolling 30 d (or paid); balance API `/v1/credits` (`https://openregister.de/`) | `german-company-data.ts`, `lib/vendor-control-tower.ts:172` | **NO** | Control-tower balance monitor; no RPS cap | Unbilled; Plain Err on 429 (`outcomeFromError` `retryable:false`) | **YES** | **NO** |
| **Openapi.com** (`company.openapi.com`, `oauth.openapi.it`) | Commercial EU registry aggregator (`dutch`, `italian`, `portuguese` company data) (`https://openapi.com/`) | `capabilities/lib/openapi-resolver.ts` | **NO** | **NO** | Unbilled; stacked 2×2 retries on 5xx; 429 Plain Err (`retryable:false`) | Provenance OK | OAuth token (10 m) |
| **Cobalt Intelligence** (`apigateway.cobaltintelligence.com`), **EINsearch** (`einsearch.com`), **sec-api.io** (`api.sec-api.io`), **eSortcode** (`wsp.esortcode.com`) | Commercial paid APIs (exact rate caps per account plan; **unverified** public RPS caps) | `us-company-data-cobalt.ts`, `us-ein-match.ts`, `us-sec-filings-extended.ts`, `uk-cop-check.ts`, `lib/vendor-control-tower.ts:280` | **NO** | Control-tower credit/auth guard; no RPS cap | Unbilled; Plain Err on 429 (`outcomeFromError` `retryable:false`) | Yes (Cobalt, sec-api, eSortcode) | **NO** |
| **Browserless** (`BROWSERLESS_URL`, `api.browserless.io`) | Self-hosted container (production) or cloud unit allowance (`https://docs.browserless.io/`) | `capabilities/lib/web-provider.ts`, `lib/metered-vendor-fetch.ts:99-106`, `lib/vendor-control-tower.ts:189` | Sends `STRALE_USER_AGENT` to targets via `userAgent` | In-process `MAX_CONCURRENT_BROWSER = 2` (`web-provider.ts:439`) | Unbilled; stacked retries (2×2); ignores `Retry-After` on 429 | N/A | 5 m (64 MiB) |
| **Stripe** (`api.stripe.com` via `stripe` SDK) | **100 req/s** live (25/s test) → `429` (`https://docs.stripe.com/rate-limits`) | `lib/stripe.ts`, `lib/stripe-settlement.ts`, `lib/stripe-topup-credit.ts`, `lib/stripe-dispute.ts` | SDK default UA | **NO** (SDK default `maxNetworkRetries` handles 429/5xx) | Internal billing rail (not capability execution) | N/A | N/A |
| **Resend** (`api.resend.com`) | **10 req/s** per team (no burst) → `429` + `Retry-After`; recommends `Idempotency-Key` (`https://resend.com/docs/api-reference/rate-limit`) | `lib/daily-digest/send.ts:19` + 5 SDK files (`activation-emails.ts`, `alerting.ts`, `welcome-email.ts`, etc.) | SDK default; raw `send.ts`: **NO** | **NO** | Internal email rail; raw `send.ts` has no `Idempotency-Key` or `Retry-After` | N/A | N/A |
| **Notion** (`api.notion.com`) | **3 req/s** avg (180/min) → `429` + `Retry-After` (`https://developers.notion.com/reference/request-limits`) | `lib/daily-digest/fetch-notion.ts`, `lib/daily-digest/fetch-shiplog.ts` | **NO** | **NO** (fires parallel queries) | Internal digest; swallows 429/5xx into `[]` | N/A | Parent name map |
| **Coinbase CDP x402 Facilitator & Base RPC** (`api.cdp.coinbase.com`, `x402.org`, `mainnet.base.org`) | CDP monthly settlement allowance + `429`; Base public RPC rate-limited (`https://docs.cdp.coinbase.com/`) | `lib/x402-gateway.ts`, `lib/x402-chain-status.ts` | SDK / **NO** (Base RPC) | **NO** | CDP 429 triggers `alertOnce` & refuses settlement (caller not charged); Base RPC Plain Err | N/A | **NO** |
| **IANA RDAP + TLD RDAP & WHOIS (TCP 43) + Caller-URL Web Fetches** | IANA RDAP bootstrap (`data.iana.org/rdap/dns.json`); WHOIS registry rate limits; RFC 9309 `robots.txt` on caller URLs | `lib/rdap/domain.ts`, `whois-lookup.ts`, `lib/safe-fetch.ts`, `lib/robots-txt.ts`, `lib/site-access.ts` | Web fetches: **YES** (`STRALE_USER_AGENT`); RDAP: **NO** | **NO** (and `robots-txt.ts:33` skips `Crawl-delay`) | `whois-lookup.ts`: good (`UpstreamUnavailableError`); `site-access.ts`: refuses 429 unbilled; `lib/rdap/domain.ts`: Plain Err on 429 | N/A | RDAP bootstrap 24 h; `robots.txt` 1 h |

---

## §6. Scope Note: Deactivated Capabilities Excluded from Live Findings

`apps/api/src/capabilities/auto-register.ts:33-395` deactivates 44 manifests (including `crypto-price` / CoinGecko, `ip-geolocation` & `ip-risk-score` / ip-api.com, `host-exposure-lookup` / Shodan, `token-security-check` & siblings / GoPlus, `flight-status` / AviationStack, `docker-hub-info` / Docker Hub, `github-user-profile`, `gdpr-fine-lookup` / EnforcementTracker, `eu-trademark-search`, `price-compare`, `ecb-interest-rates`, `us-court-search` / CourtListener, `lithuanian-company-data`, etc.). Because `auto-register.ts` refuses to register their executors and syncs `is_active = false, visible = false, x402_enabled = false` to Postgres on boot (`auto-register.ts:587-629`), their source files still exist in `apps/api/src/capabilities/` but are not live and are excluded from the active gaps above. (`capabilities/lib/etherscan-client.ts` is likewise gated behind `ETHERSCAN_COMMERCIAL_PLAN` and unused by any active capability.)

---

## §7. Recommended Fix Order (Highest Leverage First)

1. **Fix the two platform primitives first (fixes ~45 capabilities at once):**
   - In `apps/api/src/lib/execution-outcome.ts:478-496`: classify `429` / `rate limit` / `too many requests` and `@anthropic-ai/sdk` `APIError` (status `429` or `>= 500`) as `failure_class: "provider_unavailable"`, `retryable: true`.
   - In `apps/api/src/lib/retry.ts:30-54, 114-122`: add `/HTTP 500/i` (or `/HTTP 5\d\d/i`) and `/rate.?limit|too many requests/i` (excluding refusals), accept a standard `retryAfterMs` property on `UpstreamUnavailableError` (so every HTTP client can pass `Retry-After` / `X-RateLimit-Reset` up to `withRetry()`), and stop letting `NON_RETRYABLE` override explicit `HTTP 429` / `HTTP 5xx` upstream errors.
2. **Stop billing on swallowed 429/5xx:** Patch the 5 billing-leak files (`citation-graph.ts:127-154`, `country-economic-indicators.ts:68-70`, `nl-housing-stats.ts:73-91`, `uk-filing-events.ts:39,122`, `latvian-company-data.ts:153-156`) plus the 3 "not found" misclassifiers (`charity-lookup-uk.ts:36,58`, `youtube-summarize.ts:184`, `adverse-media-check.ts:330`) to throw `httpUnavailable(...)`.
3. **Resolve the active non-commercial / trial / anonymous-budget tiers:** Deactivate or upgrade `weather-lookup` (Open-Meteo commercial plan), remove or upgrade UPCitemdb `/prod/trial/lookup` in `barcode-lookup`, add a free `OPENALEX_API_KEY` (10× daily budget) + `NVD_API_KEY` (10× rate limit) + `OPENFDA_API_KEY` (120× daily limit) + Socrata `X-App-Token` for `us-carrier-check`, and decide on Yahoo Finance (`stock-quote`, `ticker-lookup`) under DEC-20261023-A.
4. **Wire `takeUpstreamSlot()` (DB-backed) to a shared outbound rate-limiter registry** driven by `manifests/*.yaml` `known_rate_limit` — starting with the strictest limits: Nominatim (1/s), ReceitaWS (3/min), arXiv (1/3s), NVD (5/30s), GEMI (8/min), SEC EDGAR (shared 10/s across all 5 files), GDELT (1/5s), CVRAPI (50/day), OpenMercantil (200/day), GitHub unauth (60/hr), French SIRENE (7/s), HMRC (3/s), GLEIF (60/min), Nordic Statistics (SCB 10/10s, SSB 30/min), Slovak RPO (60/min), Bolagsverket (60/min), Companies House (600/5m).
5. **Close the mandatory `User-Agent`, caching, and attribution gaps:** Add `STRALE_REGISTRY_USER_AGENT` (with `support@strale.io`) to all 4 GitHub files, `barcode-lookup.ts` (OFF), `contract-verify-check.ts` (Sourcify), and `dependency-health.ts` default headers; add caching to `address-validate.ts` and `nordic-statistics.ts` metadata; and emit required ODbL / CC BY 4.0 / ODC-BY / OGL v3.0 / OPEN-BY / NLOD 2.0 / FDA / arXiv attributions.
