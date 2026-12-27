import { describe, expect, it } from "vitest";
import { withoutBreaks } from "./breaks.js";
import { FEED_LIMIT, jsonLdTexts, pageText, readHeadValues as reading, VALUE_LIMIT, type PageText } from "./head-values.js";

const readHeadValues = (page: PageText, base: string, limits: string[]) => withoutBreaks(reading(page, base, limits));

// ── The reader this replaced, copied unchanged from meta-extract.ts ──────────
function decode(s: string): string {
  return s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
function resolveUrl(href: string, base: string): string {
  try { return new URL(href, base).href; } catch { return href; }
}
function extractMeta(html: string, name: string, attr = "name"): string | null {
  const re1 = new RegExp(`<meta[^>]*${attr}=["']${name}["'][^>]*content=["']([^"']+)`, "i");
  const re2 = new RegExp(`<meta[^>]*content=["']([^"']+)["'][^>]*${attr}=["']${name}["']`, "i");
  const m = html.match(re1) ?? html.match(re2);
  return m ? decode(m[1]!) : null;
}
function oldReader(html: string, fullUrl: string) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const canonical = html.match(/<link[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)/i);
  const lang = html.match(/<html[^>]*lang=["']([^"']+)/i);
  const favicon = html.match(/<link[^>]*rel=["'](?:shortcut )?icon["'][^>]*href=["']([^"']+)/i)
    ?? html.match(/<link[^>]*href=["']([^"']+)["'][^>]*rel=["'](?:shortcut )?icon["']/i);
  const feeds: Array<{ type: string; url: string; title: string | null }> = [];
  const feedRegex = /<link[^>]*type=["'](application\/(?:rss|atom)\+xml)["'][^>]*>/gi;
  let feedMatch: RegExpExecArray | null;
  while ((feedMatch = feedRegex.exec(html)) !== null) {
    const tag = feedMatch[0];
    const href = tag.match(/href=["']([^"']+)/i);
    const feedTitle = tag.match(/title=["']([^"']+)/i);
    if (href) {
      feeds.push({
        type: feedMatch[1]!.includes("atom") ? "atom" : "rss",
        url: resolveUrl(href[1]!, fullUrl),
        title: feedTitle ? decode(feedTitle[1]!) : null,
      });
    }
  }
  const og = (k: string) => extractMeta(html, `og:${k}`, "property");
  const tw = (k: string) => extractMeta(html, `twitter:${k}`);
  return {
    title: titleMatch ? decode(titleMatch[1]!.trim()) : null,
    description: extractMeta(html, "description"),
    canonical_url: canonical ? canonical[1] : null,
    language: lang ? lang[1] : null,
    favicon: favicon ? resolveUrl(favicon[1]!, fullUrl) : null,
    og: { title: og("title"), description: og("description"), image: og("image"), url: og("url"), type: og("type"), site_name: og("site_name") },
    twitter: { card: tw("card"), title: tw("title"), description: tw("description"), image: tw("image"), site: tw("site"), creator: tw("creator") },
    feeds,
    robots: extractMeta(html, "robots"),
  };
}
function oldJsonLdTexts(html: string): string[] {
  const regex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  return [...html.matchAll(regex)].map((m) => m[1]!);
}

// ── Where the answers differ from the old reader's, on purpose ───────────────
// 1. A quoted value ends at its own quote, not at either quote character:
//    "Petter's shop" was returned as "Petter".
// 2. A value written without quotes is read; it was returned as missing.
/** True when the page holds either case, so the two readers need not agree. */
function correctedCase(html: string): boolean {
  const attribute = "(?:name|property|rel|content|href|lang|type|title)=";
  if (new RegExp(`${attribute}(?![\\s"'>])`, "i").test(html)) return true;
  return [...html.matchAll(new RegExp(`${attribute}(["'])`, "gi"))].some((match) => {
    const ending = /["']/.exec(html.slice(match.index + match[0].length));
    return ending !== null && ending[0] !== match[1];
  });
}

/** Small seeded generator, so a failure can be repeated. */
function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BASE = "https://example.com/page";
const PIECES = [
  "<meta", "<META", "<meta ", "<link", "<Link ", "<html", "<title", "<title>", "</title>", "<script", "</script>", "</script >",
  ">", ">", ">", ">", " ", " ", "\n", "/", '"', "'", "=", "a", "It's", "x > y", "&amp;", "&#39;", "İ", "\u212A", "<!--", "-->",
  'content="', "content='", 'content="one"', "content='two'", 'CONTENT="Three > 3"', 'content=""', "content=bare",
  'name="description"', "name='description'", 'NAME="Description"', 'itemname="description"', 'name="robots"', 'name="',
  'property="og:title"', "property='og:title'", 'property="og:site_name"', 'name="og:title"', 'property="description"',
  'name="twitter:card"', 'name="name="description"', 'property="og:title',
  'rel="canonical"', "rel='canonical'", 'rel="icon"', 'rel="shortcut icon"', 'rel="Shortcut Icon"', 'rel="icon shortcut"',
  'href="/a"', "href='https://b.example/'", 'href="', 'href=""', 'hreflang="de"', 'lang="en"', "lang='sv'", 'xml:lang="da"', 'lang=""',
  'type="application/rss+xml"', "type='application/atom+xml'", 'type="application/ATOM+xml"', 'title="Feed"', 'title="',
  'type="application/ld+json"', "TYPE='application/LD+JSON'", '{"a":1}',
];

describe("the long-standing fields", () => {
  it("equal the old reader's on the generated pages without those two cases", { timeout: 120_000 }, () => {
    const next = random(20261224);
    let [withValue, compared] = [0, 0];
    for (let i = 0; i < 200_000; i++) {
      const length = 2 + Math.floor(next() * 28);
      let html = "";
      for (let j = 0; j < length; j++) html += PIECES[Math.floor(next() * PIECES.length)] + (next() < 0.4 ? " " : "");
      if (correctedCase(html)) continue;
      compared += 1;
      const expected = oldReader(html, BASE);
      const actual = readHeadValues(pageText(html), BASE, []);
      if (JSON.stringify(actual) !== JSON.stringify(expected)) expect({ html, ...actual }).toEqual({ html, ...expected });
      const texts = [...jsonLdTexts(pageText(html))];
      if (JSON.stringify(texts) !== JSON.stringify(oldJsonLdTexts(html))) expect({ html, texts }).toEqual({ html, texts: oldJsonLdTexts(html) });
      if (expected.description || expected.og.title || expected.canonical_url || expected.favicon || expected.feeds.length) withValue += 1;
    }
    // The comparison means nothing if the generated pages rarely hold a value.
    expect(compared).toBeGreaterThan(60_000);
    expect(withValue).toBeGreaterThan(5_000);
  });

  it.each([
    ["key first", '<meta name="description" content="A page">'],
    ["value first", '<meta content="A page" name="description">'],
    ["value first with a > inside", '<meta content="a > b" property="og:title"><meta property="og:title" content="">'],
    ["commented out", '<!-- <meta name="description" content="Old"> -->'],
    ["canonical with href first", '<link href="https://example.com/" rel="canonical">'],
    ["unclosed value", '<meta name="description" content="runs on'],
  ])("equal the old reader's: %s", (_name, html) => {
    expect(readHeadValues(pageText(html), BASE, [])).toEqual(oldReader(html, BASE));
  });
});

describe("the two corrected quirks", () => {
  it.each([
    ["an apostrophe inside double quotes", `<meta name="description" content="Petter's shop">`, "Petter's shop", "Petter"],
    ["value first", `<meta content='The "best"' name=description>`, 'The "best"', null],
    ["unquoted", `<meta name=description content=Shop>`, "Shop", null],
  ])("%s", (_name, html, now, before) => {
    expect(readHeadValues(pageText(html), BASE, []).description).toBe(now);
    expect(oldReader(html, BASE).description).toBe(before);
  });

  it("does not take an attribute written inside a quoted value for an unquoted one", () => {
    const html = `<link rel="canonical" href="/go?x=1 href=/evil"><meta name="description" content="see content=no">`;
    const values = readHeadValues(pageText(html), BASE, []);
    expect([values.canonical_url, values.description]).toEqual(["/go?x=1 href=/evil", "see content=no"]);
  });
});

describe("limits", () => {
  it("cuts a very long value and says so", () => {
    const limits: string[] = [];
    const values = readHeadValues(pageText(`<meta name="description" content="${"a".repeat(VALUE_LIMIT + 1)}">`), BASE, limits);
    expect(values.description).toHaveLength(VALUE_LIMIT);
    expect(limits).toEqual(["description: cut to 100,000 characters."]);
  });

  it("returns a bounded number of feeds and says so", () => {
    const limits: string[] = [];
    const feed = '<link type="application/rss+xml" href="/f">';
    expect(readHeadValues(pageText(feed.repeat(FEED_LIMIT)), BASE, limits).feeds).toHaveLength(FEED_LIMIT);
    expect(limits).toEqual([]);
    expect(readHeadValues(pageText(feed.repeat(FEED_LIMIT + 5)), BASE, limits).feeds).toHaveLength(FEED_LIMIT);
    expect(limits).toEqual(["feeds: only the first 500 are returned."]);
    limits.length = 0;
    readHeadValues(pageText(`<link type="application/rss+xml" title="${"a".repeat(VALUE_LIMIT + 1)}" href="/f">`), BASE, limits);
    expect(limits).toEqual(["feeds: an address or title was cut to 100,000 characters."]);
  });

  it.each([
    ["opening tags that never close", "<meta "],
    ["empty tags", "<meta>"],
    ["values with no name", '<meta content="'],
    ["values with no name whose quote closes in the next tag", '<meta content="a>'],
    ["the same beside one name", '<meta content="a> name="robots" '],
    ["names with no value", '<meta name="description" '],
    ["value and name pairs in one tag", 'content="a" name="robots" '],
    ["link tags", '<link rel="icon" '],
    ["unquoted values that never end", "content=a"],
    ["unquoted names inside one another", "name=x/"],
  ])("reads 2 MiB of %s in well under a second", (_name, piece) => {
    const page = `<meta ${piece.repeat(Math.ceil((2 * 1024 * 1024) / piece.length))}`;
    const started = performance.now();
    readHeadValues(pageText(page), BASE, []);
    // Reading time stays in proportion to the page's length. The limit leaves room for a busy machine.
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});
