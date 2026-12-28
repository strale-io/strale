/**
 * url-to-text and web-extract read a page's text, title and meta values with
 * linear scans. These tests pin them to the regular expressions they replaced:
 * same page in, same text out.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

const { safeFetchMock, fetchRenderedHtml } = vi.hoisted(() => ({
  safeFetchMock: vi.fn(),
  fetchRenderedHtml: vi.fn(),
}));

vi.mock("../../lib/safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/safe-fetch.js")>()),
  safeFetch: safeFetchMock,
}));
vi.mock("../../lib/url-validator.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/url-validator.js")>()),
  validateUrl: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./browserless-extract.js", () => ({ fetchRenderedHtml }));
vi.mock("./llm-extract.js", () => ({
  extractJsonWithLlm: vi.fn(async ({ prompt }: { prompt: string }) => ({ prompt })),
}));

import { getDirectExecutor } from "../index.js";
import { fenceUntrusted } from "./llm-structured.js";
import "../url-to-text.js";
import "../web-extract.js";

beforeAll(() => {
  process.env.BROWSERLESS_URL = "https://chromium.test";
  process.env.BROWSERLESS_API_KEY = "test-token";
  process.env.ANTHROPIC_API_KEY = "test-key";
});

// ── The replaced regular expressions, as they were ─────────────────────────

function decode(s: string): string {
  return s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\u00a0/g, " ");
}
const storable = (s: string) =>
  s.replace(/\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");

function oldUrlToText(html: string) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decode(titleMatch[1]!.trim()) : "";
  const descMatch = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)/i)
    ?? html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["']/i);
  const meta = descMatch ? decode(descMatch[1]!.trim()) : null;
  const langMatch = html.match(/<html[^>]*lang=["']([^"']+)/i);
  let text = html;
  text = text.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "");
  text = text.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "");
  text = text.replace(/<nav[^>]*>[\s\S]*?<\/nav>/gi, "");
  text = text.replace(/<footer[^>]*>[\s\S]*?<\/footer>/gi, "");
  text = text.replace(/<\/?(p|div|tr|td|th|li|h[1-6]|dt|dd|section|br|hr)[^>]*>/gi, "\n");
  text = text.replace(/<[^>]+>/g, " ");
  text = decode(text);
  text = text.replace(/[ \t]+/g, " ").replace(/\n\s*\n/g, "\n").trim().slice(0, 50000);
  return {
    text: storable(text),
    title: storable(title),
    meta_description: meta === null ? null : storable(meta),
    language: langMatch ? langMatch[1]!.trim() : null,
  };
}

function oldWebExtract(page: string) {
  let html = page.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "");
  html = html.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "");
  html = html.replace(/<svg[^>]*>[\s\S]*?<\/svg>/gi, "");
  const titleMatch = html.match(/<title[^>]*>([^<]*)<\/title>/i);
  const title = titleMatch ? titleMatch[1]!.trim() : "";
  const text = html
    .replace(/<\/?(p|div|tr|li|h[1-6]|article|section|header|footer|main|nav|blockquote)[^>]*>/gi, "\n")
    .replace(/<\/?(td|th)[^>]*>/gi, "\t")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#\d+;/g, " ")
    .replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return { title, text };
}

// ── Pages ──────────────────────────────────────────────────────────────────

const SAMPLES = [
  `<!DOCTYPE html><html lang="sv"><head><title> Nordvik &amp; Co </title><meta charset="utf-8"><meta name="description" content="Tools &#38; parts"><style>p{color:red}</style></head><body><nav><a href="/">Home</a></nav><h1>Hello</h1><p>One<br/>two<br >three</p><table><tr><th>a</th><td>b</td></tr></table><script>if (a < b) {}</script><footer>(c)</footer></body></html>`,
  `<HTML LANG='en-GB'><TITLE data-x="1">Upper</TITLE><META CONTENT='reversed > order' NAME='description'><BODY><SCRIPT type="module">x</SCRIPT ><script>y</script><p>kept</BODY></HTML>`,
  `<meta name="description" content=""><meta name="description" content="second"><meta content="x" name="other"><title></title><title>later</title>`,
  `<meta name="description" data-a="1" content="first" content="last" name="description"><html data-lang="no" lang="fi">`,
  `<meta content="one" content="two" name="description" name="description"><meta content="a>b" data-y="<" name="description">`,
  `<title><b>bold</b></title> <title>plain</title> <title>a<title>b</title> <svg><title>icon</title></svg>`,
  `<script><script>a</script>b</script> <style/>c</style> <svg viewBox="0 0 1 1"/>d</svg> <navigation>e</nav> <nav>f</nav`,
  `a < b > c <> d << e <p <div>f</div g <br / > <br\n/> h > i <`,
  `<ſcript>s</script> <scrİpt>i</script> İİİ<title>İstanbul K</title> <tiKle>no</title><meta name="deſcription" content="no">`,
  `<html\nlang="de"\n><head><title\n>multi\nline</title\n></head><title>ok</title>`,
  `<meta name="description" content="unterminated <p>tail</p> <title>t</title>`,
  `<script>never closed <p>text</p> <style>also</style> <nav>n</nav> <footer>f`,
];

const PIECES = [
  "<", ">", "/", "</", "=", "\"", "'", " ", "  ", "\n", "\n\n", "\t", "\r", "\u00a0", "\u2028", "x", "word ",
  "İ", "ſ", "K", "é", "&amp;", "&lt;", "&gt;", "&nbsp;", "&#65;", "&quot;",
  "<script", "<SCRIPT>", "</script>", "</ScRiPt>", "<style", "</style>", "<nav", "</nav>", "<footer", "</footer>",
  "<svg", "</svg>", "<title", "<TITLE>", "</title>", "<meta", "<META ", "<html", "<p", "</p>", "<br", "<br/", "<td", "</th>", "<div>", "<a ",
  "<meta ", "<html ", " name=\"description\"", " name='description'", "name=description", " content=\"", " content='", " content=\"d\"", " lang=\"", " lang='se'",
];

/** Small seeded generator, so a failure can be reproduced. */
function soups(count: number, seed: number): string[] {
  const next = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  return Array.from({ length: count }, () =>
    Array.from({ length: 1 + next(30) }, () => PIECES[next(PIECES.length)]).join(""));
}

