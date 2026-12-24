/**
 * Manifest-driven capability registration.
 *
 * For each `manifests/<slug>.yaml`:
 *   1. Extract slug
 *   2. Skip if in DEACTIVATED (with reason logged)
 *   3. Dynamic-import `./<slug>.js` so the executor self-registers
 *   4. Verify `getExecutor(slug)` returns a registered handler
 *
 * Distinct outcomes are logged with distinct labels so a real failure
 * is never confused with an expected skip:
 *   - auto-register-skip-deactivated  — manifest in DEACTIVATED, intentional;
 *     emitted once with every skipped slug, not once per slug (log volume)
 *   - auto-register-no-executor-after-import — manifest exists, file imported,
 *     but no registerCapability(slug, ...) call was made (real bug)
 *   - auto-register-executor-file-missing — manifest references slug with no
 *     executor file (real bug)
 *   - auto-register-import-failed     — executor file threw on import (real bug)
 *
 * The previous filesystem-glob discovery pulled in test files
 * (.test.ts) and any unrelated .ts file, producing spurious errors and
 * masking real failures. Manifest is the source of truth — matching
 * validate-capability, onboard, and smoke-test.
 */

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import yaml from "js-yaml";
import { log, logError } from "../lib/log.js";
import { getExecutor } from "./index.js";
import { parseDataAccess, registerDataAccess } from "../lib/data-access.js";

