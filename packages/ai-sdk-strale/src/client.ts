import { cleanApiKey, withoutApiKey } from "./charge-safety.js";
import { PACKAGE_NAME, PACKAGE_VERSION } from "./version.js";

// Attribution: every request this package makes carries X-Strale-Client
// "<package>/<version>" (D0, PR #771).
export const CLIENT_ID = `${PACKAGE_NAME}/${PACKAGE_VERSION}`;

export const DEFAULT_BASE_URL = "https://api.strale.io";
export const DEFAULT_MAX_PRICE_CENTS = 200;
/** Server-side ceiling for max_price_cents on /v1/do. */
export const MAX_PRICE_CAP_CENTS = 2000;
const DEFAULT_TIMEOUT_MS = 60_000;
/** This client's own code for a body that is not JSON; the API never sends it. */
export const NOT_JSON = "non_json_response";

export interface StraleToolsOptions {
  /** Strale API key (sk_live_...). Defaults to process.env.STRALE_API_KEY. */
  apiKey?: string;
  /**
   * A fetch that settles x402 payment challenges, for example
   * `wrapFetchWithPayment(fetch, account)` from `x402-fetch`. Used for paid
   * calls when no API key is set: the payment is the authentication, and the
   * wrapper's own spending limit applies.
   */
  x402Fetch?: FetchLike;
  /** Plain fetch used for every other request. Defaults to globalThis.fetch. */
  fetch?: FetchLike;
  /** API origin. Defaults to https://api.strale.io. */
  baseUrl?: string;
  /** Highest price in EUR cents an API-key call may be charged: an integer from 1 to 2000. Default 200 (€2.00). */
  maxPriceCents?: number;
  /** Per-request timeout in milliseconds. Default 60000. */
  timeoutMs?: number;
}

/**
 * The fetch shape Strale calls: always a URL string. Narrower than
 * `typeof fetch`, so wrappers typed `(input: RequestInfo, ...)`, such as
 * x402-fetch's `wrapFetchWithPayment`, type-check without a cast.
 */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ResolvedOptions {
  apiKey?: string;
  x402Fetch?: FetchLike;
  fetch: FetchLike;
  baseUrl: string;
  maxPriceCents: number;
  timeoutMs: number;
}

export function resolveOptions(opts: StraleToolsOptions = {}): ResolvedOptions {
  const maxPriceCents = opts.maxPriceCents ?? DEFAULT_MAX_PRICE_CENTS;
  // The solution route reads a cap of 0 or less as "no cap", so a caller who
  // meant "free only" would be charged in full. Refuse it here.
  if (!Number.isInteger(maxPriceCents) || maxPriceCents < 1 || maxPriceCents > MAX_PRICE_CAP_CENTS) {
    throw new RangeError(`maxPriceCents must be an integer from 1 to ${MAX_PRICE_CAP_CENTS}; got ${maxPriceCents}`);
  }
  const envKey = typeof process !== "undefined" ? process.env?.STRALE_API_KEY : undefined;
  return {
    apiKey: cleanApiKey(opts.apiKey ?? envKey) || undefined,
    x402Fetch: opts.x402Fetch,
    fetch: opts.fetch ?? globalThis.fetch,
    baseUrl: (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, ""),
    maxPriceCents,
    timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };
}

export interface HttpResult {
  status: number;
  body: Record<string, unknown>;
}

export async function request(
  opts: ResolvedOptions,
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown; auth?: boolean; via?: FetchLike; signal?: AbortSignal; idempotencyKey?: string } = {},
): Promise<HttpResult> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-Strale-Client": CLIENT_ID,
  };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (init.auth && opts.apiKey) headers.Authorization = `Bearer ${opts.apiKey}`;
  if (init.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey;
  const timeout = AbortSignal.timeout(opts.timeoutMs);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  const resp = await (init.via ?? opts.fetch)(`${opts.baseUrl}${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal,
    // A redirect that is followed can fail after the call ran (see neverSent).
    ...(init.idempotencyKey ? { redirect: "manual" as const } : {}),
  });
  const text = await resp.text();
  let body: Record<string, unknown>;
  try {
    // An error can repeat what was sent, so the key is taken out of each of its texts.
    const clean = (_name: string, value: unknown) => typeof value === "string" ? withoutApiKey(value, opts.apiKey ?? "") : value;
    const parsed: unknown = text ? JSON.parse(text, resp.status >= 400 ? clean : undefined) : {};
    body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : { value: parsed };
  } catch {
    body = { error_code: NOT_JSON, message: withoutApiKey(text, opts.apiKey ?? "").slice(0, 300) };
  }
  return { status: resp.status, body };
}
