/**
 * Shared tool registration for the Strale MCP server.
 *
 * This module is the single source of truth for MCP tool definitions.
 * It is used by both the stdio transport (server.ts) and the
 * Streamable HTTP transport (apps/api/src/routes/mcp.ts).
 *
 * Tool descriptions are a machine surface: agents choose tools from them
 * and treat them as a contract. They must describe only what the API
 * actually returns — no retired concepts (the SQS scoring engine was
 * deleted in DEC-20260503-B) and no hardcoded catalog counts, which drift
 * within days.
 */

import { readFileSync } from "node:fs";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  cleanApiKey,
  FAILED_BEFORE,
  idempotencyKeyFor,
  errorOnRetry,
  isAlreadyRunning,
  isFailedReplay,
  lostAnswer,
  mayHaveBeenCharged,
  neverSent,
  notCharged,
  nothingWasSent,
  saysWhatHappened,
  strangeAnswer,
  withoutApiKey,
  stillRunning,
} from "./charge-safety.js";
import { callId, type LostAnswers } from "./lost-answers.js";
import { refuseNearMisses } from "./near-miss.js";

// ─── Types ──────────────────────────────────────────────────────────────────

export interface Solution {
  slug: string;
  name: string;
  description: string;
  category: string;
  price_cents: number;
  geography: string;
  step_count: number;
  capabilities: string[];
  transparency_tag: string | null;
  search_tags?: string[];
}

export interface Capability {
  slug: string;
  name: string;
  description: string;
  category: string;
  price_cents: number;
  geography?: string;
  input_schema: JsonSchema | null;
  output_schema: unknown;
  is_free_tier?: boolean;
  search_tags?: string[];
}

export interface JsonSchema {
  type?: string;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
}

export interface JsonSchemaProperty {
  type?: string;
  description?: string;
  enum?: string[];
}

/**
 * MCP funnel telemetry — fired on auth-or-payment rejections a tool
 * surfaces to the caller. Optional and side-effect-free from this
 * package's point of view: the stdio server (server.ts, used by every
 * external `npx strale-mcp` install) never sets it, so this stays a no-op
 * there. Only the HTTP transport (apps/api/src/routes/mcp.ts) — which runs
 * inside Strale's own API process and has a database to write to — passes
 * a callback, wiring it to the discovery_hits table via
 * lib/attribution.ts's recordDiscoveryHit. Keeping the hook here rather
 * than duplicating each tool's rejection logic in the HTTP transport is
 * why "each tools/call" and "auth-or-payment rejection" can both be
 * observed without adding any latency: onFunnelEvent is called
 * synchronously but the HTTP transport's implementation is itself
 * fire-and-forget (mirrors recordDiscoveryHit's own contract).
 */
export type McpFunnelEventType = "auth_rejected" | "payment_rejected" | "rate_limited";

export interface McpFunnelEvent {
  type: McpFunnelEventType;
  /** Tool name, e.g. "strale_execute". */
  tool: string;
  /** Capability slug, when the rejection happened mid-execution. */
  slug?: string;
  /** error_code from the API response, when available. */
  detail?: string;
}

export interface StraleClientOptions {
  baseUrl: string;
  apiKey: string;
  /**
   * The limit per call set by whoever runs the server (operatorMaxPrice), in
   * EUR cents. Left out: a call that sends no maximum of its own is held to
   * the tool's listed price. See priceLimit.
   */
  maxPriceCents?: number;
  /**
   * maxPriceCents also covers free tools (maxPriceChosen). Unless it does, a
   * free tool is called with FREE_ONLY_MAX_PRICE_CENTS: see there.
   */
  maxPriceSetByUser?: boolean;
  /**
   * Loads the catalogue again, for a server that loads it only at start
   * (stdio). Tried by a call that finds no catalogue loaded.
   */
  reloadCatalogue?: () => Promise<{ capabilities: Capability[]; solutions: Solution[] }>;
  /**
   * The API's monthly limit on an account's free calls is switched off: the
   * texts then say that free tools are free with an API key.
   */
  accountLimitOff?: boolean;
  /**
   * When that limit starts, as the sentence the texts end with. The hosted
   * server gives it, and "" once every account's start is past. Left out
   * (the npm package): ACCOUNT_LIMIT_START, which stays true after the start.
   */
  accountLimitStart?: string;
  clientIp?: string;
  /**
   * Origin for URLs handed to the caller (x402 hand-off, poll and top-up
   * links). Defaults to baseUrl. The HTTP transport calls the API on
   * localhost, so it must set this: before 2026-10-29 every hand-off it sent
   * named http://localhost:3000, which no remote agent can reach.
   */
  publicBaseUrl?: string;
  src?: string;
  version?: string;
  onFunnelEvent?: (event: McpFunnelEvent) => void;
  /**
   * Claude connector mode (distribution D4, /mcp/connector). Paid tools ask
   * the user to connect their Strale account (OAuth) instead of offering the
   * x402 hand-off, crypto tools are left out (the directory does not
   * generally allow cryptocurrency software), and results carry no
   * instructions to call further tools.
   */
  connector?: boolean;
  /**
   * Register strale_web3_assurance. Off unless set: POST /v1/web3-assurance
   * answers 503 unless the API runs with WEB3_ASSURANCE_ENABLED=true
   * (apps/api/src/web3-assurance/enabled.ts), so a listed tool would be a
   * dead end. The hosted /mcp passes the API's own switch; the stdio server
   * cannot know it and leaves the tool out.
   */
  web3Assurance?: boolean;
  /** Gives a client the answer it stopped waiting for: see lost-answers.ts. */
  lostAnswers?: LostAnswers;
}

// Crypto tools the connector leaves out: every web3 tool plus the crypto
// tools and bundles filed under other categories (found in the live catalog
// on 2026-10-29), and the x402 payment probe.
const CONNECTOR_EXCLUDED_SLUGS = new Set([
  "bitcoin-address-validate", "dogecoin-address-validate", "eth-address-validate",
  "solana-address-validate", "tron-address-validate", "xrp-address-validate", "crypto-price",
  "paid-api-preflight", "crypto-counterparty-kyb", "defi-risk-check", "defi-protocol-risk",
]);

/**
 * True when API error text already carries the Strale sign-up URL. The API text
 * moves from strale.dev to strale.io at the DEC-20261105-A switch-over, so
 * installed versions must recognise both hosts (https only, optional www).
 * The URL must end at a boundary: strale.io.evil.com or /signup.evil do not match.
 */
export function mentionsSignupUrl(text: string): boolean {
  return /https:\/\/(?:www\.)?strale\.(?:dev|io)\/signup(?![\w-]|\.\w)/.test(text);
}

/** True when the connector must not offer this tool or bundle. */
export function isConnectorExcluded(slug: string, category?: string | null): boolean {
  return CONNECTOR_EXCLUDED_SLUGS.has(slug) || (category ?? "").toLowerCase() === "web3";
}

/** The page where a person tops up a wallet (apps/web/src/pages/topup.astro). */
export const TOPUP_PAGE_URL = "https://strale.io/topup";

/** GET /v1/suggest/typeahead returns at most this many results and has no offset. */
const TYPEAHEAD_PAGE = 10;
/** The typeahead endpoint reads this much of a query (MAX_KEYWORD_QUERY_CHARS in the API). */
const SEARCH_QUERY_CHARS = 200;

/** POST /v1/do/batch takes at most this many inputs (apps/api/src/lib/do/batch.ts). */
export const BATCH_MAX_ITEMS = 100;

const CONNECT_ACCOUNT_FIX =
  "Connect your Strale account to this connector (Claude shows a Connect button), or add an API key from https://strale.io/signup.";

/** Origin for URLs the caller is told to use. */
function publicOrigin(opts: StraleClientOptions): string {
  return opts.publicBaseUrl ?? opts.baseUrl;
}

/** Call onFunnelEvent without letting a throwing hook break tool execution. */
function emitFunnelEvent(opts: StraleClientOptions, event: McpFunnelEvent): void {
  try {
    opts.onFunnelEvent?.(event);
  } catch {
    // A telemetry hook must never break the tool call it's observing.
  }
}

// Attribution client identifier — package name/version, sent as
// X-Strale-Client on every API call this package makes.
export function readPackageVersion(): string {
  try {
    const pkg = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf-8"),
    ) as { version?: unknown };
    return typeof pkg.version === "string" ? pkg.version : "unknown";
  } catch {
    return "unknown";
  }
}

// Derived from package.json rather than hand-maintained: the literal here was
// left at version 0.2.6 while 0.2.7 was on the registry, so every attribution
// datapoint was mislabelled by a release. A string a human must remember to
// bump is a string that will be stale.
export const STRALE_CLIENT_ID = `strale-mcp/${readPackageVersion()}`;

/** Preserve the venue when MCP hands a caller off to another payment rail. */
export function attributedUrl(baseUrl: string, path: string, src?: string): string {
  const url = new URL(`${baseUrl}${path}`);
  if (src) url.searchParams.set("src", src);
  return url.toString();
}

// ─── HTTP helpers ───────────────────────────────────────────────────────────

export async function straleGet<T>(
  path: string,
  opts: { baseUrl: string; apiKey: string },
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    // Channel attribution: identifies the MCP rail on the API side.
    "X-Strale-Client": STRALE_CLIENT_ID,
  };
  const apiKey = cleanApiKey(opts.apiKey);
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const resp = await fetch(`${opts.baseUrl}${path}`, { headers });
  if (!resp.ok) {
    const text = await resp.text().catch(() => "");
    throw new Error(`Strale API ${resp.status}: ${withoutApiKey(text, apiKey).slice(0, 200)}`);
  }
  return resp.json() as Promise<T>;
}

/** An answer that is not JSON, or that was cut off, comes back as `{}`: check it with saysWhatHappened. */
export async function stralePost<T>(
  path: string,
  body: Record<string, unknown>,
  opts: { baseUrl: string; apiKey: string; clientIp?: string; src?: string },
  extraHeaders?: Record<string, string>,
): Promise<{ data: T; status: number }> {
  const headers: Record<string, string> = {
    ...extraHeaders,
    "Content-Type": "application/json",
    Accept: "application/json",
    // Channel attribution: identifies the MCP rail on the API side.
    "X-Strale-Client": STRALE_CLIENT_ID,
  };
  const apiKey = cleanApiKey(opts.apiKey);
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  if (opts.clientIp) {
    headers["X-Forwarded-For"] = opts.clientIp;
  }

  const url = new URL(`${opts.baseUrl}${path}`);
  if (opts.src) url.searchParams.set("src", opts.src);
  const resp = await fetch(url.toString(), {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    // A redirect that is followed can fail after the call ran (see neverSent).
    redirect: "manual",
  });

  // An error can repeat what was sent, so the key is taken out of each of its texts.
  const clean = (_name: string, value: unknown) => typeof value === "string" ? withoutApiKey(value, apiKey) : value;
  const data = (await resp.text().then((text) => JSON.parse(text, resp.ok ? undefined : clean)).catch(() => ({}))) as T;
  return { data, status: resp.status };
}

