/**
 * Dependency manifest — single source of truth for all external providers.
 *
 * Every external API or service Strale depends on has an entry here.
 * This manifest drives:
 *   - dependency-health.ts (health probes auto-generated from this)
 *   - startup env var validation
 *   - invariant checker migration completeness check
 *   - alert messages ("4 capabilities affected")
 *
 * MIGRATION PROTOCOL:
 * When replacing a provider:
 * 1. Add the new provider entry with `replacedFrom` pointing to the old name
 * 2. Set `retired: true` on the old provider entry (do NOT delete it)
 * 3. Update `capabilities` on the new provider
 * 4. Deploy — the invariant checker will flag any remaining code references
 *    to the retired provider's baseUrl
 */
import { STRALE_USER_AGENT } from "./site-access.js";
import { STRALE_REGISTRY_USER_AGENT } from "./user-agent.js";

export type AuthType =
  | "api-key-header"
  | "api-key-query"
  | "bearer"
  | "basic"
  | "none";

export type ProviderTier =
  | "free"
  | "paid"
  | "self-hosted";

export interface HealthProbe {
  path: string;
  method: "GET" | "POST" | "HEAD";
  body?: Record<string, unknown>;
  healthyStatuses: number[];
  timeoutMs: number;
  functional?: boolean;
  /** Skip auth headers on the probe request. Use when an unauthenticated
   *  request (e.g. 401 response) is sufficient to prove connectivity
   *  without consuming API quota. */
  skipAuth?: boolean;
}

export interface DependencyProvider {
  name: string;
  displayName: string;
  description: string;
  baseUrl: string;
  /** Alternate base URLs forming a pool. The probe treats the pool as healthy
   *  if ANY endpoint responds — use for free/public services where individual
   *  endpoints have opaque rate limits and the capability itself fails over. */
  fallbackBaseUrls?: string[];
  authType: AuthType;
  envVar?: string;
  /** No fallback is possible without this credential; refuse before execution. */
  credentialsRequired?: boolean;
  authHeader?: string;
  /** Query-param name when authType === "api-key-query". Required for probes
   *  that don't set skipAuth. Capability execution code can also read this
   *  to keep auth shape consistent. */
  authQueryParam?: string;
  /** Extra headers needed for the probe (e.g. anthropic-version) */
  extraProbeHeaders?: Record<string, string>;
  healthProbe: HealthProbe;
  capabilities: string[];
  /** Capabilities that use this provider only after cheaper/free paths fail. */
  fallbackCapabilities?: string[];
  tier: ProviderTier;
  replacedFrom?: string;
  migratedAt?: string;
  retired?: boolean;
  /** Kept on record but not called: every capability it serves is paused, and
   *  its terms do not cover our use, so it is not probed either. Unlike
   *  `retired`, the paused executors may still name its baseUrl. */
  held?: boolean;
}

