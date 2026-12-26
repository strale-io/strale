/** Six tools with tables or estimates: every field they return is declared, with a level and a type that fits. */
import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const safeFetch = vi.fn();
vi.mock("../lib/safe-fetch.js", async (original) => ({ ...(await original<object>()), safeFetch }));
const dns = vi.hoisted(() => ({
  resolveMx: async () => [{ exchange: "mx.example.com", priority: 10 }], resolve4: async () => [], resolve6: async () => [],
}));
vi.mock("node:dns/promises", () => ({ ...dns, default: dns }));

const { getExecutor } = await import("./index.js");
await import("./port-lookup.js");
await import("./country-trade-data.js");
await import("./token-count.js");
await import("./marketplace-fee-calculate.js");
await import("./website-carbon-estimate.js");
await import("./email-reputation-score.js");

beforeAll(() => {
  // The World Bank has both totals for 2023 and nothing else.
  vi.stubGlobal("fetch", async (raw: string) => {
    const url = new URL(raw);
    const [from, to = from] = url.searchParams.get("date")!.split(":").map(Number);
    const country = { id: url.pathname.split("/")[3] };
    const rows = [];
    for (const id of url.pathname.split("/").at(-1)!.split(";")) {
      for (let y = to; y >= from; y--) rows.push({ indicator: { id }, country, date: String(y), value: y === 2023 ? 5e9 : null });
    }
    return Response.json([{ page: 1, pages: 1 }, rows]);
  });
  safeFetch.mockImplementation(async (url: string) =>
    new Response("a".repeat(5000), { status: 200, headers: url.includes("packed") ? { "content-encoding": "br" } : {} }));
});
afterAll(() => vi.unstubAllGlobals());

describe("manifests", () => {
  it.each<[string, Record<string, unknown>[]]>([
    ["port-lookup", [{ query: "SEGOT" }, { query: "Oman" }]],
    ["country-trade-data", [{ country_code: "SE", year: 2023 }, { country_code: "SE", year: 1990 }, { country_code: "TW", year: 2020 }, { country_code: "ZW", year: 2025 }]],
    ["token-count", [{ text: "hello" }, { text: "hello", model: "some-new-model" }, { text: "hello", model: "gpt-5" }]],
    ["marketplace-fee-calculate", ["amazon", "ebay", "etsy", "shopify"].flatMap((marketplace) => [{ marketplace, sale_price: 100 }, { marketplace, sale_price: 100, category: "books" }])],
    ["website-carbon-estimate", [{ url: "https://example.com" }, { url: "https://example.com/packed" }]],
    ["email-reputation-score", [{ email: "jane.doe@example.org" }, { email: "jane.doe@gmail.com" }]],
  ])("declares every field %s returns, with a level and the right type", async (slug, inputs) => {
    const manifest = yaml.load(readFileSync(new URL(`../../../../manifests/${slug}.yaml`, import.meta.url), "utf8")) as {
      output_schema: { properties: Record<string, { type: string | string[] }> }; output_field_reliability: Record<string, string>;
    };
    const { properties } = manifest.output_schema;
    const levels = manifest.output_field_reliability;
    expect(Object.keys(levels).sort()).toEqual(Object.keys(properties).sort());
    for (const input of inputs) {
      const out = Object.entries((await getExecutor(slug)!(input)).output as Record<string, unknown>);
      for (const [field, value] of out) {
        const kind = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
        const types = [properties[field]?.type ?? []].flat().map((type) => (type === "integer" ? "number" : type));
        expect(types, `${field} for ${JSON.stringify(input)}`).toContain(kind);
      }
      const missing = Object.keys(levels).filter((field) => levels[field] === "guaranteed" && !out.some(([name]) => name === field));
      expect(missing, JSON.stringify(input)).toEqual([]);
    }
  });
});
