/**
 * MCP Streamable HTTP transport endpoint.
 *
 * Mounts at /mcp on the Hono app. Exposes the same 229 tools as the
 * stdio MCP server, but over HTTP so remote clients can connect without
 * installing anything locally.
 *
 * Uses WebStandardStreamableHTTPServerTransport which natively works
 * with web standard Request/Response (perfect for Hono).
 *
 * Architecture: STATELESS — each POST creates a fresh McpServer + transport.
 * No in-memory session state, so Railway restarts / redeploys never break
 * active clients. The MCP SDK supports this via sessionIdGenerator: undefined.
 */

import { Hono } from "hono";
import { rateLimitByIp } from "../lib/rate-limit.js";
import { accountFreeCallLimitOn } from "../lib/account-free-calls.js";
import { limitStartNotice } from "../lib/free-calls-start.js";
import { recordDiscoveryHit, type HeaderReader } from "../lib/attribution.js";
import { log, logError } from "../lib/log.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  fetchCapabilities,
  fetchSolutions,
  operatorMaxPrice,
  registerStraleTools,
  readPackageVersion,
  straleMcpInstructions,
  isConnectorExcluded,
  type Capability,
  type Solution,
  type McpFunnelEvent,
} from "strale-mcp/tools";
import { findEntryPoint, registerEntryPointTools, type EntryPoint } from "strale-mcp/entry-points";
import {
  CONNECTOR_PATH,
  CONNECTOR_RESOURCE,
  OAUTH_SCOPE,
  PROTECTED_RESOURCE_METADATA_URL,
  authenticateOAuthAccessToken,
  isOAuthAccessToken,
} from "../lib/oauth.js";
import { authenticateApiKey } from "../lib/api-keys.js";
import { readBearer } from "../lib/bearer-placeholder.js";
import { clientIpFromHeaders } from "../lib/client-ip.js";
import { web3AssuranceEnabled } from "../web3-assurance/enabled.js";
import { monitorsLaunched } from "../lib/monitors/config.js";
import { registerMonitorTools } from "../lib/monitors/mcp-tools.js";
import { hostedLostAnswers, noteCancelledCalls } from "../lib/hosted-lost-answers.js";

// ─── Config ─────────────────────────────────────────────────────────────────

// The MCP HTTP endpoint lives on the API server itself. Use localhost so
// internal catalog fetches and tool calls never need hairpin NAT through the
// public domain (which fails inside Railway containers). Callers that need
// the public-facing URL can set STRALE_BASE_URL explicitly.
const PORT = process.env.PORT ?? "3000";
const STRALE_BASE_URL =
  process.env.STRALE_BASE_URL ??
  `http://localhost:${PORT}`;
// URLs handed to callers (x402 hand-off, poll and top-up links) must be
// reachable from outside the container, unlike STRALE_BASE_URL's localhost
// default above.
const PUBLIC_BASE_URL = process.env.STRALE_BASE_URL ?? "https://api.strale.io";
// No limit unless it is set: a call that sends no maximum of its own is then
// held to the tool's listed price.
const MAX_PRICE_CENTS = operatorMaxPrice(process.env.STRALE_MAX_PRICE_CENTS);

// ─── Capabilities + solutions cache ─────────────────────────────────────────

interface Catalog {
  capabilities: Capability[];
  solutions: Solution[];
}

let cachedCatalog: Catalog | null = null; // never an empty catalogue
let catalogLoadedAt = 0;
let catalogFailedAt = 0;
let catalogLoad: Promise<void> | null = null;
const CAPABILITIES_TTL_MS = 10 * 60 * 1000; // refresh every 10 min
// Up to this age a caller gets the old copy at once while it is refreshed.
// Past it, the caller waits for the refresh.
const CATALOG_MAX_AGE_MS = 30 * 60 * 1000;
// After a failed load, how long the old copy is served before trying again.
const CATALOG_RETRY_PAUSE_MS = 30 * 1000;
// Every caller shares one load, so a load must not hang.
const CATALOG_LOAD_TIMEOUT_MS = 30 * 1000;