// ─── Build Zod schema from JSON Schema ──────────────────────────────────────

function jsonSchemaPropertyToZod(
  prop: JsonSchemaProperty,
): z.ZodTypeAny {
  switch (prop.type) {
    case "string":
      return prop.enum
        ? z.enum(prop.enum as [string, ...string[]])
        : z.string();
    case "number":
      return z.number();
    case "integer":
      return z.number().int();
    case "boolean":
      return z.boolean();
    case "array":
      return z.array(z.unknown());
    case "object":
      return z.record(z.unknown());
    default:
      return z.unknown();
  }
}

export function buildInputSchema(
  cap: Capability,
): z.ZodObject<Record<string, z.ZodTypeAny>> {
  const schema = cap.input_schema;

  if (!schema?.properties || Object.keys(schema.properties).length === 0) {
    return z.object({
      task: z
        .string()
        .optional()
        .describe("Natural language description of what you need"),
      inputs: z
        .record(z.unknown())
        .optional()
        .describe("Structured input parameters"),
    });
  }

  const required = new Set(schema.required ?? []);
  const shape: Record<string, z.ZodTypeAny> = {};

  for (const [key, prop] of Object.entries(schema.properties)) {
    let field = jsonSchemaPropertyToZod(prop);
    if (prop.description) {
      field = (field as any).describe(prop.description);
    }
    if (!required.has(key)) {
      field = field.optional();
    }
    shape[key] = field;
  }

  return z.object(shape);
}

// ─── Free-tier constants ────────────────────────────────────────────────────

/**
 * What a call to a free tool sends as max_price_cents when nobody gave a
 * maximum. A free tool costs its list price once the account's free calls this
 * month are used up. This is below every price, so the API then refuses the
 * call uncharged and names the price, instead of charging under a default the
 * caller never chose for a tool they know as free.
 */
export const FREE_ONLY_MAX_PRICE_CENTS = 1;

/** What STRALE_MAX_PRICE_CENTS was before it had no default. */
const FORMER_DEFAULT_MAX_PRICE_CENTS = "200";

/**
 * Whether a STRALE_MAX_PRICE_CENTS value also allows paying for a free tool.
 * An empty value does not, and neither does the former default: example
 * configurations filled it in, so it says nothing about free tools. For paid
 * tools it is a limit like any other (operatorMaxPrice).
 */
export const maxPriceChosen = (value: string | undefined): boolean =>
  !!value?.trim() && value.trim() !== FORMER_DEFAULT_MAX_PRICE_CENTS;

/**
 * The limit per call in STRALE_MAX_PRICE_CENTS, or undefined when none is set.
 * NaN for anything but whole digits ("2.50" is not 2 cents): executeCapability then refuses to pay,
 * because somebody wanted a limit and we do not know which.
 */
export const operatorMaxPrice = (value: string | undefined): number | undefined => {
  const limit = value?.trim();
  if (!limit) return undefined;
  return /^\d+$/.test(limit) ? Number(limit) : NaN;
};

const euros = (cents: number): string => `€${(cents / 100).toFixed(2)}`;

/** From this price on, the tool texts ask the agent to tell its user the price before the call. */
const TELL_PRICE_FROM_CENTS = 100;

/** How long a call waits for a catalogue that failed to load at start, and how long after a failed try the next one comes. */
const RELOAD_TIMEOUT_MS = 5_000;
const RELOAD_PAUSE_MS = 30_000;

type OperatorLimit = Pick<StraleClientOptions, "maxPriceCents">;

/** Whether a limit is a whole number of cents above 0. Anything else allows no paying. */
const isReadableLimit = (cents: number | undefined): cents is number =>
  cents !== undefined && Number.isInteger(cents) && cents >= 1;

/**
 * Asks the agent to send the price it saw as its maximum. Without that, the
 * limit is the price in the list the server holds when the call runs, and a
 * price raised since the search is paid. A limit set by whoever runs the server
 * must not be passed this way, because the caller's own maximum wins over it.
 * When that limit cannot be read, every price may be above it.
 */
const sendSeenPrice = (opts: OperatorLimit): string => {
  const limit = opts.maxPriceCents;
  const refused = "if the price has gone up since, the call is refused and nothing is charged.";
  if (limit === undefined) return `For a paid tool, send the price you saw as max_price_cents: ${refused}`;
  return isReadableLimit(limit)
    ? `For a paid tool, send the price you saw as max_price_cents: ${refused} Ask the user before you send more than ${limit} (${euros(limit)}), the limit set by whoever runs this server.`
    : `The price limit set by whoever runs this server cannot be read, so ask the user before you run a paid tool. Then send the price the user agreed to as max_price_cents: ${refused}`;
};

/** What strale_search says about the max_price_cents of its results: see searchPricing. */
const seenPriceField = ({ maxPriceCents: limit }: OperatorLimit): string => {
  if (limit !== undefined && !isReadableLimit(limit)) return "";
  const upTo = limit === undefined ? "" : ` up to the limit of ${limit} set on this server`;
  return ` max_price_cents, on paid results${upTo}, is that price again, ready to send when running the tool.`;
};

const priceFirst = (opts: StraleClientOptions): string =>
  opts.connector
    ? `Search results show each tool's price (price_cents). ${sendSeenPrice(opts)} For a price of ${euros(TELL_PRICE_FROM_CENTS)} or more, tell the user the price before running the tool.`
    : `Read its price (price_cents) in the strale_search result before you run it. ${sendSeenPrice(opts)} When the price is ${euros(TELL_PRICE_FROM_CENTS)} or more, tell your user first.`;

/** The input that limits what one paid call may cost. */
export function maxPriceInputText(opts: OperatorLimit): string {
  const limit = opts.maxPriceCents;
  const most = "The most this call may cost, in EUR cents. If the tool costs more, it is refused and nothing is charged.";
  if (limit === undefined) return `${most} For a paid tool, send the price you saw. Left out, the limit is the tool's listed price at the moment of the call.`;
  return isReadableLimit(limit)
    ? `${most} For a paid tool, send the price you saw. Left out, the limit is ${limit} (${euros(limit)}), set by whoever runs this server. Ask the user before you send more than that.`
    : `${most} Needed for paid tools, because the limit set on this server cannot be read. Ask the user before you send one.`;
}

/** What one call sends as max_price_cents, and who set it. */
interface PriceLimit {
  cents: number;
  from: "caller" | "free" | "server" | "list" | "unknown";
}

/**
 * The most a call may cost. The caller's own maximum wins, then the limit of
 * whoever runs the server. With neither, it is the price in the catalogue this
 * server holds at that moment, which may be higher than the price the caller
 * saw earlier: sendSeenPrice covers that. Without a known price it is below
 * every price, and the API then refuses the call uncharged and names the price.
 */
function priceLimit(
  opts: StraleClientOptions,
  call: { callerMax?: number; isFreeTool: boolean; listedPriceCents?: number | null },
): PriceLimit {
  if (call.callerMax !== undefined) return { cents: call.callerMax, from: "caller" };
  // A limit that cannot be read allows no paying, and a free call needs none.
  if (call.isFreeTool && !(opts.apiKey && opts.maxPriceSetByUser && isReadableLimit(opts.maxPriceCents))) return { cents: FREE_ONLY_MAX_PRICE_CENTS, from: "free" };
  if (opts.maxPriceCents !== undefined) return { cents: opts.maxPriceCents, from: "server" };
  const listed = call.listedPriceCents;
  return typeof listed === "number" && listed >= 1
    ? { cents: listed, from: "list" }
    : { cents: FREE_ONLY_MAX_PRICE_CENTS, from: "unknown" };
}

/**
 * Why a call above a limit that its caller did not send was refused, or null
 * for the API's own text, which speaks of "your max_price_cents".
 */
function overLimitText(slug: string, limit: PriceLimit, priceCents: unknown): string | null {
  if (typeof priceCents !== "number") return null;
  const costs = `'${slug}' costs ${euros(priceCents)} (${priceCents} cents)`;
  const accept = `To run it at this price, tell your user the price and send max_price_cents ${priceCents}.`;
  switch (limit.from) {
    case "server":
      return `${costs}, more than the limit of ${euros(limit.cents)} (${limit.cents} cents) per call set by whoever runs this server (STRALE_MAX_PRICE_CENTS). This call was not charged. Ask your user before going above that limit: a call that sends its own max_price_cents is held to that one instead.`;
    case "list":
      return `${costs} now, more than the ${euros(limit.cents)} (${limit.cents} cents) in the price list this server loaded earlier. This call was not charged. ${accept}`;
    case "unknown":
      return `${costs}, but this server had no price for it, so it did not buy it. This call was not charged. ${accept}`;
    default:
      return null;
  }
}

/** A copy of LIMIT_START_SENTENCE in apps/api/src/lib/free-calls-start.ts, whose docs test compares them. */
export const ACCOUNT_LIMIT_START =
  "The monthly limit for accounts starts on 1 January 2027 (UTC). Until then calls to free tools with an API key are not counted or charged.";

type AccountLimitOptions = Pick<StraleClientOptions, "accountLimitOff" | "accountLimitStart" | "connector">;

/** A text on an account's monthly allowance and when it starts, or `whenOff` while that limit is switched off. */
export function accountLimitText(opts: AccountLimitOptions, whenOn: string, whenOff: string): string {
  if (opts.accountLimitOff) return whenOff;
  const start = opts.accountLimitStart ?? ACCOUNT_LIMIT_START;
  if (!start) return whenOn;
  return `${whenOn} ${opts.connector ? start.replace("with an API key", "with a connected account") : start}`;
}

/** How a free tool's price reads next to it, for callers with and without an account. */
const FREE_TOOL_PRICE_NOTE =
  "Free within a monthly allowance (GET /v1/platform/facts, static.free_tier_monthly_limit). With an account, each call after that costs this price.";
const FREE_TOOL_PRICE_NOTE_LIMIT_OFF =
  "Free. Without an account, within a monthly allowance (GET /v1/platform/facts, static.free_tier_monthly_limit); with one, without a monthly limit.";