export const PROVIDERS: DependencyProvider[] = [
  {
    name: "npm",
    displayName: "npm",
    description: "Public package registry JSON API; no credentials or billable calls.",
    baseUrl: "https://registry.npmjs.org",
    authType: "none",
    extraProbeHeaders: { "User-Agent": STRALE_USER_AGENT },
    healthProbe: { path: "/-/ping", method: "GET", healthyStatuses: [200], timeoutMs: 5000, skipAuth: true },
    capabilities: ["npm-package-info", "package-docs"],
    tier: "free",
  },

  {
    name: "pypi",
    displayName: "PyPI",
    description: "Public package registry JSON API; no credentials or billable calls.",
    baseUrl: "https://pypi.org",
    authType: "none",
    extraProbeHeaders: { "User-Agent": STRALE_USER_AGENT },
    healthProbe: { path: "/simple/requests/", method: "HEAD", healthyStatuses: [200], timeoutMs: 5000, skipAuth: true },
    capabilities: ["pypi-package-info", "package-docs"],
    tier: "free",
  },

  {
    name: "nta-houjin",
    displayName: "NTA Corporate Number Web-API",
    description: "Official Japanese corporate-number register, API v4.",
    baseUrl: "https://api.houjin-bangou.nta.go.jp",
    authType: "api-key-query",
    envVar: "NTA_HOUJIN_APP_ID",
    credentialsRequired: true,
    authQueryParam: "id",
    // Static root reachability only: no ID, query or corporate-data lookup.
    healthProbe: { path: "/", method: "GET", healthyStatuses: [200, 400, 401, 403, 404], timeoutMs: 5000, skipAuth: true },
    capabilities: ["japanese-company-data"],
    tier: "free",
  },

  {
    name: "euipo",
    displayName: "EUIPO Trademark search API",
    description: "Official EU trade mark register, API 1.1.0.",
    baseUrl: "https://api.euipo.europa.eu/trademark-search",
    // A login gives a bearer token. Paired with EUIPO_CLIENT_SECRET, which the client checks itself.
    authType: "bearer",
    envVar: "EUIPO_CLIENT_ID",
    credentialsRequired: true,
    // An unauthenticated request: EUIPO documents 401 for it. Never a login.
    healthProbe: { path: "/trademarks", method: "GET", healthyStatuses: [401], timeoutMs: 12_000, skipAuth: true },
    capabilities: ["eu-trademark-search"],
    tier: "free",
    // Off sale (DQ-42): not probed. Remove when the tool is relisted, which also
    // turns on the refusal before payment while EUIPO_CLIENT_ID is not set.
    held: true,
  },

  // ─── Self-hosted ──────────────────────────────────────────────────────────
  {
    name: "browserless",
    displayName: "Browserless (Chromium)",
    description: "Chromium browser automation for web scraping and rendering.",
    baseUrl: "", // read from BROWSERLESS_URL at runtime
    // Browserless v2 cloud (production-*.browserless.io) uses ?token= query
    // string auth. Bearer header is rejected at the openresty edge with HTTP
    // 500 before reaching the account.
    authType: "api-key-query",
    envVar: "BROWSERLESS_API_KEY",
    authQueryParam: "token",
    healthProbe: {
      // Reachability only; rendering a synthetic page consumes account units.
      // Authenticated allowance/health comes from the zero-cost account API.
      path: "/",
      method: "GET",
      healthyStatuses: [200, 401, 403, 404],
      timeoutMs: 5000,
      skipAuth: true,
    },
    // Only capabilities that genuinely REQUIRE Browserless are listed here
    // — i.e. they call Browserless directly and have no fallback. The
    // scheduler uses this list to gate test runs by provider health, so
    // listing a cap here means "test fails when Browserless is down."
    //
    // Capabilities that go through web-provider.ts / browserless-extract.ts
    // have a 2-tier fallback (plain HTTP → Browserless) and
    // continue to work even when Browserless is down. Those caps are NOT
    // listed here — they should still be tested when Browserless is unhealthy.
    capabilities: [
      "annual-report-extract",   // direct Browserless call for PDF retrieval
      "company-enrich",          // direct Browserless call
      "customs-duty-lookup",      // tariff rows require rendering; skipFallback: true
      "html-to-pdf",             // requires real Chromium PDF rendering
      "landing-page-roast",      // direct Browserless screenshot
      "screenshot-url",          // requires real Chromium screenshots
      "web-extract",             // web-provider.ts with skipFallback: true — no plain-fetch/Jina tier, so still requires Browserless
    ],
    fallbackCapabilities: [
      "accessibility-audit", "australian-company-data", "business-license-check-se",
      "company-tech-stack", "competitor-compare", "container-track", "cookie-scan",
      "employer-review-summary", "eu-court-case-search",
      "gdpr-fine-lookup",
      "patent-search", "price-compare", "pricing-page-extract",
      "privacy-policy-analyze", "product-reviews-extract", "product-search",
      "return-policy-extract", "salary-benchmark", "seo-audit", "structured-scrape",
      "terms-of-service-extract", "trustpilot-score", "url-to-markdown",
      "youtube-summarize",
    ],
    tier: "self-hosted",
  },

  // ─── AI providers ─────────────────────────────────────────────────────────
  {
    name: "anthropic",
    displayName: "Anthropic Claude API",
    description: "LLM inference for AI-assisted capabilities.",
    baseUrl: "https://api.anthropic.com",
    authType: "api-key-header",
    envVar: "ANTHROPIC_API_KEY",
    authHeader: "x-api-key",
    extraProbeHeaders: { "anthropic-version": "2023-06-01" },
    healthProbe: {
      path: "/v1/models",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 5000,
    },
    capabilities: [
      "address-parse", "agent-trace-analyze", "australian-company-data",
      "annual-report-extract", "api-docs-generate", "api-mock-response",
      "blog-post-outline", "brand-mention-search",
      "business-license-check-se", "canadian-company-data", "changelog-generate",
      "classify-text", "code-convert", "code-review", "commit-message-generate",
      "company-enrich", "company-industry-classify", "company-tech-stack",
      "competitor-compare", "container-track", "context-window-optimize",
      "contract-extract", "cookie-scan", "cz-company-data",
      "crontab-generate", "curl-to-code", "customs-duty-lookup",
      "danish-company-data", "diff-review", "docstring-generate", "dockerfile-generate",
      "email-draft", "employer-review-summary", "env-template-generate",
      "error-explain", "estonian-company-data", "eu-court-case-search",
      "fake-data-generate",
      "finnish-company-data", "french-company-data", "gdpr-fine-lookup",
      "github-actions-generate", "github-repo-analyze", "hs-code-lookup",
      "image-to-text", "invoice-extract", "jsdoc-generate",
      "job-posting-analyze", "landing-page-roast", "meeting-notes-extract",
      "nginx-config-generate", "norwegian-company-data", "openapi-generate",
      "patent-search", "pdf-extract", "pii-redact",
      "pr-description-generate", "price-compare",
      "pricing-page-extract", "privacy-policy-analyze", "product-reviews-extract",
      "product-search", "prompt-compress", "prompt-optimize",
      "readme-generate", "receipt-categorize", "regex-explain", "regex-generate",
      "release-notes-generate", "resume-parse", "return-policy-extract",
      "risk-narrative-generate", "salary-benchmark",
      "schema-migration-generate", "sentiment-analyze", "social-post-generate",
      "sql-explain", "sql-generate", "sql-optimize", "structured-scrape",
      "summarize",
      "terms-of-service-extract", "test-case-generate", "translate",
      "trustpilot-score", "uk-company-data", "us-company-data",
      "web-extract", "webhook-test-payload", "website-to-company", "youtube-summarize",
    ],
    tier: "paid",
  },

  // ─── Search ───────────────────────────────────────────────────────────────
  {
    name: "serper",
    displayName: "Serper (Google Search API)",
    description: "Google search results API via Serper.dev.",
    baseUrl: "https://google.serper.dev",
    authType: "api-key-header",
    envVar: "SERPER_API_KEY",
    authHeader: "X-API-KEY",
    healthProbe: {
      // Unauthenticated POST — 401/403 proves service is reachable
      // without consuming a billable Google search query.
      path: "/search",
      method: "POST",
      body: { q: "connectivity_probe", num: 1 },
      healthyStatuses: [200, 401, 403],
      timeoutMs: 8000,
      skipAuth: true,
    },
    capabilities: [
      "google-search", "google-news-search", "serp-analyze",
      "serp-related-questions", "keyword-rank-check", "keyword-rank-batch",
      "brand-mention-search", "backlink-check",
    ],
    fallbackCapabilities: ["adverse-media-check"],
    tier: "paid",
  },

  // ─── AML / Compliance ─────────────────────────────────────────────────────
  {
    name: "dilisense",
    displayName: "Dilisense (AML Screening)",
    description: "Sanctions, PEP, and adverse media screening via consolidated global databases.",
    baseUrl: "https://api.dilisense.com",
    authType: "api-key-header",
    envVar: "DILISENSE_API_KEY",
    authHeader: "x-api-key",
    healthProbe: {
      // Unauthenticated probe: 401 proves the service is reachable without
      // consuming API quota. skipAuth omits the x-api-key header.
      path: "/v1/checkIndividual?names=connectivity_probe",
      method: "GET",
      healthyStatuses: [200, 400, 401, 404],
      timeoutMs: 5000,
      skipAuth: true,
    },
    capabilities: ["sanctions-check", "pep-check", "officer-pep-screen"],
    fallbackCapabilities: ["adverse-media-check"],
    tier: "paid",
    replacedFrom: "opensanctions",
    migratedAt: "2026-03-25",
  },

  // ─── Company registries ───────────────────────────────────────────────────
  {
    name: "openregister",
    displayName: "OpenRegister (Germany)",
    description: "German commercial-register company data and account credit state.",
    baseUrl: "https://api.openregister.de",
    authType: "bearer",
    envVar: "OPENREGISTER_API_KEY",
    healthProbe: {
      // Reachability only. Authenticated allowance checks belong to the Vendor
      // Control Tower; this unauthenticated 401 costs zero credits.
      path: "/v1/credits",
      method: "GET",
      healthyStatuses: [200, 401, 403],
      timeoutMs: 5000,
      skipAuth: true,
    },
    capabilities: ["german-company-data"],
    tier: "free",
  },
  {
    name: "justizonline",
    displayName: "JustizOnline Firmenbuch (Austria)",
    description:
      "Austrian Firmenbuch high-value datasets via the JustizOnline IWG API (SOAP, CC BY 4.0).",
    baseUrl: "https://justizonline.gv.at",
    authType: "api-key-header",
    envVar: "JUSTIZONLINE_API_KEY",
    authHeader: "X-API-KEY",
    healthProbe: {
      // The WSDL itself requires the IWG token (verified live 2026-08-27:
      // 401 without, 200 with). An unauthenticated GET therefore proves
      // reachability at zero cost and without spending the token.
      path: "/jop/api/at.gv.justiz.fbw/ws/fbw.wsdl",
      method: "GET",
      healthyStatuses: [200, 401, 403],
      timeoutMs: 8000,
      skipAuth: true,
    },
    capabilities: ["austrian-company-data"],
    tier: "free",
  },
  {
    name: "esortcode",
    displayName: "eSortcode Confirmation of Payee",
    description: "Commercial Pay.UK Confirmation of Payee lookups with finite account credits.",
    baseUrl: "https://wsp.esortcode.com",
    authType: "api-key-header",
    envVar: "ESORTCODE_API_KEY",
    authHeader: "Authorization",
    healthProbe: {
      path: "/uk/v1/cop",
      method: "GET",
      healthyStatuses: [200, 400, 401, 403, 404],
      timeoutMs: 5000,
      skipAuth: true,
    },
    capabilities: ["uk-cop-check"],
    tier: "paid",
  },
  {
    name: "cobalt-intelligence",
    displayName: "Cobalt Intelligence",
    description: "Commercial US company-data lookup API.",
    baseUrl: "https://apigateway.cobaltintelligence.com",
    authType: "api-key-header",
    envVar: "COBALT_API_KEY",
    // No fallback source: every rail refuses before payment while the key is
    // unset, and block 0170 keeps the capability unlisted (DEC-20261221-C).
    credentialsRequired: true,
    authHeader: "x-api-key",
    healthProbe: { path: "/v1/search", method: "GET", healthyStatuses: [400, 401, 403, 404], timeoutMs: 5000, skipAuth: true },
    capabilities: ["us-company-data-cobalt"],
    tier: "paid",
  },
  {
    name: "einsearch",
    displayName: "Liberty Data EINsearch",
    description: "Commercial US EIN matching and company search API.",
    baseUrl: "https://einsearch.com",
    authType: "api-key-header",
    envVar: "EINSEARCH_API_KEY",
    authHeader: "Authorization",
    healthProbe: { path: "/api/v1/search", method: "GET", healthyStatuses: [400, 401, 403, 404], timeoutMs: 5000, skipAuth: true },
    capabilities: ["us-ein-match"],
    tier: "paid",
  },
  {
    name: "sec-api-io",
    displayName: "sec-api.io",
    description: "Commercial extended SEC filings search API with a finite trial allowance.",
    baseUrl: "https://api.sec-api.io",
    authType: "api-key-query",
    envVar: "SEC_API_IO_TOKEN",
    authQueryParam: "token",
    // sec-api.io answers an unauthenticated GET / with 200 (checked
    // 2026-09-11). Without 200 here the probe logged "Unexpected HTTP 200" and
    // raised "sec-api-io is not responding" every hour against a live service.
    healthProbe: { path: "/", method: "GET", healthyStatuses: [200, 400, 401, 403, 404], timeoutMs: 5000, skipAuth: true },
    capabilities: ["us-sec-filings-extended"],
    tier: "paid",
  },
  {
    name: "companies-house",
    displayName: "Companies House (UK)",
    description: "UK company registration and PSC data via Companies House API.",
    baseUrl: "https://api.company-information.service.gov.uk",
    authType: "basic",
    envVar: "COMPANIES_HOUSE_API_KEY",
    healthProbe: {
      path: "/search/companies?q=test&items_per_page=1",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 8000,
    },
    capabilities: ["uk-company-data", "uk-companies-house-officers", "beneficial-ownership-lookup", "insolvency-check"],
    tier: "free",
  },

  // ─── Public / unauthenticated APIs ────────────────────────────────────────
  {
    name: "vies",
    displayName: "VIES (EU VAT Validation)",
    description: "EU VAT number validation via the European Commission VIES service.",
    baseUrl: "https://ec.europa.eu",
    authType: "none",
    healthProbe: {
      path: "/taxation_customs/vies/rest-api/check-status",
      method: "GET",
      healthyStatuses: [200],
      // No shorter than vat-validate's own VIES call (15s). A probe that gives
      // up before the tool does reports a slow-but-working source as down;
      // see PROBE_TIMEOUT_MATCHES_TOOL in dependency-manifest-probes.test.ts.
      timeoutMs: 15000,
    },
    capabilities: ["vat-validate"],
    tier: "free",
  },
  {
    name: "gleif",
    displayName: "GLEIF (LEI Registry)",
    description: "Global Legal Entity Identifier lookup via the GLEIF API.",
    baseUrl: "https://api.gleif.org",
    authType: "none",
    healthProbe: {
      path: "/api/v1/lei-records?page[size]=1",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 5000,
    },
    capabilities: ["lei-lookup"],
    tier: "free",
  },
  {
    name: "brreg",
    displayName: "Brønnøysund Register (Norway)",
    description: "Norwegian business registry via Brreg API.",
    baseUrl: "https://data.brreg.no",
    authType: "none",
    healthProbe: {
      path: "/enhetsregisteret/api/enheter?size=1",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 5000,
    },
    capabilities: ["norwegian-company-data"],
    tier: "free",
  },
  {
    name: "sudreg",
    displayName: "Sudski registar (Croatia)",
    description: "Croatian Court Register public API — OAuth2 client credentials.",
    baseUrl: "https://sudreg-data.gov.hr/api/javni",
    authType: "bearer",
    envVar: "SUDREG_CLIENT_ID",
    healthProbe: {
      // Unauthenticated GET returns 401 without consuming OAuth quota.
      path: "/sudovi",
      method: "GET",
      healthyStatuses: [200, 401],
      timeoutMs: 15000, // no shorter than croatian-company-data's data call (15s; its token call is 10s)
      skipAuth: true,
    },
    capabilities: ["croatian-company-data"],
    tier: "free",
  },
  {
    name: "gemi",
    displayName: "GEMI Open Data (Greece)",
    description: "Greek Business Registry (Γενικό Εμπορικό Μητρώο) Open Data API — api_key header.",
    baseUrl: "https://opendata-api.businessportal.gr/api/opendata/v1",
    authType: "api-key-header",
    envVar: "GEMI_API_KEY",
    healthProbe: {
      // Unauthenticated GET returns 401 without consuming the 8 req/min quota.
      path: "/companies/000237954001",
      method: "GET",
      healthyStatuses: [200, 401],
      timeoutMs: 5000,
      skipAuth: true,
    },
    capabilities: ["greek-company-data"],
    tier: "free",
  },

  // ─── Web3 providers (free, no key) ────────────────────────────────────────
  {
    name: "goplus",
    displayName: "GoPlus Security",
    description: "Web3 security API — wallet risk, token security, approval risk, phishing detection.",
    baseUrl: "https://api.gopluslabs.io",
    authType: "none",
    healthProbe: {
      path: "/api/v1/token_security/1?contract_addresses=0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 5000,
    },
    capabilities: [
      "wallet-risk-score", "token-security-check",
      "approval-security-check", "phishing-site-check",
    ],
    tier: "free",
  },
  {
    name: "defillama",
    displayName: "DeFi Llama",
    description: "DeFi analytics — protocol TVL, fees, revenue, stablecoin flows.",
    baseUrl: "https://api.llama.fi",
    authType: "none",
    healthProbe: {
      path: "/protocols",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 10000,
    },
    capabilities: [
      "protocol-tvl-lookup", "protocol-fees-lookup", "stablecoin-flow-check",
    ],
    tier: "free",
    // Paused 2026-12-23 (Petter, block 0189): its terms do not cover our use.
    held: true,
  },
  {
    name: "etherscan",
    displayName: "Etherscan V2",
    description: "EVM chain explorer API — wallet age, contract verification, gas prices, balances.",
    baseUrl: "https://api.etherscan.io",
    authType: "api-key-query",
    envVar: "ETHERSCAN_API_KEY",
    healthProbe: {
      // Unauthenticated probe — 401/403 proves reachability without quota consumption
      path: "/v2/api?chainid=1&module=gastracker&action=gasoracle",
      method: "GET",
      healthyStatuses: [200, 401, 403],
      timeoutMs: 5000,
      skipAuth: true,
    },
    // No capability uses Etherscan since 2026-09-11: its free API forbids
    // commercial use (vendor-terms audit). The wallet and gas capabilities moved
    // to alchemy-eth and contract-verify-check to sourcify. Only web3-assurance
    // evaluators still import the client, which refuses every call unless
    // ETHERSCAN_COMMERCIAL_PLAN is set.
    capabilities: [],
    tier: "free",
  },
  {
    name: "alternative-me",
    displayName: "Alternative.me",
    description: "Crypto Fear & Greed Index — market sentiment indicator.",
    baseUrl: "https://api.alternative.me",
    authType: "none",
    healthProbe: {
      path: "/fng/?limit=1&format=json",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 3000,
    },
    capabilities: ["fear-greed-index"],
    tier: "free",
  },
  // ── Free scholarly / public-record APIs added 2026-09-04 (agent-tooling
  //    basket: what the largest x402 buyer purchases elsewhere). All keyless;
  //    probes are the cheapest documented call on each host.
  {
    name: "overture-maps",
    displayName: "Overture Maps Foundation (places theme)",
    description: "Monthly open places GeoParquet release on the AWS Open Data bucket, read anonymously.",
    baseUrl: "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com",
    authType: "none",
    // The release listing places-search itself reads first: free, keyless,
    // a few hundred bytes (Principle A).
    healthProbe: {
      path: "/?list-type=2&prefix=release/&delimiter=/",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 6000,
    },
    capabilities: ["places-search"],
    tier: "free",
  },
  {
    name: "openalex",
    displayName: "OpenAlex",
    description: "Open catalogue of scholarly works, authors and venues (OurResearch).",
    baseUrl: "https://api.openalex.org",
    authType: "none",
    // OpenAlex meters every call against a daily budget: without an API key,
    // $0.10/day shared by everyone on the caller's IP. A search costs $0.001
    // (`X-RateLimit-Cost-USD`), a filtered list $0.0001, and a single-record
    // lookup $0 (all checked 2026-10-23). The probe used to be a search; at
    // ~1,000 probes a day it spent the whole budget by ~02:15 UTC, after which
    // OpenAlex answered 429 to everything — the probe and every customer call
    // to the capabilities below — for the rest of the day. A singleton lookup
    // still reaches the live works database and costs nothing (Principle A).
    // Blind spot: if the budget is ever spent by real traffic, this free probe
    // may stay green while searches get 429; the capabilities' own failures
    // surface that, not the probe.
    healthProbe: {
      path: "/works/W2144093431?select=id&mailto=support@strale.io",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 6000,
    },
    capabilities: ["academic-paper-search", "paper-details", "citation-graph"],
    tier: "free",
  },
  {
    name: "arxiv",
    displayName: "arXiv API",
    description: "arXiv preprint search (Atom feed, export.arxiv.org).",
    baseUrl: "https://export.arxiv.org",
    authType: "none",
    healthProbe: {
      path: "/api/query?search_query=all:test&max_results=1",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 15000, // no shorter than arxiv-search's own call (15s)
    },
    capabilities: ["arxiv-search"],
    tier: "free",
  },
  {
    name: "ncbi-eutils",
    displayName: "NCBI E-utilities (PubMed)",
    description: "PubMed search and summaries via NCBI Entrez E-utilities.",
    baseUrl: "https://eutils.ncbi.nlm.nih.gov",
    authType: "none",
    healthProbe: {
      path: "/entrez/eutils/esearch.fcgi?db=pubmed&term=test&retmax=1&retmode=json&tool=strale&email=support@strale.io",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 6000,
    },
    capabilities: ["pubmed-search"],
    tier: "free",
  },
  {
    name: "hn-algolia",
    displayName: "Hacker News Search (Algolia)",
    description: "Official Hacker News search API hosted by Algolia.",
    baseUrl: "https://hn.algolia.com",
    authType: "none",
    healthProbe: {
      path: "/api/v1/search?query=test&hitsPerPage=1",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 8000, // no shorter than hacker-news-search's own call (8s)
    },
    capabilities: ["hacker-news-search"],
    tier: "free",
  },
  {
    name: "met-norway",
    displayName: "MET Norway",
    description: "Norwegian Meteorological Institute's Locationforecast 2.0 (api.met.no). Free and keyless; requires an identifying User-Agent.",
    baseUrl: "https://api.met.no",
    authType: "none",
    // Without it MET answers 403.
    extraProbeHeaders: { "User-Agent": STRALE_REGISTRY_USER_AGENT },
    healthProbe: {
      // The product's documentation page, not a forecast: MET forbids asking
      // for a forecast again before its Expires time, and probes run more
      // often than that. MET documents no status endpoint. Any answer that is
      // not a refusal (403), throttling (429) or a server error shows the
      // service is up; 404 and 405 are listed because this path's answer to
      // HEAD has not been observed yet (first production probe will show it).
      path: "/weatherapi/locationforecast/2.0/documentation",
      method: "HEAD",
      healthyStatuses: [200, 404, 405],
      timeoutMs: 10000,
      skipAuth: true,
    },
    // Geoapify (place names only) has no entry: coordinates work without it.
    capabilities: ["weather-lookup"],
    tier: "free",
  },
  {
    name: "sec-edgar",
    displayName: "SEC EDGAR",
    description: "U.S. SEC EDGAR company submissions and ticker index (data.sec.gov).",
    baseUrl: "https://data.sec.gov",
    authType: "none",
    extraProbeHeaders: { "User-Agent": "Strale/1.0 (support@strale.io)" },
    healthProbe: {
      path: "/submissions/CIK0000320193.json",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 8000,
    },
    capabilities: ["sec-edgar-filings"],
    tier: "free",
  },
  {
    // The ticker → CIK index lives on www.sec.gov, not data.sec.gov; every
    // ticker-based call depends on it (review of #518), so it is probed on
    // its own. The file is ~800 KB; four probes a day is negligible.
    name: "sec-ticker-index",
    displayName: "SEC company ticker index",
    description: "SEC's ticker → CIK mapping file on www.sec.gov, used to resolve tickers for EDGAR lookups.",
    baseUrl: "https://www.sec.gov",
    authType: "none",
    extraProbeHeaders: { "User-Agent": "Strale/1.0 (support@strale.io)" },
    healthProbe: {
      path: "/files/company_tickers.json",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 8000,
    },
    capabilities: ["sec-edgar-filings"],
    tier: "free",
  },
  {
    name: "nvd",
    displayName: "NIST NVD",
    description: "National Vulnerability Database CVE API 2.0 (keyless: 5 requests / 30 s).",
    baseUrl: "https://services.nvd.nist.gov",
    authType: "none",
    healthProbe: {
      path: "/rest/json/cves/2.0?cveId=CVE-2021-44228",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 15000,
    },
    capabilities: ["cve-details"],
    tier: "free",
  },
  {
    name: "usgs-earthquake",
    displayName: "USGS Earthquake Hazards",
    description: "USGS FDSN event web service (earthquake catalogue).",
    baseUrl: "https://earthquake.usgs.gov",
    authType: "none",
    healthProbe: {
      path: "/fdsnws/event/1/query?format=geojson&limit=1&minmagnitude=6",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 12000, // no shorter than usgs-earthquake-search's own call (12s)
    },
    capabilities: ["usgs-earthquake-search"],
    tier: "free",
  },
  {
    // Retired: replaced by alchemy-eth (authenticated RPC with known quota).
    // Kept for event-history continuity. The invariant checker's migration
    // check greps capabilities/ for this baseUrl; the URL now lives only in
    // src/lib/eth-rpc-endpoints.ts as a fallback, not in capabilities/.
    name: "publicnode",
    displayName: "PublicNode Ethereum RPC (retired)",
    description: "Retired — replaced by Alchemy. See provider 'alchemy-eth'.",
    baseUrl: "https://ethereum-rpc.publicnode.com",
    authType: "none",
    healthProbe: {
      path: "/",
      method: "POST",
      body: { jsonrpc: "2.0", method: "eth_blockNumber", params: [], id: 1 },
      healthyStatuses: [200],
      timeoutMs: 5000,
    },
    capabilities: [],
    tier: "free",
    retired: true,
    migratedAt: "2026-04-17",
  },
  // ─── Jina Reader (retired 2026-10-24) ──────────────────────────────────────
  // Was tier 2 of web-provider.ts and layer 2 of url-to-markdown. Removed under
  // DEC-20261023-A: the hosted reader retries a non-200 fetch through its own
  // rotating proxy pool unless told not to, and does not report the target's
  // status, so a block on that route could be neither seen nor honoured. It
  // also ran keyless (JINA_API_KEY was never set in production), i.e. on the
  // anonymous free tier, whose commercial-use terms were never recorded.
  {
    name: "jina-reader",
    displayName: "Jina Reader (retired)",
    description: "Retired 2026-10-24 under DEC-20261023-A — no capability fetches through r.jina.ai.",
    baseUrl: "https://r.jina.ai",
    authType: "none",
    healthProbe: {
      path: "/https://example.com",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 10000,
      skipAuth: true,
    },
    capabilities: [],
    tier: "free",
    retired: true,
    migratedAt: "2026-10-24",
  },
  {
    // Alchemy Ethereum mainnet — authenticated RPC with known CU quota.
    //
    // The probe hits /v2/probe (an invalid key segment) with skipAuth:true
    // and accepts 401 as healthy — 401 proves the service is reachable
    // without consuming compute units. No fallback pool: the free public
    // endpoints it used to fall back to were removed from the executors by
    // the 2026-09-10 vendor-terms audit, and a probe that stays green on an
    // endpoint the capability no longer uses would report the wrong thing.
    //
    // The real Alchemy URL with the API key is built at request time inside
    // the ENS executors (see src/lib/eth-rpc-endpoints.ts).
    name: "alchemy-eth",
    displayName: "Alchemy Ethereum RPC",
    // One key serves the networks enabled on its Alchemy app (each must be
    // enabled there, or that chain answers 403); the probe checks the
    // Ethereum host only.
    description: "Authenticated JSON-RPC and transfer index on Ethereum, Base, Arbitrum, Optimism, Polygon and BNB Chain: ENS, gas fees, wallet balance, transactions and age. Free tier.",
    baseUrl: "https://eth-mainnet.g.alchemy.com",
    authType: "none",
    envVar: "ALCHEMY_API_KEY",
    replacedFrom: "publicnode",
    migratedAt: "2026-04-17",
    healthProbe: {
      // Invalid key path — Alchemy returns 401 without consuming quota.
      // Free-pool fallbacks ignore the path and return 200 on a valid
      // eth_blockNumber call, so we accept both statuses as healthy.
      path: "/v2/probe",
      method: "POST",
      body: { jsonrpc: "2.0", method: "eth_blockNumber", params: [], id: 1 },
      healthyStatuses: [200, 401],
      timeoutMs: 5000,
      skipAuth: true,
    },
    capabilities: [
      "ens-resolve", "ens-reverse-lookup",
      "gas-price-check", "wallet-balance-lookup", "wallet-transactions-lookup", "wallet-age-check",
    ],
    tier: "free",
  },
  {
    // Sourcify — open-source, open-data contract verification repository.
    // Used by contract-verify-check since 2026-09-11 (replaced Etherscan).
    name: "sourcify",
    displayName: "Sourcify",
    description: "Smart-contract source verification repository (open data). No key.",
    baseUrl: "https://sourcify.dev",
    authType: "none",
    healthProbe: {
      path: "/server/health",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 5000,
    },
    capabilities: ["contract-verify-check"],
    tier: "free",
  },

  // ─── Retired providers (keep for migration completeness checks) ───────────
  // NOTE: OPENSANCTIONS_API_KEY in Railway can be removed — this provider
  // is retired (replaced by Dilisense on 2026-03-25). The key is dead.
  // Remove via: Railway dashboard → strale service → Variables → Delete OPENSANCTIONS_API_KEY
  {
    name: "opensanctions",
    displayName: "OpenSanctions (RETIRED)",
    description: "Former sanctions/PEP screening provider. Replaced by Dilisense on 2026-03-25.",
    baseUrl: "https://api.opensanctions.org",
    authType: "none",
    healthProbe: {
      path: "/health/ready",
      method: "GET",
      healthyStatuses: [200],
      timeoutMs: 5000,
    },
    capabilities: [],
    tier: "free",
    retired: true,
  },
];

