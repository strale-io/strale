import { isAscii, isUtf8 } from "node:buffer";
import { registerCapability, type CapabilityInput } from "./index.js";
import { toFetchUrl } from "../lib/target-input.js";
import { assertNotBlockStatus } from "../lib/site-access.js";
import { discardBody, safeFetch } from "../lib/safe-fetch.js";
import { MAX_FETCHED_HTML_BYTES, readBodyWithLimit } from "../lib/resource-limits.js";
import { validateUrl } from "../lib/url-validator.js";
import { inputRefusal, isCapabilityRefusal } from "../lib/capability-refusal.js";
import { targetUnavailable } from "../lib/upstream-result.js";
import { isFeed, readFeedText, rootName } from "./lib/feed-text.js";
import { decodePage } from "./lib/page-charset.js";
import { linkBase, outputBudget } from "./lib/absolute-link.js";
import { CLOSED_REFERENCE, decode, plainText, readPageText } from "./lib/page-text.js";
import { readPdfText } from "./lib/pdf-text.js";
import { blockContent, htmlLang, metaDescriptionContent, removeBlocks, replaceTags } from "./lib/strip-tags.js";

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

/** The text returned by one call. The rest is asked for with `start`. */
const MAX_TEXT_CHARS = 50_000;

/** "text" is the whole page, menus included: what this tool has always returned. The other two leave out what surrounds the content. */
const FORMATS = ["text", "main_text", "markdown"] as const;
type Format = (typeof FORMATS)[number];

/**
 * The largest page main_text and markdown are made from. The page is read on
 * the API's own thread: markup written to be slow takes about as long at this
 * size as the whole text of a page of MAX_FETCHED_HTML_BYTES does.
 */
const MAX_FORMATTED_CHARS = 4 * 1024 * 1024;

function formatOf(value: unknown): Format {
  if (value === undefined || value === null || value === "") return "text";
  const wanted = typeof value === "string" ? value.trim().toLowerCase() : "";
  const format = FORMATS.find(known => known === (wanted === "md" ? "markdown" : wanted));
  if (format) return format;
  throw inputRefusal(
    `'format' must be one of: ${FORMATS.join(", ")}.`,
    "format",
    "Send 'format' as text (the whole page), main_text (the main content) or markdown (the main content as Markdown), or leave it out for text.",
  );
}

function startOf(value: unknown): number {
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) return 0;
  const start = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  if (Number.isSafeInteger(start) && start >= 0) return start;
  throw inputRefusal(
    "'start' must be a whole number, 0 or higher.",
    "start",
    "Send 'start' as the next_start of the answer before, or leave it out to read from the beginning.",
  );
}

/** One call's part of a page's text, and where the next one begins. */
function partOf(text: string, start: number, isCut: boolean) {
  if (start > 0 && start >= text.length) {
    throw inputRefusal(
      `'start' is past the end: the text of this page has ${text.length} characters.`,
      "start",
      "Send 'start' as a lower number, such as the next_start of the answer before, or leave it out to read from the beginning.",
    );
  }
  let end = Math.min(start + MAX_TEXT_CHARS, text.length);
  // Never between the two halves of one character.
  if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end--;
  const hasMore = end < text.length;
  return { text: storable(text.slice(start, end)), truncated: hasMore || isCut, total_characters: text.length, next_start: hasMore ? end : null };
}

/**
 * Main content with less than this share of the page's text is not trusted:
 * the page marks its own content as hidden or as a menu. Of 20 large sites'
 * pages read on 2027-01-01, none kept less than 36%.
 */
const MIN_MAIN_SHARE = 0.2;

/** Is this body a web page, and not JSON, Markdown or another text file? Servers leave the type out or get it wrong, so the body counts too. */
const isMarkup = (contentType: string, body: string) =>
  contentType === "" || /html|xml/i.test(contentType) || /^\s*<(?:!doctype|html|head|body|\?xml)/i.test(body);

