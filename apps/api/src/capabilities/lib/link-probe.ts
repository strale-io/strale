/**
 * Ask whether one linked address still works, for broken-link-check.
 *
 * The rule everything here serves: "broken" is said only when any visitor
 * would find the link dead (404, 410, a host name that does not exist, a
 * redirect loop, an address no browser can open), and never on a HEAD answer
 * alone. A site that refuses robots, asks for a login, limits our
 * rate, answers with a server error or does not answer has not told us that
 * the link is broken, so the link is "not checked", with the reason.
 *
 * Limits on what one caller can make Strale send:
 *   - per call: `CALL_REQUEST_LIMIT` requests, `OWN_SITE_REQUEST_LIMIT` of
 *     them to the page's own site and `OTHER_SITE_REQUEST_LIMIT` to any other;
 *   - across all calls in this process: `SITE_CONCURRENCY` requests at a time
 *     and `SITE_REQUESTS_PER_MINUTE` a minute to one site.
 * A site is the registrable domain, so a page linking to a hundred subdomains
 * of one victim meets the same limits. Each redirect hop counts against the
 * site it goes to, so a caller's own redirector does not get around them.
 * robots.txt is read at most once an hour per host (twice when it fails), by
 * lib/robots-txt.ts, on top of these.
 */
import { getDomain } from "tldts";
import { discardBody, safeFetch } from "../../lib/safe-fetch.js";
import { isBlockStatus, SiteAccessRefusedError } from "../../lib/site-access.js";
import { TOS_REFUSAL_MARKER } from "../../lib/tos-blocklist.js";
import { UrlValidationError } from "../../lib/url-validator.js";

export type BrokenCause = "not_found" | "gone" | "host_not_found" | "redirect_loop" | "invalid_address";
export type NotCheckedReason =
  | "robots_disallowed" | "robots_unavailable" | "site_not_allowed" | "access_refused" | "rate_limited"
  | "bot_challenge" | "server_error" | "no_answer" | "unclear_answer" | "needs_cookies" | "too_many_redirects"
  | "restricted_address" | "unsupported_address" | "link_limit" | "time_limit";

export interface LinkVerdict {
  verdict: "ok" | "broken" | "not_checked";
  cause?: BrokenCause;
  reason?: NotCheckedReason;
  status: number | null;
  /** Where the redirects led, or null when the link did not redirect. */
  redirectsTo: string | null;
  redirectCount: number;
}

export const CALL_REQUEST_LIMIT = 300;
export const OWN_SITE_REQUEST_LIMIT = 180;
export const OTHER_SITE_REQUEST_LIMIT = 40;
export const SITE_CONCURRENCY = 3;
export const SITE_REQUESTS_PER_MINUTE = 240;
const MAX_REDIRECTS = 5;
const REQUEST_TIMEOUT_MS = 5000;
const RETRY_DELAY_MS = 300;
/** Longest path and query robots.txt rules are matched against (lib/robots-txt.ts). */
const MAX_PATH_CHARS = 4096;
/** Refusals (401, 403, 407) from one host after which its other links are left alone. */
const MAX_REFUSALS_PER_HOST = 3;

/** The registrable domain, or the host itself for an IP address or a bare name. */
export function siteOf(host: string): string {
  return getDomain(host) ?? host;
}

// ── Across all calls: a few requests at a time, and a number a minute, per site ──

interface SiteSlot { active: number; waiting: Array<() => void>; windowStart: number; sent: number }
const sites = new Map<string, SiteSlot>();

/** Test seam only (`__…ForTests` convention). */
export function __resetSiteLimitsForTests(): void {
  sites.clear();
}

function slotFor(site: string): SiteSlot {
  const now = Date.now();
  let slot = sites.get(site);
  if (!slot) {
    if (sites.size > 5000) for (const [key, s] of sites) if (!s.active && !s.waiting.length && now - s.windowStart > 60_000) sites.delete(key);
    slot = { active: 0, waiting: [], windowStart: now, sent: 0 };
    sites.set(site, slot);
  }
  if (now - slot.windowStart > 60_000) { slot.windowStart = now; slot.sent = 0; }
  return slot;
}

/** Wait for a free place at the site; false when the call's time ran out first. */
async function enter(slot: SiteSlot, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return false;
  if (slot.active < SITE_CONCURRENCY) { slot.active++; return true; }
  return new Promise(resolve => {
    const go = () => { signal.removeEventListener("abort", stop); resolve(true); }; // the place is handed over, so active stays
    const stop = () => { slot.waiting = slot.waiting.filter(w => w !== go); resolve(false); };
    slot.waiting.push(go);
    signal.addEventListener("abort", stop, { once: true });
  });
}