/** Loads the catalogue once, however many callers ask at the same time. Never rejects. */
function loadCatalog(): Promise<void> {
  catalogLoad ??= (async () => {
    const startedAt = Date.now();
    let timer: NodeJS.Timeout | undefined;
    try {
      const [capabilities, solutions] = await Promise.race([
        Promise.all([
          fetchCapabilities(STRALE_BASE_URL),
          fetchSolutions(STRALE_BASE_URL),
        ]),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("catalogue load timed out")), CATALOG_LOAD_TIMEOUT_MS);
        }),
      ]);
      if (capabilities.length === 0) throw new Error("catalogue has no capabilities");
      cachedCatalog = { capabilities, solutions };
      catalogLoadedAt = startedAt;
      log.info(
        {
          label: "mcp-http-catalog-loaded",
          capabilities: capabilities.length,
          solutions: solutions.length,
        },
        "mcp-http-catalog-loaded",
      );
    } catch (err) {
      catalogFailedAt = Date.now();
      logError("mcp-http-catalog-load-failed", err);
    } finally {
      clearTimeout(timer);
      catalogLoad = null;
    }
  })();
  return catalogLoad;
}

async function getCatalog(): Promise<Catalog> {
  const copy = cachedCatalog;
  const age = Date.now() - catalogLoadedAt;
  if (copy && age < CAPABILITIES_TTL_MS) return copy;

  // With no copy there is nothing to serve, so the pause does not apply.
  const paused = copy !== null && Date.now() - catalogFailedAt < CATALOG_RETRY_PAUSE_MS;
  const load = paused ? null : loadCatalog();
  if (copy && age < CATALOG_MAX_AGE_MS) return copy;

  await load;
  // A failed load keeps the old copy, however old.
  return cachedCatalog ?? { capabilities: [], solutions: [] };
}

/**
 * Fill the cache at server start. Call it only once the server listens: the
 * catalogue is read from this server's own API.
 */
export async function warmMcpCatalog(): Promise<void> {
  await loadCatalog();
  if (cachedCatalog) log.info({ label: "mcp-http-prewarm-done" }, "mcp-http-prewarm-done");
}

// ─── MCP funnel instrumentation (readiness P0, 2026-08-15) ─────────────────
//
// "Strale can see agents arriving and can see revenue, but nothing in
// between." Reuses discovery_hits UNMODIFIED (see migration 0083's comment
// for why extending the schema wasn't necessary): funnel step + tool name +
// rejection reason are all encoded into the existing `endpoint` text
// column, the same pattern `/mcp:initialize` already established before
// this change. Every write goes through recordDiscoveryHit, which is
// fire-and-forget and never throws (DEC-20260504-A visibility discipline:
// the swallow is logged there, not here) — so none of this can add latency
// or a failure mode to the highest-traffic endpoint on the platform.
//
// Two capture paths, deliberately different in what they observe:
//   1. classifyMcpRequest — PRE-dispatch peek of the JSON-RPC body. Records
//      that a funnel step was REACHED (initialize / tools/list / a named
//      tools/call). Cheap and stateless-safe: no correlation with anything
//      that happens after this request's own response.
//   2. funnelEventEndpoint — the OUTCOME side, fired from inside tool
//      execution via registerStraleTools' `onFunnelEvent` hook
//      (packages/mcp-server/src/tools.ts). This is the only way to observe
//      an auth-or-payment rejection, because that decision happens deep
//      inside a specific tool's handler (e.g. strale_execute checking
//      opts.apiKey, or the /v1/do response's error_code) — not visible from
//      the pre-dispatch peek, which only sees the request.

/**
 * Strip a client-supplied string down to a safe token before it becomes
 * part of `endpoint` — defends the analytics surface against an oversized
 * or oddly-charactered tool name (MCP tool names are developer-chosen
 * strings, not a closed enum Strale controls).
 */
function sanitizeFunnelToken(raw: string | undefined): string {
  if (!raw) return "unknown";
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  return cleaned || "unknown";
}

interface McpPeekBody {
  method?: string;
  params?: {
    clientInfo?: { name?: string; version?: string };
    name?: string;
  };
}

/**
 * Map a peeked JSON-RPC request body to the discovery_hits endpoint label
 * for the funnel step it represents. Returns null for methods the funnel
 * doesn't track (notifications/*, ping, resources/*, …) — the caller skips
 * the write entirely rather than recording a meaningless hit.
 *
 * Pure and exported for unit testing — no request/DB access, so this can be
 * tested without a Hono app or a database.
 */
export function classifyMcpRequest(
  peek: McpPeekBody | null,
  prefix = "/mcp",
): { endpoint: string; uaOverride?: string } | null {
  if (!peek?.method) return null;

  if (peek.method === "initialize") {
    // clientInfo (name/version) is the only place a stateless-mode caller
    // identifies itself — used as a UA override since real UA headers are
    // often generic (undici, node-fetch) or absent entirely.
    const ci = peek.params?.clientInfo;
    const uaOverride = ci?.name ? `${ci.name}/${ci.version ?? "?"}` : undefined;
    return { endpoint: `${prefix}:initialize`, uaOverride };
  }

  if (peek.method === "tools/list") {
    return { endpoint: `${prefix}:tools/list` };
  }

  if (peek.method === "tools/call") {
    return { endpoint: `${prefix}:tools/call:${sanitizeFunnelToken(peek.params?.name)}` };
  }

  return null;
}

