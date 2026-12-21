import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./ticker-lookup.js";

const exec = getDirectExecutor("ticker-lookup")!;

describe("ticker-lookup", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty or whitespace-only query before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'query' .* is required/);
    await expect(exec({ company_name: "   " })).rejects.toThrow(/'query' .* is required/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps Yahoo Finance search quotes and derives top_match", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          quotes: [
            {
              symbol: "SPOT",
              longname: "Spotify Technology S.A.",
              shortname: "Spotify",
              exchDisp: "NYSE",
              typeDisp: "Equity",
              score: 25000,
            },
            {
              symbol: "SPOT.MX",
              shortname: "SPOTIFY TECH",
              exchDisp: "Mexico",
              typeDisp: "Equity",
              score: 1000,
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const { output, provenance } = await exec({ company_name: "Spotify" });

    expect(String(fetchMock.mock.calls[0][0])).toContain(
      "https://query1.finance.yahoo.com/v1/finance/search?q=Spotify&",
    );
    expect(output.query).toBe("Spotify");
    expect(output.total_results).toBe(2);
    expect(output.top_match).toEqual({
      symbol: "SPOT",
      name: "Spotify Technology S.A.",
      exchange: "NYSE",
    });
    expect(provenance.source).toBe("finance.yahoo.com");
  });

  it("returns empty matches with null top_match when no quotes match and throws on upstream errors", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ quotes: [] }), { status: 200 }));
    const empty = await exec({ query: "NonexistentCo12345" });
    expect(empty.output.total_results).toBe(0);
    expect(empty.output.top_match).toBeNull();

    fetchMock.mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }));
    await expect(exec({ query: "Spotify" })).rejects.toThrow(/Yahoo Finance API returned 503/);
  });
});
