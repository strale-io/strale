import { describe, expect, it } from "vitest";
import { stripHtmlComments } from "../../../lib/company-enrich/structured-metadata.js";
import { GOOGLE_REQUIRED_AS_OF } from "./google-required-properties.js";
import { pageText } from "./head-values.js";
import { BLOCK_LIMIT, ITEM_LIMIT, JSON_LD_BLOCK_LIMIT, NESTING_LIMIT, readJsonLd, readStructuredData } from "./structured-data.js";

const script = (body: unknown) => `<script type="application/ld+json">${typeof body === "string" ? body : JSON.stringify(body)}</script>`;
const read = (html: string, limits: string[] = []) => readStructuredData(pageText(stripHtmlComments(html)), limits);
const schema = (node: object) => ({ "@context": "https://schema.org", ...node });
/** What is missing per Google page, for the one item of a page. */
async function missing(node: object, ...more: object[]) {
  const { items } = await read([node, ...more].map((n) => script(schema(n))).join(""));
  return Object.fromEntries(items[0]!.compared_with.map((c) => [c.page, c.missing]));
}

describe("blocks", () => {
  it("lists every block with its types, and why one does not parse", async () => {
    const report = await read(
      script(schema({ "@type": ["Organization", "schema:Brand"], name: "A" })) +
      script('\n{"@type": "Product",\n "name": "B",}') +
      script({ "@type": "Thing" }) + script(""));
    expect(report).toMatchObject({ block_count: 4, parsed_count: 2, invalid_count: 2, google_lists_read_on: GOOGLE_REQUIRED_AS_OF });
    expect(report.blocks.map(({ size_characters: _, ...b }) => b)).toEqual([
      { number: 1, parsed: true, types: ["Organization", "Brand"], schema_org_context: true, error: null },
      { number: 2, parsed: false, types: [], schema_org_context: null, error: { reason: "There is a comma before a closing bracket.", line: 3, column: 14 } },
      { number: 3, parsed: true, types: ["Thing"], schema_org_context: false, error: null },
      { number: 4, parsed: false, types: [], schema_org_context: null, error: { reason: "The block is empty.", line: 1, column: 1 } },
    ]);
  });

  it("leaves out commented-out blocks and other scripts, and reads types with parameters", async () => {
    const report = await read(
      `<!-- ${script({})} --><script>var a = '<script type="application/ld+json">{}';</script>` +
      `<script type='application/ld+json; charset=utf-8'>{}</script><script type=application/ld+json>[]</script>`);
    expect(report.block_count).toBe(2);
  });

  it("does not judge a type outside schema.org", async () => {
    expect((await read(script({ "@context": "https://other.example/", "@type": "Product" }))).items).toEqual([]);
    expect((await read(script({ "@type": "https://schema.org/Product" }))).items).toHaveLength(1);
  });

  it("finds items in lists, @graph and a page's main entity, with their path", async () => {
    const report = await read(script(schema({
      "@graph": [{ "@type": "WebPage", mainEntity: { "@type": "Event" }, breadcrumb: { "@type": "BreadcrumbList" } }, { "@type": "Organization" }],
    })));
    expect(report.items.map((i) => [i.path, i.types])).toEqual([
      ["$.@graph[1]", ["Organization"]],
      ["$.@graph[0].mainEntity", ["Event"]],
      ["$.@graph[0].breadcrumb", ["BreadcrumbList"]],
    ]);
  });
});