// Degraded-path fallback only: used when the caller didn't pass the fetched
// catalog, so `is_free_tier` (the canonical per-capability flag) isn't
// available. The authoritative list is `free_tier_slugs` from
// GET /v1/platform/facts — re-sync this array from there when the free tier
// changes. Stale entries here mean a genuinely-free capability gets refused
// for callers with no API key, which is why it can't just be left at the
// original five.
const FREE_TIER_SLUGS = [
  "bitcoin-address-validate",
  "dns-lookup",
  "dogecoin-address-validate",
  "email-validate",
  "eth-address-validate",
  "iban-validate",
  "json-repair",
  "solana-address-validate",
  "tron-address-validate",
  "url-to-markdown",
  "xrp-address-validate",
];

// Only the connector refuses a slug (the excluded crypto and web3 tools), so
// this text is connector-only. It names no other tool and directs no call.
const CONNECTOR_UNAVAILABLE_FIX = "This tool is not offered in this connector; the catalogue search lists the tools that are.";

// ─── Server instructions ────────────────────────────────────────────────────

/**
 * The `instructions` string the broad server (npm stdio and hosted /mcp)
 * returns from initialize, so a model learns the first call without having to
 * guess it. Not used by the connector or the narrow entry points, which
 * register neither strale_getting_started nor the x402 hand-off.
 */
export const straleMcpInstructions = (opts: AccountLimitOptions = {}): string =>
  "Start with strale_getting_started, or call strale_search to find a tool for a task. " +
  "Free tools run without an API key, within a monthly per-IP allowance. " +
  accountLimitText(
    opts,
    "With an API key the allowance is per account, and each call after it costs the tool's price.",
    "With an API key they have no monthly limit.",
  ) +
  " Paid tools need an API key (Authorization: Bearer) or an x402 payment in USDC; strale_execute without a key returns the x402 route. " +
  "Prices are integer EUR cents (price_cents).";
export const STRALE_MCP_INSTRUCTIONS = straleMcpInstructions();

// ─── Tool results ───────────────────────────────────────────────────────────

export interface ToolResult {
  [key: string]: unknown;
  content: Array<{ type: "text"; text: string }>;
  /** MCP CallToolResult: true when the tool failed, so clients can branch on it. */
  isError?: boolean;
}

/** A failed tool call, flagged as the MCP spec requires (isError: true). */
export function toolError(text: string): ToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

/**
 * A failed call as JSON, with the API's own names for the code and the text.
 * `error` holds the same text: it was the only name for it before.
 */
function jsonError(errorCode: string, message: string, rest: Record<string, unknown> = {}): ToolResult {
  return toolError(JSON.stringify({ error_code: errorCode, message, error: message, ...rest }));
}

/**
 * Up to `limit` slugs from `candidates` closest to `input`: a bounded edit
 * distance first (email-validator → email-validate), then shared words for
 * reordered names (company-data-sweden → swedish-company-data). Pure.
 */
export function closestSlugs(input: string, candidates: readonly string[], limit = 3): string[] {
  const query = input.trim().toLowerCase().slice(0, 100);
  if (!query || limit <= 0) return [];
  const max = Math.max(2, Math.ceil(query.length * 0.34));
  const words = (s: string) => s.split(/[-_\s]+/).filter((w) => w.length >= 3);
  const sameWord = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && a.slice(0, 4) === b.slice(0, 4));
  const distance = (a: string, b: string): number => {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) {
        next[j] = Math.min(next[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = next;
    }
    return prev[b.length];
  };
  const queryWords = words(query);
  const scored: Array<{ slug: string; tier: number; key: number }> = [];
  for (const slug of new Set(candidates)) {
    if (slug === input.trim()) continue;
    const d = distance(query, slug);
    if (d <= max) { scored.push({ slug, tier: 0, key: d }); continue; }
    const slugWords = words(slug);
    const shared = queryWords.filter((q) => slugWords.some((w) => sameWord(q, w))).length;
    if (shared > 0) scored.push({ slug, tier: 1, key: -shared });
  }
  scored.sort((a, b) => a.tier - b.tier || a.key - b.key || a.slug.localeCompare(b.slug));
  return scored.slice(0, limit).map((s) => s.slug);
}

// ─── Capability execution ───────────────────────────────────────────────────

/** Input for a retry, on every tool that runs a capability. */
export const IDEMPOTENCY_KEY_INPUT = z
  .string()
  .max(255)
  .optional()
  .describe(
    "Only for a retry: the idempotency_key that an earlier call returned. With the same inputs, within 90 days, it returns what was recorded of that call, without a second charge. Leave it out for a new call.",
  );

/**
 * Send a call that can be charged. The answer comes back only when it says
 * what happened to the call; otherwise `failure` tells the caller whether
 * anything was sent and gives the key that collects the result.
 */
async function postCharged(
  path: string,
  body: Record<string, unknown>,
  opts: StraleClientOptions,
  call: { tool: string; slug: string; idempotencyKey?: string; dryRun?: boolean },
): Promise<
  // `key` is set when the call can be charged. `retryNote` follows an error met by a retry.
  { data: Record<string, unknown>; status: number; key?: string; retryNote?: string } | { failure: ToolResult }
> {
  // Without an account there is no wallet to charge, and the API ignores the key.
  // With one, a tool the catalogue calls free counts too: the catalogue is
  // cached, and the tool may have a price by now.
  const chargeable = Boolean(opts.apiKey) && !call.dryRun;
  const again = `Call ${call.tool} again`;
  let key: string;
  try {
    key = idempotencyKeyFor(call.idempotencyKey);
  } catch (err) {
    return { failure: jsonError("invalid_request", (err as Error).message) };
  }
  const unclear = (what: string): { failure: ToolResult } => ({
    // As in the API, internal_error does not say whether the call ran.
    failure: chargeable
      ? jsonError("internal_error", mayHaveBeenCharged(what, again, call.slug), { idempotency_key: key })
      : jsonError("internal_error", notCharged(what)),
  });
  try {
    const answer = await stralePost<Record<string, unknown>>(
      path, body, opts, opts.apiKey ? { "Idempotency-Key": key } : undefined,
    );
    if (!saysWhatHappened(answer.status, answer.data)) return unclear(strangeAnswer(answer.status));
    if (!chargeable) return answer;
    const code = answer.data.error_code;
    const keepsKey = call.idempotencyKey != null || isAlreadyRunning(code);
    const retry = keepsKey && typeof code === "string" ? errorOnRetry(code, answer.data.details, again, call.slug) : null;
    if (retry?.replaces) {
      return { failure: jsonError(code as string, retry.note, { idempotency_key: key }) };
    }
    return { ...answer, key, ...(retry ? { retryNote: `\n${retry.note} idempotency_key: ${key}` } : {}) };
  } catch (err) {
    if (!neverSent(err)) return unclear(lostAnswer(err));
    const repeated = chargeable && call.idempotencyKey != null;
    return {
      failure: jsonError("connection_failed", nothingWasSent(err, repeated, again), repeated ? { idempotency_key: key } : {}),
    };
  }
}

/** `opts` with a clean API key, or the reason it cannot be used. */
function withCleanKey(opts: StraleClientOptions): { opts: StraleClientOptions } | { refused: ToolResult } {
  try {
    return { opts: { ...opts, apiKey: cleanApiKey(opts.apiKey) } };
  } catch (err) {
    return { refused: jsonError("unauthorized", (err as Error).message) };
  }
}

/** Runs a call that can be charged, or hands over the answer to an identical one that the client did not get. */
export function runOrCollect(
  opts: StraleClientOptions,
  call: { tool: string; slug: string; inputs: unknown; idempotencyKey?: string; dryRun?: boolean },
  request: { signal?: AbortSignal; requestId?: string | number } | undefined,
  run: () => Promise<ToolResult>,
): Promise<ToolResult> {
  // A call with its own key is safe to repeat; without an account nothing is charged.
  return opts.lostAnswers && opts.apiKey && call.idempotencyKey == null && !call.dryRun
    ? opts.lostAnswers(callId(call.tool, call.slug, call.inputs), request?.signal, run, request?.requestId)
    : run();
}

/**
 * `context` lets a caller other than strale_execute (the narrow entry points
 * in entry-points.ts) label its funnel events with its own tool name and
 * replace next-step hints that name tools it does not register.
 */
