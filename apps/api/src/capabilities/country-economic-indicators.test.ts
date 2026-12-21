import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./country-economic-indicators.js";

const exec = getDirectExecutor("country-economic-indicators")!;

const wbOk = (value: number | null, date = "2024") =>
  new Response(
    JSON.stringify([{ page: 1, total: 1 }, [{ value, date }]]),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );

describe("country-economic-indicators", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty or invalid country_code, year, and indicators before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'country_code' is required/);
    await expect(exec({ country_code: "S" })).rejects.toThrow(/'country_code' is required/);
    await expect(exec({ country_code: "SWED" })).rejects.toThrow(/'country_code' is required/);
    await expect(exec({ country_code: "SE", year: "24" })).rejects.toThrow(/'year' must be a 4-digit year/);
    await expect(exec({ country_code: "SE", indicators: "gdp_usd" })).rejects.toThrow();
    await expect(exec({ country_code: "SE", indicators: ["not_a_real_metric"] })).rejects.toThrow(
      /Unknown indicator key\(s\): not_a_real_metric/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches default indicators using mrv=1 and returns structured output", async () => {
    const valuesByCode: Record<string, number> = {
      "NY.GDP.MKTP.CD": 610_000_000_000,
      "NY.GDP.MKTP.KD.ZG": 1.2,
      "FP.CPI.TOTL.ZG": 2.8,
      "SL.UEM.TOTL.ZS": 8.4,
      "SP.POP.TOTL": 10_550_000,
    };

    fetchMock.mockImplementation(async (url: string) => {
      const match = String(url).match(/\/indicator\/([^?]+)/);
      const code = match?.[1] ?? "";
      return wbOk(valuesByCode[code] ?? null, "2024");
    });

    const { output, provenance } = await exec({ country_code: "se" });

    expect(fetchMock).toHaveBeenCalledTimes(5);
    const firstUrl = String(fetchMock.mock.calls[0][0]);
    expect(firstUrl).toContain("https://api.worldbank.org/v2/country/se/indicator/");
    expect(firstUrl).toContain("mrv=1");
    expect(firstUrl).not.toContain("date=");

    expect(output.country_code).toBe("SE");
    expect(output.requested_year).toBe("most_recent");
    const indicators = output.indicators as Record<string, { value: number | null; year: string | null }>;
    expect(indicators.gdp_usd).toEqual({ value: 610_000_000_000, year: "2024" });
    expect(indicators.population).toEqual({ value: 10_550_000, year: "2024" });
    expect(provenance.source).toBe("api.worldbank.org");
  });

  it("uses date=<year> without mrv=1 for explicit historical years and preserves partial unavailability", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes("NY.GDP.PCAP.CD")) return wbOk(55_000, "2022");
      return wbOk(null, "2022");
    });

    const { output } = await exec({
      country_code: "SWE",
      year: 2022,
      indicators: ["gdp_per_capita_usd", "inflation_percent"],
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const call of fetchMock.mock.calls) {
      expect(String(call[0])).toContain("date=2022");
      expect(String(call[0])).not.toContain("mrv=");
    }
    expect(output.requested_year).toBe("2022");
    const indicators = output.indicators as Record<string, { value: number | null; unavailable_reason?: string }>;
    expect(indicators.gdp_per_capita_usd.value).toBe(55_000);
    expect(indicators.inflation_percent.value).toBeNull();
    expect(indicators.inflation_percent.unavailable_reason).toBe("no observation for this period");
  });

  it("throws when upstream returns HTTP errors or invalid-country messages for every indicator", async () => {
    fetchMock.mockResolvedValue(new Response("Service Unavailable", { status: 503 }));
    await expect(exec({ country_code: "SE", indicators: ["gdp_usd"] })).rejects.toThrow(
      /No World Bank data available for 'SE'/,
    );

    fetchMock.mockResolvedValue(
      new Response(JSON.stringify([{ message: [{ value: "The provided parameter value is not valid" }] }]), {
        status: 200,
      }),
    );
    await expect(exec({ country_code: "ZZ", indicators: ["gdp_usd"] })).rejects.toThrow(
      /No World Bank data available for 'ZZ'/,
    );
  });
});
