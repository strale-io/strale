import { and, eq } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { capabilities, solutions } from "../../db/schema.js";
import { logWarn } from "../log.js";
import { isStoppedEnding } from "../rdap/stopped-endings.js";
import { toRegistrableDomain } from "../target-input.js";

// F-0-009 Stage 2: integrity hashing moved to jobs/integrity-hash-retry.ts.

/**
 * Prices come from the live catalogue, never from this file. Until 2026-12-20
 * each example carried a price literal; 18 of 30 had drifted (sanctions-check
 * advertised at €0.02 against a €0.20 list price) and four named tools that
 * were no longer listed. An example whose tool is not listed now is dropped.
 */
type Example = { slug: string; description: string };
export type PricedExample = Example & { price_cents: number; price: string };
export type UpgradePrices = ReadonlyMap<string, number>;

const PRICE_TTL_MS = 10 * 60 * 1000;
let priceCache: { at: number; prices: UpgradePrices } | null = null;
const PRICE_RETRY_MS = 60 * 1000;
let priceFailedAt: number | null = null;
let priceLoad: Promise<UpgradePrices | null> | null = null;

/**
 * slug -> list price in cents for every listed capability and active
 * solution, cached for ten minutes. Returns the last good map (or null) when
 * the database is unreachable, so a free call never fails on its advice.
 */
export async function getUpgradePrices(now: () => number = Date.now): Promise<UpgradePrices | null> {
  if (priceCache && now() - priceCache.at < PRICE_TTL_MS) return priceCache.prices;
  // A failed load is not retried for a minute, so an unreachable database
  // does not slow every free call, and concurrent callers share one load.
  if (priceFailedAt != null && now() - priceFailedAt < PRICE_RETRY_MS) return priceCache?.prices ?? null;
  priceLoad ??= loadUpgradePrices(now).finally(() => { priceLoad = null; });
  return priceLoad;
}

async function loadUpgradePrices(now: () => number): Promise<UpgradePrices | null> {
  try {
    const db = getDb();
    const [caps, sols] = await Promise.all([
      db.select({ slug: capabilities.slug, priceCents: capabilities.priceCents })
        .from(capabilities)
        .where(and(eq(capabilities.isActive, true), eq(capabilities.visible, true))),
      db.select({ slug: solutions.slug, priceCents: solutions.priceCents })
        .from(solutions)
        .where(eq(solutions.isActive, true)),
    ]);
    const prices = new Map<string, number>();
    for (const r of [...caps, ...sols]) prices.set(r.slug, r.priceCents);
    priceCache = { at: now(), prices };
    priceFailedAt = null;
    return prices;
  } catch (err) {
    priceFailedAt = now();
    logWarn("upgrade-prices-unavailable", err instanceof Error ? err.message : String(err));
    return priceCache?.prices ?? null;
  }
}

/** Test hook: forget the cached prices. */
export function resetUpgradePricesForTest(): void {
  priceCache = null;
  priceFailedAt = null;
  priceLoad = null;
}

/** Each example with its live price; one that is not listed, or has no known price, is dropped. */
export function pricedExamples<T extends Example>(examples: T[], prices: UpgradePrices | null): (T & PricedExample)[] {
  if (!prices) return [];
  return examples.flatMap((e) => {
    const cents = prices.get(e.slug);
    if (cents == null) return [];
    return [{ ...e, price_cents: cents, price: `€${(cents / 100).toFixed(2)}` }];
  });
}

// ── Contextual upgrade block for free-tier responses ──────────────────────────