export async function executeCapability(
  slug: string,
  inputs: Record<string, unknown>,
  options: StraleClientOptions,
  capabilities?: Capability[],
  context?: { tool?: string; nextSteps?: string[]; isSolution?: boolean; idempotencyKey?: string; maxPriceCents?: number; listedPriceCents?: number | null; dryRun?: boolean },
): Promise<ToolResult> {
  const checked = withCleanKey(options);
  if ("refused" in checked) return checked.refused;
  const { opts } = checked;
  const tool = context?.tool ?? "strale_execute";
  // Determine if this is a free-tier capability
  const cap = capabilities?.find((c) => c.slug === slug);
  const isFreeTier = cap?.is_free_tier ?? FREE_TIER_SLUGS.includes(slug);
  // Bundles are paid over x402 at their own path (x402-gateway-v2.ts).
  const x402Path = context?.isSolution ? `/x402/v2/solutions/${slug}` : `/x402/v2/${slug}`;

  if (opts.connector && isConnectorExcluded(slug, cap?.category)) {
    return jsonError("not_found", `'${slug}' is not available in this connector.`, { details: { fix: CONNECTOR_UNAVAILABLE_FIX } });
  }

  if (!opts.apiKey) {
    if (!isFreeTier && opts.connector) {
      emitFunnelEvent(opts, { type: "auth_rejected", tool, slug });
      return jsonError("unauthorized", "Paid tools need a connected Strale account.", { details: { fix: CONNECT_ACCOUNT_FIX } });
    }
    if (!isFreeTier) {
      emitFunnelEvent(opts, { type: "auth_rejected", tool, slug });
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify({
              error_code: "unauthorized",
              message: "Authentication required for paid capabilities.",
              error: "Authentication required for paid capabilities.",
              details: { fix: `Pay per call at ${publicOrigin(opts)}${x402Path} or reconnect with a valid API key in the Authorization: Bearer <api_key> header.` },
              // Ordering is deliberate. This message is read by an autonomous
              // agent, and the only path it used to offer was a web signup
              // form — something an agent cannot complete. In the seven days
              // to 2026-08-15, 176 distinct agents opened an MCP session and
              // zero signups resulted, while 653 x402 calls arrived from
              // agents that had found the pay-per-call route some other way.
              // The machine-actionable option goes first.
              pay_per_call: {
                how: "No signup. POST to the x402 endpoint below, settle the 402 challenge it returns in USDC on Base, and replay the request — the payment is the authentication.",
                endpoint: attributedUrl(publicOrigin(opts), x402Path, opts.src),
                catalog: attributedUrl(publicOrigin(opts), "/x402/catalog", opts.src),
                discovery: attributedUrl(publicOrigin(opts), "/.well-known/x402.json", opts.src),
              },
              api_key: {
                how: "If a human can complete a web form, https://strale.io/signup issues a key. Trial eligibility is determined at signup.",
                then: "Reconnect with Authorization: Bearer sk_live_YOUR_KEY",
              },
              free_without_either: `${FREE_TIER_SLUGS.length} capabilities need no key and no payment (monthly per-IP allowance; see GET /v1/platform/facts, static.free_tier_monthly_limit): ${FREE_TIER_SLUGS.join(", ")}.`,
            }),
          },
        ],
      };
    }
  }

  // A bundle runs at its own route, which answers with its status and steps.
  // POST /v1/do runs one too, but only for an API key with an Idempotency-Key.
  const isSolution = context?.isSolution === true;
  const dryRun = context?.dryRun === true;
  // A dry run records nothing, so it has no earlier call to repeat: with that
  // call's key it would be refused, or answered with that call's result.
  const call = { tool, slug, idempotencyKey: dryRun ? undefined : context?.idempotencyKey, dryRun };
  const limit = priceLimit(opts, {
    callerMax: context?.maxPriceCents,
    isFreeTool: isFreeTier && !isSolution,
    listedPriceCents: context?.listedPriceCents ?? cap?.price_cents,
  });
  if (limit.from === "server" && !isReadableLimit(limit.cents)) {
    return jsonError("invalid_request", "The price limit set on this server, STRALE_MAX_PRICE_CENTS, is not a whole number of cents above 0. Nothing was charged.", {
      details: { fix: "Whoever runs the server can correct or remove it. Until then, ask your user before you run a paid tool, and send the price your user agreed to as max_price_cents." },
    });
  }
  const maxPriceCents = limit.cents;
  // The bundle route has no dry run and would run and charge the bundle.
  // POST /v1/do quotes both.
  const answer = isSolution && !dryRun
    ? await postCharged(
        `/v1/solutions/${encodeURIComponent(slug)}/execute`,
        { inputs, max_price_cents: maxPriceCents },
        opts,
        call,
      )
    : await postCharged(
        "/v1/do",
        {
          capability_slug: slug,
          inputs,
          max_price_cents: maxPriceCents,
          ...(dryRun ? { dry_run: true } : {}),
        },
        opts,
        call,
      );
  if ("failure" in answer) return answer.failure;
  const { data, status, key, retryNote } = answer;

  // Without a loaded catalogue a bundle slug reaches /v1/do. Where that does not
  // run it (no API key, or an API from before it did), it names the slug as a
  // solution and charges nothing. Run it at the bundle route instead.
  if (
    !isSolution &&
    !dryRun &&
    status === 400 &&
    (data as any)?.details?.solution_slug === slug
  ) {
    return executeCapability(slug, inputs, opts, capabilities, { ...context, isSolution: true });
  }

  if (status === 202) {
    const txId = (data as any).result?.transaction_id ?? (data as any).transaction_id;
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({
            status: "executing",
            message: key
              ? stillRunning(!isSolution && isFreeTier ? "The call is still running." : undefined, `Call ${tool} again`, slug)
              : `Capability '${slug}' is running asynchronously.`,
            ...(key ? { idempotency_key: key } : {}),
            // A slow paid tool is charged before it runs, so the price is known here.
            ...(!isFreeTier && typeof (data as any).result?.price_cents === "number" ? { price_cents: (data as any).result.price_cents } : {}),
            transaction_id: txId,
            poll_url: `${publicOrigin(opts)}/v1/transactions/${txId}`,
            note: key
              ? "The transaction endpoint shows the result too, with the same API key."
              : "Poll the transaction endpoint until status is 'completed' or 'failed'.",
          }),
        },
      ],
    };
  }

  if (status === 429) emitFunnelEvent(opts, { type: "rate_limited", tool, slug });

  if (status === 429 && !opts.apiKey && (data as any).error_code === "rate_limited") {
    const details = (data as any).details;
    const retryAfter = details?.retry_after_seconds ?? (data as any).retry_after_seconds;
    const message = typeof (data as any).message === "string" ? (data as any).message : "Free-tier rate limit reached.";
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            error_code: "rate_limited",
            message,
            error: message,
            fix: opts.connector
              ? `The free allowance is shared by everyone calling from the same network address. ${CONNECT_ACCOUNT_FIX} ${accountLimitText(opts, "Free tools then count against your account's own monthly allowance, and each call after it costs the tool's price.", "Free tools then have no monthly limit.")}`
              : typeof details?.fix === "string" && mentionsSignupUrl(details.fix)
              ? details.fix
              : `${details?.fix ?? "Retry after the time in the Retry-After response header."} Sign up at https://strale.io/signup for paid access and send an API key.`,
            ...(details ? { details } : {}),
            ...(retryAfter != null ? { retry_after_seconds: retryAfter } : {}),
          }),
        },
      ],
    };
  }

  if (status >= 400) {
    const errorCode = (data as any).error_code ?? "unknown_error";
    const message = (data as any).message ?? "Unknown error";
    const details = (data as any).details;
    const isInsufficientBalance = errorCode === "insufficient_balance";

    // Auth-or-payment rejection funnel signal — only these two error_codes,
    // not every 4xx (a bad slug or malformed input is a usage error, not a
    // rejection the funnel report cares about).
    if (isInsufficientBalance) {
      emitFunnelEvent(opts, { type: "payment_rejected", tool, slug, detail: errorCode });
    } else if (status === 401 || errorCode === "unauthorized" || errorCode === "invalid_api_key") {
      emitFunnelEvent(opts, { type: "auth_rejected", tool, slug, detail: errorCode });
    }

    const overLimit = errorCode === "budget_exceeded" ? overLimitText(slug, limit, details?.actual_price_cents) : null;
    let errorText = `Error (${errorCode}): ${overLimit ?? message}`;
    if (!overLimit && typeof details?.fix === "string" && details.fix.trim()) errorText += `\nFix: ${details.fix}`;
    if (isInsufficientBalance) {
      // A page a person can open, not the API's POST endpoint.
      errorText += `\n\nTop up your wallet at: ${TOPUP_PAGE_URL}`;
    }
    if (errorCode === "capability_unavailable" && details?.next_retry_at) {
      errorText += `\nCapability will be available again at: ${details.next_retry_at}`;
    }
    if (details) {
      // The API's advice speaks of a maximum the caller sent.
      errorText += `\nDetails: ${JSON.stringify(overLimit ? { ...details, fix: undefined } : details)}`;
    }

    return toolError(errorText + (retryNote ?? ""));
  }

  // The quote itself: what would run, its price and whether the wallet covers it.
  if (data.dry_run === true) return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };

  // A repeated key returns the recorded answer, also when that was a failure.
  if (isFailedReplay(data)) return jsonError("execution_failed", FAILED_BEFORE);

  // ── Success ──
  // Support both new nested (result/meta) and legacy flat response shapes
  const r = (data as any).result ?? data;
  const m = (data as any).meta ?? data;
  // A bundle answers with per-step results rather than one output
  // (apps/api/src/routes/solution-execute.ts); its status says whether every
  // step ran ("completed"), some failed ("partial") or none did ("failed").
  const output = isSolution
    ? {
        solution_slug: r.solution_slug ?? slug,
        status: r.status,
        steps: r.steps,
        ...(r.step_count != null ? { step_count: r.step_count } : {}),
        ...(r.errors ? { errors: r.errors } : {}),
        ...(r.details ? { details: r.details } : {}),
        ...(r.gated ? { gated: r.gated } : {}),
      }
    : r.output ?? (data as any).output ?? data;
  const meta: Record<string, unknown> = {};
  if (r.price_cents != null) meta.price_cents = r.price_cents;
  if (r.latency_ms != null) meta.latency_ms = r.latency_ms;
  if (r.wallet_balance_cents != null) meta.wallet_balance_cents = r.wallet_balance_cents;
  if ((data as any).free_calls) meta.free_calls = (data as any).free_calls;
  if (r.provenance) meta.provenance = r.provenance;

  // Quality signals, when the API returns them (lives in meta block now)
  if (m.quality) meta.quality = m.quality;
  if (m.execution_guidance) meta.execution_guidance = m.execution_guidance;

  // Transaction ID
  if (r.transaction_id) meta.transaction_id = r.transaction_id;

  // Next-steps guidance on every successful execution
  const nextSteps = context?.nextSteps ?? [
    `Transaction ID recorded. Call strale_transaction with transaction_id "${r.transaction_id ?? ""}" to retrieve the full audit record.`,
    isSolution
      ? `Call strale_trust_profile with slug "${slug}" and type "solution" to see how this bundle is tested.`
      : `Call strale_trust_profile with slug "${slug}" to see how this source is tested and evidenced.`,
    "Call strale_search to find related capabilities.",
  ];
  if (nextSteps.length > 0 && !opts.connector) meta.next_steps = nextSteps;

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({ output, ...meta }, null, 2),
      },
    ],
  };
}

/**
 * strale_execute_batch: one paid capability over many inputs through
 * POST /v1/do/batch. The API validates, quotes, reserves and charges; this
 * only forwards the request and shapes the answer for an agent.
 */
