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
 * Limits on what one caller can make Strale send for a page's links:
 *   - per call: `CALL_REQUEST_LIMIT` requests, `OWN_SITE_REQUEST_LIMIT` of
 *     them to the page's own site and `OTHER_SITE_REQUEST_LIMIT` to any other;
 *   - across all calls in this process: `SITE_CONCURRENCY` requests at a time
 *     and `SITE_REQUESTS_PER_MINUTE` a minute to one site;
 *   - the `ADDRESS_…` limits, per call and across calls, to one IP address.
 * Every request counts, those for robots.txt included, and each redirect hop
 * counts against the site and the address it goes to. A site is the registrable
 * domain, so many subdomains share its limits, also when their robots.txt or
 * their pages redirect to one site. Many domains on one server share the
 * address limits, which are looser: a shared host or a CDN answers for
 * thousands of unrelated sites, and a page may well link to dozens of them.
 * What robots.txt says is kept for an hour (lib/robots-txt.ts).
 */
import { lookup, type LookupAddress } from "node:dns";
import { Resolver } from "node:dns/promises";
import { getDomain } from "tldts";
import { readRobotsTxt } from "../../lib/resource-limits.js";
import { assertRobotsAllowed, type RobotsSource } from "../../lib/robots-txt.js";
import { discardBody, redirectLocation, safeFetch } from "../../lib/safe-fetch.js";
import { isBlockStatus, SiteAccessRefusedError } from "../../lib/site-access.js";
import { TOS_REFUSAL_MARKER } from "../../lib/tos-blocklist.js";
import { isDnsNegative } from "../../lib/upstream-result.js";
import { UrlValidationError } from "../../lib/url-validator.js";
import { hostWork } from "./link-host.js";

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

/** A link needs 1 to 9 requests: robots.txt and the page, each on up to three hosts it redirects through. */
export const CALL_REQUEST_LIMIT = 600;
export const OWN_SITE_REQUEST_LIMIT = 180;
export const OTHER_SITE_REQUEST_LIMIT = 40;
export const SITE_CONCURRENCY = 3;
export const SITE_REQUESTS_PER_MINUTE = 240;
/** One IP address: 180 requests are robots.txt and a HEAD for 90 links that each go to another site behind it. */
export const ADDRESS_REQUEST_LIMIT = 180;
export const ADDRESS_CONCURRENCY = 6;
export const ADDRESS_REQUESTS_PER_MINUTE = 480;
/** A host with more addresses than this is counted with the others like it, not under each address. */
const MAX_ADDRESSES = 20;
const MAX_REDIRECTS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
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

/** What an address counts as: itself, or for IPv6 its /64, which is one network's to hand out. */
export function addressKey({ address, family }: LookupAddress): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1];
  if (family !== 6) return address;
  const [head, tail] = address.split("::").map(part => (part ? part.split(":") : []));
  const zeros = tail ? Array<string>(Math.max(0, 8 - head.length - tail.length)).fill("0") : [];
  return `${[...head, ...zeros, ...(tail ?? [])].slice(0, 4).join(":")}::/64`;
}

// ── Across all calls: a few requests at a time, and a number a minute, per site and per address ──

interface Limit { key: string; places: number; perCall: number; perMinute: number }
interface Slot { active: number; waiting: Array<() => void>; windowStart: number; sent: number }
const slots = new Map<string, Slot>();
let lastSwept = 0;

/** Test seam only (`__…ForTests` convention). */
export function __resetSiteLimitsForTests(): void {
  slots.clear();
}

function slotFor(key: string): Slot {
  const now = Date.now();
  let slot = slots.get(key);
  if (!slot) {
    if (slots.size > 5000 && now - lastSwept > 10_000) {
      lastSwept = now;
      for (const [k, s] of slots) if (!s.active && !s.waiting.length && now - s.windowStart > 60_000) slots.delete(k);
    }
    slot = { active: 0, waiting: [], windowStart: now, sent: 0 };
    slots.set(key, slot);
  }
  if (now - slot.windowStart > 60_000) { slot.windowStart = now; slot.sent = 0; }
  return slot;
}

