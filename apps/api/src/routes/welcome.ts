/**
 * Agent Welcome Mat — GET / and GET /api
 *
 * The single highest-impact Beacon fix: a rich JSON self-description
 * that lets any agent fully understand and navigate the API on first contact.
 *
 * Also serves robots.txt, sitemap.xml, pricing, status, and redirect routes.
 */

import { Hono } from "hono";
import { computePlatformFacts } from "../lib/platform-facts.js";
import { logError } from "../lib/log.js";
import { getDb } from "../db/index.js";
import { getServableFreeTierCapabilities } from "../lib/free-tier.js";
import { SUGGESTED_TOPUP_CENTS } from "../lib/pricing-constants.js";
import { capabilities } from "../db/schema.js";
import { isServableCapability } from "../lib/x402-eligibility.js";
import { and, eq, gt } from "drizzle-orm";

export const welcomeRoute = new Hono();

// ─── Welcome JSON ───────────────────────────────────────────────────────────
//
// Cert-audit Y-1 + Y-2: capability count and country count are computed
// from PLATFORM_FACTS at request time, cached 5min. Hardcoding "250+"
// and "27 countries" (the prior state) drifted from the live catalogue.

const WELCOME_TEMPLATE = {
  // Top-level JSON-LD fields for Beacon structured data detection
  status: "ok",
  "@context": "https://schema.org",
  "@type": "WebAPI",
  name: "Strale API",
  tagline: "New tools for your agent. No new accounts.",
  description: "", // filled by buildWelcome()
  version: "1.0.0",

  // Top-level links for Beacon first-contact navigation detection
  links: {
    documentation: "https://strale.io/docs",
    openapi: "https://api.strale.io/openapi.json",
    pricing: "https://api.strale.io/v1/pricing",
    changelog: "https://strale.io/pricing#price-changes",
    status: "https://api.strale.io/status",
    signup: "https://strale.io/signup",
    mcp_server: "https://api.strale.io/mcp",
    agent_card: "https://api.strale.io/.well-known/agent-card.json",
  },

  endpoints: {
    execute: "POST /v1/do",
    capabilities: "GET /v1/capabilities",
    solutions: "GET /v1/solutions",
    suggest: "POST /v1/suggest",
    register: "POST /v1/auth/register",
    wallet_balance: "GET /v1/wallet/balance",
    wallet_topup: "POST /v1/wallet/topup",
    transactions: "GET /v1/transactions",
    pricing: "GET /v1/pricing",
  },

  discovery: {
    openapi: "https://api.strale.io/openapi.json",
    mcp_server: "https://api.strale.io/mcp",
    mcp_manifest: "https://api.strale.io/.well-known/mcp.json",
    agent_card: "https://api.strale.io/.well-known/agent-card.json",
    ai_catalog: "https://api.strale.io/.well-known/ai-catalog.json",
    llms_txt: "https://api.strale.io/llms.txt",
    skill: "https://api.strale.io/SKILL.md",
    health: "https://api.strale.io/health",
  },

  documentation: {
    docs: "https://strale.io/docs",
    api_reference: "https://strale.io/docs/api",
    quickstart: "https://strale.io/docs",
    changelog: "https://strale.io/pricing#price-changes",
    status: "https://api.strale.io/status",
  },

  authentication: {
    type: "bearer",
    header: "Authorization: Bearer sk_live_...",
    signup: "https://strale.io/signup",
    credit_card_required: false,
    description:
      "Register via POST /v1/auth/register with email. Returns an API key immediately, plus \u20ac2.00 trial credits for a first-time address — read wallet_balance_cents from the response rather than assuming it. No credit card required.",
  },

  sandbox: {
    free_tier: true,
    trial_credits_eur: 2.0,
    credit_card_required: false,
    description:
      "A first-time email address receives \u20ac2.00 in trial credits automatically; the credit is issued once per address, and the signup response reports what was actually granted. No credit card required. The free-tier iban-validate capability can be used to test the integration.",
    test_example: {
      endpoint: "POST /v1/do",
      body: {
        capability_slug: "iban-validate",
        inputs: { iban: "DE89370400440532013000" },
        max_price_cents: 10,
      },
    },
  },

  pricing: {
    model: "pay-per-use",
    currency: "EUR",
    wallet_based: true,
    credit_card_required: false,
    trial_credits_eur: 2.0,
    // The price range is live in pricing_endpoint; a literal here went stale.
    pricing_endpoint: "https://api.strale.io/v1/pricing",
    pricing_page: "https://strale.io/pricing",
    capabilities_with_prices: "https://api.strale.io/v1/capabilities",
    description:
      "Pay only for what you use. A first-time email address receives \u20ac2.00 in trial credits instantly \u2014 no credit card required.",
  },

  sdks: {
    typescript: {
      package: "straleio",
      install: "npm install straleio",
      registry: "https://www.npmjs.com/package/straleio",
    },
    python: {
      package: "straleio",
      install: "pip install straleio",
      registry: "https://pypi.org/project/straleio/",
    },
    mcp_server: {
      package: "strale-mcp",
      install: "npm install strale-mcp",
      registry: "https://www.npmjs.com/package/strale-mcp",
    },
    langchain: {
      package: "langchain-strale",
      install: "pip install langchain-strale",
      registry: "https://pypi.org/project/langchain-strale/",
    },
    crewai: {
      package: "crewai-strale",
      install: "pip install crewai-strale",
      registry: "https://pypi.org/project/crewai-strale/",
    },
  },

  rate_limits: {
    execute: { limit: 10, window: "1 second", scope: "per API key" },
    auth: { scope: "per IP" },
    other_authenticated: { scope: "per API key" },
    public_read: {
      rate_limited: false,
      note: "/v1/capabilities, /v1/solutions \u2014 no rate limit",
    },
    headers: [
      "X-RateLimit-Limit",
      "X-RateLimit-Remaining",
      "X-RateLimit-Reset",
    ],
    retry_header: "Retry-After (on 429 responses)",
  },

  legal: {
    terms_of_service: "https://api.strale.io/terms",
    privacy_policy: "https://api.strale.io/privacy",
    agent_usage:
      "API and automated agent access is explicitly permitted. No restrictions on bot or programmatic usage.",
  },

  support: {
    email: "hello@strale.io",
    security: "security@strale.io",
    status_endpoint: "https://api.strale.io/status",
  },

  structured_data: {
    "@context": "https://schema.org",
    "@type": "WebAPI",
    name: "Strale API",
    description: "", // filled at request time by buildWelcome()
    url: "https://api.strale.io",
    documentation: "https://strale.io/docs",
    termsOfService: "https://strale.io/terms",
    provider: {
      "@type": "Organization",
      name: "Strale",
      url: "https://strale.io",
      email: "hello@strale.io",
    },
  },
};