/** Endpoint label for an auth-or-payment rejection surfaced during tool execution. */
export function funnelEventEndpoint(event: McpFunnelEvent, prefix = "/mcp"): string {
  return `${prefix}:reject:${event.type}:${sanitizeFunnelToken(event.tool)}`;
}

/**
 * discovery_hits endpoint prefix for a request. The broad server keeps
 * `/mcp`; a narrow entry point (D7) gets `/mcp/<id>`, so the weekly rollup
 * can compare each entry point's funnel with the broad server's, and the
 * existing `LIKE '/mcp:%'` queries keep counting only the broad server.
 */
export function funnelPrefix(entry?: EntryPoint, connector = false): string {
  if (connector) return CONNECTOR_PATH;
  return entry ? `/mcp/${entry.id}` : "/mcp";
}

// ─── Claude connector (distribution D4): lazy authentication ────────────────
//
// /mcp/connector is the URL submitted to Claude's connector directory. It
// serves the broad tool set in connector mode (strale-mcp/tools): no x402
// hand-off, no crypto tools. Anyone can connect, list tools, search and run
// free tools. A call that needs the user's account (strale_balance, or
// strale_execute on a paid tool or bundle) without a token is refused with
// HTTP 401 and a WWW-Authenticate challenge BEFORE the MCP SDK runs: Claude
// starts sign-in only on a transport-level 401, never on a 200 tool error.
// After sign-in Claude retries the same call with the access token, which
// /v1/do accepts as the grant's additional key (lib/middleware.ts).

interface PeekedCall {
  method?: unknown;
  params?: { name?: unknown; arguments?: { slug?: unknown } };
}

/**
 * The first tools/call in a JSON-RPC body (or batch) that needs a signed-in
 * user, or null. A slug the catalog does not know is not protected: the tool
 * answers it with its own not-found error. Pure, for unit tests.
 */
export function connectorProtectedCall(
  body: unknown,
  capabilities: Pick<Capability, "slug" | "category" | "is_free_tier">[],
  solutions: Pick<Solution, "slug" | "category">[],
): string | null {
  const messages = Array.isArray(body) ? body : [body];
  for (const raw of messages) {
    const msg = raw as PeekedCall | null;
    if (!msg || typeof msg !== "object" || msg.method !== "tools/call") continue;
    const name = msg.params?.name;
    if (name === "strale_balance") return name;
    if (name !== "strale_execute") continue;
    const slug = msg.params?.arguments?.slug;
    if (typeof slug !== "string") continue;
    const cap = capabilities.find((c) => c.slug === slug);
    if (cap) {
      if (!cap.is_free_tier && !isConnectorExcluded(cap.slug, cap.category)) return name;
      continue;
    }
    const sol = solutions.find((s) => s.slug === slug);
    if (sol && !isConnectorExcluded(sol.slug, sol.category)) return name;
  }
  return null;
}

export function connectorChallenge(error?: "invalid_token"): Response {
  const parts = [
    ...(error ? [`error="${error}"`, `error_description="The access token is invalid or expired"`] : []),
    `resource_metadata="${PROTECTED_RESOURCE_METADATA_URL}"`,
    `scope="${OAUTH_SCOPE}"`,
  ];
  return new Response(
    JSON.stringify({
      error: error ?? "unauthorized",
      error_description: error ? "The access token is invalid or expired." : "This tool needs a connected Strale account.",
    }),
    { status: 401, headers: { "Content-Type": "application/json", "WWW-Authenticate": `Bearer ${parts.join(", ")}` } },
  );
}

/** A 401 to send instead of running the request, or null to run it. */
async function connectorAuthGate(req: Request, bearer: string, clientIp: string): Promise<Response | null> {
  if (bearer) {
    // An API key works here as on /mcp; a dead one gets the challenge, so
    // Claude offers to reconnect instead of showing a tool error.
    if (bearer.startsWith("sk_live_")) return (await authenticateApiKey(bearer)) ? null : connectorChallenge("invalid_token");
    if (!isOAuthAccessToken(bearer)) return connectorChallenge("invalid_token");
    const identity = await authenticateOAuthAccessToken(bearer);
    if (!identity || identity.resource !== CONNECTOR_RESOURCE) return connectorChallenge("invalid_token");
    return null;
  }
  const body = await req.clone().json().catch(() => null);
  const { capabilities, solutions } = await getCatalog();
  const tool = connectorProtectedCall(body, capabilities, solutions);
  if (!tool) return null;
  recordDiscoveryHit(`${CONNECTOR_PATH}:reject:auth_challenge:${sanitizeFunnelToken(tool)}`,
    { header: (n: string) => req.headers.get(n) ?? undefined },
    { ip: clientIp ?? undefined, src: new URL(req.url).searchParams.get("src") ?? undefined });
  return connectorChallenge();
}

