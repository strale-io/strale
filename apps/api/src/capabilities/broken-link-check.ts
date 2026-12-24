import { registerCapability, type CapabilityInput } from "./index.js";
import { CapabilityRefusalError, inputRefusal, isCapabilityRefusal } from "../lib/capability-refusal.js";
import { readPageHtml } from "../lib/resource-limits.js";
import { discardBody, safeFetch } from "../lib/safe-fetch.js";
import { assertNotBlockStatus } from "../lib/site-access.js";
import { toFetchUrl } from "../lib/target-input.js";
import { targetUnavailable, UpstreamUnavailableError } from "../lib/upstream-result.js";
import { UrlValidationError } from "../lib/url-validator.js";
import { LinkProber, siteOf, type BrokenCause, type LinkVerdict, type NotCheckedReason } from "./lib/link-probe.js";
import { MAX_HREF_CHARS, readPageLinks } from "./lib/page-links.js";

/**
 * broken-link-check: read one page, request the addresses it links to, and
 * return the ones that are dead.
 *
 * The worst answer this tool can give is "broken" for a link that works, so
 * lib/link-probe.ts says broken only where any visitor would find the link
 * dead, and everything else that is not a 2xx answer is "not checked" with its
 * reason. Every link found is in exactly one of the three counts.
 *
 * The call is synchronous, under the 15 s wall of lib/execution-routing.ts:
 * the page gets PAGE_TIME_MS and the whole call TOTAL_TIME_MS, and what was not
 * finished by then is reported as not checked.
 */
const PAGE_TIME_MS = 8000;
const TOTAL_TIME_MS = 12_000;
/** Links requested per call, and how many of them on one other site. */
const MAX_LINKS = 100;
const MAX_LINKS_OWN_SITE = 60;
const MAX_LINKS_OTHER_SITE = 15;
/** Links in flight per call, over all sites (lib/link-probe.ts limits each site). */
const CONCURRENCY = 12;
/** Links listed as not checked; the counts per reason cover all of them. */
const MAX_NOT_CHECKED_LISTED = 50;

const FILTERS = ["both", "internal", "external"] as const;

const CAUSES: Record<BrokenCause, string> = {
  not_found: "The page does not exist (HTTP 404).",
  gone: "The page was removed (HTTP 410).",
  host_not_found: "The host name does not exist.",
  redirect_loop: "The address redirects in a circle.",
  invalid_address: "The link is not a valid web address.",
};

const REASONS: Record<NotCheckedReason, string> = {
  robots_disallowed: "The site's robots.txt does not allow automated requests to this address.",
  robots_unavailable: "The site's robots.txt could not be read, so the link was not requested.",
  site_not_allowed: "The site's terms do not allow automated access.",
  access_refused: "The site refused the request or asks for a login (HTTP 401, 403 or 407).",
  rate_limited: "The site limits the number of requests (HTTP 429).",
  bot_challenge: "The site answered with an anti-bot page.",
  server_error: "The site answered with a server error, twice. It may be temporary.",
  no_answer: "The site did not answer, or the connection failed.",
  unclear_answer: "The answer does not say whether the link works.",
  needs_cookies: "The address redirects in a circle without cookies; it may work in a browser.",
  too_many_redirects: "The address redirects more than 5 times.",
  restricted_address: "The address is not on the public internet.",
  unsupported_address: "The address is too long, contains a login, or is an unfilled template.",
  link_limit: "The limit on links or requests per page and per site was reached.",
  time_limit: "The time for one call ran out.",
};

interface Link { url: string; text: string | null; occurrences: number; external: boolean; verdict?: LinkVerdict }