// ─── Capability-level overrides (documentation, no runtime behavior) ────────

export const CAPABILITY_OVERRIDES: Record<string, { required_region?: string; note?: string }> = {
  "ecb-interest-rates": {
    required_region: "eu",
    note: "ECB SDW API only accessible from EU IPs — suspended until EU infrastructure available",
  },
};

/** Returns only active providers: not retired, not held */
export function getActiveProviders(): DependencyProvider[] {
  return PROVIDERS.filter((p) => !p.retired && !p.held);
}

/** Returns only retired providers */
export function getRetiredProviders(): DependencyProvider[] {
  return PROVIDERS.filter((p) => p.retired);
}

/** Look up a provider by name */
export function getProvider(name: string): DependencyProvider | undefined {
  return PROVIDERS.find((p) => p.name === name);
}

/** Only explicitly mandatory credentials gate customer execution. Providers
 * with fallbacks retain their existing behaviour. No secret values escape.
 */
export function hasMissingRequiredCredential(slug: string): boolean {
  return getActiveProviders().some(p => p.credentialsRequired && p.capabilities.includes(slug)
    && !!p.envVar && !process.env[p.envVar]?.trim());
}

/**
 * A provider's curated `capabilities` list (e.g. browserless's hand-curated
 * "genuinely requires this provider, no fallback" set). Single accessor so
 * every "which capabilities are curated as depending on provider X" call
 * site reads the exact same lookup instead of each independently
 * re-deriving `getActiveProviders().find(p => p.name === X)?.capabilities`.
 * Consumers: credential-health.ts (skip-when-credential-missing) and
 * upstream-health-gate.ts (skip-when-provider-unhealthy). Returns [] if no
 * active provider with that name is registered.
 */
export function getCuratedProviderCapabilities(providerName: string): string[] {
  return getActiveProviders().find((p) => p.name === providerName)?.capabilities ?? [];
}
