import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./nl-housing-stats.js";

const exec = getDirectExecutor("nl-housing-stats")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

describe("nl-housing-stats", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects missing input and unknown city names before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'city' .* or 'gm_code' .* is required/);
    await expect(exec({ city: "Atlantis" })).rejects.toThrow(/Municipality 'atlantis' not found/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps city names to CBS GM codes and merges sale prices and housing stock", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes("83625NED")) {
        return ok({
          value: [
            { Perioden: "2023JJ00", GemiddeldeVerkoopprijs_1: 590000, AantalVerkopen_2: 7100 },
            { Perioden: "2024JJ00", GemiddeldeVerkoopprijs_1: 635000, AantalVerkopen_2: 7500 },
          ],
        });
      }
      if (String(url).includes("82900NED")) {
        return ok({
          value: [
            { Perioden: "2024JJ00", Woningvoorraad_1: 465000, Koopwoningen_2: 145000, Huurwoningen_3: 320000 },
          ],
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const { output, provenance } = await exec({ city: "Amsterdam" });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(decodeURIComponent(String(fetchMock.mock.calls[0][0]))).toContain("startswith(RegioS,'GM0363')");
    expect(output.municipality_code).toBe("GM0363");
    expect((output.sale_prices as Record<string, unknown>).latest_year).toBe(2024);
    expect((output.sale_prices as Record<string, unknown>).average_sale_price_eur).toBe(635000);
    expect(output.housing_stock).toEqual({
      year: 2024,
      total_dwellings: 465000,
      owner_occupied: 145000,
      rental: 320000,
    });
    expect(provenance.source).toBe("opendata.cbs.nl/83625NED+82900NED");
  });

  it("throws when both CBS datasets fail or return no records", async () => {
    fetchMock.mockResolvedValue(new Response("Service Unavailable", { status: 503 }));
    await expect(exec({ gm_code: "GM0363" })).rejects.toThrow(/No housing data found for municipality 'GM0363'/);

    fetchMock.mockImplementation(async () => ok({ value: [] }));
    await expect(exec({ gm_code: "GM9999" })).rejects.toThrow(/No housing data found for municipality 'GM9999'/);
  });
});
