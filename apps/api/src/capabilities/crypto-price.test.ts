import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./crypto-price.js";

const exec = getDirectExecutor("crypto-price")!;

const SAMPLE_COIN = {
  id: "bitcoin",
  symbol: "btc",
  name: "Bitcoin",
  market_cap_rank: 1,
  last_updated: "2026-12-20T12:00:00.000Z",
  market_data: {
    current_price: { usd: 98500, eur: 92000, gbp: 78000, sek: 1050000 },
    market_cap: { usd: 1_950_000_000_000 },
    total_volume: { usd: 42_000_000_000 },
    price_change_percentage_24h: 2.35,
    price_change_percentage_7d: -1.1,
    price_change_percentage_30d: 14.8,
    ath: { usd: 108000 },
    ath_date: { usd: "2026-11-15T00:00:00.000Z" },
    circulating_supply: 19_800_000,
    total_supply: 21_000_000,
  },
};

describe("crypto-price", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty or whitespace-only coin input before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'coin' .* is required/);
    await expect(exec({ coin: "   " })).rejects.toThrow(/'coin' .* is required/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps ticker symbols to CoinGecko IDs and filters requested currencies", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(SAMPLE_COIN), { status: 200 }),
    );

    const { output, provenance } = await exec({ symbol: "BTC", vs_currencies: "usd, sek, missing" });

    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "https://api.coingecko.com/api/v3/coins/bitcoin?localization=false&tickers=false&community_data=false&developer_data=false&sparkline=false",
    );
    expect(output.id).toBe("bitcoin");
    expect(output.symbol).toBe("btc");
    expect(output.prices).toEqual({ usd: 98500, sek: 1050000 });
    expect(output.market_cap_usd).toBe(1_950_000_000_000);
    expect(output.market_cap_rank).toBe(1);
    expect(output.price_change_24h_percent).toBe(2.35);
    expect(output.ath_usd).toBe(108000);
    expect(provenance.source).toBe("api.coingecko.com");
  });

  it("surfaces 404 as a clear not-found error and 5xx/429 as upstream errors", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Not Found", { status: 404 }));
    await expect(exec({ coin: "nonexistentcoin" })).rejects.toThrow(
      /Cryptocurrency "nonexistentcoin" not found/,
    );

    fetchMock.mockResolvedValueOnce(new Response("Rate Limited", { status: 429 }));
    await expect(exec({ coin: "ethereum" })).rejects.toThrow(/CoinGecko API returned HTTP 429/);
  });
});