/** Wait for a free place; false when the call's time ran out first. */
async function enter(slot: Slot, places: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return false;
  if (slot.active < places) { slot.active++; return true; }
  return new Promise(resolve => {
    const go = () => { signal.removeEventListener("abort", stop); resolve(true); }; // the place is handed over, so active stays
    const stop = () => { slot.waiting = slot.waiting.filter(w => w !== go); resolve(false); };
    slot.waiting.push(go);
    signal.addEventListener("abort", stop, { once: true });
  });
}

function leave(slot: Slot): void {
  const next = slot.waiting.shift();
  if (next) next(); else slot.active--;
}

/**
 * Whether a name that the connection could not look up has an IPv6 address:
 * this server may have no IPv6, and then such a host looks non-existent to it.
 * Null when the resolver gave no answer.
 */
async function hasIpv6Address(hostname: string, signal: AbortSignal): Promise<boolean | null> {
  const resolver = new Resolver({ timeout: 2000, tries: 1 });
  const stop = () => resolver.cancel();
  signal.addEventListener("abort", stop, { once: true });
  try {
    return (await resolver.resolve6(hostname)).length > 0;
  } catch (err) {
    // degraded-ok: without a clear no from the resolver the link is listed as not checked, never as broken.
    return isDnsNegative(err) ? false : null;
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

/** A limit of this call or of the site was reached before the request was sent. */
class Stopped extends Error {
  constructor(readonly reason: "link_limit" | "time_limit") { super(reason); }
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
  /** Per host of this call, the address limits it falls under. */
  private readonly addresses = new Map<string, Promise<Limit[]>>();
  /** Hosts that told us to stop, or whose name does not exist, with the answer for their other links. */
  private readonly settled = new Map<string, LinkVerdict>();
  private readonly refusals = new Map<string, number>();
  /** Hosts that answered a link normally, so a refusal there is about one page. */
  private readonly answered = new Set<string>();

  private readonly ownSite: string;
  private readonly robots: RobotsSource = {
    fetch: (url, options) => this.fetchRobots(url, options), pending: new Map(), stopped: err => err instanceof Stopped,
  };

  /** `pageUrl` is the page that was read, so its host has answered. `signal` ends every wait and request of this call. */
  constructor(pageUrl: string, private readonly signal: AbortSignal) {
    const { host, hostname } = new URL(pageUrl);
    this.ownSite = siteOf(hostname);
    this.answered.add(host);
  }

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
      if (head.cause !== "host_not_found" || (await hasIpv6Address(new URL(get.redirectsTo ?? url).hostname, this.signal)) !== false) {
        return { ...notChecked("no_answer"), redirectsTo: get.redirectsTo, redirectCount: get.redirectCount };
      }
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
      // Not `instanceof Response`: in the API server that name is @hono/node-server's own class, and no fetch() answer is one.
      if ("verdict" in response) return at(response);
      const { status } = response;
      const location = redirectLocation(response);
      cookies ||= response.headers.has("set-cookie");
      await discardBody(response, "broken-link-check: only the status is used");

      if (REDIRECTS.has(status) && location) {
        if (hostWork(location) === Infinity || !URL.canParse(location, current)) return at(notChecked("unclear_answer", status));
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

  /** One page request, after robots.txt, inside every limit. A failure comes back as the verdict it means. */
  private async request(url: string, method: "HEAD" | "GET"): Promise<Response | Walk> {
    const { host, hostname } = new URL(url);
    // The status belongs to another link; this one was not requested.
    const settled = () => { const verdict = this.settled.get(host); return verdict && { ...verdict, status: null }; };
    try {
      const known = settled();
      if (known) return known;
      await assertRobotsAllowed(url, this.robots);
      return await this.send<Response | Walk>(hostname, async () => {
        // customer_directed_fetch: the honest user agent, robots.txt (now in
        // the cache), the blocklist, and a stop at a challenge page.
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
      }, settled);
    } catch (err) {
      // degraded-ok: the failure is the answer: failure() names it as the link's verdict, which the output lists and counts.
      return this.failure(host, hostname, err);
    }
  }

  /** robots.txt for lib/robots-txt.ts, one hop at a time, so that each hop counts against the site it goes to. */
  private async fetchRobots(url: string, { maxRedirects, timeoutMs, ...options }: Parameters<RobotsSource["fetch"]>[1]): Promise<Response> {
    let current = url;
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const response = await this.send(new URL(current).hostname, async () => {
        const signal = AbortSignal.any([this.signal, AbortSignal.timeout(timeoutMs ?? REQUEST_TIMEOUT_MS)]);
        const answer = await safeFetch(current, { ...options, maxRedirects: 0, returnOnRedirectCap: true, signal });
        // Read here, so that the place at the site is held until the file is in.
        // Without its status: a Response with text cannot be made for a 204 or 205, and any 2xx is read alike.
        return answer.ok ? new Response(await readRobotsTxt(answer)) : answer;
      });
      const location = REDIRECTS.has(response.status) ? redirectLocation(response) : null;
      if (!location) return response;
      await discardBody(response, "broken-link-check: robots.txt redirect");
      if (hostWork(location) === Infinity) throw new Error("robots.txt redirects to a host that cannot exist");
      current = new URL(location, current).href;
    }
    throw new Error("robots.txt redirects too often");
  }

  /** The addresses behind a host. None when it cannot be looked up: the request itself then finds the reason. */
  private addressLimits(hostname: string): Promise<Limit[]> {
    let limits = this.addresses.get(hostname);
    if (!limits) {
      const signal = AbortSignal.any([this.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);
      limits = new Promise<Limit[]>((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        lookup(hostname.replace(/^\[|\]$/g, ""), { all: true }, (err, found) => {
          const keys = err ? [] : [...new Set(found.map(addressKey))].sort();
          resolve((keys.length > MAX_ADDRESSES ? ["many"] : keys).map(key => (
            { key: `address ${key}`, places: ADDRESS_CONCURRENCY, perCall: ADDRESS_REQUEST_LIMIT, perMinute: ADDRESS_REQUESTS_PER_MINUTE })));
        });
      });
      this.addresses.set(hostname, limits);
      limits.catch(() => {
        // degraded-ok: send() awaits the same promise and throws its error; this only lets the next request look the host up again.
        this.addresses.delete(hostname);
      });
    }
    return limits;
  }

  /** Run one request in a free place at its site and its addresses, counted, or throw Stopped. `early` is asked after the wait. */
  private async send<T>(hostname: string, run: () => Promise<T>, early?: () => T | undefined): Promise<T> {
    const site = siteOf(hostname);
    const held: Slot[] = [];
    const take = async ({ key, places }: Limit) => {
      const slot = slotFor(key);
      if (!(await enter(slot, places, this.signal))) throw new Stopped("time_limit");
      held.push(slot);
    };
    try {
      const limits: Limit[] = [{
        key: `site ${site}`, places: SITE_CONCURRENCY, perMinute: SITE_REQUESTS_PER_MINUTE,
        perCall: site === this.ownSite ? OWN_SITE_REQUEST_LIMIT : OTHER_SITE_REQUEST_LIMIT,
      }];
      await take(limits[0]);
      limits.push(...await this.addressLimits(hostname));
      // Always the site first and then the addresses in one order, so that two requests never wait for each other.
      for (const limit of limits.slice(1)) await take(limit);
      // Another link may have settled the host meanwhile.
      const known = early?.();
      if (known) return known;
      // Read the slots again: the minute may have turned while this call waited.
      const full = limits.some(l => (this.sentTo.get(l.key) ?? 0) >= l.perCall || slotFor(l.key).sent >= l.perMinute);
      if (full || this.sent >= CALL_REQUEST_LIMIT) throw new Stopped("link_limit");
      this.sent++;
      for (const { key } of limits) {
        this.sentTo.set(key, (this.sentTo.get(key) ?? 0) + 1);
        slotFor(key).sent++;
      }
      return await run();
    } catch (err) {
      // Our own time ran out; that must not be remembered as the site's failure.
      throw this.signal.aborted ? new Stopped("time_limit") : err;
    } finally {
      held.forEach(leave);
    }
  }

  private failure(host: string, hostname: string, err: unknown): Walk {
    if (err instanceof Stopped) return notChecked(err.reason);
    if (this.signal.aborted) return notChecked("time_limit");
    if (err instanceof SiteAccessRefusedError) {
      const { block } = err;
      if (block.kind === "robots_disallow") return notChecked("robots_disallowed");
      if (block.kind === "challenge") return this.stop(host, notChecked("bot_challenge"));
      // robots.txt was tried twice already; status 0 means the host did not answer at all.
      if (block.kind === "robots_unavailable") {
        return this.stop(host, notChecked(block.status ? "robots_unavailable" : "no_answer"));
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