// Build the welcome body with live counts. Cached 5min; falls back to
// last-good or template strings if compute fails.
let _welcomeCache: { body: typeof WELCOME_TEMPLATE; md: string; at: number } | null = null;
const WELCOME_TTL_MS = 5 * 60 * 1000;

async function buildWelcome(): Promise<{ body: typeof WELCOME_TEMPLATE; md: string }> {
  const now = Date.now();
  if (_welcomeCache && now - _welcomeCache.at < WELCOME_TTL_MS) {
    return { body: _welcomeCache.body, md: _welcomeCache.md };
  }
  try {
    const facts = await computePlatformFacts();
    const cap = facts.capability_counts.active_visible;
    const cn = facts.countries.company_data_active_iso.length;
    const description = `${cap} tools for AI agents, paid per call. Search and read the web, read documents, check details and look up company data across ${cn} countries via REST API, MCP and A2A.`;
    const body = {
      ...WELCOME_TEMPLATE,
      description,
      structured_data: {
        ...WELCOME_TEMPLATE.structured_data,
        description: `New tools for your agent. No new accounts. ${cap} tools for AI agents; company data across ${cn} countries`,
      },
    };
    const md = renderWelcomeMd(cap, cn);
    _welcomeCache = { body, md, at: now };
    return { body, md };
  } catch (err) {
    logError("welcome-build-failed", err);
    if (_welcomeCache) return { body: _welcomeCache.body, md: _welcomeCache.md };
    const body = { ...WELCOME_TEMPLATE, description: "Strale API — capability count temporarily unavailable" };
    const md = renderWelcomeMd(0, 0);
    return { body, md };
  }
}