const DEACTIVATED = new Map<string, string>([
  ["amazon-price", "Amazon CAPTCHA blocks datacenter IPs"],
  [
    "ip-geolocation",
    "deactivated 2026-09-06 (vendor-terms audit): ip-api.com's free endpoint is licensed for non-commercial use only — \"strictly limited for a non-commercial purpose and in a non-commercial environment. Only members with a pro subscription can use the API in a commercial environment.\" This was a paid capability with 7 customer calls. Reactivate on an ip-api pro subscription, or rebuild on a geolocation source whose terms permit resale.",
  ],
  [
    "crypto-price",
    "deactivated 2026-09-06 (vendor-terms audit): CoinGecko's free Demo plan excludes commercial use — a commercial licence is only included with the paid Analyst/Lite/Pro tiers, which additionally require a visible \"Data provided by CoinGecko\" attribution. 9 customer calls. Reactivate on a paid CoinGecko plan with the attribution, or another market-data source that permits resale. Took solutions web3-pre-trade and web3-wallet-snapshot down with it.",
  ],
  [
    "keyword-suggest",
    "deactivated 2026-09-06 (vendor-terms audit): it calls suggestqueries.google.com, an undocumented Google endpoint. This is not merely a terms question — DEC-20260813-A (superseded 2026-10-24 by DEC-20261023-A, where direct Google access is never lane item 4) lists \"ToS-prohibited targets (DEC-20260420-H social platforms, DEC-20260427-H-4 Google)\" as STILL ABSOLUTE, so it violated an active Strale decision for its whole life. The largest earner in the audit at 477 customer calls / EUR 14.38, and the one that most needed stopping. Took solution keyword-scout down with it. There is no compliant reactivation without a licensed keyword-data vendor.",
  ],
  [
    "host-exposure-lookup",
    "deactivated 2026-09-06, one day after launch: Shodan's InternetDB is licensed for NON-COMMERCIAL use only — \"you can't use it to build commercial products that you charge money for\" — and this shipped as a paid EUR 0.05 capability. Caught by a vendor-terms audit prompted by the same question about VirusTotal; it should have been asked before the executor was written, not after. Contained with zero paying calls served: it was still dark (visible=false) and was deactivated and descheduled before the green week would have promoted it. Reactivate only under a Shodan enterprise licence, or rebuild on a source whose terms permit resale.",
  ],
  // Vendor-terms audit batch 2, 2026-09-10 — docs/security/2026-09-10-vendor-terms-audit-batch-2.md.
  // Being listed here is what stops a direct caller: web3-assurance's
  // evaluators run executors via getDirectExecutor, which never reads
  // capabilities.is_active, so the database switch alone did not reach them.
  ...[
    "token-security-check",
    "wallet-risk-score",
    "approval-security-check",
    "phishing-site-check",
  ].map((slug): [string, string] => [
    slug,
    "deactivated 2026-09-10 (vendor-terms audit batch 2): GoPlus's API License Agreement — \"You shall not directly use our original data to conduct any commercial activities and generate revenue without Goplus's explicit written permission.\" Reactivate only with that written permission, displaying the \"Powered by Go+ Security\" attribution it also requires. Took solutions web3-counterparty-dd, web3-dapp-trust and web3-wallet-identity down with it.",
  ]),
  [
    "ip-risk-score",
    "deactivated 2026-09-10 (vendor-terms audit batch 2): it calls the same ip-api.com free endpoint that took ip-geolocation down on 2026-09-06 — \"The use of the API is strictly limited for a non-commercial purpose and in a non-commercial environment.\" That audit missed it; vendor-terms.test.ts caught it on its first run. Reactivate on an ip-api pro subscription, or an IP-intelligence source whose terms permit resale.",
  ],
  [
    "flight-status",
    "deactivated 2026-09-10 (vendor-terms audit batch 2): AviationStack's free plan is labelled \"Personal use\" and \"Non-Commercial Use\"; its FAQ says commercial use requires a paid subscription. Reactivate on a paid AviationStack plan, or a flight-data source whose terms permit resale.",
  ],
  [
    "docker-hub-info",
    "deactivated 2026-09-10 (vendor-terms audit batch 2): Docker's Terms of Use bar using the Services \"to mirror or replicate content for an unauthorized commercial service\"; reselling Docker Hub repository metadata per call is that. Reactivate only with Docker's authorisation.",
  ],
  [
    "github-user-profile",
    "deactivated 2026-09-10 (vendor-terms audit batch 2): GitHub's Acceptable Use Policies — personal information collected from the Service may be used \"only ... for the purpose for which that User has authorized it\" — and its API terms bar selling users' personal information. A per-call profile lookup sells a named person's profile. Not reactivatable on GitHub data. (github-repo-compare and github-repo-analyze stay: public repository metadata through the documented API.)",
  ],
  [
    "product-search",
    "deactivated 2026-08-12 (money-integrity batch): its only source is a Strale-operated Google Shopping scrape — the exact target DEC-20260427-H-4 prohibits (it evaded the blocklist via ccTLDs, now closed). No compliant source exists; sibling price-compare kept its licensed PriceRunner path, this capability has none. Reactivate only with a licensed product-search API.",
  ],
  // email-finder: built and pipeline-verified 2026-08-09 (19/19 structural,
  // 11/11 smoke), then shelved before activation on a value finding, not a
  // technical one. The capability infers a person's work address from a
  // domain's published email-format conventions. Independent testing against
  // two real domains drawn from our own 90-day traffic (lampin.com,
  // markforged.com) found ZERO published addresses on either — so the
  // evidence branch never fires, confidence is pinned at "low", and the
  // ranking degenerates to a generic convention list. It actively mis-ranks
  // lampin.com: it proposes keith.slowik@ when the real pattern is
  // keithslowik@, disproved by 12 addresses in our own transaction logs.
  // Root cause: modern corporate sites publish contact forms, not addresses.
  // Vendors like Hunter rely on a large harvested address corpus we do not
  // have.
  // DO NOT "fix" this by mining our own transactions table for addresses:
  // addresses submitted by customers for validation cannot be repurposed for
  // discovery (GDPR purpose limitation, Art. 5(1)(b)) — that is precisely the
  // failure mode CNIL fined Kaspr EUR 240k for in Dec 2023.
  // Reactivation requires a lawfully-sourced evidence corpus, not a code fix.
  [
    "email-finder",
    "shelved 2026-08-09: evidence branch never fires on real domains (0 published addresses on 2 tested), so output degenerates to unevidenced permutations and mis-ranks known cases; needs a lawful evidence corpus, not a code fix",
  ],
  [
    "ecb-interest-rates",
    // ECB SDW API is geo-restricted: Railway US East egress IPs receive
    // empty responses while EU-based servers get real data. The cap was
    // running but its correctness suite always failed, and a regression in
    // the test-runner (around 2026-04-20) stopped advancing
    // capabilities.last_tested_at when an infra_limited correctness test
    // failed. ECB stayed at the front of the scheduler queue with
    // last_tested_at frozen at 2026-03-23, consuming ~89% of test_results
    // bandwidth (12,132 of 13,650 inserts in the 7 days before deactivation)
    // and starving 155 other caps to unverified status.
    // Reactivation trigger: Railway EU-based runtime, OR migration to a
    // sanctioned ECB data feed that allows non-EU egress.
    "ECB SDW geo-restricted from Railway US East; was starving scheduler queue (see 2026-04-27 staleness investigation)",
  ],
  // australian-company-data: deactivated 2026-04-29. Duplicate of au-company-data.
  // Both target the Australian Business Register (ABR). au-company-data
  // (au-company-data.ts) calls the official ABR XML SOAP API directly (requires
  // ABN_LOOKUP_GUID, which is set). australian-company-data
  // (australian-company-data.ts) scrapes the abr.business.gov.au public web UI
  // via Browserless+Claude — Tier-1 violation per DEC-20260428-A (superseded
  // 2026-10-24 by DEC-20261023-A, under which it stays off as redundant). Since the
  // clean direct-API path is already live as au-company-data, this duplicate
  // is deactivated rather than migrated.
  [
    "australian-company-data",
    "duplicate of au-company-data which is the clean direct-API path; this Browserless scrape of abr.business.gov.au violated Tier 1 of DEC-20260428-A; stays off under DEC-20261023-A as redundant",
  ],
  // hong-kong-company-data: probed 2026-04-29. The public
  // data.cr.gov.hk/cr/api/api/v1/api_builder/json/local/search endpoint is
  // documented and works, but the underlying dataset only contains "C"-prefix
  // BRNs — i.e. Companies Limited by Guarantee (charities, foundations, NPOs).
  // Regular limited-by-shares HK companies (HSBC HK CR 263876 etc.) return
  // "No result found". Shipping this as "Hong Kong company data" would be
  // misleading. Reactivation requires a different source: paid Companies
  // Registry e-Search subscription, ICRIS API, or a licensed aggregator.
  [
    "hong-kong-company-data",
    "data.cr.gov.hk public dataset only covers CLG/NPO entities — no clean source for limited-by-shares companies (probed 2026-04-29)",
  ],
  // indian-company-data: probed 2026-04-29. data.gov.in publishes "Company
  // Master Data" with ~30 datasets, one per Registrar of Companies (RoC)
  // state. CIN format encodes state in chars 6-7, so the executor would parse
  // CIN → look up correct RoC dataset → query that specific resource_id. API
  // requires DATA_GOV_IN_API_KEY (free, registration at data.gov.in/my-account).
  // Doable as a clean Tier-2 ship after the key is provisioned.
  [
    "indian-company-data",
    "data.gov.in MCA Company Master Data probed 2026-04-29 — clean migration path, blocked on DATA_GOV_IN_API_KEY registration",
  ],
  // singapore-company-data REACTIVATED 2026-04-29: migrated from
  // OpenCorporates.com Browserless scrape (Tier-1 violation) to direct
  // data.gov.sg CKAN datastore_search API against the ACRA "Entities
  // Registered with ACRA" dataset (~2.1M records, monthly refresh,
  // Singapore Open Data Licence v1.0 — commercial reuse permitted with
  // attribution). acquisition_method: direct_api (DEC-20261023-A preferred lane;
  // formerly DEC-20260428-A Tier 2).
  [
    "annual-report-extract",
    // DEC-20260421-SE-B: Previous runtime fetched allabolag.se/{orgnr}/arsredovisning and
    // extracted financial fields from linked PDFs via Claude Haiku — banned by
    // DEC-20260420-H (Counterparty Assurance v1 forbids scraping). Bolagsverket's HVD API
    // exposes annual-report filing events but PDF content sits behind the paid
    // årsredovisning-ordering service (~50–200 SEK/report), breaking the €1.00 price point.
    // Only consumer was KYB Complete SE's step 4b (SE-only bonus, output fed
    // risk-narrative-generate via $all_results, no named field reads). Solution degrades
    // gracefully — credit-report-summary remains in group 4.
    // Reactivation trigger: licensed commercial aggregator contract that includes Swedish
    // annual reports, OR Bolagsverket extends free HVD access to PDF content.
    "No compliant free source for Swedish annual-report PDFs (see DEC-20260421-SE-B)",
  ],
  [
    "business-license-check-se",
    // DEC-20260421-SE-C: F-skatt/moms/employer flags have no free machine-readable source in 2026.
    // Skatteverket's F-skatt API is "under investigation" (no public API); Bolagsverket does not
    // expose tax-registration status. Previous runtime scraped allabolag.se, which surfaced
    // Skatteverket data via a KYB-competitor-owned aggregator — banned by DEC-20260420-H.
    // Reactivation trigger: Skatteverket ships a public F-skatt/moms/arbetsgivare lookup API,
    // OR a licensed commercial aggregator contract covers these fields.
    "No compliant source for F-skatt/moms/employer flags (see DEC-20260421-SE-C)",
  ],
  [
    "credit-report-summary",
    // DEC-20260405-B / DEC-20260422-SE-D: Swedish credit ratings, credit limits, and risk indicators
    // are proprietary products of commercial bureaus (UC/Enento, Bisnode/D&B, Allabolag). No free
    // government source exists — Bolagsverket is a registry, not a credit bureau. Previous runtime
    // scraped allabolag.se for rating + financial summary, which is banned by DEC-20260420-H.
    // The HVD API unlocked 2026-04-22 does not cover credit data (registry data only).
    // Reactivation trigger: licensed credit-bureau contract (UC, Bisnode, Creditsafe), or a Strale
    // solution that synthesises a risk score from Bolagsverket HVD + annual-report iXBRL financials
    // once Årsredovisningsinformation API access is in place (not a 1:1 replacement — a different
    // product, and must be named differently to avoid implying bureau-grade credit data).
    "No compliant source for Swedish credit ratings (see DEC-20260405-B / DEC-20260422-SE-D)",
  ],
  [
    "patent-search",
    // DEC-20260427-H-1: Runtime fetched patents.google.com via Browserless + Claude extraction.
    // Google's ToS forbids automated access to its services, and Google Patents is no exception.
    // PatentsView (USPTO) is HTTP 410. Free machine-readable alternatives exist but require
    // migration: EPO OPS (free with registration), USPTO PEDS (free), Lens.org (commercial tiers).
    // Reactivation trigger: migrate to EPO OPS / USPTO PEDS / Lens.org.
    "Google Patents scraping prohibited by Google ToS (see DEC-20260420-H)",
  ],
  // dutch-company-data REACTIVATED 2026-05-16 (Phase 2a): migrated from
  // northdata.com Browserless scrape (Tier 1 violation per DEC-20260427-I-1)
  // to Openapi.com WW-Top (Tier 3 vendor aggregator). KVK Option B closed
  // 2026-05-12 (DEC-20260512-A: Mirjam Boele confirmed KVK partner status
  // is closed to foreign EU entities); Openapi is the licensed-aggregator
  // path per DEC-20260507-B. Double-gated: OPENAPI_ENABLED env flag +
  // capabilities DB row is_active. Same pattern as Phase 1 AT (PR #121).
  // portuguese-company-data REACTIVATED 2026-05-16 (Phase 2b): migrated from
  // northdata.com Browserless scrape (Tier 1 violation per DEC-20260427-I-2)
  // to Openapi.com PT-Advanced (Tier 3 vendor aggregator). Satisfies the
  // "licensed multi-country aggregator" reactivation trigger named in
  // DEC-20260427-I-2. Double-gated: OPENAPI_ENABLED env flag + DB is_active.
  // Direct Registo Comercial / publicacoes.mj.pt integration queued as v1.1
  // quality upgrade per DEC-20260507-C.
  // lithuanian-company-data REACTIVATED 2026-04-29: migrated from
  // northdata.com aggregator scrape to direct data.gov.lt Spinta JSON API
  // (Registrų centras / JAR — Juridinių asmenų registras). Free, real-time
  // JSON, no signup, CC-BY 4.0 (commercial reuse permitted with attribution).
  // acquisition_method: direct_api (DEC-20261023-A preferred lane; formerly DEC-20260428-A Tier 2).
  // spanish-company-data REACTIVATED 2026-05-16 (Phase 2b): migrated from
  // empresia.es + infocif.es Browserless scraping (Tier 1 violation per
  // DEC-20260427-I-4) to Openapi.com ES-Advanced (Tier 3 vendor aggregator).
  // Satisfies the "licensed multi-country aggregator" reactivation trigger
  // named in DEC-20260427-I-4. Double-gated: OPENAPI_ENABLED env flag + DB
  // is_active. Direct Registradores integration queued as v1.1 quality
  // upgrade per DEC-20260507-C.
  // german-company-data REACTIVATED 2026-05-06: migrated from northdata.com
  // ToS-prohibited scrape (DEC-20260427-I-5) to direct OpenRegister API
  // (api.openregister.de). Free plan 500 credits/rolling 30d; a normal name
  // lookup consumes 11 credits. Account state is monitored by the Vendor
  // Control Tower and restored only after a provider-confirmed reset.
  // DEC-20260506-G; auth via OPENREGISTER_API_KEY. acquisition_method:
  // direct_api (DEC-20261023-A preferred lane; formerly DEC-20260428-A Tier 2).
  // austrian-company-data MIGRATED 2026-08-27: from Openapi.com WW-Top
  // (Tier 3 aggregator, never activated — stayed gated behind OPENAPI_ENABLED
  // pending the case-151296 countersignature) to the official Firmenbuch via
  // the JustizOnline IWG/HVD API (SOAP, X-API-KEY = JUSTIZONLINE_API_KEY,
  // CC BY 4.0). This is the exact reactivation trigger named in
  // DEC-20260427-I-6 ("licensed contract with the Austrian Justizministerium
  // for direct Firmenbuch API access"); acquisition_method: direct_api per
  // DEC-20260428-A Tier 2; DEC-20261023-A preferred lane. IWG token issued to Moonlighter AB 2026-08-27.
  // DB activation remains a separate operator action post-deploy.
  [
    "trustpilot-score",
    // DEC-20260427-H-2: Runtime fetched trustpilot.com/review/{domain} via Browserless + Claude.
    // Trustpilot's ToS forbids automated access to public review pages; Trustpilot Business
    // exposes a paid Reviews API for licensed access.
    // Reactivation trigger: Trustpilot Business API contract, OR migrate to a licensed
    // alternative (Reviews.io, Feefo, Yotpo).
    "Trustpilot scraping prohibited by ToS (see DEC-20260420-H)",
  ],
  [
    "salary-benchmark",
    // DEC-20260427-H-3: Runtime fetched glassdoor.com/Salaries/know/* via Browserless + Claude.
    // Glassdoor's ToS forbids automated access. No free licensed alternative covers global
    // salary benchmarks at the €0.05–0.20 price point.
    // Reactivation trigger: Glassdoor Partner Program API, OR migrate to a hybrid of Adzuna
    // (multi-country aggregate salaries), US BLS (US occupations), Eurostat (EU averages).
    "Glassdoor scraping prohibited by ToS (see DEC-20260420-H)",
  ],
  [
    "employer-review-summary",
    // DEC-20260427-H-4: Primary runtime fetched glassdoor.com/Reviews/* via Browserless + Claude;
    // fallback hit google.com/search. Both are ToS-prohibited (Glassdoor automation ban + Google
    // Search ToS forbids scraping). No compliant fallback exists.
    // Reactivation trigger: Glassdoor Partner Program API, OR licensed reviews aggregator
    // (Comparably, Indeed Reviews via partner channel).
    "Glassdoor + Google scraping prohibited by ToS (see DEC-20260420-H)",
  ],
  [
    "linkedin-url-validate",
    // DEC-20260427-H-5: Runtime sent HEAD/GET probes to linkedin.com to verify URL accessibility.
    // LinkedIn's User Agreement forbids any automated access, including status probes — the
    // hiQ Labs v. LinkedIn injunction does not bind Strale, and LinkedIn has continued sending
    // cease-and-desist letters to non-party scrapers.
    // Reactivation trigger: LinkedIn Marketing Developer Program / Sales Navigator API contract.
    "LinkedIn forbids all automated access incl. accessibility probes (see DEC-20260420-H)",
  ],
  // ─── Government public-UI scrapers, deactivated 2026-04-28 ────────────────
  // The 2026-04-21 platform-wide audit (Journal 34967c87082c8194bd85c5d618cd3585)
  // categorised these as "transport divergence": manifest names a government
  // authority as data_source, but runtime calls Strale's own scraper against
  // the government's public web UI rather than an API. DEC-20260427-I deactivated
  // the worse "full divergence" cases (third-party aggregators); transport-
  // divergence was left for migration. Today we tightened the posture and pulled
  // these too — Strale's Tier 1 doctrine (DEC-20260428-A, superseded 2026-10-24 by
  // DEC-20261023-A, which allows per-call public-source reads with checks) was "Strale itself never
  // operates scrapers" without exceptions, and a self-operated scraper against a
  // government UI is still a self-operated scraper. No third-party ToS violation
  // identified, but that doctrine allowed no exception. Under DEC-20261023-A
  // each could reopen per call once the authority's terms are recorded as
  // permitting it and the executor stops at blocks; until then they stay off.
  //
  // Reactivation per cap: licensed registry/source contract with the named
  // authority. The IE/IT-style transport-divergence pattern in irish-company-data
  // and latvian-company-data is the same shape and should be revisited as a
  // workstream, not a pre-emptive deactivation.
  // italian-company-data REACTIVATED 2026-05-16 (Phase 2c): migrated from
  // registroimprese.it Browserless scrape (Tier 1 violation per
  // DEC-20260428-A) to Openapi.com IT-Advanced (Tier 3 vendor aggregator
  // under that doctrine).
  // Satisfies the "licensed multi-country aggregator" reactivation trigger.
  // Final EU30 country to reach code parity — Phase 2c completes 30/30.
  // Double-gated: OPENAPI_ENABLED env flag + DB is_active. v1.1 deferrals:
  // IT-Full async (managers/subsidiaries) + UBO-Italy product + direct
  // InfoCamere integration per DEC-20260507-C.
  [
    "eu-court-case-search",
    // Runtime scrapes curia.europa.eu/juris (CJEU) and hudoc.echr.coe.int (ECHR).
    // Both are EU public court records and access is generally permitted, so
    // there is no clear third-party ToS violation. But Strale's Tier 1 doctrine
    // (DEC-20260428-A) prohibited Strale-operated scrapers categorically.
    // DEC-20261023-A (2026-10-24) allows CURIA/HUDOC per call, court-published
    // personal data included, once their terms are recorded as permitting it.
    // Reactivation: licensed CJEU / ECHR data feed, or migrate to bulk dataset
    // download where the source publishes one.
    "CURIA / HUDOC: off since DEC-20260428-A Tier 1; reopenable under DEC-20261023-A per-call lane once CURIA's and HUDOC's terms are recorded as permitting per-call access and the executor is reviewed against the rule's checks",
  ],
  // irish-company-data REACTIVATED 2026-04-29: migrated from Browserless +
  // Claude scrape of core.cro.ie to direct CRO Open Data Portal CKAN API
  // (opendata.cro.ie/api/3/action/datastore_search). Free, real-time JSON,
  // no signup, CC-BY 4.0 (commercial redistribution permitted with
  // attribution). acquisition_method: direct_api (DEC-20261023-A preferred lane; formerly DEC-20260428-A Tier 2).
  //
  // latvian-company-data REACTIVATED 2026-04-29: migrated from Browserless +
  // Claude scrape of info.ur.gov.lv to direct Latvian Open Data Portal CKAN
  // API (data.gov.lv/dati/api/3/action/datastore_search) against the
  // Uzņēmumu reģistra atvērtie dati resource. Free, real-time JSON, no
  // signup, CC0 1.0 (public domain — unrestricted commercial use).
  // acquisition_method: direct_api (DEC-20261023-A preferred lane; formerly DEC-20260428-A Tier 2).
  [
    "lithuanian-company-data",
    "deactivated 2026-09-25: get.data.gov.lt answers our production host with HTTP 500 and every other caller with 200. No call completed from 2026-08-21; the 2026-09-24 classifier-snapshot fix removed one failing read and exposed the next — the register query itself failed 5/5 after that deploy while the same URL answered 200 off-platform. Zero customer calls in the window. Reactivate once the register answers from where production runs (a different egress, or the portal lifting the block), proven by a production-side read, not a local one.",
  ],
  // ─── State drift recorded 2026-10-23 (portfolio plan Phase 0) ─────────────
  // These three were already switched off in the database, each with a
  // deactivation_reason, but were missing here, so code and catalogue
  // disagreed about whether they exist. Listing them changes nothing in
  // production; it only keeps their executors from registering.
  [
    "officer-search",
    "deactivated in the database 2026-06-11 (TTL expiry: suspended for 30 days without resolution); recorded here 2026-10-23",
  ],
  [
    "website-to-company",
    "deactivated in the database 2026-06-12 (TTL expiry: suspended for 30 days without resolution); recorded here 2026-10-23",
  ],
  [
    "us-court-search",
    "CourtListener API token rejected (HTTP 403), deactivated per DQ-4 (block 0089); to reactivate, restore COURTLISTENER_API_TOKEN, remove this entry, and set is_active, visible and x402_enabled back in the database (the sync here only ever deactivates)",
  ],
  [
    "price-compare",
    "deactivated 2026-10-30: price-compare reads www.pricerunner.<tld>/search, which redirects to /results, and PriceRunner's robots.txt has Disallow: /results for User-agent: * — since PR #786 (2026-10-28) every call fails the robots.txt check, so the source cannot be read under DEC-20261023-A. Reactivate only on a price source whose terms and robots.txt permit per-call automated reads (an official/affiliate product API); also set is_active, visible and x402_enabled back in the database (the sync here only ever deactivates)",
  ],
  [
    "eu-trademark-search",
    "deactivated 2026-11-06 (DQ-42, approved by Petter): eu-trademark-search renders euipo.europa.eu/eSearch/, and EUIPO's robots.txt has disallow: /eSearch/ for every agent — since PR #786 (2026-10-28) every call fails the robots.txt check and is not charged, so the source cannot be read under DEC-20261023-A (archive/receipts/2026-10-30-check-source-robots-access.json). Block 0148 records the reason in the database. Relist when the rebuild on EUIPO's official Trademark Search API ships (it needs the free EUIPO developer account Petter approved on 2026-11-06): remove this entry, set is_active, visible and x402_enabled back and clear deactivation_reason in the database (the sync here only ever deactivates)",
  ],
  [
    "gdpr-fine-lookup",
    "withheld 2026-11-11 (Petter, 2026-11-11, option \"a: withhold it now\"): its only source is enforcementtracker.com (CMS), whose licence page (https://www.enforcementtracker.com/license) says the database \"is licensed under a Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International License\" (credit: \"enforcementtracker.com, provided by CMS\"), and \"In accordance with §§ 44b, 87c German Copyright Law (Urheberrechtsgesetz, UrhG), we reserve the right to reproduce the contents of the database and essential parts thereof for the purposes of text and data mining.\" Strale sold this lookup per call, so it fails the condition of DEC-20261023-A's checks lane for per-call reads of public sources Strale chooses: the source's terms must permit automated per-call access, and these do not (never item 6, reselling against vendor terms, applies only by analogy). Whether enforcementtracker.com is also a never item 5 aggregator (EU database right) is an open policy call queued for Petter. Block 0153 records the reason and withholds every solution with it as a step (ai-act-assess). Reactivate only under a commercial licence from CMS, or rebuild on the regulators' own published decisions: remove this entry, set is_active, visible and x402_enabled back and clear deactivation_reason in the database (the sync here only ever deactivates)",
  ],
  // ─── Vendor terms do not permit our use, switched off 2026-12-21 ──────────
  // Petter approved all three in session on 2026-12-21 ("2-4 are ok"), which
  // is the founder gate for deactivating revenue earners (DEC-20260812-A).
  // Block 0168 records the reasons in the database and withholds any solution
  // with one of them as a step. Record: docs/strategy/2026-12-21-founder-approvals.md.
  [
    "us-sec-filings-extended",
    "switched off 2026-12-21 (Petter, 2026-12-21, \"2-4 are ok\"): it resells sec-api.io (api.sec-api.io), whose pricing page (https://sec-api.io/pricing, read 2026-12-21) permits \"redistribution and reselling\" only on the Enterprise & Institutions plan; Business Internal Use is \"Business internal only\" and Personal & Startups is personal or business-internal use. Strale holds no sec-api.io plan at all (SEC_API_IO_TOKEN is unset), so selling its results is reselling against vendor terms, a never item under DEC-20261023-A. Block 0168 records the reason in the database. Relist only after a rebuild on the SEC's own free EDGAR APIs (data.sec.gov and efts.sec.gov, public domain, declared User-Agent, 10 requests a second): remove this entry, set is_active, visible and x402_enabled back and clear deactivation_reason in the database (the sync here only ever deactivates)",
  ],
  [
    "stock-quote",
    "switched off 2026-12-21 (Petter, 2026-12-21, \"2-4 are ok\"): it calls Yahoo Finance's undocumented chart endpoint (query1.finance.yahoo.com/v8/finance/chart). Yahoo offers no public market-data API, and its terms of service (https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html, read 2026-12-21) bar collecting data from the Services \"using any automated means\", access by \"a method other than the interface and the instructions that we provide\", and reuse \"for any commercial purpose\". Selling each quote per call is reselling against vendor terms through an undocumented endpoint, a never item under DEC-20261023-A. Block 0168 records the reason in the database. Relist only on a licensed market-data source whose plan permits external redistribution (exchange fees included): remove this entry, set is_active, visible and x402_enabled back and clear deactivation_reason in the database (the sync here only ever deactivates)",
  ],
  [
    "ticker-lookup",
    "switched off 2026-12-21 (Petter, 2026-12-21, \"2-4 are ok\"): it calls Yahoo Finance's undocumented search endpoint (query1.finance.yahoo.com/v1/finance/search). Yahoo offers no public market-data API, and its terms of service (https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html, read 2026-12-21) bar collecting data from the Services \"using any automated means\", access by \"a method other than the interface and the instructions that we provide\", and reuse \"for any commercial purpose\". Selling each lookup per call is reselling against vendor terms through an undocumented endpoint, a never item under DEC-20261023-A. Block 0168 records the reason in the database. Relist only on a licensed source (for US issuers, the SEC's public-domain company_tickers_exchange.json is a candidate): remove this entry, set is_active, visible and x402_enabled back and clear deactivation_reason in the database (the sync here only ever deactivates)",
  ],
  // ─── Vendor terms do not permit our use, paused 2026-12-23 ────────────────
  // Petter approved all four in session on 2026-12-23 ("Pause all four
  // tools"), until their sources are replaced; that is the founder gate for
  // deactivating revenue earners (DEC-20260812-A). Block 0181 records the
  // reasons in the database and withholds any solution with one of them as a
  // step. Record: docs/strategy/2026-12-23-founder-approvals.md.
  [
    "brazilian-company-data",
    "paused 2026-12-23 (Petter, 2026-12-23, \"Pause all four tools\"): it calls ReceitaWS (receitaws.com.br), whose terms (receitaws.com.br/terms.pdf, clause 8, read 2026-12-23) say: \"Os dados retornados através das APIs podem ser utilizados apenas para benefício próprio do usuário, não sendo permitida qualquer comercialização através de outros sites ou qualquer outro meio.\" Selling each lookup per call is reselling against vendor terms, a never item under DEC-20261023-A. Block 0181 records the reason in the database. Relist only once the source is replaced by one whose terms permit commercial use: remove this entry, set is_active, visible and x402_enabled back and clear deactivation_reason in the database (the sync here only ever deactivates)",
  ],
  [
    "public-holiday-lookup",
    "paused 2026-12-23 (Petter, 2026-12-23, \"Pause all four tools\"): its holidays come from Nager.Date, through holiday-calendar, whose terms of service (https://nagerholidays.com/legal/termsofservice, read 2026-12-23) say: \"The Web API can be used for private or non-profit projects. For commercial purposes we require active sponsorship.\" No sponsorship is on record, so selling it per call is reselling against vendor terms, a never item under DEC-20261023-A. Block 0181 records the reason in the database. Relist only once the source is replaced by one whose terms permit commercial use: remove this entry, set is_active, visible and x402_enabled back and clear deactivation_reason in the database (the sync here only ever deactivates)",
  ],
  [
    "holiday-calendar",
    "paused 2026-12-23 (Petter, 2026-12-23, \"Pause all four tools\"): its holidays come from Nager.Date, whose terms of service (https://nagerholidays.com/legal/termsofservice, read 2026-12-23) say: \"The Web API can be used for private or non-profit projects. For commercial purposes we require active sponsorship.\" No sponsorship is on record, so selling it per call is reselling against vendor terms, a never item under DEC-20261023-A. Block 0181 records the reason in the database. Relist only once the source is replaced by one whose terms permit commercial use: remove this entry, set is_active, visible and x402_enabled back and clear deactivation_reason in the database (the sync here only ever deactivates)",
  ],
  [
    "business-day-check",
    "paused 2026-12-23 (Petter, 2026-12-23, \"Pause all four tools\"): it checks each date against Nager.Date's holidays, whose terms of service (https://nagerholidays.com/legal/termsofservice, read 2026-12-23) say: \"The Web API can be used for private or non-profit projects. For commercial purposes we require active sponsorship.\" No sponsorship is on record, so selling it per call is reselling against vendor terms, a never item under DEC-20261023-A. Block 0181 records the reason in the database. Relist only once the source is replaced by one whose terms permit commercial use: remove this entry, set is_active, visible and x402_enabled back and clear deactivation_reason in the database (the sync here only ever deactivates)",
  ],
  // ─── Crypto data: the source's terms do not cover our use, paused 2026-12-23 ──
  // Petter approved the three in session on 2026-12-23 ("Pause the three
  // crypto-data tools? - yes, see if we can find replacements"); that is the
  // founder gate for deactivating revenue earners (DEC-20260812-A). Block 0189
  // records the reasons in the database and withholds every solution with one
  // of them as a step (web3-protocol-health). Record:
  // docs/strategy/2026-12-23-founder-approvals.md.
  [
    "protocol-tvl-lookup",
    "paused 2026-12-23 (Petter, 2026-12-23, \"Pause the three crypto-data tools? - yes, see if we can find replacements\"): it reads protocol totals from DefiLlama's public API (api.llama.fi), whose terms (https://defillama.com/terms, clauses 7 and 8, read 2026-12-23) license the service, public API included, \"for personal, non-commercial purposes\" and do not allow reselling the data without permission. " +
      "The source's terms do not cover this use, a never item under DEC-20261023-A. Block 0189 records the reason in the database. Relist only once the source is replaced by one whose terms permit commercial use: remove this entry, set is_active, visible and x402_enabled back and clear deactivation_reason in the database (the sync here only ever deactivates)",
  ],
  [
    "protocol-fees-lookup",
    "paused 2026-12-23 (Petter, 2026-12-23, \"Pause the three crypto-data tools? - yes, see if we can find replacements\"): it reads protocol fees and revenue from DefiLlama's public API (api.llama.fi), whose terms (https://defillama.com/terms, clauses 7 and 8, read 2026-12-23) license the service, public API included, \"for personal, non-commercial purposes\" and do not allow reselling the data without permission. " +
      "The source's terms do not cover this use, a never item under DEC-20261023-A. Block 0189 records the reason in the database. Relist only once the source is replaced by one whose terms permit commercial use: remove this entry, set is_active, visible and x402_enabled back and clear deactivation_reason in the database (the sync here only ever deactivates)",
  ],
  [
    "stablecoin-flow-check",
    "paused 2026-12-23 (Petter, 2026-12-23, \"Pause the three crypto-data tools? - yes, see if we can find replacements\"): it reads stablecoin supply from DefiLlama's public API (stablecoins.llama.fi), whose terms (https://defillama.com/terms, clauses 7 and 8, read 2026-12-23) license the service, public API included, \"for personal, non-commercial purposes\" and do not allow reselling the data without permission. " +
      "The source's terms do not cover this use, a never item under DEC-20261023-A. Block 0189 records the reason in the database. Relist only once the source is replaced by one whose terms permit commercial use: remove this entry, set is_active, visible and x402_enabled back and clear deactivation_reason in the database (the sync here only ever deactivates)",
  ],
  // Record: handoff/_general/from-code/2026-12-24-pause-shipping-cost-estimate.md.
  [
    "shipping-cost-estimate",
    "paused 2026-12-24 until its prices have a source: the 36 base prices and the weight steps in the tool name no carrier price list, and none was found for them. Block 0201 records the reason in the database. Relist only once every price comes from a named carrier price list whose terms permit this use: remove this entry, set is_active, visible and x402_enabled back and clear deactivation_reason in the database (the sync here only ever deactivates)",
  ],
  // ─── UK property vertical, parked 2026-04-28 ─────────────────────────────
  // Built on 2026-04-11 in a fast push to claim ground after a Reddit
  // competitor post (Journal 33f67c87...d9049b). Audit on 2026-04-21
  // (Journal 34967c87...c5d618cd3585) flagged them as the "10 pre-manifest
  // UK-property capabilities with no data_source at all". A to-do was
  // raised the same week — "Decide UK-property suspended capabilities:
  // permanent park or temporary?" (page 34967c87...df56a10c2bb3) — but
  // the page was never written and the question was never answered.
  // They've sat in lifecycle_state=suspended since the 7d auto-suspend
  // hit. Today (2026-04-28), confirmed parked: out of scope for the
  // Counterparty Assurance v1 wedge, and revival requires real onboarding (all
  // 9 currently have last_tested_at=NULL and matrix_sqs=NULL — they were
  // never validated end-to-end). Reactivation when the property vertical
  // is the active focus, not before.
  ["uk-epc-rating",        "UK property vertical parked — never validated, out of v1 wedge scope (see Journal 2026-04-28-partial-failure-cap-triage)"],
  ["uk-flood-risk",        "UK property vertical parked — never validated, out of v1 wedge scope"],
  ["uk-sold-prices",       "UK property vertical parked — never validated, out of v1 wedge scope"],
  ["uk-rental-yield",      "UK property vertical parked — never validated, out of v1 wedge scope"],
  ["uk-crime-stats",       "UK property vertical parked — never validated, out of v1 wedge scope"],
  ["uk-deprivation-index", "UK property vertical parked — never validated, out of v1 wedge scope"],
  ["uk-transport-access",  "UK property vertical parked — never validated, out of v1 wedge scope"],
  ["council-tax-lookup",   "UK property vertical parked — never validated, out of v1 wedge scope"],
  ["stamp-duty-calculate", "UK property vertical parked — never validated, out of v1 wedge scope"],
  // Not a terms problem: GLEIF permits resale. Held so that the promotion job
  // cannot list it, which needs is_active = true.
  [
    "entity-resolve",
    "held 2026-12-23, before it was ever listed: GLEIF records can carry the names and addresses of sole traders, and its personal-data classification waits for Petter's answer (DEC-20261223-A). Its stored known answer must also be the one in the manifest, which checks the company by value. To lift: remove this entry and the \"Currently unavailable.\" opening of its description and deploy; run a backfill first, so the stored known answer is replaced while the tool still cannot be listed; then set is_active back in the database (the sync here only ever deactivates). The backfill writes its rows but reports the tool as not ready until is_active is back; if it ever needs an active row, do both in one sitting",
  ],
]);

