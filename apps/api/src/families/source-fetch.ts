/**
 * The one way a family engine reaches its source. Every tool of a source
 * shares its address, rate limit and breaker, so many tools cannot add up to
 * more load than the source was promised.
 */
import { takeUpstreamSlot } from "../lib/db-rate-limit.js";
import { logError } from "../lib/log.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { discardBody, safeFetch } from "../lib/safe-fetch.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";
import type { FamilySource } from "./settings.js";
import type { SourceFetch } from "./types.js";

export interface SourceFetchDeps {
  request: (url: string, init: { timeoutMs: number; maxRedirects: number; headers: Record<string, string> }) => Promise<Response>;
  takeSlot: typeof takeUpstreamSlot;
  now: () => number;
}

/** The full address of one question. Throws when it would leave the source's own address. */
export function sourceUrl(source: FamilySource, table: string, filters: ReadonlyArray<readonly [string, string]>): string {
  const url = new URL(encodeURIComponent(table), source.base_url);
  for (const [key, value] of filters) url.searchParams.append(key, value);
  if (!source.hosts.includes(url.hostname) || !url.href.startsWith(source.base_url)) {
    throw new Error(`${source.id}: refused to leave the source's own address`);
  }
  return url.href;
}

export function createSourceFetch(source: FamilySource, deps: Partial<SourceFetchDeps> = {}): SourceFetch {
  const { request = safeFetch, takeSlot = takeUpstreamSlot, now = Date.now } = deps;
  let failures = 0;
  let pausedUntil = 0;

  const down = (detail: string, code: string, cause?: unknown) => {
    failures += 1;
    if (failures >= source.breaker.failures) pausedUntil = now() + source.breaker.pause_seconds * 1000;
    return new UpstreamUnavailableError(source.name, detail, { code, cause });
  };

  return async (table, filters) => {
    const url = sourceUrl(source, table, filters);
    if (now() < pausedUntil) {
      throw new UpstreamUnavailableError(source.name, "it failed several times in a row, so we are giving it a short pause; retry in a minute.", { code: "source_paused" });
    }
    let slot: Awaited<ReturnType<typeof takeUpstreamSlot>>;
    try {
      slot = await takeSlot(`family:${source.id}`, source.rate_limit.window_seconds, source.rate_limit.max);
    } catch (err) {
      logError("upstream-rate-budget-unreadable", err, { provider: source.id });
      throw new UpstreamUnavailableError(source.name, "Strale could not check its own request limit for this source, so the call was not sent; retry shortly.", { code: "rate_budget_unreadable", cause: err, ownBudget: true });
    }
    if (!slot.allowed) {
      throw new UpstreamUnavailableError(source.name, `Strale's own request limit for this source is used for now; retry in ${slot.retryAfterSeconds} seconds.`, { code: "rate_budget_spent", ownBudget: true });
    }

    let response: Response;
    try {
      response = await request(url, { timeoutMs: source.timeout_ms, maxRedirects: 0, headers: { Accept: "application/json", "User-Agent": STRALE_REGISTRY_USER_AGENT } });
    } catch (err) {
      throw down("it did not answer; retry shortly.", "no_answer", err);
    }
    if (response.status >= 500 || [401, 403, 408, 429].includes(response.status)) {
      await discardBody(response, "source refused or failed");
      throw down(`it answered HTTP ${response.status}; retry shortly.`, `HTTP ${response.status}`);
    }
    try {
      const body = await readJsonWithLimit(response, source.max_bytes, "source", "a source whose answer is");
      failures = 0;
      return { status: response.status, body, url };
    } catch (err) {
      throw down("its answer could not be read; retry shortly.", "unreadable_answer", err);
    }
  };
}