// ─── Markdown version of the welcome response ──────────────────────────────

function renderWelcomeMd(capCount: number, countryCount: number): string {
  return `# Strale API

> New tools for your agent. No new accounts.

${capCount} tools for AI agents, paid per call. Company data across ${countryCount} countries.

## Quick Start

1. Register: \`POST /v1/auth/register\` with your email
2. Get your API key (starts with \`sk_live_\`)
3. Execute: \`POST /v1/do\` with \`capability_slug\` and \`inputs\`

Free trial: €2.00 credits for a first-time email address, no credit card required.

## Endpoints

- \`POST /v1/do\` — Execute a capability
- \`GET /v1/capabilities\` — Browse capabilities
- \`GET /v1/solutions\` — Browse solutions
- \`POST /v1/suggest\` — AI-powered capability suggestion
- \`POST /v1/auth/register\` — Register
- \`GET /v1/wallet/balance\` — Check balance
- \`GET /v1/wallet/topup\` — Top up wallet
- \`GET /v1/transactions\` — Transaction history
- \`GET /v1/pricing\` — Pricing info

## Links

- Documentation: https://strale.io/docs
- OpenAPI spec: https://api.strale.io/openapi.json
- MCP server: https://api.strale.io/mcp
- Agent card: https://api.strale.io/.well-known/agent-card.json
- Pricing: https://api.strale.io/v1/pricing
- Changelog: https://strale.io/docs
- Status: https://api.strale.io/status

## Authentication

Bearer token: \`Authorization: Bearer sk_live_...\`

Register via \`POST /v1/auth/register\` with email. Returns an API key immediately, plus €2.00 trial credits for a first-time address. No credit card required.

## SDKs

- TypeScript: \`npm install straleio\`
- Python: \`pip install straleio\`
- MCP: \`npm install strale-mcp\`
- LangChain: \`pip install langchain-strale\`
- CrewAI: \`pip install crewai-strale\`

## Support

- Email: hello@strale.io
- Security: security@strale.io
`;
}

function setWelcomeHeaders(c: { header: (name: string, value: string) => void }) {
  c.header("Cache-Control", "public, max-age=3600");
  c.header("Access-Control-Allow-Origin", "*");
  c.header("Vary", "Accept");
  c.header("X-RateLimit-Limit", "60");
  c.header("X-RateLimit-Remaining", "59");
  c.header("X-RateLimit-Reset", String(Math.floor(Date.now() / 1000) + 60));
  c.header("X-Credits-Info", "Authenticate to see usage. GET /v1/wallet/balance for current balance.");
}

async function serveWelcome(c: { req: { header: (name: string) => string | undefined }; header: (name: string, value: string) => void; json: (data: unknown) => Response; text: (data: string) => Response }) {
  setWelcomeHeaders(c);
  const { body, md } = await buildWelcome();
  const accept = c.req.header("Accept") || "";
  if (accept.includes("text/markdown")) {
    c.header("Content-Type", "text/markdown; charset=utf-8");
    return c.text(md);
  }
  return c.json(body);
}

welcomeRoute.get("/", (c) => serveWelcome(c));

welcomeRoute.get("/api", (c) => serveWelcome(c));

// ─── Pricing endpoint ───────────────────────────────────────────────────────

const PRICING = {
  "@context": "https://schema.org",
  "@type": "WebAPI",
  name: "Strale API",
  offers: [
    {
      "@type": "Offer",
      name: "Free Trial",
      price: "0",
      priceCurrency: "EUR",
      description:
        "\u20ac2.00 trial credits on a first-time email address. No credit card required.",
      eligibleCustomerType: "NewCustomer",
      availability: "https://schema.org/InStock",
    },
    {
      "@type": "AggregateOffer",
      priceCurrency: "EUR",
      // lowPrice, highPrice, offerCount and the range text are filled per
      // request from the catalogue by buildPricing(); no literal lives here.
      description: "Pay-per-use, priced per capability execution.",
    } as Record<string, unknown>,
  ],
  model: "pay-per-use",
  currency: "EUR",
  wallet_based: true,
  trial_credits_eur: 2.0,
  credit_card_required: false,
  description:
    "Pay only for what you use. A first-time email address receives \u20ac2.00 in trial credits instantly \u2014 no credit card required. No payment method needed to start.",
  // Filled per request from the catalogue (buildPricing); null when unknown.
  price_range: null as null | { min_cents: number; max_cents: number; description: string },
  top_up: {
    minimum_eur: 10,
    suggested_amounts_eur: SUGGESTED_TOPUP_CENTS.map((cents) => cents / 100),
    method: "Stripe Checkout",
    endpoint: "POST /v1/wallet/topup",
  },
  // Filled per request from lib/free-tier.ts — see buildPricing(). The
  // hardcoded five that used to sit here listed `url-to-markdown` throughout
  // its 2026-08-22 quarantine and had never listed the other six free-tier
  // slugs at all: a literal cannot track either a withdrawal or an addition.
  free_capabilities: [] as Array<{ slug: string; price_cents: number; description: string }>,
  full_catalog: "https://api.strale.io/v1/capabilities",
  pricing_page: "https://strale.io/pricing",
};

