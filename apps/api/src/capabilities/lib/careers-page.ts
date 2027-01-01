/**
 * The job board a company's own website leads to, for company-open-jobs.
 *
 * Reads the page the caller names, then the careers pages it links to on the
 * same site, at most MAX_PAGES in all. Every read goes through safeFetch as a
 * customer-directed page read: Strale's own user agent, robots.txt of each
 * host, the blocklist, and a stop at a refusal, login, rate limit or challenge
 * page. A redirect is followed one step at a time, and not to a job-board
 * system: its address is the answer. Nothing on a page is kept but the address
 * of a board.
 */
import { getDomain } from "tldts";
import { isCapabilityRefusal } from "../../lib/capability-refusal.js";
import { MAX_FETCHED_HTML_BYTES, readBodyWithLimit } from "../../lib/resource-limits.js";
import { discardBody, safeFetch, unfollowedRedirect } from "../../lib/safe-fetch.js";
import { assertNotBlockStatus, isSiteWideBlock } from "../../lib/site-access.js";
import { targetUnavailable, UpstreamUnavailableError } from "../../lib/upstream-result.js";
import { UrlValidationError } from "../../lib/url-validator.js";
import { livePage, openTags, textOf } from "./html-tags.js";
import { boardsInSource, otherSystem, parseBoardAddress, uniqueBoards, type BoardAddress } from "./job-boards.js";
import { decodePage } from "./page-charset.js";

const MAX_PAGES = 4;
const MAX_REDIRECTS = 3;
const SITE_TIME_MS = 9_000;

const CAREERS = /\b(?:careers?|jobs?|join(?:[ -]?(?:us|our[ -]team|the[ -]team))|hiring|vacanc(?:y|ies)|work[ -](?:with|for|at)[ -]\w+|karriere|stellenangebote|karri[aä]r|jobba|lediga[ -]jobb|ledige[ -]stillinger|vacatures?|werken[ -]bij|recrutement|carri[eè]res?|emplois?|empleos?|trabaja|lavora|carreiras?|kariera|ty[oö]paikat|rekry)\b/i;
const OPENINGS = /\b(?:open(?:[ -](?:roles?|positions?|jobs?))|openings?|(?:all|see|view|search|current|explore|browse)[ -](?:\w+[ -]){0,2}(?:jobs?|roles?|positions?|openings?)|positions?|roles?)\b/i;

/** A page about the jobs of companies it has invested in, which are not its own. */
const PORTFOLIO = /\bportfolio/i;
/** A news item, story or case study, by its address. "how-steve-jobs-built-apple" is one; "work-with-us" is not. */
const ARTICLE_FOLDER = /^(?:blogs?|news(?:room)?|articles?|stor(?:y|ies)|posts?|press(?:-releases?)?|insights|magazine|podcasts?|events|case-stud(?:y|ies)|customers?|(?:19|20)\d{2})$/i;
const ARTICLE_WORDS = 5;
/** A link with a longer text is a card or a headline, not a menu entry. */
const MENU_TEXT = 40;

export interface BoardSearch {
  boards: BoardAddress[];
  /** The page that led to them. */
  foundOn: string | null;
  /** True when that page is on another site than the one asked for. */
  otherSite: boolean;
  /** A job-board system the site leads to that this tool does not read. */
  otherSystem: string | null;
  /** Pages that answered. An address that was tried and is not there is not one. */
  pagesRead: number;
  /** A careers page that did not answer, so that "no board" is not certain. */
  failure: unknown;
}

const siteOf = (host: string) => getDomain(host, { allowPrivateDomains: true }) ?? host;

/** A page, or the job-board address a redirect points to, with the last address before it. */
type Read = { kind: "page"; html: string; url: string } | { kind: "board"; address: string; from: string };

