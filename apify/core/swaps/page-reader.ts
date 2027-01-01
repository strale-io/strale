/**
 * Reads a page as the site sends it, with one plain request.
 *
 * In the API this file's place is taken by a rendering service. An Actor for
 * plain pages has no browser, so what a page adds with JavaScript is not seen.
 * The rules are the same: safeFetch, the API's own, judges the blocklist,
 * robots.txt, private addresses and every redirect, and stops at a bot check.
 */
import { decodePage } from "../../../apps/api/src/capabilities/lib/page-charset.js";
import { readBodyWithLimit } from "../../../apps/api/src/lib/resource-limits.js";
import { discardBody, safeFetch } from "../../../apps/api/src/lib/safe-fetch.js";
import { looksLikeJsChallenge } from "../../../apps/api/src/lib/site-access.js";
import { Failure, httpFailure } from "../failures.js";

export const MAX_PAGE_BYTES = 8 * 1024 * 1024;
const PAGE_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 10;
/** The checks of one address follow each other within seconds; after that the page is read again. */
const KEEP_MS = 60_000;

export interface PageRead {
  html: string;
  finalUrl: string;
  status: number;
  redirects: number;
  /** From the first request to the headers of the last answer. Reading robots.txt is not counted. */
  responseMs: number;
  /** The HTML after decompression. */
  bytes: number;
}

const kept = new Map<string, { page: Promise<PageRead>; until: number }>();

/** One page, read once however many checks ask for it. */
export function readPage(url: string): Promise<PageRead> {
  const now = Date.now();
  for (const [key, entry] of kept) if (entry.until <= now) kept.delete(key);
  const hit = kept.get(url);
  if (hit) return hit.page;
  const entry = { page: load(url), until: now + KEEP_MS };
  kept.set(url, entry);
  entry.page.then(
    // A check that is given the final address gets the same page.
    ({ finalUrl }) => { kept.set(finalUrl, entry); },
    () => { kept.delete(url); },
  );
  return entry.page;
}

/** Done with an address: its page no longer takes memory. */
export function forgetPage(url: string): void {
  const entry = kept.get(url);
  for (const [key, other] of kept) if (other === entry) kept.delete(key);
}

async function load(url: string): Promise<PageRead> {
  let responseMs = 0;
  let requests = 0;
  const response = await safeFetch(url, {
    acquisitionMethod: "customer_directed_fetch",
    headers: { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
    maxRedirects: MAX_REDIRECTS,
    siteTimeoutMs: PAGE_TIMEOUT_MS,
    onRequestTiming: (ms) => { responseMs += ms; requests++; },
  });
  if (!response.ok) {
    await discardBody(response, "page not served");
    throw httpFailure(response.status);
  }
  const contentType = response.headers.get("content-type") ?? "";
  const type = contentType.split(";")[0]!.trim().toLowerCase();
  if (type && type !== "text/html" && type !== "application/xhtml+xml") {
    await discardBody(response, "not a web page");
    throw new Failure("not_a_web_page");
  }
  const body = await readBodyWithLimit(response, MAX_PAGE_BYTES, "url", "a page whose HTML is");
  const { html } = decodePage(body, contentType);
  if (looksLikeJsChallenge(html)) throw new Failure("bot_check_page");
  if (html.trim() === "") throw new Failure("no_readable_text");
  return { html, finalUrl: response.url || url, status: response.status, redirects: requests - 1, responseMs, bytes: body.length };
}

/** The name the checks in apps/api import. */
export async function fetchRenderedHtml(url: string): Promise<string> {
  return (await readPage(url)).html;
}

/** page-speed-test asks where its browser is. lighthouse-engine.ts starts one itself and only needs a valid address. */
export function getBrowserlessConfig(): { url: string; key: string } {
  return { url: "http://browser.invalid", key: "none" };
}
