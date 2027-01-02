/**
 * A2A (Agent-to-Agent) protocol endpoints.
 *
 * - GET  /.well-known/agent-card.json — Dynamic Agent Card (public)
 * - POST /a2a                          — JSON-RPC endpoint for A2A tasks
 *
 * The Agent Card is dynamically generated from the capabilities table.
 * The task endpoint proxies to POST /v1/do using the same thin-proxy
 * pattern as the MCP server.
 */

import type { ErrorCode } from "../lib/errors.js";
import { web3AssuranceEnabled } from "../web3-assurance/enabled.js";
import { recoveryDetails } from "../lib/errors.js";
import { readCallOptions } from "../lib/do/call-options.js";

import { Hono } from "hono";
import { sanitizeFailureReason } from "../lib/sanitize.js";
import { storedBundleOutput } from "../lib/settings-error-text.js";
import { X402_PAYABLE_LIFECYCLE_STATES } from "../lib/x402-eligibility.js";
import { recordDiscoveryHit } from "../lib/attribution.js";
import { eq, and, isNull } from "drizzle-orm";
import { createHash } from "node:crypto";
import { getDb } from "../db/index.js";
import { capabilities, solutions, transactions } from "../db/schema.js";
import { authenticateApiKey } from "../lib/api-keys.js";
import { suggest, MAX_SUGGEST_QUERY_CHARS } from "../lib/suggest.js";
import { rateLimitByIp } from "../lib/rate-limit.js";
import { getClientIp } from "../lib/middleware.js";
import { readBearer } from "../lib/bearer-placeholder.js";
import { accountAllowanceText } from "../lib/account-free-calls.js";
import { computePlatformFacts } from "../lib/platform-facts.js";
import { sellerRevenueBySlug, rankBySales } from "../lib/seller-rank.js";
import type { AppEnv } from "../types.js";
import { FREE_ONLY_MAX_PRICE_CENTS } from "strale-mcp/tools";
import { clientIpOrNull } from "../lib/client-ip.js";
import { answerIsNotKept } from "../lib/not-kept-outputs.js";
import { bundleSlugRefusal } from "./do.js";

// ─── Config ─────────────────────────────────────────────────────────────────