// Lightweight text extraction — HTTP GET only, no Browserless
registerCapability("url-to-text", async (input: CapabilityInput) => {
  const format = formatOf(input.format);
  const start = startOf(input.start);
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
    if (start > 0) {
      throw inputRefusal(
        "'start' works for web pages and text documents; this URL returns a PDF, of which the first 50,000 characters are read.",
        "start",
        "Send 'start' as 0 or leave it out for a PDF. To read up to 50 pages of one, use document-ocr.",
      );
    }
    return pdfResult(body, fullUrl);
  }
  const raw = pageOf(body, response.headers.get("content-type") ?? "");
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
  const rawTitle = blockContent(html, "title");
  const title = rawTitle === null ? "" : decodeEntities(rawTitle.trim());

  const description = metaDescriptionContent(html);
  const metaDescription = description === null ? null : decodeEntities(description.trim());

  const language = htmlLang(html)?.trim() ?? null;

  const content = contentOf(html, contentType, format, response.url || fullUrl);
  // A call without a format returns what it always has, an empty text included.
  if (content.text === "" && format !== "text") {
    throw inputRefusal(
      "'url' must be a page with text; this page has none as the server sends it, or only a title or a part for browsers without JavaScript.",
      "url",
      "Send 'url' as a page that holds its text without JavaScript, or use url-to-markdown, which runs the page's scripts. To read the part for browsers without JavaScript, leave 'format' out.",
    );
  }
  const part = partOf(content.text, start, content.isCut ?? false);

  return {
    output: {
      text: part.text,
      truncated: part.truncated,
      total_characters: part.total_characters,
      next_start: part.next_start,
      format: content.format,
      title: storable(title),
      meta_description: metaDescription === null ? null : storable(metaDescription),
      language,
      url: fullUrl,
    },
    provenance: { source: "http-get", fetched_at: new Date().toISOString() },
  };
});

/** All the text of the page, menus included. */
function wholeText(html: string): string {
  let text = html;
  for (const tag of ["script", "style", "nav", "footer"]) text = removeBlocks(text, tag);
  text = replaceTags(text, /<\/?(p|div|tr|td|th|li|h[1-6]|dt|dd|section|br|hr)[^>]*>/gi, "\n");
  text = replaceTags(text, /<[^>]+>/g, " ");
  return tidy(decodeEntities(text));
}

/** The body as text. Servers name the wrong character set, so bytes that are UTF-8 are read as UTF-8 whatever it says. */
function pageOf(body: Buffer, contentType: string): string {
  return !isAscii(body) && isUtf8(body) ? body.toString("utf8") : decodePage(body, contentType).html;
}

/** How much of a Markdown text is words: the addresses of its links are not. */
const wordChars = (text: string) => text.replace(/\]\([^)\s]*|<https?:[^>\s]*/g, "").length;

/** The page in the format asked for, the format it came out in, and whether its end was left out for its length. */
function contentOf(body: string, contentType: string, format: Format, address: string): { text: string; format: Format; isCut?: boolean } {
  if (format === "text") return { text: wholeText(body), format };
  // A body that is not a web page is its own main content, as it stands.
  if (!isMarkup(contentType, body)) return { text: plainText(body).text, format };
  if (body.length > MAX_FORMATTED_CHARS) {
    throw inputRefusal(
      "'format' must be text for a page this large: main_text and markdown read pages of at most 4 MiB.",
      "format",
      "Send 'format' as text, or leave it out, to get all the text of this page.",
    );
  }
  const base = linkBase(address);
  const budget = outputBudget();
  const root = rootName(body);
  const isXml = root !== "html" && ((/xml/i.test(contentType) && !/html/i.test(contentType)) || /^\s*<\?xml/i.test(body));
  const main = isFeed(root) ? readFeedText(body, base, budget, format === "markdown") ?? ""
    : isXml ? "" : readPageText(body, { whole: true, budget, ...(format === "markdown" ? { markdownFrom: base } : {}) }).text;
  // A title, and what a browser without JavaScript shows, are not the text of a page.
  if (main === "" && !isXml && wholeText(removeBlocks(removeBlocks(body, "title"), "noscript")) === "") return { text: "", format };
  const whole = wholeText(body);
  const isLost = main === "" || (!isFeed(root) && !budget.cut && wordChars(main) < whole.length * MIN_MAIN_SHARE);
  return isLost ? { text: whole, format: "text" } : { text: main, format, isCut: budget.cut };
}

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

/**
 * Only references with their semicolon: this tool also reads JSON and plain
 * text, where "&copy=" is part of an address. A character written as the two
 * numbers of its surrogate pair is put together here; the HTML standard would
 * make two question marks of it.
 */
function decodeEntities(s: string): string {
  const joined = s.replace(/&#(\d{1,5});/g, (reference, digits: string) => {
    const code = Number(digits);
    return code === 0 || (code >= 0xd800 && code <= 0xdfff) ? String.fromCharCode(code) : reference;
  });
  return decode(joined, CLOSED_REFERENCE).replace(/\u00a0/g, " ").replaceAll("\uFEFF", "");
}
