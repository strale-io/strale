import { registerCapability, type CapabilityInput } from "./index.js";
import { toFetchUrl } from "../lib/target-input.js";
import { discardBody, safeFetch } from "../lib/safe-fetch.js";
import { readPageHtml } from "../lib/resource-limits.js";
import { assertNotBlockStatus } from "../lib/site-access.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { targetUnavailable } from "../lib/upstream-result.js";
import { UrlValidationError } from "../lib/url-validator.js";
import { METADATA_SCAN_LIMIT, stripHtmlComments, stripScriptAndStyleBlocks } from "../lib/company-enrich/structured-metadata.js";
import { withBreaks, type Reading } from "./lib/page-metadata/breaks.js";
import { pageText, readHeadValues, type PageText } from "./lib/page-metadata/head-values.js";
import { readBase, readHreflang } from "./lib/page-metadata/hreflang.js";
import { readJsonLd, readStructuredData } from "./lib/page-metadata/structured-data.js";

// Extract metadata via HTTP GET — no Browserless needed
registerCapability("meta-extract", async (input: CapabilityInput) => {
  const url = ((input.url as string) ?? (input.task as string) ?? "").trim();
  if (!url) throw new Error("'url' is required.");

  const fullUrl = toFetchUrl(url);

  // The caller's own page. Its failures are the caller's target: unbilled and
  // never counted against this capability; a site that refuses automated
  // access (401, 403, 407, 429) is a refusal, as for og-image-check
  // (promise-audit T1 follow-up 44).
  const site = `website ${hostOf(fullUrl)}`;
  let response: Response;
  try {
    // F-0-006: safeFetch validates + re-validates on each redirect hop, and
    // sends Strale's honest user agent for a page read.
    response = await safeFetch(fullUrl, {
      headers: { Accept: "text/html,*/*" },
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    // The caller's URL failing Strale's URL guard is their input, as before.
    if (err instanceof UrlValidationError || isCapabilityRefusal(err)) throw err;
    throw targetUnavailable(site, err);
  }

  if (!response.ok) {
    // Nothing below reads the body (#434). Cancel it rather than leaving
    // it to pin the keep-alive connection until GC.
    await discardBody(response, "meta-extract: non-2xx");
    assertNotBlockStatus(fullUrl, response.status);
    throw targetUnavailable(site, response.status);
  }
  let html: string;
  try {
    html = await readPageHtml(response);
  } catch (err) {
    // The connection dropped or timed out mid-body. A size cap is a refusal.
    if (isCapabilityRefusal(err)) throw err;
    throw targetUnavailable(site, err);
  }

  const limitsReached: string[] = [];
  const page = pageText(html);
  const values = await withBreaks(readHeadValues(page, fullUrl, limitsReached));
  const jsonLd = await withBreaks(readJsonLd(page, limitsReached));

  // Read as a browser would: without comments, and links not from scripts.
  if (html.length > METADATA_SCAN_LIMIT) {
    limitsReached.push(`hreflang and structured_data: only the first ${METADATA_SCAN_LIMIT.toLocaleString("en-US")} characters of the page are read.`);
  }
  const live = pageText(stripHtmlComments(html.slice(0, METADATA_SCAN_LIMIT)));
  const markup = await withBreaks(withoutScripts(live.html));
  const pageAddress = response.url || fullUrl;
  const base = await withBreaks(readBase(markup, pageAddress));
  const hreflang = await withBreaks(readHreflang(markup, pageAddress, base, limitsReached));
  const structuredData = await withBreaks(readStructuredData(live, base, limitsReached));

  return {
    output: {
      url: fullUrl,
      title: values.title,
      description: values.description,
      canonical_url: values.canonical_url,
      language: values.language,
      favicon: values.favicon,
      og: values.og,
      twitter: values.twitter,
      json_ld: jsonLd,
      feeds: values.feeds,
      robots: values.robots,
      hreflang,
      structured_data: structuredData,
      limits_reached: limitsReached,
    },
    provenance: { source: "http-get", fetched_at: new Date().toISOString() },
  };
});

function* withoutScripts(html: string): Reading<PageText> {
  const text = stripScriptAndStyleBlocks(html);
  yield;
  return pageText(text);
}

function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : "unknown";
}