const FALLBACK_EXAMPLES: Record<string, Example[]> = {
  "url-to-markdown":  [{ slug: "web-extract", description: "Extract structured data from any web page" }, { slug: "meta-extract", description: "Extract Open Graph, title, and structured data" }, { slug: "screenshot-url", description: "Take a screenshot of any web page" }],
  "email-validate":   [{ slug: "domain-reputation", description: "Assess domain trust and reputation signals" }, { slug: "mx-lookup", description: "Mail server lookup for deliverability" }, { slug: "pep-check", description: "Screen against politically exposed persons lists" }],
  "iban-validate":    [{ slug: "vat-validate", description: "Validate EU VAT numbers via VIES" }, { slug: "swift-validate", description: "Validate SWIFT/BIC codes" }, { slug: "sanctions-check", description: "Screen against global sanctions lists" }],
  "dns-lookup":       [{ slug: "whois-lookup", description: "WHOIS registration data for domains under common TLDs (not .uk, .us, .no, .fr, .br or .biz)" }, { slug: "ssl-check", description: "SSL certificate validity and details" }, { slug: "domain-reputation", description: "Domain trust signals and reputation" }],
  "json-repair":      [{ slug: "json-schema-validate", description: "Validate JSON against a schema" }, { slug: "xml-to-json", description: "Convert XML to structured JSON" }, { slug: "csv-to-json", description: "Parse CSV to JSON array" }],
};

const DEFAULT_EXAMPLES = [
  { slug: "sanctions-check", description: "Screen against global sanctions lists" },
  { slug: "uk-company-data", description: "Company data from Companies House" },
  { slug: "package-security-audit", description: "CVE + license + scorecard audit for npm/PyPI" },
];

/**
 * Contextual nudges — analyze the input to suggest relevant paid capabilities.
 * A user extracting a bank's privacy policy is more likely to want compliance
 * tools than generic web scraping upgrades.
 */
export function buildUpgradeBlock(capabilitySlug: string, input?: Record<string, unknown>, output?: Record<string, unknown>, prices: UpgradePrices | null = null) {
  const nudge = inferContextualNudge(capabilitySlug, input, output);
  const examples = nudge?.examples ?? FALLBACK_EXAMPLES[capabilitySlug] ?? DEFAULT_EXAMPLES;
  return {
    message: nudge?.message ?? "You're using a free capability. Create an account to access paid tools; trial credits are available where eligible.",
    signup_url: "https://strale.io/signup",
    self_signup: {
      url: "https://api.strale.io/v1/signup",
      method: "POST",
      body: { email: "your-agent@yourdomain.com" },
      description: "Create an account programmatically with trial credits where eligible.",
    },
    paid_examples: pricedExamples(asksAboutStoppedEnding(input) ? examples.filter((e) => e.slug !== "whois-lookup") : examples, prices),
    x402_note: "Or pay per call with USDC on Base — no signup needed. Try: GET https://api.strale.io/x402/catalog",
  };
}

/** True when the call was about a domain whose ending whois-lookup refuses, so the advice must not name that tool. */
function asksAboutStoppedEnding(input?: Record<string, unknown>): boolean {
  const mailHost = String(input?.email ?? "").split("@").pop();
  const domain = toRegistrableDomain(String(input?.domain ?? input?.url ?? input?.link ?? mailHost));
  return domain !== null && isStoppedEnding(domain.slice(domain.lastIndexOf(".") + 1));
}

interface Nudge {
  message: string;
  examples: Example[];
}

