/**
 * The job board a company's own website leads to, for company-open-jobs.
 *
 * Reads the page the caller names, then the careers pages it links to on the
 * same site, at most MAX_PAGES in all. Every read goes through safeFetch as a
 * customer-directed page read: Strale's own user agent, robots.txt of each
 * host, the blocklist, and a stop at a refusal, login, rate limit or challenge
 * page. Nothing on a page is kept but the address of a board.
 */
import { getDomain } from "tldts";
import { isCapabilityRefusal } from "../../lib/capability-refusal.js";
import { MAX_FETCHED_HTML_BYTES, readBodyWithLimit } from "../../lib/resource-limits.js";
import { discardBody, safeFetch } from "../../lib/safe-fetch.js";
import { assertNotBlockStatus, isSiteWideBlock } from "../../lib/site-access.js";
import { targetUnavailable, UpstreamUnavailableError } from "../../lib/upstream-result.js";
import { UrlValidationError } from "../../lib/url-validator.js";
import { livePage, openTags, textOf } from "./html-tags.js";
import { boardsInSource, otherSystem, parseBoardAddress, uniqueBoards, type BoardAddress } from "./job-boards.js";
import { decodePage } from "./page-charset.js";

const MAX_PAGES = 4;
const SITE_TIME_MS = 9_000;

const CAREERS = /\b(?:careers?|jobs?|join(?:[ -]?(?:us|our[ -]team|the[ -]team))|hiring|vacanc(?:y|ies)|work[ -](?:with|for|at)[ -]\w+|karriere|stellenangebote|karri[aä]r|jobba|lediga[ -]jobb|ledige[ -]stillinger|vacatures?|werken[ -]bij|recrutement|carri[eè]res?|emplois?|empleos?|trabaja|lavora|carreiras?|kariera|ty[oö]paikat|rekry)\b/i;
const OPENINGS = /\b(?:open(?:[ -](?:roles?|positions?|jobs?))|openings?|(?:all|see|view|search|current|explore|browse)[ -](?:\w+[ -]){0,2}(?:jobs?|roles?|positions?|openings?)|positions?|roles?)\b/i;

export interface BoardSearch {
  boards: BoardAddress[];
  /** The page that led to them. */
  foundOn: string | null;
  /** A job-board system the site leads to that this tool does not read. */
  otherSystem: string | null;
  pagesRead: number;
  /** A careers page that did not answer, so that "no board" is not certain. */
  failure: unknown;
}

const siteOf = (host: string) => getDomain(host, { allowPrivateDomains: true }) ?? host;

async function readPage(pageUrl: string, signal: AbortSignal): Promise<{ html: string; url: string } | null> {
  const site = `website ${new URL(pageUrl).hostname}`;
  try {
    const response = await safeFetch(pageUrl, {
      acquisitionMethod: "customer_directed_fetch",
      headers: { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
      signal,
    });
    if (!response.ok) {
      await discardBody(response, "company-open-jobs: page non-2xx");
      assertNotBlockStatus(pageUrl, response.status);
      throw targetUnavailable(site, response.status);
    }
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType && !/html/i.test(contentType)) {
      await discardBody(response, "company-open-jobs: page is not HTML");
      return null;
    }
    const body = await readBodyWithLimit(response, MAX_FETCHED_HTML_BYTES, "company", "a company whose web page is");
    return { html: decodePage(body, contentType).html, url: response.url || pageUrl };
  } catch (err) {
    if (err instanceof UrlValidationError || err instanceof UpstreamUnavailableError || isCapabilityRefusal(err)) throw err;
    throw targetUnavailable(site, err);
  }
}

interface Link { url: string; text: string }