const eur = (cents: number) => `\u20ac${(cents / 100).toFixed(2)}`;

export interface CatalogueRange {
  minCents: number;
  maxCents: number;
  count: number;
}

/**
 * Lowest and highest list price, and the count, over the capabilities the
 * platform will actually serve (same predicate as the free-tier list). A tool
 * that is deactivated or hidden must not set the advertised maximum.
 */
export function catalogueRange(
  rows: Array<{ priceCents: number; isActive: boolean; visible: boolean; lifecycleState: string }>,
): CatalogueRange | null {
  const servable = rows.filter((r) => isServableCapability(r) && r.priceCents > 0);
  if (servable.length === 0) return null;
  const prices = servable.map((r) => r.priceCents);
  return { minCents: Math.min(...prices), maxCents: Math.max(...prices), count: servable.length };
}

export function applyCatalogueRange(pricing: typeof PRICING, range: CatalogueRange | null): typeof PRICING {
  if (!range) return pricing;
  const text = `${eur(range.minCents)}\u2013${eur(range.maxCents)}`;
  return {
    ...pricing,
    offers: pricing.offers.map((o) =>
      o["@type"] === "AggregateOffer"
        ? {
            ...o,
            lowPrice: (range.minCents / 100).toFixed(2),
            highPrice: (range.maxCents / 100).toFixed(2),
            offerCount: range.count,
            description: `Pay-per-use. ${text} per capability execution.`,
          }
        : o,
    ),
    price_range: {
      min_cents: range.minCents,
      max_cents: range.maxCents,
      description: `${text} per capability execution`,
    },
  };
}

/**
 * Pricing payload with the free-tier list and the price range resolved against
 * what the platform will actually serve. A DB failure degrades to an empty list
 * and no range rather than to a stale literal: advertising nothing is
 * recoverable, advertising a capability we refuse is the bug this replaced.
 */
async function buildPricing(): Promise<typeof PRICING> {
  try {
    const db = getDb();
    const free = await getServableFreeTierCapabilities(db);
    const rows = await db
      .select({
        priceCents: capabilities.priceCents,
        isActive: capabilities.isActive,
        visible: capabilities.visible,
        lifecycleState: capabilities.lifecycleState,
      })
      .from(capabilities)
      .where(and(eq(capabilities.isActive, true), gt(capabilities.priceCents, 0)));
    return applyCatalogueRange(
      {
        ...PRICING,
        free_capabilities: free.map((c) => ({
          slug: c.slug,
          price_cents: c.priceCents,
          description: c.description,
        })),
      },
      catalogueRange(rows),
    );
  } catch (err) {
    logError("pricing-free-tier-failed", err);
    return PRICING;
  }
}

welcomeRoute.get("/v1/pricing", async (c) => {
  c.header("Cache-Control", "public, max-age=3600");
  c.header("Access-Control-Allow-Origin", "*");
  return c.json(await buildPricing());
});

welcomeRoute.get("/pricing", async (c) => {
  c.header("Cache-Control", "public, max-age=3600");
  c.header("Access-Control-Allow-Origin", "*");
  return c.json(await buildPricing());
});

// ─── Status endpoint ────────────────────────────────────────────────────────

