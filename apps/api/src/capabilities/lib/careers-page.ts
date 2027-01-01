/**
 * The job boards a company's own website names, for company-open-jobs.
 *
 * Reads the page the caller names, then pages about jobs that it links to on
 * the same site, at most MAX_PAGES in all. It collects every board named on
 * them, whoever's it is: whether one is this company's is for the caller to
 * establish from the board itself, never from where or how a page names it.
 *
 * Every read goes through safeFetch as a customer-directed page read: Strale's
 * own user agent, robots.txt of each host, the blocklist, and a stop at a
 * refusal, login, rate limit or challenge page. A redirect is followed one
 * step at a time, and not to a job-board system this tool knows. Nothing on a
 * page is kept but the address of a board.
 */
import { getDomain } from "tldts";
import { CapabilityRefusalError, isCapabilityRefusal } from "../../lib/capability-refusal.js";
import { MAX_CAREERS_PAGE_BYTES, readBodyWithLimit, ResourceLimitError } from "../../lib/resource-limits.js";
import { discardBody, safeFetch, unfollowedRedirect } from "../../lib/safe-fetch.js";
import { assertNotBlockStatus, isSiteWideBlock } from "../../lib/site-access.js";
import { targetUnavailable, UpstreamUnavailableError } from "../../lib/upstream-result.js";
import { UrlValidationError } from "../../lib/url-validator.js";
import { livePage, openTags, textOf } from "./html-tags.js";
import { boardsInSource, boardUrl, isBoardHost, otherSystem, otherSystemInSource, parseBoardAddress, type BoardAddress } from "./job-boards.js";
import { decodePage } from "./page-charset.js";

const MAX_PAGES = 4;
const MAX_LINK_CHARS = 2_000;
const MAX_REDIRECTS = 3;
const SITE_TIME_MS = 9_000;

const CAREERS = /\b(?:careers?|jobs?|join(?:[ -]?(?:us|our[ -]team|the[ -]team))|hiring|vacanc(?:y|ies)|work[ -](?:with|for|at)[ -]\w+|karriere|stellenangebote|karri[aä]r|jobba|lediga[ -]jobb|ledige[ -]stillinger|vacatures?|werken[ -]bij|recrutement|carri[eè]res?|emplois?|empleos?|trabaja|lavora|carreiras?|kariera|ty[oö]paikat|rekry)\b/i;
const OPENINGS = /\b(?:open(?:[ -](?:roles?|positions?|jobs?))|openings?|(?:all|see|view|search|current|explore|browse)[ -](?:\w+[ -]){0,2}(?:jobs?|roles?|positions?|openings?)|positions?|roles?)\b/i;

export interface BoardSearch {
  /** Every board named on the pages read, each with the first page that names it. */
  found: Array<{ board: BoardAddress; page: string }>;
  /** A system this tool does not read, named on one of the pages. */
  otherSystem: string | null;
  /** Pages that answered. An address that was tried and is not there is not one. */
  pagesRead: number;
  /** A page that may answer next time, so that what was found is not certain. */
  failure: UpstreamUnavailableError | null;
}

// ─── Which address is a company's own site ───────────────────────────────────

/** A first part that only chooses a language or region: "en", "us", "en-gb". Not every two letters: "hp" can be a company. */
const LANGUAGES = "ar|bg|cs|da|de|el|en|es|et|fi|fr|he|hr|hu|it|ja|ko|lt|lv|nb|nl|no|pl|pt|ro|ru|sk|sl|sv|tr|uk|zh";
const LOCALE = new RegExp(`^/(?:(?:${LANGUAGES})(?:[-_][a-z]{2})?|us|gb|eu)`);
const CAREERS_PATHS = new Set(["", "/about", "/about-us", "/company"].flatMap((before) => [
  "careers", "career", "jobs", "join-us", "work-with-us", "vacancies", "openings", "open-positions", "open-roles",
  "karriere", "stellenangebote", "karriär", "karriar", "jobb", "lediga-jobb", "ledige-stillinger", "vacatures", "werken-bij",
  "recrutement", "carrières", "carrieres", "emplois", "empleo", "empleos", "carreiras", "kariera", "työpaikat", "tyopaikat", "rekry",
].map((page) => encodeURI(`${before}/${page}`).toLowerCase())));