export async function executeBatch(
  args: {
    slug: string;
    inputs: Record<string, unknown>[];
    max_total_price_cents: number;
    idempotency_key?: string;
    dry_run?: boolean;
  },
  options: StraleClientOptions,
): Promise<ToolResult> {
  const tool = "strale_execute_batch";
  const checked = withCleanKey(options);
  if ("refused" in checked) return checked.refused;
  const { opts } = checked;
  if (!opts.apiKey) {
    emitFunnelEvent(opts, { type: "auth_rejected", tool, slug: args.slug });
    return jsonError("unauthorized", "A batch needs an API key with a funded wallet.", {
      details: {
        fix: "Reconnect with Authorization: Bearer sk_live_YOUR_KEY. If a human can complete a web form, https://strale.io/signup issues a key.",
      },
    });
  }

  const answer = await postCharged(
    "/v1/do/batch",
    {
      capability_slug: args.slug,
      inputs: args.inputs,
      max_total_price_cents: args.max_total_price_cents,
      ...(args.dry_run ? { dry_run: true } : {}),
    },
    opts,
    { tool, slug: args.slug, idempotencyKey: args.idempotency_key, dryRun: args.dry_run === true },
  );
  if ("failure" in answer) return answer.failure;
  const { data, status, retryNote } = answer;

  if (status === 429) emitFunnelEvent(opts, { type: "rate_limited", tool, slug: args.slug });

  if (status >= 400) {
    const errorCode = typeof data.error_code === "string" ? data.error_code : "unknown_error";
    const message = typeof data.message === "string" ? data.message : "Unknown error";
    const details = data.details as Record<string, unknown> | undefined;
    if (errorCode === "insufficient_balance") {
      emitFunnelEvent(opts, { type: "payment_rejected", tool, slug: args.slug, detail: errorCode });
    } else if (status === 401 || errorCode === "unauthorized" || errorCode === "invalid_api_key") {
      emitFunnelEvent(opts, { type: "auth_rejected", tool, slug: args.slug, detail: errorCode });
    }
    let errorText = `Error (${errorCode}): ${message}`;
    if (typeof details?.fix === "string" && details.fix.trim()) errorText += `\nFix: ${details.fix}`;
    if (errorCode === "insufficient_balance") errorText += `\n\nTop up your wallet at: ${TOPUP_PAGE_URL}`;
    if (details) errorText += `\nDetails: ${JSON.stringify(details)}`;
    return toolError(errorText + (retryNote ?? ""));
  }

  // The API's body is already the answer: status, per-item results in input
  // order, charged and released totals, and the wallet balance after.
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

// ─── Fetch capabilities ─────────────────────────────────────────────────────

export async function fetchCapabilities(
  baseUrl: string,
): Promise<Capability[]> {
  const resp = await straleGet<{ capabilities: Capability[] }>(
    "/v1/capabilities",
    { baseUrl, apiKey: "" },
  );
  return resp.capabilities;
}

export async function fetchSolutions(baseUrl: string): Promise<Solution[]> {
  const resp = await straleGet<{ solutions: Record<string, unknown>[] }>(
    "/v1/solutions",
    { baseUrl, apiKey: "" },
  );
  return resp.solutions.map((s) => ({
    slug: s.slug as string,
    name: s.name as string,
    description: s.description as string,
    category: s.category as string,
    price_cents: (s.price_cents ?? s.priceCents) as number,
    geography: s.geography as string,
    step_count: (s.step_count ?? s.stepCount) as number,
    capabilities: (s.capabilities as string[]) ?? [],
    transparency_tag: ((s.transparency_tag ?? s.transparencyTag) as string) ?? null,
    search_tags: (s.search_tags ?? s.searchTags) as string[] | undefined,
  }));
}

/** Keep discovery pricing identical in typeahead and local fallback results. */
function searchPricing(
  type: "capability" | "solution",
  priceCents: number | null,
  isFreeTier?: boolean,
  opts: AccountLimitOptions & OperatorLimit = {},
) {
  // MCP search shows each single tool's catalogue price (DEC-20261219-A for
  // the connector, extended to every MCP entry point by Petter on
  // 2026-12-19): an agent or person choosing a tool that can debit a wallet
  // should see its price first, and the public GET /v1/capabilities already
  // lists it. The discovery API and POST /v1/suggest still omit it
  // (DEC-20260304-A). A free tool shows its price too: an account pays it
  // once its free calls this month are used up (DEC-20261224-A). With that
  // limit switched off nobody pays it, so the price is 0.
  const neverCharged = opts.accountLimitOff && type === "capability" && isFreeTier === true;
  const price_cents = neverCharged ? 0 : priceCents ?? null;
  const price_formatted = price_cents == null ? null : `€${(price_cents / 100).toFixed(2)}`;
  return {
    price_cents,
    price_formatted,
    price: price_formatted, // Compatibility alias for existing MCP consumers.
    // The same price under the name strale_execute takes it by, for a paid tool.
    // Not for a free one: there a maximum agrees to pay once the free calls are
    // used up. Nor above the operator's limit, or when that limit cannot be
    // read: a caller's maximum would override it.
    ...(price_cents !== null && price_cents >= 1 && isFreeTier !== true &&
      (opts.maxPriceCents === undefined || (isReadableLimit(opts.maxPriceCents) && price_cents <= opts.maxPriceCents))
      ? { max_price_cents: price_cents }
      : {}),
    ...(type === "capability" ? { is_free_tier: isFreeTier === true } : {}),
    ...(type === "capability" && isFreeTier === true ? { price_note: accountLimitText(opts, FREE_TOOL_PRICE_NOTE, FREE_TOOL_PRICE_NOTE_LIMIT_OFF) } : {}),
  };
}

// ─── Register all tools on an McpServer ─────────────────────────────────────

/** How many tools registerStraleTools registers for these options. */
export function registeredToolCount(opts: Pick<StraleClientOptions, "connector" | "web3Assurance">): number {
  // ping, getting_started, execute, search, balance, methodology,
  // trust_profile, transaction; plus execute_batch and, when switched on,
  // web3_assurance outside the connector.
  if (opts.connector) return 8;
  return 9 + (opts.web3Assurance === true ? 1 : 0);
}

export function registerStraleTools(
  server: McpServer,
  capabilities: Capability[],
  solutions: Solution[],
  opts: StraleClientOptions,
): void {
  opts = { ...opts, apiKey: (opts.apiKey ?? "").trim() };
  // strale_execute looks categories up in the full list, so an excluded slug
  // is refused by category even though search no longer shows it.
  const allCapabilities = capabilities;
  const allSolutions = solutions;
  const excludedSolutionSlugs = new Set(
    opts.connector ? solutions.filter((s) => isConnectorExcluded(s.slug, s.category)).map((s) => s.slug) : [],
  );
  if (opts.connector) {
    capabilities = capabilities.filter((c) => !isConnectorExcluded(c.slug, c.category));
    solutions = solutions.filter((s) => !isConnectorExcluded(s.slug, s.category));
  }

  // A catalogue that failed to load at start leaves every price unknown, so
  // every paid call without a maximum would be refused until a restart.
  // Calls at the same moment share one try, and after a failed one calls go on
  // without waiting for a while, so a catalogue that hangs does not slow them all.
  let reload: Promise<void> | null = null;
  let retryAt = 0;
  const loadAgain = async (load: NonNullable<StraleClientOptions["reloadCatalogue"]>): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const loaded = await Promise.race([
        load(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`no answer in ${RELOAD_TIMEOUT_MS / 1000} s`)), RELOAD_TIMEOUT_MS);
        }),
      ]);
      allCapabilities.push(...loaded.capabilities);
      allSolutions.push(...loaded.solutions);
    } catch (err) {
      retryAt = Date.now() + RELOAD_PAUSE_MS;
      console.error("[strale-mcp] The catalogue could still not be loaded:", err instanceof Error ? err.message : err);
    } finally {
      clearTimeout(timer);
    }
  };
  const reloadIfEmpty = async (): Promise<void> => {
    if (!opts.reloadCatalogue || allCapabilities.length > 0 || allSolutions.length > 0 || Date.now() < retryAt) return;
    reload ??= loadAgain(opts.reloadCatalogue).finally(() => { reload = null; });
    await reload;
  };

  // The Claude Directory's content check reads ToolAnnotations.title, and the
  // MCP SDK serializes the top-level title and the annotations separately, so
  // the connector repeats each title inside its annotations. The broad /mcp
  // and the npm package keep their annotations as they were.
  const ann = <H extends Record<string, boolean>>(title: string, hints: H) =>
    opts.connector ? { title, ...hints } : hints;

  // Meta-tool: strale_ping (no auth, zero I/O)
  server.registerTool(
    "strale_ping",
    {
      title: "Check connection",
      annotations: ann("Check connection", { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      // Answered from memory, without calling the API: it shows the MCP
      // server is running and how much of the catalogue it loaded at start,
      // not that the API can be reached now.
      description: opts.connector
        ? "Checks that this MCP server is running. Returns server status, version, tool count, the number of tools and bundles loaded at start, and a timestamp. It does not call the Strale API. No account needed."
        : "Checks that the MCP server is running. Returns server status, version, tool count, the number of capabilities and solutions loaded from the Strale API at start, and a timestamp. It does not call the API, so it does not show the API is reachable now; zero capabilities means the catalogue failed to load at start. No API key required.",
      inputSchema: z.object({}),
    },
    async () => {
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              status: "ok",
              server: "strale-mcp",
              version: opts.version ?? "unknown",
              tools_registered: registeredToolCount(opts), // UPDATE if tools are added/removed
              capabilities_available: capabilities.length,
              solutions_available: solutions.length,
              timestamp: new Date().toISOString(),
            }, null, 2),
          },
        ],
      };
    },
  );

  // Meta-tool: strale_getting_started (no auth)
  server.registerTool(
    "strale_getting_started",
    {
      title: "Get started with Strale",
      annotations: ann("Get started with Strale", { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      description:
        opts.connector
          ? "Explains how to start using Strale and what is available without connecting an account. Returns the current free-tier tool list with example inputs and how paid tools are unlocked. No account needed."
          : "Explains how to start using Strale and what is available without credentials. Call this on first connection. Returns the current free-tier capability list with example inputs, the pay-per-call (x402) route that needs no signup, and how to reach the full registry. No API key required.",
      inputSchema: z.object({}),
    },
    async () => {
      // Counts and the free-tier list are read live rather than hardcoded.
      // The previous version of this response claimed "256 capabilities, 81
      // solutions", listed 5 free capabilities when there were 11, and
      // advertised "dual-profile quality scores" — the SQS engine, deleted in
      // May under DEC-20260503-B. All of it was the first thing an agent saw.
      // Per CLAUDE.md's drift-prevention rule, /v1/platform/facts is the
      // canonical source; this reads from it and degrades to the shipped
      // constants if the call fails rather than printing a stale number.
      let capabilityCount: number | null = null;
      let solutionCount: number | null = null;
      let freeSlugs: string[] = FREE_TIER_SLUGS;
      try {
        const data = await straleGet<{
          capability_counts?: { active_visible?: number; free_tier_slugs?: string[] };
          solution_count_active?: number;
        }>("/v1/platform/facts", opts);
        capabilityCount = data?.capability_counts?.active_visible ?? null;
        solutionCount = data?.solution_count_active ?? null;
        if (data?.capability_counts?.free_tier_slugs?.length) {
          freeSlugs = data.capability_counts.free_tier_slugs;
        }
        if (opts.connector) {
          // The live catalog count includes tools the connector leaves out.
          capabilityCount = capabilities.length || null;
          solutionCount = solutions.length || null;
        }
      } catch {
        // Fall through to the shipped constants — a first-contact response
        // that works with slightly stale counts beats one that errors.
      }
      if (opts.connector) freeSlugs = freeSlugs.filter((slug) => !isConnectorExcluded(slug));

      const EXAMPLES: Record<string, Record<string, unknown>> = {
        "email-validate": { email: "hello@strale.io" },
        "dns-lookup": { domain: "example.com" },
        "json-repair": { json: '{"name": "test"' },
        "url-to-markdown": { url: "https://example.com" },
        "iban-validate": { iban: "DE89370400440532013000" },
        "bitcoin-address-validate": { address: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa" },
        "eth-address-validate": { address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045" },
      };

      if (opts.connector) {
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              welcome:
                "Strale is a library of pay-per-call tools: company registry lookups, VAT and IBAN checks, sanctions and PEP screening, web page reading and more" +
                (capabilityCount ? `. ${capabilityCount} tools` : "") +
                (solutionCount ? ` and ${solutionCount} bundles` : "") +
                " are available here.",
              free_capabilities: freeSlugs.map((slug) => ({
                slug,
                ...(EXAMPLES[slug] ? { example_input: EXAMPLES[slug] } : {}),
              })),
              free_tools: "The tools above run without a connected account, within a monthly free allowance (GET /v1/platform/facts, static.free_tier_monthly_limit). " +
                accountLimitText(opts, "With a connected account the allowance is per account, and each call after it costs the tool's price.", "With a connected account they have no monthly limit."),
              paid_tools: `Paid tools are priced per call in EUR and debit your Strale wallet. ${CONNECT_ACCOUNT_FIX}`,
              find_tools: "The catalogue search finds tools by keyword and lists each one's inputs and price per call in EUR. Each run's result shows the price charged, which never exceeds max_price_cents or, when that is left out, the listed price at that moment.",
            }, null, 2),
          }],
        };
      }

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              welcome:
                "Strale is a library of pay-per-call tools for AI agents" +
                (capabilityCount ? `. ${capabilityCount} capabilities` : "") +
                (solutionCount ? ` and ${solutionCount} bundled solutions` : "") +
                " available.",
              free_capabilities: freeSlugs.map((slug) => ({
                slug,
                ...(EXAMPLES[slug] ? { example_input: EXAMPLES[slug] } : {}),
              })),
              try_now:
                "Call strale_execute with any free capability above — no API key, no payment (monthly per-IP allowance; see GET /v1/platform/facts, static.free_tier_monthly_limit). " +
                accountLimitText(opts, "With an API key the allowance is per account, and each call after it costs the tool's price.", "With an API key they have no monthly limit."),
              // The route an agent can actually take on its own.
              pay_per_call_no_signup: {
                how: "POST to /x402/v2/{slug}, settle the 402 challenge it returns in USDC on Base, replay the request. The payment is the authentication — no account, no key.",
                catalog: attributedUrl(publicOrigin(opts), "/x402/catalog", opts.src),
                discovery: attributedUrl(publicOrigin(opts), "/.well-known/x402.json", opts.src),
              },
              api_key_alternative:
                "If a human can complete a web form: https://strale.io/signup issues a key. Trial eligibility is determined at signup.",
              learn_more:
                "Call strale_search to browse capabilities, or strale_methodology for how sources are tested and evidenced.",
            }, null, 2),
          },
        ],
      };
    },
  );

  // Meta-tool: strale_execute (free-tier works without API key)
  server.registerTool(
    "strale_execute",
    {
      title: "Run a Strale tool",
      annotations: ann("Run a Strale tool", { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }),
      description: opts.connector
        ? `Runs one Strale tool by its slug with the given inputs. Returns the tool's output, latency, price charged and data source. Some tools are free within a monthly allowance, ${accountLimitText(opts, "with or without an account; when a connected account has used its allowance, each further call costs the tool's price and needs max_price_cents.", "and without a monthly limit with a connected account.")} Charges go to the connected Strale account's wallet. ${priceFirst(opts)}`
        : `Executes a Strale capability by slug and returns the result. Use this when you need to perform any verification, validation, lookup, or data extraction from the capability registry. Inputs follow the capability's own schema, which strale_search lists; the API is documented at https://strale.io/docs. Call strale_search first to find the right slug and required input fields. Returns a result object with the capability output, latency, price charged, and data provenance. Several capabilities are free without an API key (monthly per-IP allowance; see GET /v1/platform/facts, static.free_tier_monthly_limit) — strale_search reports which. ${accountLimitText(opts, "With an API key they are free within the same allowance per account; each call after that costs the listed price and needs max_price_cents.", "With an API key they have no monthly limit.")} Paid capabilities debit from the wallet — check strale_balance first for high-value calls. ${priceFirst(opts)}`,
      inputSchema: refuseNearMisses(z.object({
        slug: z
          .string()
          .describe(
            opts.connector
              ? "Tool slug, e.g. 'uk-company-data', 'vat-validate', 'iban-validate'"
              : "Capability slug from strale_search results, e.g. 'uk-company-data', 'vat-validate', 'iban-validate'",
          ),
        inputs: z
          .record(z.unknown())
          .describe(
            opts.connector
              ? "Input parameters matching the tool's input fields."
              : "Input parameters matching the capability's required fields. Check strale_search results for the expected input_fields.",
          ),
        max_price_cents: z
          .number()
          .optional()
          .describe(
            maxPriceInputText(opts) +
              (opts.accountLimitOff || opts.maxPriceSetByUser ? "" : " A free tool has no default: once the account's free calls this month are used up, it runs only when you set this to its price or more."),
          ),
        idempotency_key: IDEMPOTENCY_KEY_INPUT,
        dry_run: z.boolean().optional().describe("Set true to get the price without running or charging anything."),
      }), "max_price_cents"),
    },
    async ({ slug, inputs, max_price_cents, idempotency_key, dry_run }, extra) => {
      await reloadIfEmpty();
      if (excludedSolutionSlugs.has(slug)) {
        return jsonError("not_found", `'${slug}' is not available in this connector.`, { details: { fix: CONNECTOR_UNAVAILABLE_FIX } });
      }
      const solution = allSolutions.find((s) => s.slug === slug);
      const isSolution = solution !== undefined;
      // With the catalogue loaded, a slug it does not know is answered here:
      // never with a payment hand-off (an x402 URL that would answer 404) or
      // a sign-up prompt for a tool that does not exist. Without a catalogue
      // the API decides, and answers an unknown slug with not_found. With an
      // API key the API always decides: the catalogue lists only discoverable
      // tools, and the key may run one it omits (or one added since it loaded).
      if (!opts.apiKey && allCapabilities.length > 0 && !isSolution && !allCapabilities.some((c) => c.slug === slug)) {
        const didYouMean = closestSlugs(slug, [...capabilities.map((c) => c.slug), ...solutions.map((s) => s.slug)]);
        return jsonError("not_found", `No tool or bundle with slug '${slug}' exists.`, {
          did_you_mean: didYouMean,
          details: {
            fix: opts.connector
              ? "Use one of the slugs above, or search the catalogue for the right slug."
              : "Use one of the slugs in did_you_mean, or call strale_search to find the right slug.",
          },
        });
      }
      const call = { tool: "strale_execute", slug, inputs, idempotencyKey: idempotency_key, dryRun: dry_run };
      return runOrCollect(opts, call, extra, () => executeCapability(
        slug,
        inputs as Record<string, unknown>,
        opts,
        allCapabilities,
        {
          isSolution,
          idempotencyKey: idempotency_key,
          maxPriceCents: max_price_cents,
          dryRun: dry_run,
          ...(solution ? { listedPriceCents: solution.price_cents } : {}),
        },
      ));
    },
  );

  // Meta-tool: strale_execute_batch (API key and wallet only). The connector
  // does not offer it yet: its tool list is the one the directory reviewed.
  if (!opts.connector) {
    server.registerTool(
      "strale_execute_batch",
      {
        title: "Run one Strale tool over many inputs",
        annotations: ann("Run one Strale tool over many inputs", { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }),
        description: `Runs one paid Strale capability over up to ${BATCH_MAX_ITEMS} inputs in a single request, for example 50 VAT numbers or 30 company registry lookups. Every input is validated before anything runs, and one invalid input refuses the whole batch at no charge. The quote is the capability's price times the number of inputs; it must not exceed max_total_price_cents and the wallet must cover it. Items run five at a time; each completed item is charged its price, a failed item is not, and items not started within the 90-second budget come back as not_run, uncharged, to resend. Results come back in input order. Free and asynchronous capabilities cannot be batched; use strale_execute for those. Requires an API key with a funded wallet. Set dry_run to get the quote without running anything.`,
        inputSchema: refuseNearMisses(z.object({
          slug: z.string().describe("Capability slug from strale_search results, e.g. 'vat-validate' or 'uk-company-data'."),
          inputs: z
            .array(z.record(z.unknown()))
            .min(1)
            .max(BATCH_MAX_ITEMS)
            .describe(`1 to ${BATCH_MAX_ITEMS} input objects, each matching the capability's input fields.`),
          max_total_price_cents: z
            .number()
            .int()
            .positive()
            .describe("Most the whole batch may cost, in EUR cents. Must be at least the capability's price_cents times the number of inputs."),
          idempotency_key: z
            .string()
            .max(255)
            .optional()
            .describe("Optional. Resending the same batch with the same key returns what was recorded, without charging again."),
          dry_run: z.boolean().optional().describe("Validate and quote without reserving or charging anything."),
        }), "max_total_price_cents"),
      },
      async ({ slug, inputs, max_total_price_cents, idempotency_key, dry_run }, extra) => {
        const call = { tool: "strale_execute_batch", slug, inputs, idempotencyKey: idempotency_key, dryRun: dry_run };
        return runOrCollect(opts, call, extra, () =>
          executeBatch({ slug, inputs: inputs as Record<string, unknown>[], max_total_price_cents, idempotency_key, dry_run }, opts));
      },
    );
  }

  // Meta-tool: strale_search (works without API key)
  server.registerTool(
    "strale_search",
    {
      title: "Search tools and bundles",
      annotations: ann("Search tools and bundles", { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      description: opts.connector
        ? `Searches the Strale capability registry by keyword, category, or natural language query. Returns matching tools and bundles with slugs, descriptions, input fields where available, and the price per call as integer EUR cents in price_cents, with price_formatted for display and price as a compatibility alias.${seenPriceField(opts)} price_cents is null when the price is unknown; null does not mean free. For tools, is_free_tier marks ${accountLimitText(opts, "those that are free within a monthly allowance: per IP without an account, per connected account otherwise. After that a connected account pays the listed price per call.", "free tools: within a monthly per-IP allowance without an account, without a monthly limit with a connected one.")} No account needed to search.`
        : `Searches the Strale capability registry by keyword, category, or natural language query. Returns matching capabilities and bundles with slugs, descriptions, input fields where available, and the price per call as integer EUR cents in price_cents, with price_formatted for display and price as a compatibility alias.${seenPriceField(opts)} price_cents is null when the price is unknown; null does not mean free. For capabilities, is_free_tier marks ${accountLimitText(opts, "those that are free within a monthly allowance: per IP without an API key, per account with one. After that a call with an API key costs the listed price.", "the free ones: within a monthly per-IP allowance without an API key, without a monthly limit with one.")} No API key required to search.`,
      inputSchema: z.object({
        query: z
          .string()
          .describe(
            "Search keyword (matched against name, description, slug)",
          ),
        category: z
          .string()
          .optional()
          .describe(
            opts.connector
              ? "Filter by category: company-data, compliance, validation, data-extraction, developer-tools, security, domain-intel, recruiting, sales, legal, text"
              : "Filter by category: company-data, compliance, validation, data-extraction, developer-tools, web3, security, domain-intel, recruiting, sales, legal, text",
          ),
        offset: z
          .number()
          .optional()
          .describe("Number of results to skip (for pagination). Default: 0"),
      }),
    },
    async ({ query, category, offset }) => {
      await reloadIfEmpty();
      const skip = offset ?? 0;
      // The typeahead endpoint trims a query and reads its first 200 characters; both
      // paths do. Half an emoji, left by the cut or sent that way, cannot be put in a URL.
      const searchText = (query ?? "").trim().slice(0, SEARCH_QUERY_CHARS).replace(/\p{Surrogate}/gu, "");

      // ─── Try the /v1/suggest/typeahead endpoint first ────────────────
      // It has smarter ranking, solution deduplication, and geography awareness.
      // Fall back to local keyword matching if the API is unreachable.
      // The typeahead endpoint returns at most TYPEAHEAD_PAGE (10) results and has
      // no offset, so it can only serve the first page. For a later page the list
      // is the typeahead's top 10 followed by the local-catalogue matches not
      // already in it, so pages never repeat or skip an item.
      let head: Array<Record<string, unknown>> = [];
      if (!category) {
        try {
          const url = `${opts.baseUrl}/v1/suggest/typeahead?q=${encodeURIComponent(searchText)}&limit=${TYPEAHEAD_PAGE}`;
          const resp = await fetch(url, {
            headers: { Accept: "application/json" },
            signal: AbortSignal.timeout(5000),
          });

          if (resp.ok) {
            const data = (await resp.json()) as {
              results: Array<{
                type: "solution" | "capability";
                slug: string;
                name: string;
                description: string;
                category: string;
                price_cents: number | null;
                geography: string | null;
                is_free_tier?: boolean;
                step_count?: number;
                also_available_for?: string[];
              }>;
              total: number;
            };

            // Map typeahead results to the strale_search response format
            const visible = opts.connector
              ? data.results.filter((r) => !isConnectorExcluded(r.slug, r.category))
              : data.results;
            const results = visible.map((r) => {
              const cap = r.type === "capability" ? capabilities.find((c) => c.slug === r.slug) : undefined;
              const base: Record<string, unknown> = {
                type: r.type,
                slug: r.slug,
                name: r.name,
                description: r.description,
                category: r.category,
                geography: r.geography ?? "global",
                ...searchPricing(
                  r.type,
                  // Typeahead omits single-tool prices; search reads the catalogue's.
                  r.type === "capability" ? (cap?.price_cents ?? null) : r.price_cents,
                  r.is_free_tier ?? cap?.is_free_tier,
                  opts,
                ),
              };
              if (r.type === "solution") {
                if (r.step_count) base.step_count = r.step_count;
                if (r.also_available_for) base.also_available_for = r.also_available_for;
              }
              if (r.type === "capability") {
                // Enrich with input_fields from local capability data
                if (cap?.input_schema?.properties && Object.keys(cap.input_schema.properties).length > 0) {
                  const required = new Set(cap.input_schema.required ?? []);
                  const reqFields = Object.entries(cap.input_schema.properties)
                    .filter(([key]) => required.has(key))
                    .map(([key, prop]) => `${key} (${prop.type ?? "any"})`);
                  const optFields = Object.entries(cap.input_schema.properties)
                    .filter(([key]) => !required.has(key))
                    .map(([key, prop]) => `${key} (${prop.type ?? "any"})`);
                  const parts: string[] = [];
                  if (reqFields.length > 0) parts.push(`Required: ${reqFields.join(", ")}`);
                  if (optFields.length > 0) parts.push(`Optional: ${optFields.join(", ")}`);
                  base.input_fields = parts.join(". ") || "No parameters";
                } else {
                  base.input_fields = "Accepts: task (string) — describe what you need in natural language";
                }
              }
              return base;
            });

            if (skip >= TYPEAHEAD_PAGE) {
              head = results; // fall through to the local list for the rest
            } else {
            const page = results.slice(skip);

            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    {
                      query,
                      category: null,
                      total_matches: opts.connector ? visible.length : data.total,
                      offset: skip,
                      showing: page.length,
                      has_more: (opts.connector ? visible.length : data.total) > skip + page.length,
                      results: page,
                      ...(opts.connector ? {} : { tip: "Use strale_execute to run any capability. Use strale_trust_profile for current test and availability signals." }),
                    },
                    null,
                    2,
                  ),
                },
              ],
            };
            }
          }
        } catch (err) {
          console.error("[strale_search] Typeahead API unavailable, falling back to local search:", err instanceof Error ? err.message : err);
        }
      }

      // ─── Fallback: local keyword matching ──────────────────────────
      // Used when: category filter is set (typeahead doesn't support it),
      // or when the typeahead endpoint is unreachable.
      const q = searchText.toLowerCase();
      const catFilter = category ? category.toLowerCase() : null;

      function localMatchScore(text: string): number {
        const tokens = q.split(/\s+/).filter((t) => t.length >= 2);
        if (tokens.length === 0) return text.toLowerCase().includes(q) ? 1 : 0;
        let score = 0;
        const lower = text.toLowerCase();
        for (const token of tokens) {
          if (lower.includes(token)) score++;
        }
        return score;
      }

      // Match solutions
      // search_tags are hand-authored vocabulary bridges (the words agents
      // actually type, which don't always appear in the name/description);
      // fold them into the matched text so this fallback path — used when
      // the typeahead API is unreachable or a category filter is set — sees
      // the same signal the primary /v1/suggest/typeahead path now does.
      const matchedSolutions = solutions
        .filter((s) => {
          if (catFilter && !s.category.toLowerCase().includes(catFilter)) return false;
          return localMatchScore(`${s.name} ${s.description} ${s.slug} ${s.category} ${(s.search_tags ?? []).join(" ")}`) > 0;
        })
        .map((s) => ({
          type: "solution" as const,
          slug: s.slug,
          name: s.name,
          description: s.description,
          category: s.category,
          ...searchPricing("solution", s.price_cents, undefined, opts),
          geography: s.geography,
          step_count: s.step_count,
          capabilities: s.capabilities,
        }));

      // Match capabilities
      const matchedCaps = capabilities
        .filter((c) => {
          if (catFilter && !c.category.toLowerCase().includes(catFilter)) return false;
          return localMatchScore(`${c.name} ${c.description} ${c.slug} ${c.category} ${(c.search_tags ?? []).join(" ")}`) > 0;
        })
        .map((c) => {
          let inputFields = "Accepts: task (string) — describe what you need in natural language";
          const schema = c.input_schema;
          if (schema?.properties && Object.keys(schema.properties).length > 0) {
            const required = new Set(schema.required ?? []);
            const reqFields = Object.entries(schema.properties)
              .filter(([key]) => required.has(key))
              .map(([key, prop]) => `${key} (${prop.type ?? "any"})`);
            const optFields = Object.entries(schema.properties)
              .filter(([key]) => !required.has(key))
              .map(([key, prop]) => `${key} (${prop.type ?? "any"})`);
            const parts: string[] = [];
            if (reqFields.length > 0) parts.push(`Required: ${reqFields.join(", ")}`);
            if (optFields.length > 0) parts.push(`Optional: ${optFields.join(", ")}`);
            inputFields = parts.join(". ") || "No parameters";
          }
          return {
            type: "capability" as const,
            slug: c.slug,
            name: c.name,
            description: c.description,
            category: c.category,
            geography: c.geography ?? "global",
            ...searchPricing("capability", c.price_cents, c.is_free_tier, opts),
            input_fields: inputFields,
          };
        });

      const headSlugs = new Set(head.map((r) => r.slug));
      const combined = [
        ...head,
        ...[...matchedSolutions, ...matchedCaps].filter((r) => !headSlugs.has(r.slug)),
      ];
      const page = combined.slice(skip, skip + 20);

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                query,
                category: category ?? null,
                total_matches: combined.length,
                offset: skip,
                showing: page.length,
                has_more: skip + page.length < combined.length,
                results: page,
                ...(opts.connector ? {} : { tip: "Use strale_execute to run any capability. Use strale_trust_profile for current test and availability signals." }),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // Meta-tool: strale_balance (requires API key)
  server.registerTool(
    "strale_balance",
    {
      title: "Read wallet balance",
      annotations: ann("Read wallet balance", { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      description: opts.connector
        ? `Returns the wallet balance of the connected Strale account, in EUR cents (integer) and as a formatted EUR string${opts.accountLimitOff ? "" : ", and the account's monthly free calls"}. Requires a connected account.`
        : `Returns the current Strale wallet balance. Call this before executing paid capabilities to verify sufficient funds, or after a series of calls to reconcile spend. Returns balance in EUR cents (integer) and formatted EUR string${opts.accountLimitOff ? "" : ", and the account's monthly free calls"}. Requires an API key — returns an auth instruction if none is configured.`,
      inputSchema: z.object({}),
    },
    async () => {
      if (!opts.apiKey) {
        emitFunnelEvent(opts, { type: "auth_rejected", tool: "strale_balance" });
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: opts.connector
                ? `Reading the balance needs a connected Strale account. ${CONNECT_ACCOUNT_FIX}`
                : "API key required. For stdio: set STRALE_API_KEY env var. For HTTP: pass Authorization: Bearer sk_live_... header.",
            },
          ],
        };
      }

      try {
        const balance = await straleGet<{
          balance_cents: number;
          currency: string;
          free_calls?: Record<string, unknown>;
        }>("/v1/wallet/balance", opts);

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  balance_cents: balance.balance_cents,
                  balance_eur: `€${(balance.balance_cents / 100).toFixed(2)}`,
                  currency: balance.currency,
                  ...(balance.free_calls ? { free_calls: balance.free_calls } : {}),
                },
                null,
                2,
              ),
            },
          ],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Error fetching balance: ${err instanceof Error ? err.message : err}`,
            },
          ],
        };
      }
    },
  );

  // Meta-tool: strale_methodology (no API key required)
  server.registerTool(
    "strale_methodology",
    {
      title: "Read testing and source notes",
      annotations: ann("Read testing and source notes", { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      description:
        "Explains testing modes, source context and transaction retrieval. No API key required.",
      inputSchema: z.object({}),
    },
    async () => {
      const methodologyText = `STRALE TESTING AND SOURCE NOTES

