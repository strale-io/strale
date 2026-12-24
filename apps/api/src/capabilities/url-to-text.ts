import { registerCapability, type CapabilityInput } from "./index.js";
import { toFetchUrl } from "../lib/target-input.js";
import { assertNotBlockStatus } from "../lib/site-access.js";
import { discardBody, safeFetch } from "../lib/safe-fetch.js";
import { MAX_FETCHED_HTML_BYTES, readBodyWithLimit } from "../lib/resource-limits.js";
import { validateUrl } from "../lib/url-validator.js";
import { inputRefusal, isCapabilityRefusal } from "../lib/capability-refusal.js";
import { targetUnavailable } from "../lib/upstream-result.js";
import { readPdfText } from "./lib/pdf-text.js";

/**
 * Media types this tool cannot turn into text. A missing or unlisted type is
 * read as before: callers also use this tool on JSON and plain-text endpoints.
 */
const BINARY_TYPE_RE = /^(?:image|audio|video|font)\/|^application\/(?:zip|gzip|x-tar|x-7z-compressed|x-rar-compressed|msword|vnd\.(?:ms-|openxmlformats-officedocument\.|oasis\.opendocument\.))/i;
/** `image/svg+xml`, `application/vnd.api+json` and their kin are text. */
const TEXT_SUFFIX_RE = /\+(?:json|xml)$/i;

/**
 * More NUL characters than this in a decoded body means it was not text.
 * `application/octet-stream` is not refused on its header, because servers use
 * it for plain-text downloads too; the body decides.
 */
const MAX_STRAY_NULS = 16;

const PDF_TYPE_RE = /^application\/(?:x-)?pdf$/i;
/** How a PDF starts, after a UTF-8 byte-order mark or white space if a server added one. */
const PDF_START_RE = /^(?:\xef\xbb\xbf)?[\0\t\n\f\r ]*%PDF-/;
/** PDF readers look for that start in the first kilobyte. */
const PDF_START_BYTES = 1024;

