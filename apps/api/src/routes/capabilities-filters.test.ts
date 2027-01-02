/**
 * GET /v1/capabilities with category, q, limit and fields=compact. They work on
 * the kept list, and without them the answer is exactly the list as before.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const row = (slug: string, category: string, description: string, over: Record<string, unknown> = {}) => ({
  id: `id-${slug}`, slug, name: slug.replaceAll("-", " "), description, category, price_cents: 5,
  input_schema: { type: "object", properties: { value: { type: "string" } } }, output_schema: { type: "object" },
  transparency_tag: "algorithmic", geography: "global", data_source: "x", is_free_tier: false, search_tags: [],
  freshness_level: "fresh", last_tested_at: null, cost_class: "free_unlimited", ...over,
});
const rows = [
  row("url-to-markdown", "web-scraping", "Turn a web page into Markdown."),
  row("vat-validate", "validation", "Check an EU VAT number."),
  row("iban-validate", "validation", "Check an IBAN.", { is_free_tier: true }),
  row("iban-to-bank", "finance", "Find the bank behind an IBAN."),
];
let builds = 0;
vi.mock("../db/index.js", () => ({
  getDb: () => ({
    select: () => ({ from: () => ({ where: async () => { builds++; return rows; } }) }),
    execute: async () => [{ capability_id: "id-vat-validate", last_customer_call_at: "2027-01-01T00:00:00.000Z" }],
  }),
}));

const { capabilitiesRoute, __resetCapabilityListCacheForTests } = await import("./capabilities.js");

interface Body { capabilities: Array<Record<string, unknown>>; total?: number; error_code?: string; details?: { categories?: string[] } }
const get = async (query: string) => {
  const res = await capabilitiesRoute.request(`/${query}`);
  return { status: res.status, body: (await res.json()) as Body };
};
const slugs = async (query: string) => {
  const { status, body } = await get(query);
  expect(status).toBe(200);
  return body.capabilities.map((tool) => tool.slug);
};

beforeEach(() => {
  __resetCapabilityListCacheForTests();
  builds = 0;
});

describe("GET /v1/capabilities filters", () => {
  it.each(["", "?src=cli", "?utm_source=x&search=zzz", "?q=&category=&limit=&fields="])("gives the whole list as before for '%s'", async (query) => {
    const text = await (await capabilitiesRoute.request(`/${query}`)).text();
    const { id: _id, ...first } = rows[0];
    const body = JSON.parse(text) as Body;
    expect(Object.keys(body)).toEqual(["capabilities"]);
    expect(body.capabilities.map((tool) => tool.slug)).toEqual(rows.map((r) => r.slug));
    expect(body.capabilities[0]).toEqual({ ...first, platform_resale: expect.any(Boolean), last_customer_call_at: null });
    expect(text).toBe(await (await capabilitiesRoute.request("/")).text());
  });

  it("returns one category, whatever its case", async () => {
    expect(await slugs("?category=validation")).toEqual(["vat-validate", "iban-validate"]);
    expect(await slugs("?category=Validation")).toEqual(["vat-validate", "iban-validate"]);
  });

  it("refuses a category with no tools and names the ones there are", async () => {
    const { status, body } = await get("?category=payments");
    expect(status).toBe(400);
    expect(body.error_code).toBe("invalid_request");
    expect(body.details?.categories).toEqual(["finance", "validation", "web-scraping"]);
  });

  it("searches by word, best match first, with an empty list when nothing matches", async () => {
    expect((await slugs("?q=iban-to-bank"))[0]).toBe("iban-to-bank");
    expect((await slugs("?q=iban")).sort()).toEqual(["iban-to-bank", "iban-validate"]);
    expect(await slugs("?q=iban&category=validation")).toEqual(["iban-validate"]);
    expect((await get("?q=zzzzqqq")).body).toEqual({ capabilities: [], total: 0 });
  });

  it("cuts at limit and says how many match", async () => {
    const { body } = await get("?category=validation&limit=1");
    expect([body.capabilities.length, body.total]).toEqual([1, 2]);
    expect((await get("?limit=1000")).body.capabilities).toHaveLength(4);
  });

  it.each(["0", "-1", "1.5", "ten", "1e3"])("refuses limit=%s", async (limit) => {
    expect((await get(`?limit=${limit}`)).status).toBe(400);
  });

  it("gives the five short fields with fields=compact, and refuses any other value", async () => {
    const { body } = await get("?fields=compact&q=iban-validate&limit=1");
    expect(body.capabilities).toEqual([
      { slug: "iban-validate", name: "iban validate", description: "Check an IBAN.", price_cents: 5, is_free_tier: true },
    ]);
    expect((await get("?fields=slug,name")).status).toBe(400);
  });

  it("reads the kept list, whatever is asked", async () => {
    for (const query of ["", "?q=iban", "?category=finance", "?limit=1", "?fields=compact"]) await get(query);
    expect(builds).toBe(1);
  });
});
