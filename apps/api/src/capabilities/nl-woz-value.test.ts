import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./nl-woz-value.js";

const exec = getDirectExecutor("nl-woz-value")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

describe("nl-woz-value", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty input and unknown municipalities before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'city' .* or 'gm_code' .* is required/);
    await expect(exec({ city: "Nowhere" })).rejects.toThrow(/Municipality 'nowhere' not found/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("converts CBS thousands-of-EUR values, sorts descending, and computes year-over-year change", async () => {
    fetchMock.mockResolvedValueOnce(
      ok({
        value: [
          { Perioden: "2023JJ00", GemiddeldeWOZWaardeVanWoningen_1: 500 },
          { Perioden: "2024JJ00", GemiddeldeWOZWaardeVanWoningen_1: 525 },
          { Perioden: "2025JJ00", GemiddeldeWOZWaardeVanWoningen_1: null },
        ],
      }),
    );

    const { output, provenance } = await exec({ city: "Utrecht" });

    expect(decodeURIComponent(String(fetchMock.mock.calls[0][0]))).toContain("startswith(RegioS,'GM0344')");
    expect(output.municipality_code).toBe("GM0344");
    expect(output.latest_year).toBe(2024);
    expect(output.average_woz_value_eur).toBe(525000);
    expect(output.previous_year).toBe(2023);
    expect(output.previous_woz_value_eur).toBe(500000);
    expect(output.year_over_year_change_pct).toBe(5);
    expect(provenance.source).toBe("opendata.cbs.nl/85036NED");
  });

  it("throws on empty CBS data and upstream HTTP errors", async () => {
    fetchMock.mockResolvedValueOnce(ok({ value: [] }));
    await expect(exec({ gm_code: "GM9999" })).rejects.toThrow(/No WOZ data found for municipality 'GM9999'/);

    fetchMock.mockResolvedValueOnce(new Response("Bad Gateway", { status: 502 }));
    await expect(exec({ gm_code: "GM0363" })).rejects.toThrow(/CBS OpenData returned HTTP 502/);
  });
});