Strale offers pay-per-call tools and multi-step bundles over MCP and REST.
Browse each tool's inputs, output fields, price, limitations and source before use.

Testing differs by tool: scheduled zero-cost probes, fixture tests and suites attached to production calls measure different things. A test result is not a guarantee about the next call.

Use strale_trust_profile for the current batch projection: badge, tested flag, recent pass rate and last-tested time where available. These signals do not certify a company or a payment.

API-key calls expose transaction records through strale_transaction. Audit access and source fields vary by rail and execution mode; check the response. Eligible tools can also be paid through x402 without a Strale account.

Live catalogue facts: https://api.strale.io/v1/platform/facts
Public methodology: https://strale.io/security`;

      // The connector describes the signals without naming other tools or
      // directing calls (Claude Directory content rules).
      const text = opts.connector
        ? methodologyText
            .replace(" Eligible tools can also be paid through x402 without a Strale account.", "")
            .replace(
              "Use strale_trust_profile for the current batch projection:",
              "Each tool's trust profile gives the current batch projection:",
            )
            .replace(
              "API-key calls expose transaction records through strale_transaction.",
              "Calls made with a connected account keep a transaction record that can be read back by its transaction ID.",
            )
        : methodologyText;
      return { content: [{ type: "text" as const, text }] };
    },
  );

  // Meta-tool: strale_trust_profile (no API key required)
  server.registerTool(
    "strale_trust_profile",
    {
      title: "Read current test and availability signals",
      annotations: ann("Read current test and availability signals", { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      description: opts.connector
        ? "Reads current public test results for a tool or bundle: badge, tested flag, recent pass rate and last-tested time where available. No account needed."
        : "Reads current public test results for a tool or bundle: badge, tested flag, recent pass rate and last-tested time where available. Use the catalogue for inputs, limitations and sources. No API key required.",
      inputSchema: z.object({
        slug: z
          .string()
          .describe(
            "Capability or solution slug, e.g. 'uk-company-data' or 'invoice-verify-uk'",
          ),
        type: z
          .enum(["capability", "solution"])
          .default("capability")
          .describe("Whether this is a capability or a bundled solution"),
      }),
    },
    async ({ slug, type }) => {
      // Single-slug read of the batch projection -- one public surface rather
      // than a second per-slug route to keep in step with it.
      const endpoint =
        type === "solution"
          ? `/v1/public/ops/trust/solutions/batch?slugs=${encodeURIComponent(slug)}`
          : `/v1/public/ops/trust/capabilities/batch?slugs=${encodeURIComponent(slug)}`;

      try {
        const resp = await fetch(`${opts.baseUrl}${endpoint}`, {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(15000),
        });

        if (resp.status === 404) {
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text: opts.connector
                  ? `No trust profile found for ${type} '${slug}'.`
                  : `No trust profile found for ${type} '${slug}'. Use strale_search to find valid slugs.`,
              },
            ],
          };
        }

        if (!resp.ok) {
          const text = await resp.text().catch(() => "");
          return {
          isError: true,
            content: [
              {
                type: "text" as const,
                text: `Failed to fetch trust profile: HTTP ${resp.status} — ${withoutApiKey(text, opts.apiKey).slice(0, 200)}`,
              },
            ],
          };
        }

        // The batch projection is keyed by slug; unwrap so this tool keeps
        // returning a single profile rather than a one-entry map.
        const data = (await resp.json()) as Record<string, unknown>;
        const entry = data?.[slug];
        if (!entry) {
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text: opts.connector
                  ? `No trust profile found for ${type} '${slug}'.`
                  : `No trust profile found for ${type} '${slug}'. Use strale_search to find valid slugs.`,
              },
            ],
          };
        }
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(entry, null, 2),
            },
          ],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Failed to fetch trust profile: ${err instanceof Error ? err.message : err}`,
            },
          ],
        };
      }
    },
  );

  // Meta-tool: strale_transaction (requires API key)
  server.registerTool(
    "strale_transaction",
    {
      title: "Read a transaction record",
      annotations: ann("Read a transaction record", { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
      description: opts.connector
        ? "Retrieves a past execution record by transaction ID, including status, latency and price. Authenticated callers can read their own retained inputs, outputs, provenance and error details. Without authentication, free-tier lookups return only redacted metadata: inputs, outputs, errors, provenance and the audit body are omitted. Paid transaction lookup requires authentication."
        : "Retrieves a past execution record by transaction ID, including status, latency and price. Authenticated callers can read their own retained inputs, outputs, provenance and error details. Without authentication, free-tier lookups return only redacted metadata: inputs, outputs, errors, provenance and the audit body are omitted. Paid transaction lookup requires authentication. Use this to inspect a previous strale_execute call or debug a failure.",
      inputSchema: z.object({
        transaction_id: z
          .string()
          .describe(
            opts.connector
              ? "Transaction ID of a past execution"
              : "Transaction ID returned from a strale_execute call",
          ),
      }),
    },
    async ({ transaction_id }) => {
      // Build headers — include API key if available, but don't require it
      // Anonymous free-tier lookups return redacted metadata only.
      const headers: Record<string, string> = { Accept: "application/json" };

      try {
        const apiKey = cleanApiKey(opts.apiKey);
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
        const resp = await fetch(
          `${opts.baseUrl}/v1/transactions/${encodeURIComponent(transaction_id)}`,
          {
            headers,
            signal: AbortSignal.timeout(15000),
          },
        );

        if (resp.status === 404) {
          return {
          isError: true,
            content: [
              {
                type: "text" as const,
                text: opts.apiKey
                  ? "Transaction not found."
                  : "Transaction not found. If this was a paid transaction, provide an API key to look it up.",
              },
            ],
          };
        }

        if (resp.status === 401) {
          emitFunnelEvent(opts, { type: "auth_rejected", tool: "strale_transaction" });
          return {
          isError: true,
            content: [
              {
                type: "text" as const,
                text: "API key required to look up paid transactions. Get a free key at https://strale.io/signup",
              },
            ],
          };
        }

        if (!resp.ok) {
          const text = await resp.text().catch(() => "");
          return {
          isError: true,
            content: [
              {
                type: "text" as const,
                text: `Error fetching transaction: HTTP ${resp.status} — ${withoutApiKey(text, opts.apiKey).slice(0, 200)}`,
              },
            ],
          };
        }

        const data = await resp.json();
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(data, null, 2),
            },
          ],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Failed to fetch transaction: ${err instanceof Error ? err.message : err}`,
            },
          ],
        };
      }
    },
  );

  // Web3 Assurance — on-chain counterparty assurance (sister product to Payee Assurance).
  // Not in the Claude connector: the directory does not generally allow
  // cryptocurrency software. Elsewhere only when the endpoint is switched on.
  if (opts.connector || opts.web3Assurance !== true) return;
  server.registerTool(
    "strale_web3_assurance",
    {
      title: "Check on-chain counterparty",
      annotations: ann("Check on-chain counterparty", { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }),
      description:
        "Returns a decision-ready answer about an on-chain counterparty (wallet, smart contract, token, DeFi protocol, or bridge) in a single call. Surfaces verdict (proceed/review/block/insufficient_evidence), reason_codes (machine-parsable UPPERCASE_SNAKE_CASE), critical_flags, suggested_action, evidence map (sanctions, mixer-graded, scam-cluster, wallet-history, token-safety, contract-verification, protocol-risk, EAS attestations, ERC-8004 reputation, more), and a sidecar audit_url. Two modes: 'outbound' (agent vetting recipient pre-payment, full evaluator set, 8s budget) or 'reverse-call' (service publisher gating an inbound x402 buyer in real-time, critical evaluators only, limited evaluator set). Use before any agent transacts on-chain — sending value, swapping, staking, minting, bridging, or interacting with a contract.",
      inputSchema: z.object({
        target: z
          .string()
          .describe(
            "On-chain target. EVM wallet/contract/token (0x...), Solana address, or DeFi protocol slug (e.g. 'aave', 'uniswap-v3').",
          ),
        target_type: z
          .enum(["wallet", "contract", "token", "protocol", "bridge", "domain"])
          .optional()
          .describe(
            "Target kind. Inferred when omitted: 0x... → wallet (default), .eth/.sol → wallet, slug → protocol.",
          ),
        chain: z
          .string()
          .optional()
          .describe(
            "Chain. EVM: 'ethereum' (default), 'base', 'polygon', 'arbitrum', 'optimism', 'bsc'. Or 'solana'.",
          ),
        action: z
          .enum(["send_payment", "swap", "stake", "mint", "interact", "bridge"])
          .optional()
          .describe(
            "Optional intended action. When provided, enables pre-trade simulation (outbound mode) and tunes verdict severity.",
          ),
        amount_usd: z
          .number()
          .optional()
          .describe("Optional amount in USD. Sharpens verdict for high-value flows."),
        mode: z
          .enum(["outbound", "reverse-call"])
          .optional()
          .describe(
            "Default 'outbound' (agent → recipient, 8s budget, all evidence). Use 'reverse-call' when you are an x402 service publisher gating an inbound buyer (critical evidence only, limited evaluator set).",
          ),
        agent_id: z
          .string()
          .optional()
          .describe("Optional ERC-8004 agent identifier for the calling agent."),
        caller_jurisdiction: z
          .string()
          .optional()
          .describe("Optional ISO country code for jurisdiction-aware verdict (US, EU, UK, etc.)."),
      }),
    },
    async (input) => {
      try {
        const { data, status } = await stralePost<Record<string, unknown>>(
          "/v1/web3-assurance",
          input as Record<string, unknown>,
          { baseUrl: opts.baseUrl, apiKey: opts.apiKey },
        );
        // This endpoint does not charge, so an answer that was cut off is only an error.
        if (status < 400 && Object.keys(data ?? {}).length === 0) {
          return toolError(`Failed to call Web3 Assurance: ${notCharged(strangeAnswer(status))}`);
        }
        if (status >= 400) {
          return {
          isError: true,
            content: [
              {
                type: "text" as const,
                text: `Web3 Assurance ${status}: ${JSON.stringify(data).slice(0, 500)}`,
              },
            ],
          };
        }
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(data, null, 2),
            },
          ],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: `Failed to call Web3 Assurance: ${err instanceof Error ? err.message : err}`,
            },
          ],
        };
      }
    },
  );
}
