import { readPackageVersion } from "strale-mcp/tools";
/**
 * MCP Server Card — /.well-known/mcp.json
 *
 * Machine-readable discovery endpoint for MCP crawlers (SEP-1649).
 * Dynamic capability count from DB, 5-min cache.
 */

import { Hono } from "hono";
import { web3AssuranceEnabled } from "../web3-assurance/enabled.js";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { capabilities } from "../db/schema.js";
import { accountAllowanceText, accountFreeCallLimitOn } from "../lib/account-free-calls.js";
import { limitStartNotice } from "../lib/free-calls-start.js";
import { computePlatformFacts } from "../lib/platform-facts.js";
import { scopedMcpServers } from "../lib/scoped-mcp-servers.js";

const mcpServerCardRoute = new Hono();
const FACTS_URL = "https://api.strale.io/v1/platform/facts";

// ─── Cache ──────────────────────────────────────────────────────────────────

let cached: { json: object; at: number } | null = null;
const CACHE_TTL_MS = 5 * 60 * 1000;

// ─── Build card ─────────────────────────────────────────────────────────────

async function buildCard(): Promise<object> {
  const now = Date.now();
  if (cached && now - cached.at < CACHE_TTL_MS) return cached.json;

  const db = getDb();
  const rows = await db
    .select({ slug: capabilities.slug })
    .from(capabilities)
    .where(
      and(
        eq(capabilities.isActive, true),
        // strale.dev surfacing per DEC-20260503-A.
        eq(capabilities.marketplaceEligible, true),
        // Counted withdrawn capabilities, so the advertised number was up to
        // ten too high. No capability is named here — only the count — but a
        // public claim about how many services exist has to match the number a
        // reader can actually see.
        eq(capabilities.visible, true),
      ),
    );
  const count = rows.length;
  const facts = await computePlatformFacts();
  const countryCount = facts.countries.company_data_active_iso.length;
  const freeLimit = facts.static.free_tier_monthly_limit;

  const startNotice = limitStartNotice(new Date());
  const card = {
    name: "strale",
    version: readPackageVersion(),
    description: `New tools for your agent. No new accounts. ${count} tools accessible via MCP and REST API; company data across ${countryCount} countries.`,
    transport: [
      {
        type: "streamable-http",
        url: "https://api.strale.io/mcp?src=mcp-card",
      },
    ],
    authentication: {
      type: "bearer",
      description:
        `Strale API key (sk_live_...). strale_search works without authentication, and so does strale_execute on free-tier tools, within ${freeLimit} calls per calendar month (UTC) per IP; the current free list is at ${FACTS_URL}. ${accountAllowanceText("With an API key the allowance is per account, and each call after it costs the tool's price.")} Paid tools take an API key from https://strale.io?src=mcp-card&utm_source=mcp-card&utm_medium=listing&utm_campaign=distribution-d0-d1, or an x402 payment per call.`,
    },
    // The narrow hosted servers (strale-mcp/entry-points), each one job.
    scoped_servers: scopedMcpServers("mcp-card"),
    tools: "dynamic",
    // Web3 Assurance is off by default (web3-assurance/routes.ts).
    products: !web3AssuranceEnabled() ? [] : [
      {
        name: "Web3 Assurance",
        description:
          "Decision-ready on-chain counterparty answer (wallet / contract / token / protocol / bridge). Returns counterparty signals for review. Requires an API key.",
        endpoint: "https://api.strale.io/v1/web3-assurance",
        mcp_tool: "strale_web3_assurance",
      },
    ],
    resources: [],
    prompts: [],
    links: {
      homepage: "https://strale.io?src=mcp-card&utm_source=mcp-card&utm_medium=listing&utm_campaign=distribution-d0-d1",
      documentation: "https://strale.io/docs?src=mcp-card&utm_source=mcp-card&utm_medium=listing&utm_campaign=distribution-d0-d1",
      pricing: "https://strale.io/pricing?src=mcp-card&utm_source=mcp-card&utm_medium=listing&utm_campaign=distribution-d0-d1",
      agent_card: "https://api.strale.io/.well-known/agent-card.json?src=mcp-card",
      a2a_endpoint: "https://api.strale.io/a2a?src=mcp-card",
      source: "https://github.com/strale-io/strale",
    },
    contact: {
      email: "hello@strale.io",
    },
    metadata: {
      capabilities_count: count,
      countries_covered: countryCount,
      free_tier_available: facts.capability_counts.free_tier_slugs.length > 0,
      // Read from platform facts, never written here: the list and the limit
      // change, and a copy drifts (OpenAPI named 5 free tools when 11 were).
      free_tier: {
        slugs: facts.capability_counts.free_tier_slugs,
        monthly_limit_per_ip: freeLimit,
        ...(accountFreeCallLimitOn() ? { monthly_limit_per_account: freeLimit } : {}),
        ...(accountFreeCallLimitOn() && startNotice ? { account_limit_note: startNotice } : {}),
        facts_url: FACTS_URL,
      },
      trust_model:
        "Browse each tool’s inputs, output fields, price, limitations and source in the catalogue.",
      protocols: ["MCP", "A2A", "REST", "x402"],
    },
  };

  cached = { json: card, at: now };
  return card;
}

// ─── Route ──────────────────────────────────────────────────────────────────

mcpServerCardRoute.get("/", async (c) => {
  const card = await buildCard();
  c.header("Cache-Control", "public, max-age=300");
  return c.json(card);
});

export { mcpServerCardRoute };
