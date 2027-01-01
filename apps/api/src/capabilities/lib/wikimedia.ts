import { readJsonWithLimit } from "../../lib/resource-limits.js";
import { STRALE_REGISTRY_USER_AGENT } from "../../lib/user-agent.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../../lib/upstream-result.js";

/**
 * The one way this process asks Wikimedia's public APIs anything.
 *
 * Their rules for callers without an account, read on 2027-01-01
 * (lib/vendor-terms.data.json): say who you are in the User-Agent, wait for
 * each request to finish before the next, at most 200 a minute for a named
 * client, and stop for as long as a 429 says. So all requests stand in one
 * line, whichever tool they are for: the limit counts our address, not the
 * tool.
 */

/** From one request's start to the next: at most 170 a minute. */
export const GAP_MS = 350;
const REQUEST_TIMEOUT_MS = 4_000;
/** A paid call has 15 seconds in all: what has not been sent by now is not sent. */
const CALL_BUDGET_MS = 10_000;
const DEFAULT_PAUSE_MS = 60_000;
const MAX_PAUSE_MS = 60 * 60_000;

let line: Promise<unknown> = Promise.resolve();
let lastStart = 0;
let pausedUntil = 0;

/** Tests only. */
export function resetWikimediaForTests(): void {
  line = Promise.resolve();
  lastStart = pausedUntil = 0;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function pause(retryAfter: string | null): void {
  const seconds = Number(retryAfter);
  const ms = retryAfter && Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter ?? "") - Date.now();
  pausedUntil = Date.now() + (ms > 0 ? Math.min(ms, MAX_PAUSE_MS) : DEFAULT_PAUSE_MS);
}

interface ApiError {
  error?: { code?: unknown };
}

/** One call's questions to Wikimedia, which share a time budget. */
export class WikimediaCall {
  private readonly lastSend = Date.now() + CALL_BUDGET_MS;

  constructor(private readonly label: string) {}

  /** Not our customer's fault and not Wikimedia's: our own line or our own pause. */
  private notSent(why: string, seconds: number): UpstreamUnavailableError {
    return new UpstreamUnavailableError(this.label, `${why} Try again in ${seconds} seconds.`, { code: "not_sent", retryable: false, ownBudget: true });
  }

  /** The reply as JSON, or null for a 404. A reply that only holds an error is a failure, whatever its status. */
  ask<T>(url: string | URL): Promise<T | null> {
    const turn = line.then(() => this.send<T>(url));
    // The caller gets this request's failure; the next in line goes on either way.
    line = Promise.allSettled([turn]);
    return turn;
  }

  private async send<T>(url: string | URL): Promise<T | null> {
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
      if (response.status === 429) {
        pause(response.headers.get("retry-after"));
        await response.body?.cancel();
        // Not retried within the call: we have just been asked to wait.
        throw new UpstreamUnavailableError(this.label, "HTTP 429; retry shortly.", { code: "HTTP 429", retryable: false });
      }
      if (!response.ok) throw httpUnavailable(this.label, response.status);
      const reply = await readJsonWithLimit<T & ApiError>(response);
      const code = reply?.error?.code;
      if (reply?.error) {
        if (code === "ratelimited") pause(response.headers.get("retry-after"));
        throw new UpstreamUnavailableError(this.label, `it answered with an error (${String(code).slice(0, 60)}); retry shortly.`, { code: "api_error", retryable: code !== "ratelimited" });
      }
      return reply;
    } catch (err) {
      throw fetchUnavailable(this.label, err);
    }
  }
}