const PAGES = [...SAMPLES, ...soups(3_000, 7), ...soups(3_000, 1_234)];

describe("url-to-text reads a page as before", () => {
  it("gives the same text, title, description and language", async () => {
    const seen = { title: 0, description: 0, language: 0 };
    for (const html of PAGES) {
      safeFetchMock.mockResolvedValueOnce(new Response(html, { headers: { "content-type": "text/html" } }));
      const { output } = await getDirectExecutor("url-to-text")!({ url: "https://example.test/a" });
      const before = oldUrlToText(html);
      expect(output, JSON.stringify(html)).toMatchObject(before);
      if (before.title) seen.title++;
      if (before.meta_description) seen.description++;
      if (before.language) seen.language++;
    }
    // The generated pages do reach each of these reads.
    expect(Math.min(seen.title, seen.description, seen.language)).toBeGreaterThan(20);
  }, 60_000);
});

describe("web-extract reads a page as before", () => {
  it("gives the model the same title and text", async () => {
    let titles = 0;
    // web-extract refuses a page under 50 characters.
    const lead = "Opening line of the page, long enough to be read. ";
    for (const [i, sample] of PAGES.entries()) {
      const html = i % 2 ? `${lead}${sample}` : `${sample}${lead}`;
      fetchRenderedHtml.mockResolvedValueOnce(html);
      const { output } = await getDirectExecutor("web-extract")!({ url: "https://example.com/a" });
      const before = oldWebExtract(html);
      expect((output as { page_title: string }).page_title, JSON.stringify(html)).toBe(before.title);
      expect((output as { data: { prompt: string } }).data.prompt, JSON.stringify(html)).toContain(
        fenceUntrusted("page", `Page URL: https://example.com/a\nPage Title: ${before.title}\n\n${before.text}`),
      );
      if (before.title) titles++;
    }
    expect(titles).toBeGreaterThan(20);
  }, 60_000);
});
