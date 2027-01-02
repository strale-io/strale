import { ResultCache, type CacheHit } from "./result-cache.js";
import { readJsonWithLimit } from "../../lib/resource-limits.js";
import { STRALE_REGISTRY_USER_AGENT } from "../../lib/user-agent.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../../lib/upstream-result.js";

/**
 * The one way this process asks Wikimedia's public APIs anything.
 *
 * Their rules for callers without an account, read on 2027-01-01
 * (lib/vendor-terms.data.json): say who you are in the User-Agent, wait for
 * each request to finish before the next, at most 200 a minute for a named
 * client, stop for as long as a 429 or 503 says, and keep what can be kept for
 * a while. This holds for one running server; production runs one
 * (apps/api/railway-config.md). So all requests stand in one line, whichever tool they are for (the
 * limit counts our address, not the tool), and an answer is kept for an hour.
 */

/** From one request's start to the next: at most 170 a minute. */
export const GAP_MS = 350;
const REQUEST_TIMEOUT_MS = 4_000;
/** A paid call has 15 seconds in all: what has not been sent by now is not sent. */
const CALL_BUDGET_MS = 10_000;
const RATE_LIMIT_PAUSE_MS = 60_000;
/** Their rule is at least five seconds, so a shorter Retry-After waits that long as well. */
const MIN_PAUSE_MS = 5_000;
const MAX_PAUSE_MS = 60 * 60_000;

/** Replies by address, a 404 included; never a failure. A large one is some 100 KB. */
const kept = new ResultCache<unknown>({ ttlMs: 60 * 60_000, maxEntries: 100, now: () => Date.now() });

let line: Promise<unknown> = Promise.resolve();
let lastStart = 0;
let pausedUntil = 0;

/** Tests only. */
export function resetWikimediaForTests(): void {
  line = Promise.resolve();
  lastStart = pausedUntil = 0;
  kept.clear();
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function pause(response: Response, otherwiseMs: number): void {
  const retryAfter = response.headers.get("retry-after");
  const seconds = Number(retryAfter);
  const ms = retryAfter && Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter ?? "") - Date.now();
  pausedUntil = Date.now() + (ms > 0 ? Math.min(Math.max(ms, MIN_PAUSE_MS), MAX_PAUSE_MS) : otherwiseMs);
}

interface ApiError {
  error?: { code?: unknown };
}

/** One call's questions to Wikimedia, which share a time budget. */
export class WikimediaCall {
  private readonly lastSend = Date.now() + CALL_BUDGET_MS;
  /** When the oldest reply this call uses was read, in ms. */
  readAt = Date.now();
  /** When the last reply asked for was read, in ms. */
  lastReadAt = 0;

  constructor(private readonly label: string) {}

  /** Not our customer's fault and not Wikimedia's: our own line or our own pause. */
  private notSent(why: string, seconds: number): UpstreamUnavailableError {
    return new UpstreamUnavailableError(this.label, `${why} Try again in ${seconds} seconds.`, { code: "not_sent", retryable: false, ownBudget: true });
  }

  /**
   * The reply as JSON, or null for a 404. A reply that only holds an error is a
   * failure, whatever its status. A kept reply read before `notBefore` is read again.
   */
  async ask<T>(url: string, notBefore = 0): Promise<T | null> {
    const fromKept = (): Pick<CacheHit<unknown>, "value" | "cachedAt"> | null => {
      const hit = kept.get(url);
      return hit && hit.cachedAt >= notBefore ? hit : null;
    };
    let reply = fromKept();
    if (!reply) {
      // Looked up again when its turn comes: a call ahead in the line may have asked the same.
      const turn = line.then(async () => {
        const hit = fromKept();
        if (hit) return hit;
        const value = await this.send<T>(url);
        kept.set(url, value);
        return { value, cachedAt: Date.now() };
      });
      // The caller gets this request's failure; the next in line goes on either way.
      line = Promise.allSettled([turn]);
      reply = await turn;
    }
    this.lastReadAt = reply.cachedAt;
    this.readAt = Math.min(this.readAt, reply.cachedAt);
    return reply.value as T | null;
  }

  private async send<T>(url: string): Promise<T | null> {
    const gap = lastStart + GAP_MS - Date.now();
    if (gap > 0) await sleep(gap);
    if (pausedUntil > Date.now()) throw this.notSent("Wikimedia asked for a pause.", Math.ceil((pausedUntil - Date.now()) / 1000));
    if (Date.now() > this.lastSend) throw this.notSent("Too many requests were waiting in line.", 15);
    lastStart = Date.now();
    try {
      // unguarded-fetch-ok: fixed Wikimedia hosts; a language edition comes from a fixed list
      const response = await fetch(url, {
        headers: { "User-Agent": STRALE_REGISTRY_USER_AGENT, Accept: "application/json" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.status === 404) {
        await response.body?.cancel();
        return null;
      }
      if (response.status === 429 || response.status === 503) {
        pause(response, response.status === 429 ? RATE_LIMIT_PAUSE_MS : MIN_PAUSE_MS);
        await response.body?.cancel();
        // Not retried within the call: we have just been asked to wait.
        const code = `HTTP ${response.status}`;
        throw new UpstreamUnavailableError(this.label, `${code}; retry shortly.`, { code, retryable: false });
      }
      if (!response.ok) throw httpUnavailable(this.label, response.status);
      const reply = await readJsonWithLimit<T & ApiError>(response);
      if (reply?.error) {
        const code = String(reply.error.code).slice(0, 60);
        const wait = code === "ratelimited" ? RATE_LIMIT_PAUSE_MS : code.includes("too-busy") ? MIN_PAUSE_MS : 0;
        if (wait) pause(response, wait);
        throw new UpstreamUnavailableError(this.label, `it answered with an error (${code}); retry shortly.`, { code: "api_error", retryable: !wait });
      }
      return reply;
    } catch (err) {
      throw fetchUnavailable(this.label, err);
    }
  }
}