export function getDeactivatedCapabilities(): ReadonlyMap<string, string> {
  return DEACTIVATED;
}

export interface AutoRegisterCounts {
  executors_registered: number;
  providers_registered: number;
  skipped_deactivated: number;
  errors: number;
}

/** Resolve `manifests/` from the running source tree (works for src/ and dist/). */
function resolveManifestsDir(): string {
  // auto-register lives at apps/api/{src,dist}/capabilities/. Walk up four
  // levels to reach the repo root, then into manifests/.
  return resolve(import.meta.dirname, "..", "..", "..", "..", "manifests");
}

/** Read manifest slugs from manifests/*.yaml, skipping malformed files. */
function readManifestSlugs(manifestsDir: string): string[] {
  if (!existsSync(manifestsDir)) {
    logError("auto-register-manifests-dir-missing", new Error(`manifests/ not found at ${manifestsDir}`), {});
    return [];
  }
  const files = readdirSync(manifestsDir).filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"));
  const slugs: string[] = [];
  for (const file of files) {
    const filenameSlug = file.replace(/\.(yaml|yml)$/, "");
    try {
      const raw = readFileSync(resolve(manifestsDir, file), "utf8");
      const parsed = yaml.load(raw) as { slug?: string; data_access?: unknown } | null;
      const slug = parsed?.slug;
      if (typeof slug !== "string" || slug.length === 0) {
        logError("auto-register-manifest-no-slug", new Error("manifest missing top-level slug field"), { file });
        continue;
      }
      if (slug !== filenameSlug) {
        // Filename and slug must match. The pipeline assumes manifests/<slug>.yaml.
        logError(
          "auto-register-manifest-slug-filename-mismatch",
          new Error(`manifest slug "${slug}" does not match filename "${filenameSlug}"`),
          { file, manifest_slug: slug, filename_slug: filenameSlug },
        );
        continue;
      }
      slugs.push(slug);
      // DEC-20261023-A: the manifest's data_access block is the default the
      // executor wrapper stamps onto provenance (lib/data-access.ts). An
      // invalid block is logged and skipped; it never blocks registration.
      if (parsed?.data_access !== undefined) {
        const access = parseDataAccess(parsed.data_access);
        if (access.ok) {
          registerDataAccess(slug, access.value);
        } else {
          logError("auto-register-manifest-data-access-invalid", new Error(access.errors.join("; ")), { file, slug });
        }
      }
    } catch (err) {
      logError("auto-register-manifest-parse-failed", err, { file });
    }
  }
  return slugs.sort();
}