/**
 * Whether an address is a website's main address or its careers page, and so
 * speaks for the whole site. Any other path, a query, a "#" part, a user name
 * or a port can choose one company on a site that many share.
 */
export function isMainAddress(address: string): boolean {
  const url = new URL(address);
  if (url.search || url.hash || url.username || url.password || url.port) return false;
  const path = url.pathname.toLowerCase().replace(/\/$/, "").replace(LOCALE, "");
  return path === "" || CAREERS_PATHS.has(path);
}

/** One page under two spellings: http or https, with or without "www." and the last slash. */
const samePage = (a: string, b: string) => {
  const plain = (address: string) => { const url = new URL(address); return `${url.host.replace(/^www\./, "")}${url.pathname.replace(/\/$/, "")}${url.search}${url.hash}`; };
  return plain(a) === plain(b);
};

// ─── Reading ─────────────────────────────────────────────────────────────────

const siteOf = (host: string) => getDomain(host, { allowPrivateDomains: true }) ?? host;

/** A page, or the job-board address a redirect points to, with the last address before it. */
type Read = { kind: "page"; html: string; url: string } | { kind: "board"; address: string; from: string };

const isBoardSystem = (url: string) => isBoardHost(new URL(url).hostname) || parseBoardAddress(url) !== null || otherSystem(new URL(url).hostname) !== null;

/** A redirect to an address that could be another company's page on a shared site. It ends the call. */
class RedirectedElsewhere extends CapabilityRefusalError {
  constructor(from: string, to: string) {
    super(`No confident job board match: ${new URL(from).href.replace(/\/$/, "")} leads to ${to.slice(0, 300)}, which is not the main address or the careers page of a website, so it may be another company's page.`, { field: "company", fix: "Send the main address of the company's own website, such as https://example.com, or the address of its own job board, as 'company'." });
  }
}

