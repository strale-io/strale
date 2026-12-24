import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./stock-quote.js";

const exec = getDirectExecutor("stock-quote")!;

describe("stock-quote", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty or whitespace-only symbol before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'symbol' is required/);
    await expect(exec({ symbol: "   " })).rejects.toThrow(/'symbol' is required/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uppercases symbol, computes price/change/percent/volume, and returns provenance", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          chart: {
            result: [
              {
                meta: {
                  symbol: "VOLV-B.ST",
                  shortName: "Volvo AB ser. B",
                  currency: "SEK",
                  exchangeName: "STO",
                  regularMarketPrice: 280.5,
                  chartPreviousClose: 275.0,
                  marketState: "REGULAR",
                },
                timestamp: [1734652800],
                indicators: {
                  quote: [
                    {
                      open: [276.0],
                      high: [281.25],
                      low: [275.5],
                      close: [280.5],
                      volume: [1_200_000, 300_000],
                    },
                  ],
                },
              },
            ],
          },
        }),
        { status: 200 },
      ),
    );

    const { output, provenance } = await exec({ symbol: "volv-b.st" });

    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "https://query1.finance.yahoo.com/v8/finance/chart/VOLV-B.ST?range=1d&interval=1d",
    );
    expect(output.symbol).toBe("VOLV-B.ST");
    expect(output.currency).toBe("SEK");
    expect(output.price).toBe(280.5);
    expect(output.previous_close).toBe(275);
    expect(output.change).toBe(5.5);
    expect(output.change_percent).toBe(2);
    expect(output.volume).toBe(1_500_000);
    expect(output.trading_date).toBe("2024-12-20");
    expect(provenance.source).toBe("finance.yahoo.com");
  });

  it("throws when Yahoo returns empty chart result or non-OK HTTP status", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ chart: { result: [] } }), { status: 200 }));
    await expect(exec({ symbol: "NOPE" })).rejects.toThrow(/No quote data found for symbol "NOPE"/);

    fetchMock.mockResolvedValueOnce(new Response("Too Many Requests", { status: 429 }));
    await expect(exec({ symbol: "AAPL" })).rejects.toThrow(/Yahoo Finance returned HTTP 429/);
  });
});
