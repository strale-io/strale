/**
 * Capabilities whose own upstream sources charge Strale nothing per call.
 *
 * Why this exists: `getExecutor` marks every call to a capability that is not
 * `computed` (and not one of the metered vendors) as `unmetered_upstream`,
 * which makes the transaction's `cost_cents` NULL. That is right when the
 * upstream may bill, but most of the catalogue reads free public sources
 * (company registers, statistics offices, package registries, a URL the
 * caller named). For those, NULL hid a known zero, and only about 14% of paid
 * revenue had a recorded cost.
 *
 * A slug listed here records a zero-cent cost item naming its source instead
 * of the unknown. Everything else the call does is still metered on its own:
 * LLM calls through `createAnthropicClient`, Browserless through
 * `browserlessFetch`, and Serper/Dilisense/eSortcode/OpenRegister through
 * `meteredVendorFetch`. A step that reaches one of those still records its
 * cost (or its unknown), so a listed slug can never hide a billed call made
 * through a metered path.
 *
 * Rule for adding a slug: every upstream the executor reaches outside those
 * metered paths must be free per call to Strale (a public API with no
 * per-call charge, a free registration key, DNS/WHOIS, local data, or a URL
 * the caller named). Never infer it from the acquisition method.
 * `free-upstreams.test.ts` refuses a listed slug whose executor imports a
 * known paid, unmetered client or reads a paid vendor's key.
 *
 * Reporting only: nothing here changes a price or a debit.
 */