// ─── Create a stateless MCP handler ─────────────────────────────────────────

async function handleStatelessRequest(
  req: Request,
  apiKey: string,
  clientIp: string,
  entry?: EntryPoint,
  connector = false,
): Promise<Response> {
  const accountLimit = { accountLimitOff: !accountFreeCallLimitOn(), accountLimitStart: limitStartNotice(new Date()) };
  const server = new McpServer(
    { name: entry?.serverName ?? "strale", version: readPackageVersion() },
    // Only the broad server gets the instructions: they name tools the
    // connector and the narrow entry points do not register.
    { capabilities: { tools: {} }, ...(entry || connector ? {} : { instructions: straleMcpInstructions(accountLimit) }) },
  );

  const { capabilities, solutions } = await getCatalog();

  // Same HeaderReader shape the initialize peek below uses — real headers,
  // no UA override (rejections happen well after any clientInfo we saw at
  // this request's own peek, and stateless mode has no session to carry it
  // forward through).
  const headerReader: HeaderReader = { header: (n: string) => req.headers.get(n) ?? undefined };

  const venueSrc = new URL(req.url).searchParams.get("src") ?? undefined;
  const clientOpts = {
    baseUrl: STRALE_BASE_URL,
    publicBaseUrl: PUBLIC_BASE_URL,
    apiKey,
    clientIp,
    maxPriceCents: MAX_PRICE_CENTS,
    version: readPackageVersion(),
    // Every connector call says so: nothing else on the call tells it apart
    // from the other MCP addresses. The venue stays on the discovery rows.
    src: connector ? "claude-connector" : venueSrc,
    connector,
    ...accountLimit,
    // Listed only when POST /v1/web3-assurance is switched on.
    web3Assurance: web3AssuranceEnabled(),
    lostAnswers: hostedLostAnswers(apiKey, funnelPrefix(entry, connector)),
    onFunnelEvent: (event: McpFunnelEvent) => {
      recordDiscoveryHit(funnelEventEndpoint(event, funnelPrefix(entry, connector)), headerReader, { ip: clientIp ?? undefined, src: venueSrc });
    },
  };

  if (entry) {
    // Forwarded calls carry the entry point's own tag (mcp-<id>) as src, so
    // transactions and x402 payers are attributable per entry point; the
    // venue the client came from stays on this request's discovery rows.
    registerEntryPointTools(server, entry, capabilities, clientOpts);
  } else {
    registerStraleTools(server, capabilities, solutions, clientOpts);
    // Broad server only: the Claude connector and the narrow entry points keep
    // their own tool sets (docs/strategy/2026-12-22-paid-monitors-design.md).
    if (!connector && monitorsLaunched()) registerMonitorTools(server, capabilities, clientOpts);
  }

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless — no session tracking
  });

  await server.connect(transport);

  const response = await transport.handleRequest(req);

  // The response body is an SSE stream. We must not close the transport until
  // the stream is fully consumed — closing it early kills the stream before
  // any JSON-RPC events are sent (Content-Length: 0 symptom).
  if (response.body) {
    const { readable, writable } = new TransformStream();
    response.body.pipeTo(writable).catch((err: unknown) => {
      // The client closed the connection before the answer was sent.
      log.info({ label: "mcp-http-client-left", reason: String(err) }, "mcp-http-client-left");
    }).finally(() => {
      transport.close().catch((err: unknown) => logError("mcp-transport-close-failed", err));
      server.close().catch((err: unknown) => logError("mcp-server-close-failed", err));
    });
    return new Response(readable, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  }

  // No body (e.g., notification-only responses) — clean up immediately.
  transport.close().catch((err: unknown) => logError("mcp-transport-close-failed", err));
  server.close().catch((err: unknown) => logError("mcp-server-close-failed", err));
  return response;
}

// ─── Extract API key from request ───────────────────────────────────────────

// An unexpanded placeholder (`Bearer ${STRALE_API_KEY}`) reads as no key, so
// free tools and x402 still work from a config that ships the header.
function extractApiKey(req: Request): string {
  return readBearer(req.headers.get("Authorization"), new URL(req.url).pathname) ?? "";
}