describe("Google's required properties", () => {
  const offer = { "@type": "Offer", price: 0, priceCurrency: "EUR" };

  it("product: complete, and each absence", async () => {
    expect(await missing({ "@type": "Product", name: "A", image: "i", offers: offer })).toEqual({ "Product snippet": [], "Merchant listing": [] });
    expect(await missing({ "@type": "Product" })).toEqual({
      "Product snippet": ["name", "review, aggregateRating or offers (one of them)"],
      "Merchant listing": ["name", "image", "offers"],
    });
    expect(await missing({ "@type": "Product", name: " ", image: [], offers: [offer, { "@type": "Offer" }] })).toEqual({
      "Product snippet": ["name", "offers[1].price or offers[1].priceSpecification.price"],
      "Merchant listing": ["name", "image", "offers[1].price or offers[1].priceSpecification.price", "offers[1].priceCurrency or offers[1].priceSpecification.priceCurrency"],
    });
    expect(await missing({ "@type": "Product", name: "A", image: "i", offers: { priceSpecification: { price: 1, priceCurrency: "EUR" } } }))
      .toEqual({ "Product snippet": [], "Merchant listing": [] });
    expect(await missing({ "@type": "Product", name: "A", image: "i", offers: { "@type": "AggregateOffer", lowPrice: 1 } }))
      .toEqual({ "Product snippet": ["offers.priceCurrency"], "Merchant listing": ["offers as an Offer (an AggregateOffer is given)"] });
  });

  it("breadcrumb: the last entry needs no item, wherever it stands", async () => {
    const entry = (position: number, extra: object = {}) => ({ "@type": "ListItem", position, name: "n", item: "https://e.example/", ...extra });
    expect(await missing({ "@type": "BreadcrumbList", itemListElement: [entry(2, { item: undefined }), entry(1)] })).toEqual({ Breadcrumb: [] });
    expect(await missing({ "@type": "BreadcrumbList", itemListElement: [entry(1, { item: undefined }), entry(2, { name: undefined })] }))
      .toEqual({ Breadcrumb: ["itemListElement[0].item", "itemListElement[1].name"] });
    expect(await missing({ "@type": "BreadcrumbList", itemListElement: [{ position: 1, item: { "@id": "https://e.example/", name: "n" } }] }))
      .toEqual({ Breadcrumb: ["itemListElement with at least two ListItems"] });
    expect(await missing({ "@type": "BreadcrumbList" })).toEqual({ Breadcrumb: ["itemListElement"] });
  });

  it("event and local business, more specific kinds included", async () => {
    expect(await missing({ "@type": "MusicEvent", name: "A", location: { "@type": "Place", name: "Hall" } })).toEqual({ Event: ["startDate", "location.address"] });
    expect(await missing({ "@type": "Event", name: "A", startDate: "2027-01-01", location: { address: "x" } })).toEqual({ Event: [] });
    expect(await missing({ "@type": "Dentist", name: "A" })).toEqual({ "Local business": ["address"] });
  });

  it("types without a list say so instead of looking complete", async () => {
    const { items } = await read(["Organization", "NewsArticle", "FAQPage"].map((t) => script(schema({ "@type": t }))).join(""));
    expect(items.map((i) => i.compared_with)).toEqual([
      [{ page: "Organization", url: expect.stringContaining("/organization"), lists_required_properties: false, missing: [] }],
      [{ page: "Article", url: expect.stringContaining("/article"), lists_required_properties: false, missing: [] }],
      [{ page: "FAQ (documentation removed)", url: expect.stringContaining("removing-faq"), lists_required_properties: false, missing: [] }],
    ]);
  });

  it("reads nodes with one @id together, across blocks, and lists them once", async () => {
    const product = { "@type": "Product", "@id": "#p", name: "A", offers: { "@id": "#o" } };
    const more = [{ "@type": "Product", "@id": "#p", image: "i" }, { "@id": "#o", "@type": "Offer", price: 1, priceCurrency: "EUR" }];
    expect(await missing(product, ...more)).toEqual({ "Product snippet": [], "Merchant listing": [] });
    expect((await read([product, ...more].map((n) => script(schema(n))).join(""))).items).toHaveLength(1);
  });

  it("never speaks of eligibility", async () => {
    const report = await read(script(schema({ "@type": "Product" })));
    expect(JSON.stringify(report)).not.toMatch(/eligib/i);
    expect(report.not_checked).toContain("says nothing about whether Google will show a rich result");
  });
});

describe("limits", () => {
  it("counts every block but returns the first ones, and says so", async () => {
    const limits: string[] = [];
    const report = await read(script(schema({ "@type": "Event" })).repeat(BLOCK_LIMIT + 1), limits);
    expect([report.block_count, report.blocks.length, report.items.length]).toEqual([BLOCK_LIMIT + 1, BLOCK_LIMIT, ITEM_LIMIT]);
    expect(limits).toHaveLength(2);
  });

  it("stops comparing objects that refer to each other without end, and drops the unfinished item", async () => {
    const refs = (n: number) => Array(n).fill({ "@id": "o" });
    const html = script(schema({ "@graph": [
      { "@type": "Event" },
      ...Array(50).fill({ "@type": "Product", offers: refs(100) }),
      ...Array(20).fill({ "@id": "o", priceSpecification: refs(100) }),
    ] }));
    const limits: string[] = [];
    const { items } = await read(html, limits);
    expect(items.length).toBeLessThan(5);
    expect(items[0]!.compared_with[0]!.missing).toEqual(["location", "name", "startDate"]);
    expect(limits.join()).toContain("the comparison stopped after");
  });

  it("lets other work run between many blocks", async () => {
    let turns = 0;
    let running = true;
    const count = () => { turns++; if (running) setImmediate(count); };
    setImmediate(count);
    await read(script("{").repeat(5_000));
    running = false;
    expect(turns).toBeGreaterThanOrEqual(8);
  });
});

describe("readJsonLd", () => {
  it("returns the blocks that parse, as they stand", async () => {
    expect(await readJsonLd(pageText(script({ a: 1 }) + script("{") + script([2])), [])).toEqual([{ a: 1 }, [2]]);
  });

  it("caps the number of blocks and leaves out one that nests too deep", async () => {
    const limits: string[] = [];
    const deep = "[".repeat(NESTING_LIMIT + 2) + "]".repeat(NESTING_LIMIT + 2);
    expect(await readJsonLd(pageText(script(deep) + script("1").repeat(JSON_LD_BLOCK_LIMIT + 1)), limits)).toHaveLength(JSON_LD_BLOCK_LIMIT);
    expect(limits).toHaveLength(2);
  });
});