function linksOf(html: string, pageUrl: string): Link[] {
  const links: Link[] = [];
  for (const tag of openTags(livePage(html), "a")) {
    const href = tag.attr("href");
    if (!href || href.startsWith("#") || !URL.canParse(href, pageUrl)) continue;
    const url = new URL(href, pageUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    url.hash = "";
    links.push({ url: url.href, text: textOf(tag.inner(), " ") });
  }
  return links;
}

/**
 * `start` is the page the caller named. A board is taken from it only through
 * a link that speaks of jobs, because a home page can name other companies'
 * boards. On the company's careers pages any mention counts.
 */
export async function findBoardOnSite(start: string, signal: AbortSignal): Promise<BoardSearch> {
  const limited = AbortSignal.any([signal, AbortSignal.timeout(SITE_TIME_MS)]);
  // safeFetch reads robots.txt outside its signal, and that can take 10 s.
  return withDeadline(search(start, limited), limited).catch((err: unknown) => {
    throw limited.aborted ? targetUnavailable(`website ${new URL(start).hostname}`, err) : err;
  });
}

/** `work`, or the signal's own error as soon as it fires. The abandoned work ends on its own timeouts. */
function withDeadline<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop(); else signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

async function search(start: string, signal: AbortSignal): Promise<BoardSearch> {
  const result: BoardSearch = { boards: [], foundOn: null, otherSystem: null, pagesRead: 0, failure: null };
  const site = siteOf(new URL(start).hostname);
  const read = new Set<string>();
  const queue: Array<{ url: string; careers: boolean; guess: boolean }> = [{ url: start, careers: isCareers(new URL(start), ""), guess: false }];

  while (queue.length && result.pagesRead < MAX_PAGES) {
    const next = queue.shift()!;
    if (read.has(next.url)) continue;
    read.add(next.url);
    const first = result.pagesRead === 0;
    result.pagesRead++;
    let page: { html: string; url: string } | null;
    try {
      page = await readPage(next.url, signal);
    } catch (err) {
      // degraded-ok: a guessed address that is not there says nothing; any other failure is kept in `failure`, which the caller throws when nothing was found.
      // The page the caller named, or a site that refuses us: that is the answer.
      if (first || isSiteWideBlock(err) || signal.aborted) throw err;
      if (!(next.guess && err instanceof UpstreamUnavailableError && !err.retryable)) result.failure ??= err;
      continue;
    }
    if (!page) continue;
    read.add(page.url);
    // A careers link may lead straight to the board.
    const landed = parseBoardAddress(page.url);
    const links = linksOf(page.html, page.url);
    const jobLinks = links.filter((l) => isCareers(new URL(l.url), l.text) || (next.careers && OPENINGS.test(l.text)));
    const boards = landed ? [landed] : uniqueBoards([
      ...jobLinks.flatMap((l) => parseBoardAddress(l.url) ?? []),
      ...(next.careers ? boardsInSource(page.html) : []),
    ]);
    if (boards.length) return { ...result, boards, foundOn: landed ? next.url : page.url };
    result.otherSystem ??= otherSystem(new URL(page.url).hostname) ?? jobLinks.map((l) => otherSystem(new URL(l.url).hostname)).find(Boolean) ?? null;
    if (result.otherSystem) return result;

    const onSite = jobLinks.filter((l) => siteOf(new URL(l.url).hostname) === site && !read.has(l.url));
    // "Careers" or "Open roles" on its own before a news item that mentions jobs.
    onSite.sort((a, b) => rank(a) - rank(b));
    for (const link of onSite.slice(0, 2).reverse()) queue.unshift({ url: link.url, careers: true, guess: false });
    if (first && !next.careers && !onSite.length) {
      for (const path of ["/careers", "/jobs"]) queue.push({ url: new URL(path, page.url).href, careers: true, guess: true });
    }
  }
  return result;
}

/** A job-board system's own address says "jobs" whoever's board it is, so there the link's text decides. */
const isCareers = (url: URL, text: string) => parseBoardAddress(url.href) || otherSystem(url.hostname) ? CAREERS.test(text) || OPENINGS.test(text)
  : CAREERS.test(text) || CAREERS.test(url.hostname.replaceAll(".", " ")) || CAREERS.test(url.pathname.replace(/[/_]/g, " "));
const rank = (link: Link) => (OPENINGS.test(link.text) ? 0 : 1) + Math.min(new URL(link.url).pathname.split("/").filter(Boolean).length, 6) + (link.text.length > 40 ? 5 : 0);
