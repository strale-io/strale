/**
 * CBS returns a table oldest first. Cutting with $top before sorting served the
 * oldest years as the newest.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./nl-housing-stats.js";
import "./nl-woz-value.js";
import "./nl-housing-price-index.js";

type Row = Record<string, unknown>;
const run = (slug: string, input: Row) => getDirectExecutor(slug)!(input) as Promise<{ output: Record<string, any> }>;

const YEARS = Array.from({ length: 30 }, (_, i) => 1995 + i); // oldest first, as CBS sends them

const sales: Row[] = YEARS.map((y) => ({ RegioS: "GM0363    ", Perioden: `${y}JJ00`, GemiddeldeVerkoopprijs_1: y, AantalVerkopen_2: 1 }));
// These two tables hold a series per member of a further dimension, one after the other, the total first.
const stock: Row[] = [["T001235", 1], ["A028725", 100], ["A028726", 200]].flatMap(([StatusVanBewoning, times]) =>
  YEARS.map((y) => ({
    RegioS: "GM0363    ", StatusVanBewoning, Perioden: `${y}JJ00`,
    TotaleWoningvoorraad_1: y * (times as number), Koopwoningen_2: 1, TotaalHuurwoningen_3: 2,
  })));
const woz: Row[] = [["T001132", 1], ["1014800", 100], ["A047047  ", 200]].flatMap(([Eigendom, times]) =>
  YEARS.map((y) => ({ RegioS: "GM0363    ", Eigendom, Perioden: `${y}JJ00`, GemiddeldeWOZWaardeVanWoningen_1: y * (times as number) })));
const index: Row[] = YEARS.flatMap((y) => [
  ...Array.from({ length: 12 }, (_, m) => ({ Perioden: `${y}MM${String(m + 1).padStart(2, "0")}`, PrijsindexVerkoopprijzen_1: y })),
  { Perioden: `${y}KW04`, PrijsindexVerkoopprijzen_1: 1 },
  { Perioden: `${y}JJ00`, PrijsindexVerkoopprijzen_1: 1 },
]);

const table = (url: string) =>
  url.includes("83625NED") ? sales : url.includes("82900NED") ? stock : url.includes("85036NED") ? woz : index;

/** Behaves like CBS: honours $top, and pages with odata.nextLink when `pageSize` is set. */
function stubCbs(pageSize = Infinity) {
  const fetchMock = vi.fn(async (input: string | URL) => {
    const url = new URL(String(input));
    const all = table(url.pathname);
    const skip = Number(url.searchParams.get("$skip") ?? 0);
    const top = Number(url.searchParams.get("$top") ?? Infinity);
    const body: Row = { value: all.slice(skip, skip + Math.min(top, pageSize)) };
    if (top === Infinity && skip + pageSize < all.length) {
      url.searchParams.set("$skip", String(skip + pageSize));
      body["odata.nextLink"] = url.toString();
    }
    return new Response(JSON.stringify(body));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe.each([["in one answer", Infinity], ["over several pages", 11]])("CBS series %s", (_label, pageSize) => {
  it("nl-housing-stats reports the newest years", async () => {
    stubCbs(pageSize as number);
    const { output } = await run("nl-housing-stats", { city: "Amsterdam" });
    expect(output.sale_prices.latest_year).toBe(2024);
    expect(output.sale_prices.history.map((h: Row) => h.year)).toEqual([2024, 2023, 2022, 2021, 2020]);
    expect(output.housing_stock).toEqual({ year: 2024, total_dwellings: 2024, owner_occupied: 1, rental: 2 });
    expect(output).toMatchObject({ sale_prices_unavailable: false, housing_stock_unavailable: false });
  });

  it("nl-woz-value reports the newest years", async () => {
    stubCbs(pageSize as number);
    const { output } = await run("nl-woz-value", { city: "Amsterdam" });
    expect(output).toMatchObject({ latest_year: 2024, previous_year: 2023, average_woz_value_eur: 2_024_000, previous_woz_value_eur: 2_023_000 });
    expect(output.trend.map((t: Row) => t.year)).toEqual([2024, 2023, 2022, 2021, 2020]);
  });

  it("nl-housing-price-index reports the newest months", async () => {
    stubCbs(pageSize === Infinity ? Infinity : 100);
    const { output } = await run("nl-housing-price-index", { months: 3 });
    expect(output.time_series.map((p: Row) => p.period)).toEqual(["2024-12", "2024-11", "2024-10"]);
  });
});

it("nl-housing-price-index finds a year older than the newest `months` rows", async () => {
  stubCbs();
  const { output } = await run("nl-housing-price-index", { year: 2020 });
  expect(output.latest_period).toBe("2020-12");
  expect(output.data_points).toBe(12);
  expect(output.time_series.every((p: Row) => String(p.period).startsWith("2020-"))).toBe(true);
});

describe("a series that cannot be read to the end fails (unbilled)", () => {
  const endless = () =>
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify({ value: table(String(url)), "odata.nextLink": String(url) }))));

  it.each([
    ["nl-housing-stats", { city: "Amsterdam" }],
    ["nl-woz-value", { city: "Amsterdam" }],
    ["nl-housing-price-index", {}],
  ])("%s", async (slug, input) => {
    endless();
    await expect(run(slug, input)).rejects.toThrow(/^Upstream unavailable/);
  });

  it("does not follow a next page on another host", async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({ value: woz, "odata.nextLink": "https://evil.example/x" })));
    vi.stubGlobal("fetch", fetchMock);
    await expect(run("nl-woz-value", { city: "Amsterdam" })).rejects.toThrow(/^Upstream unavailable/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

it.each(["nl-housing-stats", "nl-woz-value"])("%s refuses a code that is not a CBS region code, without a request", async (slug) => {
  const fetchMock = stubCbs();
  for (const input of [{ gm_code: "GM" }, { gm_code: "GM03" }, { gm_code: "') or 1 eq 1 or ('" }, { city: "constructor" }]) {
    await expect(run(slug, input)).rejects.toThrow(/gm_code|not found/);
  }
  expect(fetchMock).not.toHaveBeenCalled();
});

it("nl-housing-stats skips a newest year that CBS has not filled in", async () => {
  stubCbs();
  const last = YEARS.length - 1; // the newest year of the total, which stands first in `stock`
  const [price, dwellings] = [sales[last].GemiddeldeVerkoopprijs_1, stock[last].TotaleWoningvoorraad_1];
  sales[last].GemiddeldeVerkoopprijs_1 = null;
  stock[last].TotaleWoningvoorraad_1 = null;
  try {
    const { output } = await run("nl-housing-stats", { city: "Amsterdam" });
    expect(output.sale_prices.latest_year).toBe(2023);
    expect(output.sale_prices.history).toHaveLength(5);
    expect(output.housing_stock).toMatchObject({ year: 2023, total_dwellings: 2023 });
  } finally {
    sales[last].GemiddeldeVerkoopprijs_1 = price;
    stock[last].TotaleWoningvoorraad_1 = dwellings;
  }
});
