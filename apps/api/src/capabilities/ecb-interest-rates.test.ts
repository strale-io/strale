import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./ecb-interest-rates.js";

const exec = getDirectExecutor("ecb-interest-rates")!;

const csvResponse = (body: string, status = 200) =>
  new Response(body, { status, headers: { "Content-Type": "text/csv" } });

describe("ecb-interest-rates", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("fetches all three ECB rate series from FRED with empty input and skips missing '.' entries", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes("ECBMRRFR")) {
        return csvResponse("observation_date,ECBMRRFR\n2026-10-20,3.15\n2026-10-21,.\n");
      }
      if (String(url).includes("ECBDFR")) {
        return csvResponse("observation_date,ECBDFR\n2026-10-20,3.00\n");
      }
      if (String(url).includes("ECBMLFR")) {
        return csvResponse("observation_date,ECBMLFR\n2026-10-20,3.40\n");
      }
      return csvResponse("", 404);
    });

    const { output, provenance } = await exec({});

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(output.main_refinancing_rate).toBe(3.15);
    expect(output.deposit_facility_rate).toBe(3.0);
    expect(output.marginal_lending_rate).toBe(3.4);
    expect(output.effective_date).toBe("2026-10-20");
    expect(output.currency).toBe("EUR");
    expect(provenance.source).toBe("fred.stlouisfed.org (mirrors ECB)");
  });

  it("ignores unexpected input fields and returns partial results if one series is empty", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes("ECBMRRFR")) return csvResponse("observation_date,ECBMRRFR\n2026-10-20,3.15\n");
      if (String(url).includes("ECBDFR")) return csvResponse("observation_date,ECBDFR\n2026-10-20,.\n");
      return csvResponse("error", 500);
    });

    const { output } = await exec({ unexpected_param: "ignored" });

    expect(output.main_refinancing_rate).toBe(3.15);
    expect(output.deposit_facility_rate).toBeNull();
    expect(output.marginal_lending_rate).toBeUndefined();
  });

  it("throws when all FRED series fail or return no parseable observations", async () => {
    fetchMock.mockResolvedValue(csvResponse("Service Unavailable", 503));
    await expect(exec({})).rejects.toThrow(/Could not retrieve any ECB interest rates/);

    fetchMock.mockResolvedValue(csvResponse("observation_date,VAL\n2026-10-20,.\n"));
    await expect(exec({})).rejects.toThrow(/Could not retrieve any ECB interest rates/);
  });
});