const BASE_URL =
  process.env.RAILWAY_PUBLIC_DOMAIN
    ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`
    : process.env.STRALE_BASE_URL ?? "http://localhost:3000";

/** The agent card lists a bundle under this prefix and its slug. */
const CARD_BUNDLE_PREFIX = "solution-";

/** How long message/send waits for POST /v1/do. */
const EXECUTION_WAIT_MS = 90_000;

// ─── Agent Card cache ───────────────────────────────────────────────────────

let cachedCard: object | null = null;
let cachedETag: string | null = null;
let cachedAt = 0;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour (matches Cache-Control max-age)

// ─── Category to tags mapping ───────────────────────────────────────────────

function categoryToTags(category: string, slug: string): string[] {
  const tags: string[] = [category];

  // Add region tags
  if (slug.includes("swedish") || slug.includes("-se"))
    tags.push("sweden", "nordic");
  if (slug.includes("norwegian")) tags.push("norway", "nordic");
  if (slug.includes("danish")) tags.push("denmark", "nordic");
  if (slug.includes("finnish")) tags.push("finland", "nordic");
  if (slug.includes("uk-") || slug.includes("-uk"))
    tags.push("united-kingdom");
  if (slug.includes("eu-") || slug.includes("eu")) tags.push("eu");

  // Add domain tags
  if (category === "data-extraction") tags.push("data", "extraction");
  if (category === "validation") tags.push("verify", "check");
  if (slug.includes("company")) tags.push("company-data", "business-registry");
  if (slug.includes("vat")) tags.push("tax", "eu");
  if (slug.includes("invoice") || slug.includes("receipt"))
    tags.push("finance", "accounting");
  if (category === "web3") tags.push("defi", "blockchain", "crypto", "ethereum");
  if (slug.includes("wallet")) tags.push("wallet");
  if (slug.includes("token")) tags.push("token", "erc20");
  if (slug.includes("ens")) tags.push("ens", "ethereum");
  if (slug.includes("vasp") || slug.includes("mica")) tags.push("mica", "vasp", "compliance");

  return [...new Set(tags)];
}

// ─── Generate examples from capability description ──────────────────────────

function generateExamples(
  slug: string,
  _name: string,
  description: string,
): string[] {
  // Use the first sentence of the description as the example
  const firstSentence = description.split(/\.\s/)[0].replace(/\.$/, "");

  if (slug.includes("company-data")) {
    const country = slug.replace("-company-data", "").replace(/-/g, " ");
    return [`Look up ${country} company by name or registration number`];
  }

  return [firstSentence];
}

// ─── Build Agent Card ───────────────────────────────────────────────────────

/**
 * Base URL used in per-skill payment pointers. The card is fetched by agents
 * that may never visit any other Strale surface, so every skill must carry an
 * absolute URL it can act on.
 */
const PUBLIC_API_BASE = "https://api.strale.io";

/**
 * Internal artifacts must never reach the public card. A solution named
 * `test-solution-delete-me` was live on it until 2026-08-15 — a storefront
 * showing the shop's own scaffolding. Belt (this filter) and braces (the DB
 * cleanup) rather than either alone.
 */
export function isInternalArtifact(slug: string): boolean {
  // Deliberately narrow. A first draft matched any `test-` prefix, which the
  // unit test caught silently dropping `test-case-generate` — a real, sellable
  // service — from the storefront. Matching the scaffolding *conventions*
  // (delete-me suffixes, zzz- probes, test-solution names) rather than the
  // word "test" keeps real services safe.
  return /-delete-me$|^zzz-|test-solution/.test(slug);
}

/**
 * Whether the x402 gateway would actually serve this slug.
 *
 * The card and the gateway had different ideas about what is buyable. The card
 * listed anything `is_active AND marketplace_eligible`; the gateway requires
 * `x402_enabled` AND a lifecycle state of active/probation, because it refuses
 * to take money for a capability it knows is degraded. Measured against
 * production on 2026-08-16, that gap was **66 endpoints** — 47 capabilities and
 * 19 solutions — each advertised with a price and a POST target that returns
 * 404 "Capability not found or not available via x402."
 *
 * Two harms, and the second is the nastier one. An agent that trusts the card
 * gets a dead endpoint. And that 404 is recorded as `x402_unknown_slug` in
 * `failed_requests` — the unmet-demand signal added the same day — so our own
 * card manufactures "an agent wanted something we do not sell" entries for
 * capabilities we *do* sell. A build queue fed by that is fed by our own bug.
 *
 * Entries that fail this stay on the card: they are real capabilities, still
 * reachable with an API key. They simply stop claiming a payment route that
 * does not exist.
 */
function payableViaX402(row: {
  isFreeTier?: boolean;
  x402Enabled?: boolean | null;
  lifecycleState?: string | null;
}): boolean {
  if (row.isFreeTier) return false; // free tier needs no payment endpoint
  if (!row.x402Enabled) return false;
  // Solutions carry no lifecycle column; absence means "not gated on it".
  // WP8: the states come from the authority rather than a fifth inline copy —
  // this one was invisible to the guard precisely because it was written as a
  // bare array literal, the most likely shape of a copy-paste.
  if (
    row.lifecycleState &&
    !(X402_PAYABLE_LIFECYCLE_STATES as readonly string[]).includes(row.lifecycleState)
  ) {
    return false;
  }
  return true;
}

/**
 * Solutions are NOT served at `/x402/{slug}` — that is the capability
 * wildcard. The gateway mounts them at `/x402/solutions/{slug}` and
 * `/x402/v2/solutions/{slug}` (x402-gateway-v2.ts), and the v2 form is what
 * the discovery file and the OpenAPI paths publish. The card advertised the
 * capability path for every solution: each one fell through to the wildcard,
 * 404'd, and logged a false `x402_unknown_slug` demand row.
 */
function solutionEndpoint(slug: string): string {
  return `${PUBLIC_API_BASE}/x402/v2/solutions/${slug}?src=a2a-card`;
}

export async function buildAgentCard(): Promise<{ card: object; etag: string }> {
  const now = Date.now();
  if (cachedCard && cachedETag && now - cachedAt < CACHE_TTL_MS) {
    return { card: cachedCard, etag: cachedETag };
  }

  const db = getDb();

  // Fetch capabilities (free-tier flag drives the per-capability description suffix)
  const capRows = await db
    .select({
      slug: capabilities.slug,
      name: capabilities.name,
      description: capabilities.description,
      category: capabilities.category,
      priceCents: capabilities.priceCents,
      isFreeTier: capabilities.isFreeTier,
      // Needed to decide whether a pay-per-call endpoint may be advertised —
      // see payableViaX402 below.
      x402Enabled: capabilities.x402Enabled,
      lifecycleState: capabilities.lifecycleState,
    })
    .from(capabilities)
    .where(
      and(
        eq(capabilities.isActive, true),
        // strale.dev surfacing per DEC-20260503-A.
        eq(capabilities.marketplaceEligible, true),
        // A withdrawn capability may not be advertised. This card is the
        // public, unauthenticated offer surface an agent reads to decide what
        // to buy, and it was the one catalogue that never checked `visible`:
        // on 2026-09-03 it listed ten invisible capabilities by name,
        // description and price, including `german-company-data` (suspended)
        // and the two the quality floor had quarantined. Nothing was buyable —
        // all ten are x402_enabled = false, and both routing paths in
        // lib/matching.ts already required visible = true — so the defect was
        // disclosure, not a billing path. Quarantine works by setting
        // visible = false, so without this the floor withdraws a capability
        // everywhere except the surface agents actually read.
        eq(capabilities.visible, true),
      ),
    );

  // Fetch active solutions
  const solRows = await db
    .select({
      slug: solutions.slug,
      name: solutions.name,
      description: solutions.description,
      category: solutions.category,
      priceCents: solutions.priceCents,
      x402Enabled: solutions.x402Enabled,
    })
    .from(solutions)
    .where(eq(solutions.isActive, true));

  // Shared ranker: 15-minute cache (this surface is fetched ~520×/week) and
  // fail-open on a query error, neither of which the private copy had.
  const revenue = await sellerRevenueBySlug();

  // Build capability skills. Every paid skill carries its price and an
  // absolute pay-per-call URL — before 2026-08-15, 396 of 406 skills had no
  // price and 404 never mentioned x402, so a payment-capable agent reading
  // this card had no way to act on it without visiting other surfaces first.
  // Price goes in BOTH a structured field (for parsers) and the description
  // (for agents that only read text); A2A consumers ignore unknown fields.
  const capSkills = capRows
    .filter((cap) => !isInternalArtifact(cap.slug))
    .map((cap) => {
      const payable = payableViaX402(cap);
      const priceStr = cap.isFreeTier
        ? ` FREE — no API key, no payment, no signup, within a monthly allowance per IP. ${accountAllowanceText(`With an API key the allowance is per account; each call after it costs €${((cap.priceCents ?? 0) / 100).toFixed(2)}.`)}`
        : payable
          ? ` €${((cap.priceCents ?? 0) / 100).toFixed(2)} per call — pay per use` +
            ` with USDC (x402) at POST ${PUBLIC_API_BASE}/x402/v2/${cap.slug}?src=a2a-card, no signup needed.`
          : ` €${((cap.priceCents ?? 0) / 100).toFixed(2)} per call via API key.` +
            ` Pay-per-call is not available for this one.`;
      return {
        id: cap.slug,
        name: cap.name,
        description: `${cap.description}${priceStr}`,
        tags: categoryToTags(cap.category, cap.slug),
        examples: generateExamples(cap.slug, cap.name, cap.description),
        // Extension fields (ignored by strict A2A parsers, actionable by the rest)
        price_cents: cap.priceCents ?? 0,
        ...(cap.isFreeTier ? { is_free_tier: true } : {}),
        currency: "EUR",
        x402_endpoint: payable ? `${PUBLIC_API_BASE}/x402/v2/${cap.slug}?src=a2a-card` : undefined,
      };
    });

  // Build solution skills — same treatment.
  const solSkills = solRows
    .filter((sol) => !isInternalArtifact(sol.slug))
    .map((sol) => ({
      id: `${CARD_BUNDLE_PREFIX}${sol.slug}`,
      name: sol.name,
      description: `${sol.description} €${((sol.priceCents ?? 0) / 100).toFixed(2)} per call` +
        (payableViaX402(sol)
          ? ` — pay per use with USDC (x402) at POST ${solutionEndpoint(sol.slug)},` +
            ` no signup needed.`
          : ` via API key. Pay-per-call is not available for this one.`),
      tags: ["solution", sol.category],
      examples: [sol.description.split(/\.\s/)[0].replace(/\.$/, "")],
      price_cents: sol.priceCents ?? 0,
      currency: "EUR",
      x402_endpoint: payableViaX402(sol) ? solutionEndpoint(sol.slug) : undefined,
    }));

  // Order: proven sellers first (28-day external revenue), then the free tier
  // (an agent's cheapest first step), then the rest alphabetically. A shallow
  // reader now lands on what other agents actually buy.
  const slugOfSkill = (skill: { id: string }) => skill.id.replace(/^solution-/, "");
  const bySales = <T extends { id: string; is_free_tier?: boolean }>(skills: T[]): T[] =>
    rankBySales(skills, revenue, slugOfSkill, (s) => s.is_free_tier === true);

  const productSkills = [
    {
      id: "product-web3-assurance",
      name: "Web3 Assurance",
      description:
        "Decision-ready answer about an on-chain counterparty (wallet, contract, token, DeFi protocol, or bridge) in a single call. Returns verdict (proceed/review/block/insufficient_evidence), reason_codes (UPPERCASE_SNAKE_CASE), critical_flags, suggested_action, evidence map (sanctions, mixer-graded, scam-cluster, wallet-history, token-safety, contract-verification, protocol-risk, audit firms, EAS, ERC-8004, more), and a sidecar audit_url. Two modes: outbound (agent vetting recipient pre-payment, 8s budget) or reverse-call (x402 service publisher gating an inbound buyer, limited evaluator set).",
      tags: [
        "web3",
        "defi",
        "blockchain",
        "crypto",
        "x402",
        "agent-economy",
        "counterparty",
        "decision-ready",
        "verdict",
        "reason-codes",
        "audit-trail",
        "sanctions",
        "mixer-graded",
        "tornado-cash",
        "ofac",
        "mica",
        "compliance",
      ],
      examples: [
        "Vet a wallet before sending USDC",
        "Check a token contract for honeypot or rug pattern before swapping",
        "Pre-trade simulation of a DeFi interaction",
        "Gate an inbound x402 buyer before delivering service",
        "Verify a DeFi protocol's audit history and recent exploits",
      ],
      // Every other entry on this card carries a price and a callable target.
      // This one carried neither, so an agent parsing the card learned the
      // product exists and had no way to act on it — a brochure on a machine
      // surface. There is genuinely no price to quote: the route is
      // auth-gated and takes no payment (app.ts mounts it at
      // /v1/web3-assurance behind authMiddleware, with no wallet debit), so
      // the card says that rather than implying a pay-per-call rail it does
      // not have.
      endpoint: `${PUBLIC_API_BASE}/v1/web3-assurance`,
      mcp_tool: "strale_web3_assurance",
      price_cents: 0,
      currency: "EUR",
      access: "api_key",
    },
  ];

  // Web3 Assurance is off by default (web3-assurance/routes.ts); a card that
  // lists a product answering 503 sends agents to a dead end.
  const liveProductSkills = web3AssuranceEnabled() ? productSkills : [];
  const skills = [...liveProductSkills, ...bySales(capSkills), ...bySales(solSkills)];

  // Cert-audit Y-2: capability count and country count are computed from
  // PLATFORM_FACTS rather than hardcoded. Hardcoding "250+" / "27 countries"
  // drifted from the live catalogue (production showed 6 active countries).
  const facts = await computePlatformFacts();
  const capCount = facts.capability_counts.active_visible;
  const countryCount = facts.countries.company_data_active_iso.length;

  const card = {
    name: "Strale",
    description:
      "A library of pay-per-call tools for agents: company records, sanctions and PEP screening, email, phone, IBAN and VAT checks, web page reading and document extraction. Pay with an API key or, on eligible tools, an x402 wallet with no signup. Live counts: https://api.strale.io/v1/platform/facts",
    url: `${BASE_URL}/a2a?src=a2a-card`,
    version: "1.0.0",
    documentationUrl: "https://strale.io/docs?src=a2a-card&utm_source=a2a-card&utm_medium=listing&utm_campaign=distribution-d0-d1",
    provider: {
      organization: "Strale",
      url: "https://strale.io",
    },
    capabilities: {
      streaming: false,
      pushNotifications: false,
      stateTransitionHistory: false,
    },
    authentication: {
      schemes: ["apiKey", "x402"],
    },
    // Extension block (non-standard, ignored by strict A2A parsers): how to
    // pay without an account. The one thing an autonomous agent needs and the
    // one thing this card never said. Skills below also carry per-skill
    // price_cents and x402_endpoint.
    payments: {
      x402: {
        network: "base",
        currency: "USDC",
        catalog: `${PUBLIC_API_BASE}/x402/catalog?src=a2a-card`,
        discovery: `${PUBLIC_API_BASE}/.well-known/x402.json`,
        how: "POST the skill's x402_endpoint, settle the 402 challenge in USDC on Base, replay. Payment is the authentication — no signup.",
      },
      api_key: { signup: "https://strale.io/signup?src=a2a-card&utm_source=a2a-card&utm_medium=listing&utm_campaign=distribution-d0-d1" },
    },
    defaultInputModes: ["application/json", "text/plain"],
    defaultOutputModes: ["application/json"],
    skills,
  };

  const etag = createHash("sha256")
    .update(JSON.stringify(card))
    .digest("hex")
    .substring(0, 16);

  cachedCard = card;
  cachedETag = etag;
  cachedAt = now;

  return { card, etag };
}

// ─── Agent Card route ───────────────────────────────────────────────────────

export const agentCardRoute = new Hono();

agentCardRoute.get("/", async (c) => {
  recordDiscoveryHit("/.well-known/agent-card.json", c.req, { src: c.req.query("src"), ip: (clientIpOrNull(c) ?? undefined) });
  const { card, etag } = await buildAgentCard();

  // Conditional request support (304 Not Modified)
  const ifNoneMatch = c.req.header("If-None-Match");
  // Weak comparison over a list: the compressed 200 carries W/"...". The 304
  // repeats the validator the caller holds.
  const held = ifNoneMatch
    ?.split(",")
    .map((tag) => tag.trim())
    .find((tag) => tag.replace(/^W\//, "") === `"${etag}"`);
  if (held) {
    return new Response(null, {
      status: 304,
      headers: {
        ETag: held,
        "Cache-Control": "public, max-age=3600",
      },
    });
  }

  return c.json(card, 200, {
    "Cache-Control": "public, max-age=3600",
    ETag: `"${etag}"`,
    "Access-Control-Allow-Origin": "*",
  });
});

// ─── A2A JSON-RPC endpoint ──────────────────────────────────────────────────

export const a2aRoute = new Hono<AppEnv>();

// IP rate limiting — 60 requests/minute per IP, matching the MCP endpoint.
// Both are unauthenticated protocol surfaces reaching the same catalog engine,
// and this one had no limiter at all: a single caller could drive unbounded
// catalog scans and billed model ranking. The 256 KB body limit in app.ts
// bounds one request, not the rate.
a2aRoute.use("*", rateLimitByIp(60, 60_000));

a2aRoute.post("/", async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || !body.jsonrpc || body.jsonrpc !== "2.0") {
    return c.json(
      {
        jsonrpc: "2.0",
        error: { data: { details: {"fix":"Send a JSON object with jsonrpc set to \"2.0\", an id, a supported method and params."} }, code: -32600, message: "Invalid JSON-RPC request" },
        id: body?.id ?? null,
      },
      400,
    );
  }

  const method = body.method;
  const params = body.params ?? {};
  const id = body.id;

  switch (method) {
    case "message/send":
      return handleMessageSend(c, params, id);
    case "tasks/get":
      return handleTasksGet(c, params, id);
    case "tasks/cancel":
      return c.json({
        jsonrpc: "2.0",
        error: { data: { details: {"fix":"Use the message/send or tasks/get method; tasks/cancel is not supported."} },
          code: -32601,
          message:
            "tasks/cancel is not supported. Strale capabilities are atomic operations.",
        },
        id,
      });
    default:
      return c.json(
        {
          jsonrpc: "2.0",
          error: { data: { details: {"fix":"Use the message/send or tasks/get method; tasks/cancel is not supported."} },
            code: -32601,
            message: `Method '${method}' not found. Supported: message/send, tasks/get`,
          },
          id,
        },
        404,
      );
  }
});

// ─── message/send handler ───────────────────────────────────────────────────

async function handleMessageSend(
  c: any,
  params: any,
  id: string | number | null,
) {
  const message = params.message;
  let skillId: string | undefined = params.skillId;
  // The id the agent card gives a bundle. No tool's slug starts this way.
  if (typeof skillId === "string" && skillId.startsWith(CARD_BUNDLE_PREFIX)) skillId = skillId.slice(CARD_BUNDLE_PREFIX.length) || skillId;
  // Captured before suggest() can overwrite it: an idempotency guarantee is
  // only meaningful when the caller determined what runs.
  const explicitSkillId: string | undefined = params.skillId;

  if (!message || !message.parts || !Array.isArray(message.parts)) {
    return c.json({
      jsonrpc: "2.0",
      error: { data: { details: {"fix":"Send params.message.parts as an array of text or data parts."} },
        code: -32602,
        message: "Invalid params: message with parts array is required",
      },
      id,
    });
  }

  // Not passed on to /v1/do below, so a caller who sets one is told instead of charged.
  const { refusal } = readCallOptions(params, {
    options: ["dry_run", "require_fresh", "max_latency_ms", "max_total_price_cents"],
    what: "message/send",
    fix: (option) => option === "max_total_price_cents"
      ? "Set the most this message may cost with 'params.max_price_cents'."
      : `Leave out 'params.${option}', or call POST /v1/do, which supports it.`,
  });
  if (refusal) {
    return c.json({ jsonrpc: "2.0", error: { code: -32602, message: `Invalid params: ${refusal.message}`, data: { details: { ...refusal.details, fix: refusal.details?.fix } } }, id });
  }

  // Extract text and structured data from message parts
  // Support both A2A v0.3 `kind` field and older `type` field
  let task: string | undefined;
  let inputs: Record<string, unknown> | undefined;

  for (const part of message.parts) {
    const partKind = part.kind ?? part.type;
    if (partKind === "text" && part.text) {
      task = part.text;
    } else if (partKind === "data" && part.data) {
      inputs = part.data as Record<string, unknown>;
    }
  }

  // Refuse an oversized natural-language task explicitly. The suggest engine
  // enforces the same ceiling itself, but its throw would be swallowed by the
  // catch below and surface as "could not determine a skill", which tells the
  // caller nothing about what to change.
  if (!skillId && task && task.length > MAX_SUGGEST_QUERY_CHARS) {
    return c.json({
      jsonrpc: "2.0",
      error: { data: { details: {"fix":"Shorten the text part to the limit in the message or send params.skillId explicitly."} },
        code: -32602,
        message:
          `Invalid params: text part must be under ${MAX_SUGGEST_QUERY_CHARS} characters ` +
          `when no skillId is given (received ${task.length}). Send a shorter description, ` +
          `or name the skill directly with skillId.`,
      },
      id,
    });
  }

  // If no skillId provided, use the suggest engine to match natural language
  let suggestedBundle = false;
  if (!skillId && task) {
    try {
      const suggestion = await suggest({ query: task, limit: 1, clientIp: getClientIp(c) });
      if (suggestion.recommendation) {
        skillId = suggestion.recommendation.slug;
        suggestedBundle = suggestion.recommendation.type === "solution";
      }
    } catch {
      // Suggest engine failure is non-fatal — fall through to error
    }
  }

  if (!skillId) {
    return c.json({
      jsonrpc: "2.0",
      result: {
        id: `task-${Date.now()}`,
        status: {
          state: "failed",
          details: { fix: "Send params.skillId from the agent card skills list or a more specific text part in params.message.parts." },
          message: {
            role: "agent",
            parts: [{
              kind: "text",
              text: "Could not match your request to a Strale capability. Provide a skillId parameter, or try a more specific task description. Free capabilities: email-validate, dns-lookup, json-repair, url-to-markdown, iban-validate.",
            }],
            kind: "message",
          },
        },
      },
      id,
    });
  }

  // Auth: pass through if present, or omit for free-tier
  // An unexpanded placeholder is not forwarded, so it reads as no key.
  const bearer = readBearer(c.req.header("Authorization"), c.req.path);
  // POST /v1/do runs a bundle for a caller with a key who names it. A bundle
  // that words in a message happened to match was not named, so it is offered
  // here and never bought.
  if (suggestedBundle) {
    const refusal = bearer === null ? bundleSlugRefusal(skillId) : {
      message: `'${skillId}' fits your message, but it is a bundled check, and those run only when named. Nothing ran and you were not charged.`,
      details: {
        solution_slug: skillId,
        fix: `Send params.skillId '${skillId}' with an Idempotency-Key header, or run it with POST /v1/solutions/${skillId}/execute. GET /v1/solutions/${skillId} lists its price and inputs.`,
      },
    };
    return c.json({
      jsonrpc: "2.0",
      result: {
        id: `task-${Date.now()}`,
        status: {
          state: "failed",
          details: refusal.details,
          message: {
            role: "agent",
            parts: [{ kind: "text", text: `${refusal.message} ${refusal.details?.fix}` }],
            kind: "message",
          },
        },
      },
      id,
    });
  }

  // Names the rail on the recorded call, like our packages do; nothing about the caller.
  const headers: Record<string, string> = { "Content-Type": "application/json", "X-Strale-Client": "strale-a2a/1" };
  if (bearer !== null) {
    headers.Authorization = `Bearer ${bearer}`;
  }
  // WP6: forward the caller's idempotency key. This rail proxies to /v1/do,
  // which supports idempotency — but only Content-Type and Authorization were
  // passed through, so an A2A client had no way to make a retry safe no matter
  // what it sent. A proxy that drops the header silently converts an idempotent
  // request into a repeatable charge.
  //
  // ONLY when the caller named the skill. Review finding: when skillId is
  // absent this handler resolves one from free text via suggest() — keyword
  // retrieval plus model ranking — and the fingerprint is computed downstream from the
  // RESOLVED slug. A byte-identical retry that re-ranks differently would then
  // be told it "reused a key for a different request", which is both false and
  // unactionable, since the client never chose the slug. Forwarding only the
  // deterministic case keeps the guarantee honest instead of approximate.
  //
  // /v1/do refuses a bundle without a key. The message id is not sent as one:
  // a client that sends the same id every time would get an old answer to a
  // new question.
  const idempotencyHeader = c.req.header("Idempotency-Key");
  if (idempotencyHeader && explicitSkillId) {
    headers["Idempotency-Key"] = idempotencyHeader.slice(0, 255);
  }

  // Build the /v1/do request body. The caller's own maximum wins. Without one,
  // a free tool called with an account gets a maximum below every price: when
  // the account's free calls this month are used up, /v1/do then refuses,
  // uncharged, and names the price, rather than charge for a tool the caller
  // knows as free.
  const callerMax = params.max_price_cents ?? undefined;
  let maxPriceCents = callerMax ?? 200;
  if (callerMax === undefined && bearer !== null) {
    const [skill] = await getDb()
      .select({ isFreeTier: capabilities.isFreeTier })
      .from(capabilities)
      .where(eq(capabilities.slug, skillId))
      .limit(1);
    if (skill?.isFreeTier) maxPriceCents = FREE_ONLY_MAX_PRICE_CENTS;
  }
  const doBody: Record<string, unknown> = {
    capability_slug: skillId,
    max_price_cents: maxPriceCents,
  };
  if (inputs) {
    doBody.inputs = inputs;
  }
  if (task) {
    doBody.task = task;
    if (!inputs) {
      doBody.inputs = { task };
    }
  }

  try {
    // Cert-audit C6: bound the inner /v1/do call. A2A is meant for slow
    // capabilities, so 90s gives async-friendly room without leaving
    // a request stuck if the inner handler hangs.
    const executionUrl = new URL(`${BASE_URL}/v1/do`);
    const src = c.req.query("src");
    if (src) executionUrl.searchParams.set("src", src);
    const resp = await fetch(executionUrl.toString(), {
      method: "POST",
      headers,
      body: JSON.stringify(doBody),
      signal: AbortSignal.timeout(EXECUTION_WAIT_MS),
    });

    const data = await resp.json().catch(() => ({})) as Record<string, unknown>;
    // Support nested (result/meta) response shape
    const r = (data.result ?? data) as Record<string, unknown>;
    const m = (data.meta ?? data) as Record<string, unknown>;
    // Not an answer of /v1/do but of something in front of it: the run may go on.
    if (resp.status >= 500 && data.error_code === undefined) throw new Error(`HTTP ${resp.status} without an error_code`);

    if (resp.status === 202) {
      return c.json({
        jsonrpc: "2.0",
        result: {
          id: r.transaction_id as string,
          contextId: r.transaction_id as string,
          status: { state: "working", timestamp: new Date().toISOString() },
          metadata: { capability_used: r.capability_used, price_cents: r.price_cents },
        },
        id,
      });
    }

    if (resp.status >= 400) {
      const errorCode = data.error_code ?? "unknown_error";
      const errorMsg = data.message ?? "Execution failed";

      // Map Strale errors to A2A task states
      let state = "failed";
      if (errorCode === "unauthorized") state = "failed";
      if (errorCode === "no_matching_capability") state = "rejected";

      // Helpful message for unauthenticated users hitting paid capabilities
      let helpText = String(errorMsg);
      const fix = (data.details as Record<string, unknown> | undefined)?.fix;
      if (typeof fix === "string") helpText += ` ${fix}`;
      if (errorCode === "budget_exceeded") helpText += " Over A2A, send it as params.max_price_cents.";
      if (errorCode === "unauthorized" && bearer === null) {
        helpText += " Free capabilities (no auth): email-validate, dns-lookup, json-repair, url-to-markdown, iban-validate. For paid capabilities, create an account; trial credits are available where eligible at https://strale.io";
      }

      return c.json({
        jsonrpc: "2.0",
        result: {
          id: `task-${Date.now()}`,
          status: {
            state,
            details: data.details ?? recoveryDetails(errorCode as ErrorCode, String(errorMsg)),
            message: {
              role: "agent",
              parts: [{ kind: "text", text: helpText }],
              kind: "message",
            },
          },
        },
        id,
      });
    }

    const transactionId = r.transaction_id as string;

    // Collecting a failed run with its key is a 200 that says "failed" in the body.
    if (r.status === "failed") {
      return c.json({
        jsonrpc: "2.0",
        result: {
          id: transactionId,
          contextId: transactionId,
          status: {
            state: "failed",
            details: { transaction_id: transactionId, charged: false, fix: "To run it again, repeat the message with a new Idempotency-Key." },
            message: {
              role: "agent",
              parts: [{ kind: "text", text: "This run failed and you were not charged. To run it again, repeat the message with a new Idempotency-Key." }],
              kind: "message",
            },
            timestamp: new Date().toISOString(),
          },
        },
        id,
      });
    }

    return c.json({
      jsonrpc: "2.0",
      result: {
        id: transactionId,
        contextId: transactionId,
        status: {
          state: "completed",
          message: {
            role: "agent",
            parts: [{
              kind: "data",
              data: r.output,
              metadata: {
                mimeType: "application/json",
                capability_used: r.capability_used,
                latency_ms: r.latency_ms,
                audit_trail_id: transactionId,
              },
            }],
            kind: "message",
          },
          timestamp: new Date().toISOString(),
        },
        artifacts: [{
          name: skillId,
          parts: [{
            kind: "data",
            data: r.output,
            metadata: {
              mimeType: "application/json",
            },
          }],
        }],
        metadata: {
          capability_used: r.capability_used,
          price_cents: r.price_cents,
          latency_ms: r.latency_ms,
          wallet_balance_cents: r.wallet_balance_cents,
          provenance: r.provenance,
          ...(data.free_calls ? { free_calls: data.free_calls } : {}),
        },
      },
      id,
    });
  } catch (err) {
    c.get("log").error(
      { label: "a2a-message-send-error", err: err instanceof Error ? { message: err.message, stack: err.stack } : err },
      "a2a-message-send-error",
    );
    // The call went out for an account and no answer came back: it may be
    // running, and it is charged if it succeeds. "Retry" would buy it again.
    if (bearer !== null) {
      const keyed = headers["Idempotency-Key"] !== undefined;
      return c.json({
        jsonrpc: "2.0",
        error: {
          data: {
            details: {
              retryable: false,
              outcome: "unknown",
              next_step: (keyed
                ? "Repeat the same message with the same Idempotency-Key to collect the result: it never runs or charges twice. " +
                  (answerIsNotKept(skillId) ? "Exception: the posts this tool returns are sent once and not kept, so a repeat returns only a record of the call. " : "") +
                  "A different key is a new purchase."
                : "Do not repeat the message before you have checked: without an Idempotency-Key, a repeat is a new purchase.") +
                ` GET ${PUBLIC_API_BASE}/v1/transactions lists the run, its status and its price.`,
            },
          },
          code: -32603,
          message: "No answer arrived in time. The run may still finish, and it is charged if it succeeds.",
        },
        id,
      });
    }
    return c.json({
      jsonrpc: "2.0",
      error: { data: { details: {"retryable":true,"next_step":"Retry with exponential backoff; contact support if the failure continues."} }, code: -32603, message: "Internal error processing request." },
      id,
    });
  }
}

// ─── Resolve API key to user ─────────────────────────────────────────────────

async function resolveApiKeyToUser(apiKey: string) {
  return (await authenticateApiKey(apiKey))?.user ?? null;
}

// ─── tasks/get handler ──────────────────────────────────────────────────────

async function handleTasksGet(
  c: any,
  params: any,
  id: string | number | null,
) {
  const taskId = params.id;
  if (!taskId) {
    return c.json({
      jsonrpc: "2.0",
      error: { data: { details: {"fix":"Send params.id as the transaction_id returned by message/send."} }, code: -32602, message: "Invalid params: id is required" },
      id,
    });
  }

  // Auth required
  const apiKey = readBearer(c.req.header("Authorization"), c.req.path);
  if (apiKey === null) {
    return c.json({
      jsonrpc: "2.0",
      error: { data: { details: {"fix":"Send a valid API key in the Authorization: Bearer <api_key> header."} },
        code: -32000,
        message:
          "Authentication required. Pass Authorization: Bearer sk_live_... header.",
      },
      id,
    });
  }

  // Resolve API key to user for ownership check
  const user = await resolveApiKeyToUser(apiKey);
  if (!user) {
    return c.json({
      jsonrpc: "2.0",
      error: { data: { details: {"fix":"Send a valid API key in the Authorization: Bearer <api_key> header."} }, code: -32000, message: "Invalid API key." },
      id,
    });
  }

  // Look up transaction in DB — scoped to authenticated user
  try {
    const db = getDb();
    const [found] = await db
      .select({ txn: transactions, inputSchema: capabilities.inputSchema })
      .from(transactions)
      .leftJoin(capabilities, eq(transactions.capabilityId, capabilities.id))
      .where(and(eq(transactions.id, taskId), eq(transactions.userId, user.id), isNull(transactions.deletedAt)))
      .limit(1);

    const txn = found?.txn;
    if (!txn) {
      return c.json({
        jsonrpc: "2.0",
        error: { data: { details: {"fix":"Send params.id as a transaction_id belonging to the authenticated account."} }, code: -32602, message: `Task '${taskId}' not found` },
        id,
      });
    }

    // Map Strale transaction status to A2A task state
    const stateMap: Record<string, string> = {
      pending: "pending",
      executing: "running",
      completed: "completed",
      failed: "failed",
    };

    const state = stateMap[txn.status] ?? "failed";

    const result: any = {
      kind: "task",
      id: txn.id,
      contextId: txn.id,
      status: {
        state,
        timestamp: (txn.completedAt ?? txn.createdAt).toISOString(),
      },
      metadata: {
        price_cents: txn.priceCents,
        latency_ms: txn.latencyMs,
      },
    };

    // An older bundle run can hold a step error that names one of our settings.
    const output = txn.solutionSlug != null ? storedBundleOutput(txn.output) : txn.output;
    if (state === "completed" && output) {
      result.status.message = {
        role: "agent",
        parts: [
          {
            type: "data",
            mimeType: "application/json",
            data: output,
          },
        ],
      };
      result.artifacts = [
        {
          name: "result",
          parts: [
            {
              type: "data",
              mimeType: "application/json",
              data: output,
            },
          ],
        },
      ];
    }

    if (state === "failed" && txn.error) {
      const failureMessage = sanitizeFailureReason(txn.error, { input: txn.input, inputSchema: found.inputSchema });
      const failureDetails = recoveryDetails("execution_failed", "", { error: failureMessage });
      result.status.message = {
        role: "agent",
        // SANITISED, like every other customer-facing error surface.
        //
        // This served the RAW `transactions.error`, and this file did not
        // import the sanitiser at all. `GET /v1/transactions/:id` has always
        // sanitised the same column; PR #383 closed the same boundary inside
        // the sanitiser's canned branches and #384 closed it for the audit
        // copy. The A2A rail was simply never wired to it.
        //
        // Measured read-only against production: of the failed transactions
        // reachable here (scoped to the authenticated user's own rows),
        // 69 distinct messages across 41,027 rows differ from their sanitised
        // form -- 14.3% -- window 2026-05-25 to 2026-08-24. The rail shows no
        // usage yet, so this is a live path that has not been exercised rather
        // than an active leak.
        // The text stays the sanitised failure alone; the advice travels
        // in metadata.details, as on every other rail.
        parts: [{ type: "text", text: failureMessage }],
        metadata: { details: failureDetails },
      };
    }

    return c.json({ jsonrpc: "2.0", result, id });
  } catch (err) {
    c.get("log").error(
      { label: "a2a-tasks-get-error", err: err instanceof Error ? { message: err.message, stack: err.stack } : err },
      "a2a-tasks-get-error",
    );
    return c.json({
      jsonrpc: "2.0",
      error: { data: { details: {"retryable":true,"next_step":"Retry with exponential backoff; contact support if the failure continues."} },
        code: -32603,
        message: "Internal error processing request.",
      },
      id,
    });
  }
}
