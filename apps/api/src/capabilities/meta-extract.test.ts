import { beforeEach, describe, expect, it, vi } from "vitest";

const { safeFetch } = vi.hoisted(() => ({ safeFetch: vi.fn() }));
vi.mock("../lib/safe-fetch.js", async (original) => ({ ...(await original<object>()), safeFetch }));

const { getExecutor } = await import("./index.js");
await import("./meta-extract.js");

const page = (html: string, url = "") => {
  const response = new Response(html, { headers: { "content-type": "text/html" } });
  if (url) Object.defineProperty(response, "url", { value: url });
  safeFetch.mockResolvedValue(response);
};
const run = async () => (await getExecutor("meta-extract")!({ url: "https://example.com" })).output as Record<string, any>;

beforeEach(() => safeFetch.mockReset());

const FULL = `<!doctype html><html lang="en"><head><title>A &amp; B</title>
<meta name="description" content="About"><meta name="robots" content="index"><link rel="canonical" href="https://example.com/">
<meta property="og:title" content="OG"><meta name="twitter:card" content="summary"><link rel="icon" href="/i.png">
<link rel="alternate" type="application/rss+xml" title="News" href="/feed">
<link rel="alternate" hreflang="en" href="https://example.com/"><link rel="alternate" hreflang="en-UK" href="https://example.com/uk">
<!-- <link rel="alternate" hreflang="fr" href="https://example.com/fr"> -->
<script type="application/ld+json">{"@context":"https://schema.org","@type":"LocalBusiness","name":"A"}</script>
<script type="application/ld+json">{"@type":}</script></head><body></body></html>`;

describe("meta-extract", () => {
  it("[success] keeps the fields it has always returned", async () => {
    page(FULL);
    const { hreflang: _h, structured_data: _s, limits_reached: _l, ...before } = await run();
    expect(before).toEqual({
      url: "https://example.com", title: "A & B", description: "About", canonical_url: "https://example.com/", language: "en",
      favicon: "https://example.com/i.png",
      og: { title: "OG", description: null, image: null, url: null, type: null, site_name: null },
      twitter: { card: "summary", title: null, description: null, image: null, site: null, creator: null },
      json_ld: [{ "@context": "https://schema.org", "@type": "LocalBusiness", name: "A" }],
      feeds: [{ type: "rss", url: "https://example.com/feed", title: "News" }],
      robots: "index",
    });
  });

  it("[success] adds the language alternates and the JSON-LD details", async () => {
    page(FULL, "https://example.com/");
    const output = await run();
    expect(output.hreflang).toMatchObject({ count: 2, alternates_with_issues: 1, x_default: false, self_reference: { found: true, matches: "page_address" } });
    expect(output.structured_data).toMatchObject({ block_count: 2, invalid_count: 1, items: [{ types: ["LocalBusiness"], compared_with: [{ missing: ["address"] }] }] });
    expect(output.limits_reached).toEqual([]);
    // One request: the alternates are not fetched.
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });

  it("compares the self-reference with the address the page was finally read at", async () => {
    page(`<head><link rel="alternate" hreflang="en" href="https://www.example.com/en"></head>`, "https://www.example.com/en");
    expect((await run()).hreflang.self_reference.found).toBe(true);
  });

  it("[not-found] a page with none of it returns empty lists, not an error", async () => {
    page("<p>hello</p>");
    expect(await run()).toMatchObject({
      title: null, json_ld: [], feeds: [],
      hreflang: { count: 0, alternates: [], self_reference: null },
      structured_data: { block_count: 0, blocks: [], items: [] },
    });
  });

  it("[upstream-failure] a page that answers with an error fails the call", async () => {
    safeFetch.mockResolvedValue(new Response("no", { status: 503 }));
    await expect(run()).rejects.toThrow();
  });

  it("answers a large malformed page in seconds, and says what was not read", async () => {
    page("<meta ".repeat(1_000_000) + "<link hreflang=".repeat(200_000));
    const started = performance.now();
    expect((await run()).limits_reached.join()).toContain("only the first 4,194,304 characters");
    // The reader this replaced needed 8.5 seconds for one field at 1/60 of this size.
    expect(performance.now() - started).toBeLessThan(10_000);
  });
});