async function readPage(start: string, signal: AbortSignal): Promise<Read | null> {
  let url = start;
  for (let hop = 0; ; hop++) {
    const site = `website ${new URL(url).hostname}`;
    try {
      const response = await safeFetch(url, {
        acquisitionMethod: "customer_directed_fetch",
        headers: { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
        maxRedirects: 0,
        returnOnRedirectCap: true,
        signal,
      });
      const next = unfollowedRedirect(response, url);
      if (next) {
        await discardBody(response, "company-open-jobs: redirect");
        if (isBoardSystem(next)) return { kind: "board", address: next, from: url };
        if (hop === MAX_REDIRECTS) throw new Error("Too many redirects");
        url = next;
        continue;
      }
      if (!response.ok) {
        await discardBody(response, "company-open-jobs: page non-2xx");
        assertNotBlockStatus(url, response.status);
        throw targetUnavailable(site, response.status);
      }
      if (!isMainAddress(url) && !samePage(start, url)) {
        await discardBody(response, "company-open-jobs: redirected elsewhere");
        throw new RedirectedElsewhere(start, url);
      }
      const contentType = response.headers.get("content-type") ?? "";
      if (contentType && !/html/i.test(contentType)) {
        await discardBody(response, "company-open-jobs: page is not HTML");
        return null;
      }
      const body = await readBodyWithLimit(response, MAX_CAREERS_PAGE_BYTES, "company", "a company whose web page is");
      return { kind: "page", html: decodePage(body, contentType).html, url };
    } catch (err) {
      if (err instanceof UrlValidationError || err instanceof UpstreamUnavailableError || isCapabilityRefusal(err)) throw err;
      throw targetUnavailable(site, err);
    }
  }
}

/** Links about jobs, the likeliest careers page first: a link that says so, then the shortest path. */
function jobLinks(html: string, pageUrl: string): URL[] {
  const links: Array<{ url: URL; rank: number }> = [];
  for (const tag of openTags(livePage(html), "a")) {
    const href = tag.attr("href");
    if (!href || href.length > MAX_LINK_CHARS || href.startsWith("#") || !URL.canParse(href, pageUrl)) continue;
    const url = new URL(href, pageUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    url.hash = "";
    const text = textOf(tag.inner(), " ");
    const says = OPENINGS.test(text) ? 0 : CAREERS.test(text) ? 1 : CAREERS.test(`${url.hostname}${url.pathname}`.replace(/[./_]/g, " ")) ? 2 : null;
    if (says !== null) links.push({ url, rank: says + url.pathname.split("/").filter(Boolean).length });
  }
  return links.sort((a, b) => a.rank - b.rank).map((link) => link.url);
}

/** `start` is the page the caller named. Reading stops at a page that names a board `isLikely` accepts. */
export async function findBoardOnSite(start: string, isLikely: (board: BoardAddress) => boolean, signal: AbortSignal): Promise<BoardSearch> {
  const limited = AbortSignal.any([signal, AbortSignal.timeout(SITE_TIME_MS)]);
  // safeFetch reads robots.txt outside its signal, and that can take 10 s.
  return withDeadline(search(start, isLikely, limited), limited).catch((err: unknown) => {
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

async function search(start: string, isLikely: (board: BoardAddress) => boolean, signal: AbortSignal): Promise<BoardSearch> {
  const found = new Map<string, { board: BoardAddress; page: string }>();
  const result: Omit<BoardSearch, "found"> = { otherSystem: null, pagesRead: 0, failure: null };
  const sites = new Set([siteOf(new URL(start).hostname)]);
  const read = new Set<string>();
  const queue = [start];

  for (let tried = 0; queue.length && tried < MAX_PAGES;) {
    const next = queue.shift()!;
    if (read.has(new URL(next).href)) continue;
    read.add(new URL(next).href);
    const first = tried++ === 0;
    let page: Read | null;
    try {
      page = await readPage(next, signal);
    } catch (err) {
      // degraded-ok: a page that is not there says nothing; one that may answer next time is kept in `failure`, which the caller throws when no board is confirmed.
      // The page the caller named, a page that is refused, or a site that refuses us: that is the answer.
      if (first || err instanceof RedirectedElsewhere || err instanceof ResourceLimitError || isSiteWideBlock(err) || signal.aborted) throw err;
      if (err instanceof UpstreamUnavailableError && err.retryable) result.failure ??= err;
      continue;
    }
    if (!page) continue;
    const from = page.kind === "board" ? page.from : page.url;
    const source = page.kind === "board" ? page.address : page.html;
    for (const board of boardsInSource(source)) if (!found.has(boardUrl(board))) found.set(boardUrl(board), { board, page: from });
    result.otherSystem ??= otherSystemInSource(source);
    if (page.kind === "page") {
      result.pagesRead++;
      read.add(new URL(page.url).href);
      // A company that moved to a new domain has its careers pages there.
      if (first) sites.add(siteOf(new URL(page.url).hostname));
    }
    if ([...found.values()].some(({ board }) => isLikely(board))) break;
    if (page.kind === "board") continue;
    const links = jobLinks(page.html, page.url).filter((url) => sites.has(siteOf(url.hostname)) && !isBoardSystem(url.href) && !read.has(url.href));
    queue.unshift(...[...new Set(links.map((url) => url.href))].slice(0, 2));
    if (first && !links.length) queue.push(...["/careers", "/jobs"].map((path) => new URL(path, from).href));
  }
  return { ...result, found: [...found.values()] };
}