registerCapability("broken-link-check", async (input: CapabilityInput) => {
  const signal = AbortSignal.timeout(TOTAL_TIME_MS);
  const raw = String(input.url ?? input.task ?? "").trim();
  if (!raw) throw inputRefusal("'url' must be the address of the page to check.", "url", "Send 'url' as the address of one public web page.");
  const filter = String(input.filter ?? "both").trim().toLowerCase();
  if (!(FILTERS as readonly string[]).includes(filter)) {
    throw inputRefusal("'filter' must be internal, external or both.", "filter", "Send 'filter' as internal, external or both, or leave it out.");
  }

  const pageUrl = toFetchUrl(raw);
  if (!URL.canParse(pageUrl)) throw inputRefusal("'url' must be a valid web address.", "url", "Send 'url' as the address of one public web page, for example https://example.com.");
  const { html, finalUrl } = await readPage(pageUrl);
  const { links, ignored, truncated } = collectLinks(html, pageUrl, finalUrl, filter);
  if (links.length === 0) {
    throw inputRefusal(
      `'url' must be a page with ${filter === "both" ? "" : `${filter} `}web links in its HTML; none were found.`,
      "url",
      "Send 'url' as a page whose HTML holds links. Links that a page adds with JavaScript are not seen.",
    );
  }

  await checkLinks(links, siteOf(new URL(finalUrl).hostname), signal);

  const ok = links.filter(l => l.verdict!.verdict === "ok");
  const broken = links.filter(l => l.verdict!.verdict === "broken");
  const notChecked = links.filter(l => l.verdict!.verdict === "not_checked");
  const reasons = countReasons(notChecked);
  if (ok.length + broken.length === 0) {
    // Nothing was learned about any link, so there is nothing to sell.
    throw new CapabilityRefusalError(
      `'url' must be a page with at least one link that can be checked. None of its ${links.length} could be: ${reasons.map(r => `${r.count} ${r.reason}`).join(", ")}.`,
      { field: "url", fix: "Send 'url' as a page with links to sites that allow automated requests, or try again later if the reason is no_answer, server_error, link_limit or time_limit." },
    );
  }

  const complete = notChecked.length === 0 && !truncated;
  return {
    output: {
      page_url: pageUrl,
      final_url: finalUrl,
      filter,
      summary: summarise(links.length, ok.length, broken.length, notChecked.length, truncated),
      complete,
      link_count: links.length,
      checked_count: ok.length + broken.length,
      ok_count: ok.length,
      broken_count: broken.length,
      not_checked_count: notChecked.length,
      broken_links: broken.map(l => ({
        ...describe(l),
        cause: l.verdict!.cause,
        detail: CAUSES[l.verdict!.cause!],
        redirects_to: l.verdict!.redirectsTo,
        redirect_count: l.verdict!.redirectCount,
      })),
      not_checked_reasons: reasons,
      not_checked_links: notChecked.slice(0, MAX_NOT_CHECKED_LISTED).map(l => ({ ...describe(l), reason: l.verdict!.reason })),
      not_checked_links_truncated: notChecked.length > MAX_NOT_CHECKED_LISTED,
      ignored_link_count: ignored,
      page_links_truncated: truncated,
      checked_at: new Date().toISOString(),
    },
    provenance: { source: "http-link-check", fetched_at: new Date().toISOString(), acquisition_method: "customer_directed_fetch" },
  };
});

/**
 * The caller's own page. Its failures are the caller's target: unbilled and
 * never counted against this tool. A site that refuses robots is a refusal.
 */
