/** country-trade-data: totals from the World Bank's newest year, and nothing unsourced shown as a published figure. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getExecutor } from "./index.js";
import "./country-trade-data.js";

const fetchMock = vi.fn();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const run = async (input: Record<string, unknown>) => (await getExecutor("country-trade-data")!(input)).output as Record<string, any>;

/** A World Bank that has the given figures per year, and answers a single year or a range, newest first. */
function worldBank(exports: Record<number, number>, imports: Record<number, number>) {
  fetchMock.mockImplementation(async (raw: string) => {
    const url = new URL(raw);
    const [from, to = from] = url.searchParams.get("date")!.split(":").map(Number);
    const country = { id: url.pathname.split("/")[3] };
    const rows = [];
    for (const id of url.pathname.split("/").at(-1)!.split(";")) {
      const figures = id.startsWith("NE.EXP") ? exports : imports;
      for (let y = to; y >= from; y--) rows.push({ indicator: { id }, country, date: String(y), value: figures[y] ?? null });
    }
    return Response.json([{ page: 1, pages: 1 }, rows]);
  });
}

describe("country-trade-data", () => {
  it("gives the newest year both totals exist for when the asked year has none", async () => {
    worldBank({ 2024: 340e9, 2023: 320e9 }, { 2023: 304e9 });
    expect(await run({ country_code: "SE", year: 2025 })).toMatchObject({
      year: 2025, totals_year: 2023, total_exports_usd: 320e9, total_imports_usd: 304e9, trade_balance_usd: 16e9,
      totals_basis: "goods and services", data_source: "World Bank API + embedded product data",
      note: expect.stringContaining("no totals for 2025, so they are for 2023"),
    });
  });

  it("does not look back further than five years", async () => {
    worldBank({ 2019: 1e9 }, { 2019: 1e9 });
    expect(await run({ country_code: "TW", year: 2025 })).toMatchObject({ totals_basis: "goods only, estimate", totals_year: 2023 });
  });

  it("gives no 2023 totals for a year far from 2023", async () => {
    worldBank({}, {});
    expect(await run({ country_code: "TW", year: 1990 })).toMatchObject({
      total_exports_usd: null, total_imports_usd: null, trade_balance_usd: null, totals_basis: null, totals_year: null,
      note: expect.stringContaining("no totals for this country and year"),
    });
  });

  it("does not say there are no totals when one of the two exists", async () => {
    const both = /does not have both totals/;
    worldBank({ 2025: 350e9, 2023: 320e9 }, { 2023: 304e9 });
    expect((await run({ country_code: "SE", year: 2025 })).note).toMatch(/does not have both totals for 2025, so they are for 2023/);
    worldBank({ 2023: 320e9 }, {});
    expect(await run({ country_code: "SE", year: 2023 })).toMatchObject({ totals_basis: "goods only, estimate", totals_year: 2023, note: expect.stringMatching(both) });
    worldBank({ 1990: 57e9 }, {});
    expect(await run({ country_code: "SE", year: 1990 })).toMatchObject({ totals_year: null, total_exports_usd: null, note: expect.stringMatching(both) });
    worldBank({ 2023: 9e9 }, {});
    const one = await run({ country_code: "ZW", year: 2023 });
    expect(one).toMatchObject({ totals_year: 2023, total_exports_usd: 9e9, total_imports_usd: null, note: expect.stringMatching(both) });
    expect(one.note).not.toMatch(/no totals/);
  });

  it.each(["US", "SE", "TW", "ZW"])("gives no trading partners for %s, and says so", async (country_code) => {
    worldBank({ 2023: 10e9 }, { 2023: 9e9 });
    const out = await run({ country_code, year: 2023 });
    expect(out.top_partners).toEqual([]);
    expect(out.note).toContain("Trading partners are not covered.");
  });

  it("calls the products estimates without a source, or says there are none", async () => {
    worldBank({ 2023: 10e9 }, { 2023: 9e9 });
    const us = await run({ country_code: "US", year: 2023 });
    expect(us.products_year).toBe(2023);
    expect(us.note).toMatch(/rough 2023 estimates of goods trade without a recorded source/);
    const zw = await run({ country_code: "ZW", year: 2023 });
    expect(zw).toMatchObject({ products_year: null, top_exports: [], note: expect.stringContaining("no product breakdown") });
  });
});