function leave(slot: SiteSlot): void {
  const next = slot.waiting.shift();
  if (next) next(); else slot.active--;
}

// ── One call ────────────────────────────────────────────────────────────────

const notChecked = (reason: NotCheckedReason, status: number | null = null): LinkVerdict =>
  ({ verdict: "not_checked", reason, status, redirectsTo: null, redirectCount: 0 });

/** A walk that ended without an answer that may be passing: worth one more try. */
type Walk = LinkVerdict & { temporary?: boolean };

const pause = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => {
  if (signal.aborted) return resolve();
  const timer = setTimeout(done, ms);
  function done() { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); }
  signal.addEventListener("abort", done, { once: true });
});

export class LinkProber {
  private sent = 0;
  private readonly sentTo = new Map<string, number>();
  /** Hosts that told us to stop, or whose name does not exist, with the answer for their other links. */
  private readonly settled = new Map<string, LinkVerdict>();
  private readonly refusals = new Map<string, number>();
  /** Hosts that answered a link normally, so a refusal there is about one page. */
  private readonly answered = new Set<string>();

  /** `signal` ends every wait and request of this call. */
  constructor(private readonly ownSite: string, private readonly signal: AbortSignal) {}

  /**
   * HEAD first, because it costs the site least. Only a 2xx answer to it is
   * believed on its own: servers answer HEAD with 404, 405 or 500 for pages
   * that work, so anything else is asked again with GET, whose body is not read.
   */
  async check(url: string): Promise<LinkVerdict> {
    const target = new URL(url);
    if (target.username || target.password || target.pathname.length + target.search.length > MAX_PATH_CHARS) return notChecked("unsupported_address");
    const head = await this.walk(url, "HEAD");
    if (head.verdict === "ok" || (head.verdict === "not_checked" && !head.temporary && head.reason !== "unclear_answer")) return strip(head);
    if (head.temporary || head.cause === "host_not_found") await pause(RETRY_DELAY_MS, this.signal);
    let get = await this.walk(url, "GET");
    // The first fault of this link: one retry. When HEAD already failed the same way, GET was the retry.
    if (get.temporary && !head.temporary) {
      await pause(RETRY_DELAY_MS, this.signal);
      get = await this.walk(url, "GET");
    }
    // Two requests must agree before a name is called non-existent.
    if (get.cause === "host_not_found") {
      if (head.cause !== "host_not_found") return notChecked("no_answer");
      if (get.redirectCount === 0) this.settled.set(target.host, strip(get));
    }
    return strip(get);
  }

  /** Follow the address with one method, a hop at a time. */
  private async walk(url: string, method: "HEAD" | "GET"): Promise<Walk> {
    const visited = new Set<string>();
    let current = url;
    let cookies = false;
    const at = (walk: Walk): Walk => ({ ...walk, redirectsTo: visited.size > 1 || current !== url ? current : null, redirectCount: Math.max(0, visited.size - 1) });
    for (;;) {
      visited.add(current);
      const host = new URL(current).host;
      const response = await this.request(current, method);
      if (!(response instanceof Response)) return at(response);
      const { status } = response;
      const location = response.headers.get("location");
      cookies ||= response.headers.has("set-cookie");
      await discardBody(response, "broken-link-check: only the status is used");

      if ([301, 302, 303, 307, 308].includes(status) && location) {
        if (!URL.canParse(location, current)) return at(notChecked("unclear_answer", status));
        const next = new URL(location, current);
        next.hash = "";
        // A redirect into an app or a mail program is not something we can open.
        if (!/^https?:$/.test(next.protocol)) return at(notChecked("unclear_answer", status));
        if (next.username || next.password) return at(notChecked("unsupported_address", status));
        if (visited.has(next.href)) {
          // Without the cookie the site set, a visitor's browser would not loop.
          if (cookies) return at(notChecked("needs_cookies", status));
          return { verdict: "broken", cause: "redirect_loop", status, redirectsTo: next.href, redirectCount: visited.size };
        }
        if (visited.size > MAX_REDIRECTS) return at(notChecked("too_many_redirects", status));
        current = next.href;
        continue;
      }
      return at(this.judge(host, status));
    }
  }