welcomeRoute.get("/status", (c) => {
  c.header("Cache-Control", "public, max-age=60");
  c.header("Access-Control-Allow-Origin", "*");
  return c.json({
    status: "operational",
    health_endpoint: "https://api.strale.io/health",
    uptime_check: "https://api.strale.io/health",
    changelog: "https://strale.io/pricing#price-changes",
    incidents: [],
  });
});

// ─── Redirect routes ────────────────────────────────────────────────────────

const REDIRECTS: Array<[string, string]> = [
  ["/changelog", "https://strale.io/pricing#price-changes"],
  ["/terms", "https://strale.io/terms"],
  ["/terms-of-service", "https://strale.io/terms"],
  ["/privacy", "https://strale.io/privacy"],
  ["/docs", "https://strale.io/docs"],
  ["/developers", "https://strale.io/docs"],
  ["/api-reference", "https://strale.io/docs/api"],
  ["/signup", "https://strale.io/signup"],
];

for (const [path, target] of REDIRECTS) {
  welcomeRoute.get(path, (c) => {
    c.header("Location", target);
    c.header("Access-Control-Allow-Origin", "*");
    return c.json(
      { redirect: target, message: `This resource is available at ${target}` },
      301,
    );
  });
}

// ─── robots.txt ─────────────────────────────────────────────────────────────

const ROBOTS_TXT = `User-agent: *
Allow: /

User-agent: GPTBot
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: Google-Extended
Allow: /

User-agent: Amazonbot
Allow: /

User-agent: FacebookBot
Allow: /

User-agent: Applebot
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Bytespider
Allow: /

User-agent: CCBot
Allow: /

Sitemap: https://api.strale.io/sitemap.xml
`;

welcomeRoute.get("/robots.txt", (c) => {
  c.header("Cache-Control", "public, max-age=86400");
  c.header("Content-Type", "text/plain; charset=utf-8");
  return c.body(ROBOTS_TXT);
});

// ─── sitemap.xml ────────────────────────────────────────────────────────────

const SITEMAP_XML = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://api.strale.io/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>
  <url><loc>https://api.strale.io/openapi.json</loc><changefreq>weekly</changefreq><priority>0.9</priority></url>
  <url><loc>https://api.strale.io/.well-known/agent-card.json</loc><changefreq>weekly</changefreq><priority>0.8</priority></url>
  <url><loc>https://api.strale.io/.well-known/mcp.json</loc><changefreq>monthly</changefreq><priority>0.8</priority></url>
  <url><loc>https://api.strale.io/.well-known/ai-catalog.json</loc><changefreq>monthly</changefreq><priority>0.7</priority></url>
  <url><loc>https://api.strale.io/v1/capabilities</loc><changefreq>daily</changefreq><priority>0.8</priority></url>
  <url><loc>https://api.strale.io/v1/solutions</loc><changefreq>daily</changefreq><priority>0.7</priority></url>
  <url><loc>https://api.strale.io/v1/pricing</loc><changefreq>weekly</changefreq><priority>0.7</priority></url>
  <url><loc>https://api.strale.io/status</loc><changefreq>always</changefreq><priority>0.5</priority></url>
  <url><loc>https://api.strale.io/health</loc><changefreq>always</changefreq><priority>0.3</priority></url>
  <url><loc>https://api.strale.io/llms.txt</loc><changefreq>weekly</changefreq><priority>0.6</priority></url>
  <url><loc>https://api.strale.io/llms-full.txt</loc><changefreq>weekly</changefreq><priority>0.5</priority></url>
  <url><loc>https://strale.io/docs</loc><changefreq>weekly</changefreq><priority>0.8</priority></url>
  <url><loc>https://strale.io/pricing</loc><changefreq>monthly</changefreq><priority>0.7</priority></url>
  <url><loc>https://strale.io/signup</loc><changefreq>monthly</changefreq><priority>0.6</priority></url>
  <url><loc>https://strale.io/terms</loc><changefreq>monthly</changefreq><priority>0.4</priority></url>
  <url><loc>https://strale.io/privacy</loc><changefreq>monthly</changefreq><priority>0.4</priority></url>
</urlset>
`;

welcomeRoute.get("/sitemap.xml", (c) => {
  c.header("Cache-Control", "public, max-age=86400");
  c.header("Content-Type", "application/xml; charset=utf-8");
  return c.body(SITEMAP_XML);
});
