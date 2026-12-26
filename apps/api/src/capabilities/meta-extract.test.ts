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

  it("lists no property as missing when the page has it, with 25 events that only name their hall", async () => {
    const hall = { "@type": "Place", "@id": "https://example.com/#hall" };
    const graph = [
      { ...hall, address: "Street 1" },
      ...Array.from({ length: 25 }, (_, i) => ({ "@type": "Event", name: `E${i}`, startDate: "2027-01-01", location: hall })),
    ];
    page(`<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": graph })}</script>`);
    const output = await run();
    expect(output.structured_data.items).toHaveLength(25);
    expect(output.structured_data.items.flatMap((i: any) => i.compared_with[0].missing)).toEqual([]);
    expect(output.limits_reached).toEqual([]);
  });

  it("finds the page's own address as WordPress writes it, and leaves canonical_url as it was", async () => {
    const own = "https://example.com/?p=1&#038;lang=en";
    page(`<head><link rel="alternate" hreflang="en" href="${own}"></head>`, "https://example.com/?p=1&lang=en");
    expect((await run()).hreflang.self_reference).toEqual({ found: true, matches: "page_address" });
    page(`<head><link href="${own}" rel="canonical"><link rel="alternate" hreflang="en" href="${own}"></head>`, "https://example.com/other");
    const output = await run();
    expect(output.hreflang.self_reference).toEqual({ found: true, matches: "canonical_url" });
    // The long-standing field needs rel before href.
    expect(output.canonical_url).toBeNull();
  });

  it.each([
    ["more objects with one @id than are read together", `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": Array.from({ length: 21 }, (_, i) => ({ "@id": "#e", "@type": "Event", name: `E${i}` })) })}</script>`, "20 objects with the same @id"],
    ["more than 20 types in a block", `<script type="application/ld+json">${JSON.stringify(Array.from({ length: 21 }, (_, i) => ({ "@type": `T${i}` })))}</script>`, "at most 20 types"],
    ["a language code over 100 characters", `<link rel="alternate" hreflang="${"e".repeat(101)}" href="https://example.com/">`, "a language code was cut to 100"],
    ["an hreflang tag over 8 KB", `<link rel="alternate" hreflang="en" href="https://example.com/?${"a".repeat(8_200)}">`, "does not end within 8,192 characters"],
  ])("names in limits_reached: %s", async (_name, html, line) => {
    page(`<head>${html}</head>`);
    expect((await run()).limits_reached).toEqual([expect.stringContaining(line)]);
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
    // Reading a large page takes a bounded time. The limit leaves room for a busy machine.
    expect(performance.now() - started).toBeLessThan(10_000);
  });

  it("lets other requests go on while it reads a large malformed page", async () => {
    page('<meta content="a>'.repeat(900_000) + '<meta name="robots" content="index">');
    let [turns, running] = [0, true];
    const count = () => { turns++; if (running) setImmediate(count); };
    setImmediate(count);
    expect((await run()).robots).toBe("index");
    running = false;
    expect(turns).toBeGreaterThan(8);
  });
});