export const FREE_UPSTREAMS: Readonly<Record<string, string>> = {
  // Company registers and official business data (free public APIs; some use a free registration key).
  "au-company-data": "Australian Business Register (free GUID)",
  "beneficial-ownership-lookup": "Companies House API (free key)",
  "canadian-company-data": "Corporations Canada",
  "country-tax-rates": "our own table, compiled from TEDB and national tax authorities",
  "croatian-company-data": "Sudski registar open data (free registration)",
  "cz-company-data": "ARES",
  "cz-unreliable-vat-payer": "Czech tax administration (ADIS)",
  "entity-resolve": "GLEIF",
  "eori-validate": "European Commission EORI service",
  "estonian-company-data": "e-Business Register open data",
  "finnish-company-data": "PRH open data",
  "fr-bodacc-lookup": "BODACC open data",
  "free-image-search": "Wikimedia Commons",
  "french-company-data": "Recherche d'entreprises (api.gouv.fr)",
  "french-insolvency-check": "BODACC open data",
  "gleif-l2-children-lookup": "GLEIF",
  "gleif-l2-ubo-lookup": "GLEIF",
  "greek-company-data": "GEMI open data (free key)",
  "hong-kong-company-data": "Hong Kong Companies Registry open data (data.cr.gov.hk)",
  "insolvency-check": "Companies House API (free key)",
  "irish-company-data": "CRO open data",
  "japanese-company-data": "National Tax Agency corporate number API (free app ID)",
  "latvian-company-data": "Latvian open data portal",
  "lei-lookup": "GLEIF",
  "no-bankruptcy-check": "Brønnøysundregistrene",
  "norwegian-company-data": "Brønnøysundregistrene",
  "polish-company-data": "KRS API",
  "singapore-company-data": "data.gov.sg",
  "slovak-company-data": "Register of legal entities (RPO)",
  "slovenian-company-data": "OPSI open data",
  "swedish-company-data": "Bolagsverket high-value datasets API (free)",
  "swiss-company-data": "Zefix",
  "topic-interest": "Wikimedia page views and Wikipedia API",
  "uk-companies-house-officers": "Companies House API (free key)",
  "uk-company-data": "Companies House API (free key)",
  "uk-disqualified-director-check": "Companies House API (free key)",
  "uk-filing-events": "Companies House API (free key)",
  "uk-gazette-notice-search": "The Gazette",
  "uk-planning-constraints-check": "planning.data.gov.uk, Environment Agency flood-monitoring API and ONS Postcode Directory (open data)",
  "timezone-lookup": "bundled time zone data (IANA and OpenStreetMap)",
  "us-bank-check": "FDIC BankFind",
  "us-carrier-check": "FMCSA open data (data.transportation.gov)",
  "us-company-data": "SEC EDGAR",
  "us-drug-label-lookup": "openFDA",
  "us-medical-device-check": "openFDA",
  "company-fundamentals": "SEC EDGAR",
  "sec-edgar-filings": "SEC EDGAR",
  "sec-filing-events": "SEC EDGAR",
  "security-identifier-lookup": "OpenFIGI (no key)",
  "vat-validate": "VIES, HMRC, Brønnøysundregistrene and the Swiss UID register",
  "vasp-non-compliant-check": "ESMA interim MiCA register",
  "vasp-verify": "ESMA interim MiCA register",
  // Composites: each step runs through getExecutor and records its own cost.
  "company-status-check": "composite of metered steps",
  // Public-sector statistics, science and safety data.
  "academic-paper-search": "OpenAlex",
  "arxiv-search": "arXiv",
  "citation-graph": "OpenAlex",
  "clinical-trials-search": "ClinicalTrials.gov",
  "country-economic-indicators": "World Bank",
  "country-trade-data": "World Bank",
  "cve-details": "NIST NVD",
  "cve-lookup": "OSV",
  "doi-resolve": "Crossref and DataCite",
  "eu-regulation-search": "EUR-Lex",
  "eurostat-data": "Eurostat",
  "fda-safety-search": "openFDA",
  "food-safety-rating-uk": "Food Standards Agency",
  "job-board-search": "JobTech, France Travail and USAJOBS (free keys)",
  "nl-bag-address": "Kadaster BAG (free key)",
  "nl-energy-label": "EP-Online (free key)",
  "nl-housing-price-index": "CBS open data",
  "nl-housing-stats": "CBS open data",
  "nl-woz-value": "CBS open data",
  "nordic-statistics": "SCB, SSB and Statistics Finland",
  "official-economic-indicators": "ONS, Bank of Canada, US Treasury Fiscal Data and Canada's statistics agency",
  "paper-details": "OpenAlex",
  "pubmed-search": "NCBI E-utilities",
  "ted-procurement": "TED",
  "uk-tender-search": "Contracts Finder",
  "us-product-recall-search": "CPSC",
  "usgs-earthquake-search": "USGS",
  // Package registries and code hosting.
  "dependency-audit": "npm, PyPI and OSV",
  "github-repo-analyze": "GitHub public API",
  "github-repo-compare": "GitHub public API",
  "npm-package-info": "npm registry",
  "package-docs": "npm and PyPI",
  "package-security-audit": "npm, PyPI, OSV and deps.dev",
  "pypi-package-info": "PyPI",
  "social-profile-check": "npm, PyPI and GitHub public APIs",
  // Free public APIs.
  "address-geocode": "Geoapify (free plan)",
  "address-validate": "Geoapify (free plan)",
  "breach-exposure-check": "Have I Been Pwned public breach list",
  "business-day-check": "bundled holiday table (vacanza/holidays, MIT)",
  "cert-transparency-search": "Cert Spotter (unauthenticated) and crt.sh",
  "company-news": "GDELT",
  "currency-convert": "ECB reference rates via Frankfurter",
  "email-deliverability-check": "SpamCop public DNS blocklist",
  "exchange-rate": "ECB reference rates via Frankfurter",
  "fear-greed-index": "alternative.me",
  "forex-history": "ECB reference rates via Frankfurter",
  "hacker-news-search": "HN Search (Algolia public API)",
  "holiday-calendar": "bundled holiday table (vacanza/holidays, MIT)",
  "page-speed-test": "the caller's URL",
  "postal-code-lookup": "Zippopotam.us",
  "public-posts-search": "mastodon.social",
  "protocol-fees-lookup": "DefiLlama",
  "protocol-tvl-lookup": "DefiLlama",
  "public-holiday-lookup": "bundled holiday table (vacanza/holidays, MIT)",
  "stablecoin-flow-check": "DefiLlama",
  "stock-quote": "Yahoo Finance public endpoint",
  "ticker-lookup": "Yahoo Finance public endpoint",
  "weather-lookup": "MET Norway and Geoapify (free plan)",
  // DNS, WHOIS and mail checks.
  "dns-lookup": "DNS",
  "domain-age-check": "WHOIS/RDAP",
  "email-auth-check": "DNS",
  "email-reputation-score": "DNS",
  "email-validate": "DNS",
  "email-validate-bulk": "DNS",
  "mx-lookup": "DNS",
  "website-popularity": "Chrome UX Report copy on GitHub and Majestic Million (open data)",
  "whois-lookup": "WHOIS/RDAP",
  // Bundled data held by Strale.
  "license-compatibility-check": "bundled SPDX data",
  "places-search": "Overture Maps open data",
  "local-business-search": "Overture Maps open data and Geoapify (free plan)",
  // A single fetch of a URL or host the caller named (Browserless and LLM steps are metered separately).
  "accessibility-audit": "the caller's URL",
  "api-health-check": "the caller's URL",
  "base64-encode-url": "the caller's URL",
  "c2pa-inspect": "the caller's URL",
  "company-enrich": "the caller's URL",
  "company-tech-stack": "the caller's URL",
  "competitor-compare": "the caller's URLs",
  "contract-extract": "the caller's document",
  "broken-link-check": "the caller's URL and the addresses it links to",
  "company-open-jobs": "Greenhouse, Ashby and Recruitee public job boards, and the caller's domain",
  "cookie-scan": "the caller's URL",
  "document-ocr": "the caller's document, OCR run locally",
  "domain-contact-extract": "the caller's domain",
  "domain-reputation": "the caller's domain",
  "email-pattern-discover": "the caller's domain",
  "gdpr-website-check": "the caller's URL",
  "header-security-check": "the caller's URL",
  "html-to-pdf": "the caller's URL",
  "image-resize": "the caller's image",
  "image-to-text": "the caller's image",
  "invoice-extract": "the caller's document",
  "job-posting-analyze": "the caller's URL",
  "landing-page-roast": "the caller's URL",
  "link-extract": "the caller's URL",
  "meta-extract": "the caller's URL",
  "og-image-check": "the caller's URL",
  "page-exists": "the caller's URL",
  "paid-api-preflight": "the caller's URL",
  "pdf-extract": "the caller's document",
  "port-check": "the caller's host",
  "pricing-page-extract": "the caller's URL",
  "privacy-policy-analyze": "the caller's URL",
  "product-reviews-extract": "the caller's URL",
  "receipt-categorize": "the caller's document",
  "redirect-trace": "the caller's URL",
  "resume-parse": "the caller's document",
  "return-policy-extract": "the caller's URL",
  "robots-txt-parse": "the caller's URL",
  "screenshot-url": "the caller's URL",
  "seo-audit": "the caller's URL",
  "sitemap-parse": "the caller's URL",
  "social-post-generate": "the caller's URL",
  "ssl-certificate-chain": "the caller's host",
  "ssl-check": "the caller's host",
  "startup-domain-check": "DNS and npm, PyPI and GitHub public APIs",
  "structured-scrape": "the caller's URL",
  "tech-stack-detect": "the caller's URL",
  "terms-of-service-extract": "the caller's URL",
  "uptime-check": "the caller's URL",
  "url-health-check": "the caller's URL",
  "url-to-markdown": "the caller's URL",
  "url-to-text": "the caller's URL",
  "web-extract": "the caller's URL",
  "website-carbon-estimate": "the caller's URL",
  // Per-call reads of public pages (Browserless and LLM steps are metered separately).
  "container-track": "carriers' public tracking pages",
  "customs-duty-lookup": "Access2Markets",
  "eu-trademark-search": "EUIPO public search",
  "gdpr-fine-lookup": "Enforcement Tracker",
  "price-compare": "public price comparison pages",
  "youtube-summarize": "YouTube public page",
};

/**
 * Family tools (src/families) whose source.yaml says a call costs us nothing.
 * The same rule as above, decided once per source; free-upstreams.test.ts
 * holds every family engine to the same checks as a listed slug.
 */
const familyUpstreams = new Map<string, string>();
export function registerFreeUpstream(slug: string, source: string): void {
  familyUpstreams.set(slug, source);
}

export function freeUpstreamSource(slug: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(FREE_UPSTREAMS, slug) ? FREE_UPSTREAMS[slug] : familyUpstreams.get(slug);
}
