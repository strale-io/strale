import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./nl-housing-price-index.js";

const exec = getDirectExecutor("nl-housing-price-index")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const CBS_ROWS = [
  {
    Perioden: "2024MM11",
    PrijsindexVerkoopprijzen_1: 141.2,
    OntwikkelingTOVVoorgaandePeriode_2: 0.8,
    OntwikkelingTOVEenJaarEerder_3: 10.9,
    VerkochteWoningen_4: 18500,
    GemiddeldeVerkoopprijs_7: 463000,
  },
  {
    Perioden: "2025MM01",
    PrijsindexVerkoopprijzen_1: 144.5,
    OntwikkelingTOVVoorgaandePeriode_2: 1.1,
    OntwikkelingTOVEenJaarEerder_3: 11.5,
    VerkochteWoningen_4: 17200,
    GemiddeldeVerkoopprijs_7: 474000,
  },
  {
    Perioden: "2024MM12",
    PrijsindexVerkoopprijzen_1: 143.0,
    OntwikkelingTOVVoorgaandePeriode_2: 1.3,
    OntwikkelingTOVEenJaarEerder_3: 11.2,
    VerkochteWoningen_4: 19100,
    GemiddeldeVerkoopprijs_7: 469000,
  },
];

describe("nl-housing-price-index", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("sorts CBS rows by period descending on empty input and returns latest metrics", async () => {
    fetchMock.mockResolvedValueOnce(ok({ value: [...CBS_ROWS] }));

    const { output, provenance } = await exec({});

    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "https://opendata.cbs.nl/ODataApi/OData/85773NED/TypedDataSet?$format=json",
    );
    expect(output.latest_period).toBe("2025-01");
    expect(output.price_index).toBe(144.5);
    expect(output.year_over_year_pct).toBe(11.5);
    expect(output.average_sale_price_eur).toBe(474000);
    expect(output.data_points).toBe(3);
    expect(output.currency).toBe("EUR");
    expect(provenance.source).toBe("opendata.cbs.nl/85773NED");
  });

  it("filters by year and throws when requested year has no matching rows", async () => {
    fetchMock.mockResolvedValueOnce(ok({ value: [...CBS_ROWS] }));
    const { output } = await exec({ year: 2024 });
    expect(output.latest_period).toBe("2024-12");
    expect(output.data_points).toBe(2);

    fetchMock.mockResolvedValueOnce(ok({ value: [...CBS_ROWS] }));
    await expect(exec({ year: 1990 })).rejects.toThrow(/No data found for year 1990/);
  });

  it("throws on empty CBS payload or upstream HTTP errors", async () => {
    fetchMock.mockResolvedValueOnce(ok({ value: [] }));
    await expect(exec({})).rejects.toThrow(/No housing price data returned from CBS/);

    fetchMock.mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }));
    await expect(exec({})).rejects.toThrow(/CBS OpenData returned HTTP 503/);
  });
});