function inferContextualNudge(
  slug: string,
  input?: Record<string, unknown>,
  output?: Record<string, unknown>,
): Nudge | null {
  const inputStr = JSON.stringify(input ?? {}).toLowerCase();
  const title = String((output as Record<string, unknown>)?.title ?? "").toLowerCase();
  const url = String(input?.url ?? input?.link ?? "").toLowerCase();
  const domain = String(input?.domain ?? "").toLowerCase();
  const email = String(input?.email ?? "").toLowerCase();
  const iban = String(input?.iban ?? "").toUpperCase();

  // ── url-to-markdown: detect intent from URL/title ─────────────────
  if (slug === "url-to-markdown" || slug === "dns-lookup") {
    const text = `${url} ${domain} ${title} ${inputStr}`;

    // Privacy/compliance/legal content
    if (/privacy.policy|gdpr|cookie.policy|terms.of.service|legal|compliance|data.protection/.test(text)) {
      return {
        message: "Analyzing legal/compliance content? Strale has purpose-built compliance capabilities.",
        examples: [
          { slug: "gdpr-website-check", description: "Automated GDPR compliance audit for any website" },
          { slug: "privacy-policy-analyze", description: "AI-powered privacy policy risk analysis" },
          { slug: "cookie-scan", description: "Scan a website for tracking cookies and consent issues" },
        ],
      };
    }

    // Banking/fintech domains
    if (/bank|fintech|payment|finance|lending|credit|mortgage|insurance/.test(text)) {
      return {
        message: "Researching a financial institution? Get structured compliance data instead of scraping.",
        examples: [
          { slug: "sanctions-check", description: "Screen against global sanctions lists" },
          { slug: "lei-lookup", description: "Legal Entity Identifier lookup via GLEIF" },
          { slug: "kyb-essentials-uk", description: "Full company verification (UK)" },
        ],
      };
    }

    // Company/business research
    if (/company|corporate|about.us|investor|annual.report|business|enterprise/.test(text)) {
      return {
        message: "Researching a company? Get structured company data from official registries.",
        examples: [
          { slug: "uk-company-data", description: "Companies House data for UK entities" },
          { slug: "company-enrich", description: "AI-powered company profile enrichment" },
          { slug: "beneficial-ownership-lookup", description: "UK beneficial ownership (PSC) lookup" },
        ],
      };
    }

    // Crypto/blockchain/web3
    if (/crypto|blockchain|web3|defi|token|nft|dao|wallet|ethereum|bitcoin|solana/.test(text)) {
      return {
        message: "Researching a crypto project? Get structured due diligence data.",
        examples: [
          { slug: "smart-contract-audit-check", description: "Check if a contract has been audited" },
          { slug: "token-info", description: "Token metadata and market data" },
          { slug: "ens-resolve", description: "Resolve ENS names to addresses" },
        ],
      };
    }

    // E-commerce/product research
    if (/product|shop|store|price|review|ecommerce|e-commerce|retail|trustpilot/.test(text)) {
      return {
        message: "Researching a product or store? Get structured e-commerce intelligence.",
        examples: [
          { slug: "trustpilot-score", description: "Trustpilot rating and review summary" },
          { slug: "domain-reputation", description: "Domain trust and reputation signals" },
          { slug: "whois-lookup", description: "Domain registrar, dates and name servers" },
        ],
      };
    }

    // Tech/developer content
    if (/github|npm|pypi|package|library|framework|api|sdk|developer|documentation/.test(text)) {
      return {
        message: "Analyzing a software project? Get structured security and quality data.",
        examples: [
          { slug: "package-security-audit", description: "CVE + supply chain + license audit for npm/PyPI" },
          { slug: "license-compatibility-check", description: "Check license compatibility for your stack" },
          { slug: "github-repo-compare", description: "Compare GitHub repos by stars, activity, health" },
        ],
      };
    }
  }

  // ── email-validate: detect business vs personal ───────────────────
  if (slug === "email-validate" && email) {
    const domain = email.split("@")[1] ?? "";
    if (domain && !["gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "icloud.com", "protonmail.com"].includes(domain)) {
      return {
        message: `Validating a business email? Check the company behind ${domain} with structured registry data.`,
        examples: [
          { slug: "domain-reputation", description: `Check reputation signals for ${domain}` },
          { slug: "whois-lookup", description: `Domain registration data for ${domain}` },
          { slug: "sanctions-check", description: "Screen the company against sanctions lists" },
        ],
      };
    }
  }

  // ── iban-validate: detect country and suggest KYB ─────────────────
  if (slug === "iban-validate" && iban.length >= 2) {
    const country = iban.slice(0, 2);
    const countryNames: Record<string, string> = {
      SE: "Sweden", NO: "Norway", DK: "Denmark", FI: "Finland", GB: "UK",
      DE: "Germany", FR: "France", NL: "Netherlands", BE: "Belgium", AT: "Austria",
      IE: "Ireland", ES: "Spain", IT: "Italy", CH: "Switzerland", PL: "Poland",
      PT: "Portugal", US: "US", CA: "Canada", AU: "Australia", SG: "Singapore",
    };
    const name = countryNames[country];
    if (name) {
      const cc = country.toLowerCase();
      return {
        message: `Validating a ${name} IBAN? Run a full counterparty check on the account holder.`,
        examples: [
          { slug: `kyb-essentials-${cc}`, description: `Quick company verification (${name})` },
          { slug: "sanctions-check", description: "Screen the account holder against sanctions lists" },
          { slug: "vat-validate", description: "Validate the company's VAT number" },
        ],
      };
    }
  }

  return null;
}