const isBoardSystem = (url: string) => parseBoardAddress(url) !== null || otherSystem(new URL(url).hostname) !== null;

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
      const contentType = response.headers.get("content-type") ?? "";
      if (contentType && !/html/i.test(contentType)) {
        await discardBody(response, "company-open-jobs: page is not HTML");
        return null;
      }
      const body = await readBodyWithLimit(response, MAX_FETCHED_HTML_BYTES, "company", "a company whose web page is");
      return { kind: "page", html: decodePage(body, contentType).html, url };
    } catch (err) {
      if (err instanceof UrlValidationError || err instanceof UpstreamUnavailableError || isCapabilityRefusal(err)) throw err;
      throw targetUnavailable(site, err);
    }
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
 * boards. On a careers page reached through a short link or at its usual
 * address, any mention counts. Articles and portfolio pages are not opened:
 * the boards they name are other companies'.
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
  const result: BoardSearch = { boards: [], foundOn: null, otherSite: false, otherSystem: null, pagesRead: 0, failure: null };
  const askedSite = siteOf(new URL(start).hostname);
  // A company that moved to a new domain has its careers pages there.
  const sites = new Set([askedSite]);
  const found = (boards: BoardAddress[], foundOn: string): BoardSearch =>
    ({ ...result, boards, foundOn, otherSite: siteOf(new URL(foundOn).hostname) !== askedSite });
  const read = new Set<string>();
  const startUrl = new URL(start);
  const queue: Array<{ url: string; careers: boolean; guess: boolean }> = [{ url: start, careers: isCareers(startUrl, "") && !namesOthers(startUrl, ""), guess: false }];

  for (let tried = 0; queue.length && tried < MAX_PAGES;) {
    const next = queue.shift()!;
    if (read.has(new URL(next.url).href)) continue;
    read.add(new URL(next.url).href);
    const first = tried++ === 0;
    let page: Read | null;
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
    if (page.kind === "board") {
      const board = parseBoardAddress(page.address);
      if (board) return found([board], page.from);
      return { ...result, otherSystem: otherSystem(new URL(page.address).hostname) };
    }
    const landed = new URL(page.url);
    // Sent back to a page already read, such as the home page.
    if (!first && landed.href !== new URL(next.url).href && read.has(landed.href)) continue;
    read.add(landed.href);
    result.pagesRead++;
    if (first) sites.add(siteOf(landed.hostname));
    const careers = next.careers && !(next.guess && !isCareers(landed, "")) && !PORTFOLIO.test(titleOf(page.html)) && !namesOthers(landed, "");
    const jobLinks = linksOf(page.html, page.url).filter((l) => isCareers(new URL(l.url), l.text) || (careers && OPENINGS.test(l.text)))
      .filter((l) => !namesOthers(new URL(l.url), l.text));
    const boards = uniqueBoards([
      ...jobLinks.flatMap((l) => parseBoardAddress(l.url) ?? []),
      ...(careers ? boardsInSource(page.html) : []),
    ]);
    if (boards.length) return found(boards, page.url);
    result.otherSystem = jobLinks.map((l) => otherSystem(new URL(l.url).hostname)).find(Boolean) ?? null;
    if (result.otherSystem) return result;

    const onSite = jobLinks.filter((l) => sites.has(siteOf(new URL(l.url).hostname)) && !read.has(l.url)).sort((a, b) => rank(a) - rank(b));
    const menu = onSite.filter((l) => l.text.length <= MENU_TEXT);
    for (const link of menu.slice(0, 2).reverse()) queue.unshift({ url: link.url, careers: true, guess: false });
    if (first && !careers && !menu.length) {
      for (const path of ["/careers", "/jobs"]) queue.push({ url: new URL(path, page.url).href, careers: true, guess: true });
    }
    // A card or headline may still lead to the careers page, but what its page names needs a link about jobs.
    for (const link of onSite.filter((l) => l.text.length > MENU_TEXT).slice(0, 1)) queue.push({ url: link.url, careers: false, guess: false });
  }
  return result;
}

const titleOf = (html: string) => textOf(openTags(livePage(html), "title")[0]?.inner() ?? "", " ");
const wordsOf = (url: URL) => decodedPath(url).replace(/[/_]/g, " ");
const speaksOfJobs = (text: string) => CAREERS.test(text.replace(/\bsteve[ -]jobs\b/gi, " "));

function decodedPath(url: URL): string {
  try {
    return decodeURIComponent(url.pathname);
  } catch {
    // degraded-ok: a broken percent sign; the path is used as it is written.
    return url.pathname;
  }
}

/** A job-board system's own address says "jobs" whoever's board it is, so there the link's text decides. */
const isCareers = (url: URL, text: string) => isBoardSystem(url.href) ? speaksOfJobs(text) || OPENINGS.test(text)
  : speaksOfJobs(text) || speaksOfJobs(url.hostname.replaceAll(".", " ")) || speaksOfJobs(wordsOf(url));

/** An article or a portfolio page: a board named there is most likely another company's. */
function namesOthers(url: URL, text: string): boolean {
  if (PORTFOLIO.test(text)) return true;
  if (isBoardSystem(url.href)) return false;
  const path = decodedPath(url).split("/").filter(Boolean);
  return PORTFOLIO.test(`${url.hostname} ${wordsOf(url)}`) || path.some((part) => ARTICLE_FOLDER.test(part))
    || (path.at(-1) ?? "").split("-").filter((word) => /^\p{L}/u.test(word)).length >= ARTICLE_WORDS;
}

/** "Careers" or "Open roles" on its own before a deeper page that mentions jobs. */
const rank = (link: Link) => (OPENINGS.test(link.text) ? 0 : 1) + Math.min(new URL(link.url).pathname.split("/").filter(Boolean).length, 6);