// Cache the registration result so repeated calls within a single process
// short-circuit. In production auto-register runs once at startup, but
// vitest re-runs it per test file (each ssrf-bucket-*.test.ts has its own
// beforeAll that calls autoRegisterCapabilities). Without caching, each
// test pays the full 313-manifest disk-read + DB-sync cost — under
// parallel fs contention this trips vitest's 10s hookTimeout. Module
// state is per-worker-process, so the cache is naturally scoped right.
let cachedResult: AutoRegisterCounts | null = null;

export async function autoRegisterCapabilities(): Promise<AutoRegisterCounts> {
  if (cachedResult) return cachedResult;
  const dir = import.meta.dirname;
  const manifestsDir = resolveManifestsDir();

  // Phase 1: capability executors driven by manifests/<slug>.yaml
  const slugs = readManifestSlugs(manifestsDir);

  let registered = 0;
  let skipped = 0;
  let errors = 0;
  // One line per deactivated slug, each carrying its full reason, is ~30 lines
  // of boot log whose content is already in DEACTIVATED above and never
  // changes between boots. That volume helped cross Railway's
  // 500-logs/sec-per-replica limit, which drops messages silently and took
  // real error lines with it (2026-10-30). Collect the slugs and log them
  // once; the real-failure labels below stay per-slug, so an expected skip is
  // still never confused with a bug.
  const skippedSlugs: string[] = [];

  for (const slug of slugs) {
    if (DEACTIVATED.has(slug)) {
      skippedSlugs.push(slug);
      skipped++;
      continue;
    }

    // Resolve the executor file relative to this module so the same
    // logic works from both src/ (tsx) and dist/ (compiled).
    const executorTsPath = resolve(dir, `${slug}.ts`);
    const executorJsPath = resolve(dir, `${slug}.js`);
    const executorExists = existsSync(executorTsPath) || existsSync(executorJsPath);

    if (!executorExists) {
      logError(
        "auto-register-executor-file-missing",
        new Error(`manifest references slug "${slug}" but no executor file exists at ${slug}.{ts,js}`),
        { capability_slug: slug },
      );
      errors++;
      continue;
    }

    try {
      await import(`./${slug}.js`);
    } catch (err) {
      logError("auto-register-import-failed", err, { capability_slug: slug });
      errors++;
      continue;
    }

    if (!getExecutor(slug)) {
      logError(
        "auto-register-no-executor-after-import",
        new Error(`module ./${slug}.js imported successfully but did not call registerCapability("${slug}", ...)`),
        { capability_slug: slug },
      );
      errors++;
      continue;
    }

    registered++;
  }

  // Phase 2: DataProvider fallback chains. Each module side-effect-registers
  // its chain via registerChain() on import. Static imports avoid the vite
  // dynamic-import limitation that broke chain loading under vitest, and
  // make the provider list explicit (the old filesystem glob masked drift —
  // a stale provider for a deactivated cap, e.g. australian-company-data,
  // was being registered for months without anyone noticing).
  let providerCount = 0;
  const providerImports: Array<{ name: string; load: () => Promise<unknown> }> = [
    { name: "finnish-company-data", load: () => import("./providers/finnish-company-data.js") },
    { name: "latvian-company-data-sdda", load: () => import("./providers/latvian-company-data-sdda.js") },
    { name: "norwegian-company-data", load: () => import("./providers/norwegian-company-data.js") },
    { name: "swiss-company-data", load: () => import("./providers/swiss-company-data.js") },
  ];
  for (const { name, load } of providerImports) {
    try {
      await load();
      providerCount++;
    } catch (err) {
      logError("auto-register-provider-import-failed", err, { provider: name });
      errors++;
    }
  }

  if (skippedSlugs.length > 0) {
    log.info(
      {
        label: "auto-register-skip-deactivated",
        count: skippedSlugs.length,
        capability_slugs: skippedSlugs,
      },
      "auto-register-skip-deactivated",
    );
  }

  log.info(
    {
      label: "auto-register-done",
      executors_registered: registered,
      providers_registered: providerCount,
      skipped_deactivated: skipped,
      errors,
    },
    "auto-register-done",
  );

  // Phase 3: sync DEACTIVATED list to DB catalog state. Deactivation here
  // means "no executor" — but if the cap's row stayed is_active=true /
  // visible=true / x402_enabled=true, it would still appear in the public
  // catalog as a paid capability that returns "no executor registered" on
  // call. That's a worse failure mode than just hiding it. This pass keeps
  // the runtime DEACTIVATED map and the DB catalog in lockstep on every
  // boot, so adding a cap to the map auto-hides it from /v1/capabilities,
  // /x402/catalog, and the website without manual SQL.
  if (DEACTIVATED.size > 0 && process.env.DATABASE_URL) {
    try {
      const { getDb } = await import("../db/index.js");
      const { inArray, eq, or, and } = await import("drizzle-orm");
      const { capabilities } = await import("../db/schema.js");
      const slugs = [...DEACTIVATED.keys()];
      // Pre-fix used `sql\`WHERE slug = ANY(${slugs})\`` which failed at
      // runtime with `op ANY/ALL (array) requires array on right side` —
      // drizzle's sql template expanded the JS array as a positional
      // parameter list rather than a single PG array, so ANY() saw N
      // separate text args instead of one array. Switched to drizzle's
      // inArray() helper which constructs `slug IN (...)` correctly.
      const result = await getDb()
        .update(capabilities)
        .set({
          isActive: false,
          visible: false,
          x402Enabled: false,
          updatedAt: new Date(),
        })
        .where(
          and(
            inArray(capabilities.slug, slugs),
            or(
              eq(capabilities.isActive, true),
              eq(capabilities.visible, true),
              eq(capabilities.x402Enabled, true),
            ),
          ),
        )
        .returning({ slug: capabilities.slug });
      if (result.length > 0) {
        log.info(
          { label: "auto-register-deactivated-synced", synced_count: result.length, slugs: result.map((r) => r.slug) },
          "auto-register-deactivated-synced",
        );
      }
    } catch (err) {
      // Non-fatal — caps just remain visible until next boot. Better than
      // crashing startup over a catalog drift fix.
      logError("auto-register-deactivated-sync-failed", err, { count: DEACTIVATED.size });
    }
  }

  cachedResult = {
    executors_registered: registered,
    providers_registered: providerCount,
    skipped_deactivated: skipped,
    errors,
  };
  return cachedResult;
}

/** For tests that need to force a re-run (rare). Resets the idempotency cache. */
export function resetAutoRegisterCacheForTests(): void {
  cachedResult = null;
}