  private judge(host: string, status: number): Walk {
    if (status >= 200 && status < 300) {
      this.answered.add(host);
      return { verdict: "ok", status, redirectsTo: null, redirectCount: 0 };
    }
    if (status === 404 || status === 410) {
      this.answered.add(host);
      return { verdict: "broken", cause: status === 404 ? "not_found" : "gone", status, redirectsTo: null, redirectCount: 0 };
    }
    if (status === 429) return this.stop(host, notChecked("rate_limited", status));
    if (status === 401 || status === 403 || status === 407) {
      // A host that answered other links refuses this page, not us; one that
      // has answered nothing, or keeps refusing, is left alone.
      const refused = (this.refusals.get(host) ?? 0) + 1;
      this.refusals.set(host, refused);
      const verdict = notChecked("access_refused", status);
      return !this.answered.has(host) || refused >= MAX_REFUSALS_PER_HOST ? this.stop(host, verdict) : verdict;
    }
    if (status >= 500 && status < 600) return { ...notChecked("server_error", status), temporary: true };
    return notChecked("unclear_answer", status);
  }

  /** The host said no to us as such: its other links get the same answer without being asked. */
  private stop(host: string, verdict: LinkVerdict): LinkVerdict {
    this.settled.set(host, verdict);
    return verdict;
  }

  /** One request, inside every limit. A failure comes back as the verdict it means. */
  private async request(url: string, method: "HEAD" | "GET"): Promise<Response | Walk> {
    const { host, hostname } = new URL(url);
    const site = siteOf(hostname);
    const slot = slotFor(site);
    if (!(await enter(slot, this.signal))) return notChecked("time_limit");
    try {
      // Asked after the wait: another link may have settled the host meanwhile.
      const known = this.settled.get(host);
      if (known) return known;
      const toSite = this.sentTo.get(site) ?? 0;
      const limit = site === this.ownSite ? OWN_SITE_REQUEST_LIMIT : OTHER_SITE_REQUEST_LIMIT;
      // Read the slot again: the minute may have turned while this call waited.
      const window = slotFor(site);
      if (this.sent >= CALL_REQUEST_LIMIT || toSite >= limit || window.sent >= SITE_REQUESTS_PER_MINUTE) return notChecked("link_limit");
      this.sent++;
      this.sentTo.set(site, toSite + 1);
      window.sent++;
      // customer_directed_fetch: the honest user agent, robots.txt before the
      // request, the blocklist, and a stop at a challenge page.
      const response = await safeFetch(url, {
        method,
        headers: { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
        acquisitionMethod: "customer_directed_fetch",
        maxRedirects: 0,
        returnOnRedirectCap: true,
        signal: AbortSignal.any([this.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      });
      if (!isBlockStatus(response.status)) return response;
      // Judged before the place is given up, so no waiting link slips past a stop.
      await discardBody(response, "broken-link-check: only the status is used");
      return this.judge(host, response.status);
    } catch (err) {
      // degraded-ok: the failure is the answer: failure() names it as the link's verdict, which the output lists and counts.
      return this.failure(host, hostname, err);
    } finally {
      leave(slot);
    }
  }

  private failure(host: string, hostname: string, err: unknown): Walk {
    if (this.signal.aborted) return notChecked("time_limit");
    if (err instanceof SiteAccessRefusedError) {
      const { block } = err;
      if (block.kind === "robots_disallow") return notChecked("robots_disallowed");
      if (block.kind === "challenge") return this.stop(host, notChecked("bot_challenge"));
      // robots.txt was tried twice already; status 0 means the host did not answer at all.
      if (block.kind === "robots_unavailable") {
        return this.stop(host, block.status ? notChecked("robots_unavailable", block.status) : notChecked("no_answer"));
      }
      return notChecked("access_refused", block.status);
    }
    if (err instanceof Error && err.message.includes(TOS_REFUSAL_MARKER)) return notChecked("site_not_allowed");
    if (err instanceof UrlValidationError) return notChecked("restricted_address");
    for (const e of [err, (err as { cause?: unknown } | null)?.cause] as Array<{ code?: unknown; hostname?: unknown } | null | undefined>) {
      if (e?.code === "ESSRFBLOCKED") return notChecked("restricted_address");
      // Only the resolver's answer about this very name counts: robots.txt may
      // have redirected to another host whose name does not exist.
      if (e?.code === "ENOTFOUND" && e.hostname === hostname) {
        return { verdict: "broken", cause: "host_not_found", status: null, redirectsTo: null, redirectCount: 0 };
      }
    }
    return { ...notChecked("no_answer"), temporary: true };
  }
}

function strip({ temporary: _temporary, ...verdict }: Walk): LinkVerdict {
  return verdict;
}