// ─── Extract client IP for free-tier rate limiting ──────────────────────────

function extractClientIp(req: Request): string {
  return clientIpFromHeaders((n) => req.headers.get(n)) ?? "unknown";
}

// ─── CORS headers ───────────────────────────────────────────────────────────

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, WWW-Authenticate",
};

function addCorsHeaders(response: Response): Response {
  const newHeaders = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    newHeaders.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: newHeaders,
  });
}

// ─── Hono route ─────────────────────────────────────────────────────────────

export const mcpRoute = new Hono();

// IP rate limiting for MCP endpoint — 60 requests/minute per IP. Claude
// reaches the connector from one small IP range (160.79.104.0/21) for every
// Claude user, so it gets its own, wider bucket; /v1/do keeps its per-key
// limits behind it.
const broadMcpLimit = rateLimitByIp(60, 60_000);
const connectorMcpLimit = rateLimitByIp(600, 60_000, "mcp-connector");
mcpRoute.use("*", (c, next) =>
  c.req.path.endsWith(CONNECTOR_PATH) ? connectorMcpLimit(c, next) : broadMcpLimit(c, next));

// CORS preflight
mcpRoute.options("/", (c) => {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
});

// All MCP methods on the root path (the broad server) and on /<entry> (the
// narrow D7 entry points in strale-mcp/entry-points).
mcpRoute.all("/", (c) => handleMcp(c.req.raw));

// The Claude connector. Registered before /:entry so it never resolves as a
// narrow entry point.
mcpRoute.options("/connector", () => new Response(null, { status: 204, headers: CORS_HEADERS }));
mcpRoute.all("/connector", (c) => handleMcp(c.req.raw, undefined, true));

mcpRoute.options("/:entry", (c) => {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
});

mcpRoute.all("/:entry", (c) => {
  const entry = findEntryPoint(c.req.param("entry"));
  if (!entry) {
    return addCorsHeaders(
      new Response(
        JSON.stringify({
          error_code: "not_found",
          message: "Unknown MCP entry point.",
          details: { fix: "Connect to /mcp for the full library." },
        }),
        { status: 404, headers: { "Content-Type": "application/json" } },
      ),
    );
  }
  return handleMcp(c.req.raw, entry);
});

async function handleMcp(req: Request, entry?: EntryPoint, connector = false): Promise<Response> {
  const method = req.method;
  const path = funnelPrefix(entry, connector);

  if (method === "POST") {
    const apiKey = extractApiKey(req);
    const clientIp = extractClientIp(req);
    // MCP funnel arrival tracking (initialize / tools/list / tools/call):
    // peeked from a clone so the transport stream is untouched. Failure here
    // must never affect the MCP call — see classifyMcpRequest's docstring
    // above for what this captures and what it deliberately doesn't
    // (rejection outcomes, which come from the onFunnelEvent hook inside
    // handleStatelessRequest instead).
    const body: unknown = await req.clone().json().catch(() => null);
    try {
      const classified = classifyMcpRequest(body as McpPeekBody | null, funnelPrefix(entry, connector));
      if (classified) {
        recordDiscoveryHit(classified.endpoint, {
          header: (n: string) =>
            n.toLowerCase() === "user-agent" && classified.uaOverride
              ? classified.uaOverride
              : req.headers.get(n) ?? undefined,
        }, { ip: clientIp ?? undefined, src: new URL(req.url).searchParams.get("src") ?? undefined });
      }
    } catch {
      // best-effort only
    }
    if (connector) {
      const challenge = await connectorAuthGate(req, apiKey, clientIp);
      if (challenge) return addCorsHeaders(challenge);
    }
    if (apiKey) noteCancelledCalls(apiKey, path, body);
    const response = await handleStatelessRequest(req, apiKey, clientIp, entry, connector);
    return addCorsHeaders(response);
  }

  // GET and DELETE are only meaningful for stateful sessions.
  // In stateless mode, return a helpful error.
  if (method === "GET" || method === "DELETE") {
    return addCorsHeaders(
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          error: { data: { details: { fix: `Send each MCP request as a new POST to ${path}.` } },
            code: -32000,
            message:
              `This MCP endpoint is stateless. Send each request as a new POST to ${path}.`,
          },
        }),
        {
          status: 400,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
  }

  return addCorsHeaders(
    new Response(JSON.stringify({ details: { fix: `Send each MCP request as a new POST to ${path}.` } }), {
      status: 405,
      headers: { Allow: "GET, POST, DELETE, OPTIONS", "Content-Type": "application/json" },
    }),
  );
}