async function readPage(pageUrl: string): Promise<{ html: string; finalUrl: string }> {
  const site = `website ${new URL(pageUrl).hostname}`;
  const signal = AbortSignal.timeout(PAGE_TIME_MS);
  const read = async () => {
    const response = await safeFetch(pageUrl, {
      acquisitionMethod: "customer_directed_fetch",
      headers: { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
      signal,
    });
    if (!response.ok) {
      await discardBody(response, "broken-link-check: page non-2xx");
      assertNotBlockStatus(pageUrl, response.status);
      throw targetUnavailable(site, response.status);
    }
    const type = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (type && type !== "text/html" && type !== "application/xhtml+xml") {
      await discardBody(response, "broken-link-check: page is not HTML");
      throw inputRefusal("'url' must be an HTML page; this address returns another kind of file.", "url", "Send 'url' as the address of a web page.");
    }
    return { html: await readPageHtml(response), finalUrl: response.url || pageUrl };
  };
  try {
    // safeFetch reads robots.txt outside its signal, and that can take 10 s.
    return await withDeadline(read(), signal);
  } catch (err) {
    if (err instanceof UrlValidationError || err instanceof UpstreamUnavailableError || isCapabilityRefusal(err)) throw err;
    throw targetUnavailable(site, err);
  }
}

/** `work`, or the signal's own error as soon as it fires. The abandoned work ends on its own timeouts. */
function withDeadline<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop(); else signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

const bareHost = (host: string) => host.replace(/^www\./, "");
const withoutHash = (url: string) => { const u = new URL(url); u.hash = ""; return u.href; };

/** One entry per address, in page order, without the fragment. */
function collectLinks(html: string, pageUrl: string, finalUrl: string, filter: string) {
  const page = readPageLinks(html);
  // <base href> is itself relative to the page; one no browser can use is ignored.
  const base = page.baseHref !== null && URL.canParse(page.baseHref, finalUrl) && /^https?:$/.test(new URL(page.baseHref, finalUrl).protocol)
    ? new URL(page.baseHref, finalUrl).href : finalUrl;
  const self = new Set([withoutHash(pageUrl), withoutHash(finalUrl)]);
  const ownHost = bareHost(new URL(finalUrl).hostname);
  const byUrl = new Map<string, Link>();
  let ignored = 0;

  for (const { href, text } of page.links) {
    const written = href.trim();
    let url: string, external: boolean, verdict: LinkVerdict | undefined;
    if (URL.canParse(written, base)) {
      const target = new URL(written, base);
      if (target.protocol !== "http:" && target.protocol !== "https:") { ignored++; continue; }
      target.hash = "";
      if (self.has(target.href)) { ignored++; continue; }
      external = bareHost(target.hostname) !== ownHost;
      // An address with a placeholder in braces is one a script fills in first,
      // and one with a login in it is not a public page.
      if (/[{}]|<%|%7B/i.test(written) || target.username || target.password || href.length > MAX_HREF_CHARS) {
        target.username = target.password = "";
        verdict = { verdict: "not_checked", reason: "unsupported_address", status: null, redirectsTo: null, redirectCount: 0 };
      }
      url = target.href;
    } else {
      // The browser's own URL rules refuse it too, so nobody can follow it,
      // unless it is a template that a script fills in first.
      url = written.slice(0, 500);
      external = true;
      verdict = /[{}<>[\]$%]/.test(written)
        ? { verdict: "not_checked", reason: "unsupported_address", status: null, redirectsTo: null, redirectCount: 0 }
        : { verdict: "broken", cause: "invalid_address", status: null, redirectsTo: null, redirectCount: 0 };
    }
    if (filter !== "both" && external !== (filter === "external")) continue;
    const seen = byUrl.get(url);
    if (seen) { seen.occurrences++; seen.text ??= text; }
    else byUrl.set(url, { url, text, occurrences: 1, external, verdict });
  }
  return { links: [...byUrl.values()], ignored, truncated: page.truncated };
}

/** Give every link a verdict, within the limits on links and time. */
async function checkLinks(links: Link[], ownSite: string, signal: AbortSignal): Promise<void> {
  const settle = (link: Link, reason: NotCheckedReason) => { link.verdict = { verdict: "not_checked", reason, status: null, redirectsTo: null, redirectCount: 0 }; };
  const perSite = new Map<string, number>();
  const queue: Link[] = [];
  for (const link of links) {
    if (link.verdict) continue;
    const site = siteOf(new URL(link.url).hostname);
    const used = perSite.get(site) ?? 0;
    if (queue.length >= MAX_LINKS || used >= (site === ownSite ? MAX_LINKS_OWN_SITE : MAX_LINKS_OTHER_SITE)) { settle(link, "link_limit"); continue; }
    perSite.set(site, used + 1);
    queue.push(link);
  }
  const prober = new LinkProber(ownSite, signal);
  let next = 0;
  const worker = async () => {
    while (next < queue.length && !signal.aborted) {
      const link = queue[next++]!;
      link.verdict = await withDeadline(prober.check(link.url), signal).catch((err: unknown) => {
        // degraded-ok: only when the call's time ran out, and the link is then listed as not checked (time_limit) below; anything else is our defect and is thrown.
        if (!signal.aborted) throw err;
        return undefined;
      });
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  for (const link of queue) if (!link.verdict) settle(link, "time_limit");
}

function describe(link: Link) {
  return { url: link.url, anchor_text: link.text, occurrences: link.occurrences, is_external: link.external, status_code: link.verdict!.status };
}

function countReasons(links: Link[]) {
  const counts = new Map<NotCheckedReason, number>();
  for (const { verdict } of links) counts.set(verdict!.reason!, (counts.get(verdict!.reason!) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([reason, count]) => ({ reason, count, detail: REASONS[reason] }));
}

function summarise(total: number, ok: number, broken: number, notChecked: number, truncated: boolean): string {
  const checked = ok + broken;
  const parts = [`${checked} of ${total} ${total === 1 ? "link" : "links"} checked: ${broken} broken, ${ok} working.`];
  if (notChecked) parts.push(`${notChecked} could not be checked and may or may not work.`);
  if (truncated) parts.push("The page has more links than were read.");
  return parts.join(" ");
}