// Lightweight text extraction — HTTP GET only, no Browserless
registerCapability("url-to-text", async (input: CapabilityInput) => {
  const url = ((input.url as string) ?? (input.task as string) ?? "").trim();
  if (!url) throw new Error("'url' is required.");

  const fullUrl = toFetchUrl(url);
  await validateUrl(fullUrl);

  // The caller's own page: a network failure or an error status there is the
  // target's, so it is reported as such (unbilled, not counted against this
  // tool) instead of as a raw network error that reads as ours.
  const site = `website ${new URL(fullUrl).hostname}`;
  let response: Response;
  try {
    response = await safeFetch(fullUrl, {
      headers: {
        "User-Agent": "Strale/1.0 (text extractor; admin@strale.io)",
        Accept: "text/html,application/xhtml+xml,*/*",
      },
      // redirect handling: safeFetch follows up to 3 hops with per-hop re-validation
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    if (isCapabilityRefusal(err)) throw err;
    throw targetUnavailable(site, err);
  }

  if (!response.ok) {
    // Nothing below reads the body (#434). Cancel it rather than leaving
    // it to pin the keep-alive connection until GC.
    await discardBody(response, "url-to-text: non-2xx");
    // A 401/403/407/429 is the site refusing automated access: the target's
    // rule, not a fault of ours (and not a bad address).
    assertNotBlockStatus(fullUrl, response.status);
    throw targetUnavailable(site, response.status);
  }
  // A binary body decoded as text is not a page's text, and its NUL bytes
  // cannot be stored: on 2026-11-19 three paid calls for PDFs failed on the
  // database write. A PDF is read for its text layer; other binaries are
  // refused before reading.
  const contentType = (response.headers.get("content-type") ?? "").split(";")[0].trim();
  const typedAsPdf = PDF_TYPE_RE.test(contentType);
  if (BINARY_TYPE_RE.test(contentType) && !TEXT_SUFFIX_RE.test(contentType)) {
    await discardBody(response, "url-to-text: binary content type");
    throw inputRefusal(
      `'url' must be a web page or text document; this URL returns ${contentType.slice(0, 60)}.`,
      "url",
      "Send 'url' as the address of a web page or plain-text document.",
    );
  }
  // The site can still stall or drop the connection halfway through the page.
  const body = await readBodyWithLimit(response, MAX_FETCHED_HTML_BYTES, "url", typedAsPdf ? "a PDF that is" : "a page whose HTML is").catch((err: unknown) => {
    throw isCapabilityRefusal(err) ? err : targetUnavailable(site, err);
  });
  // Servers also send PDFs as text/plain, octet-stream or with no type at all.
  if (typedAsPdf || PDF_START_RE.test(body.subarray(0, PDF_START_BYTES).toString("latin1"))) {
    return pdfResult(body, fullUrl);
  }
  const raw = new TextDecoder("utf-8").decode(body);
  // U+0000 is valid in a JS string and not storable in a Postgres text or
  // jsonb value: one NUL in the output fails the write for the whole call.
  const withoutNuls = raw.replaceAll("\u0000", "");
  if (raw.length - withoutNuls.length > MAX_STRAY_NULS) {
    throw inputRefusal(
      "'url' must be a web page or text document; this URL returns binary data.",
      "url",
      "Send 'url' as the address of a web page or plain-text document.",
    );
  }
  const html = withoutNuls;

  // Extract metadata from HTML
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1].trim()) : "";

  const descMatch = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)/i)
    ?? html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["']/i);
  const metaDescription = descMatch ? decodeEntities(descMatch[1].trim()) : null;

  const langMatch = html.match(/<html[^>]*lang=["']([^"']+)/i);
  const language = langMatch ? langMatch[1].trim() : null;

  // Strip to text
  let text = html;
  text = text.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "");
  text = text.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "");
  text = text.replace(/<nav[^>]*>[\s\S]*?<\/nav>/gi, "");
  text = text.replace(/<footer[^>]*>[\s\S]*?<\/footer>/gi, "");
  text = text.replace(/<\/?(p|div|tr|td|th|li|h[1-6]|dt|dd|section|br|hr)[^>]*>/gi, "\n");
  text = text.replace(/<[^>]+>/g, " ");
  text = tidy(decodeEntities(text)).slice(0, 50000);

  return {
    output: {
      text: storable(text),
      title: storable(title),
      meta_description: metaDescription === null ? null : storable(metaDescription),
      language,
      url: fullUrl,
    },
    provenance: { source: "http-get", fetched_at: new Date().toISOString() },
  };
});

/** The text layer of a PDF, with how much of the document it covers. */
async function pdfResult(body: Buffer, url: string) {
  const pdf = await readPdfText(body);
  return {
    output: {
      text: storable(tidy(pdf.text)),
      title: storable(pdf.title ?? ""),
      meta_description: null,
      language: pdf.language === null ? null : storable(pdf.language),
      url,
      source_type: "pdf",
      page_count: pdf.pageCount,
      pages_read: pdf.pagesRead,
      pages_without_text: pdf.pagesWithoutText,
      pages_incomplete: pdf.pagesIncomplete,
      truncated: pdf.cut || pdf.pagesRead < pdf.pageCount || pdf.pagesIncomplete > 0,
    },
    provenance: { source: "http-get", extraction: "pdf-text-layer", fetched_at: new Date().toISOString() },
  };
}

/** Collapse runs of spaces and blank lines. */
function tidy(text: string): string {
  return text.replace(/[ \t]+/g, " ").replace(/\n\s*\n/g, "\n").trim();
}

/**
 * Drop what Postgres cannot store in text or jsonb: U+0000 and lone
 * surrogates. Applied to the finished fields, because entity decoding runs
 * after the body check and `&#0;` or `&#55357;` would put one back.
 */
function storable(s: string): string {
  return s.replace(/\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
}

function decodeEntities(s: string): string {
  return s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\u00a0/g, " ");
}
