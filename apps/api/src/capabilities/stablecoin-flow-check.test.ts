import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./stablecoin-flow-check.js";

const exec = getDirectExecutor("stablecoin-flow-check")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const PEGGED_ASSETS = {
  peggedAssets: [
    {
      symbol: "USDC",
      name: "USD Coin",
      price: 1.0,
      circulating: { peggedUSD: 40_000_000_000 },
      chains: ["Ethereum", "Base"],
      gecko_id: "usd-coin",
      pegType: "peggedUSD",
      pegMechanism: "fiat-backed",
    },
    {
      symbol: "USDT",
      name: "Tether",
      price: 1.0,
      circulating: { peggedUSD: 120_000_000_000 },
      chains: ["Ethereum", "Tron"],
      gecko_id: "tether",
      pegType: "peggedUSD",
      pegMechanism: "fiat-backed",
    },
  ],
};

describe("stablecoin-flow-check", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("surfaces upstream HTTP errors for both chains and stablecoins endpoints", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }));
    await expect(exec({ chain: "Ethereum" })).rejects.toThrow(
      /DeFi Llama stablecoin chains API returned HTTP 503/,
    );

    fetchMock.mockResolvedValueOnce(new Response("Bad Gateway", { status: 502 }));
    await expect(exec({ stablecoin: "USDT" })).rejects.toThrow(
      /DeFi Llama stablecoins API returned HTTP 502/,
    );
  });

  it("returns chain supply details and rejects unknown chains", async () => {
    fetchMock.mockImplementation(async () =>
      ok([
        {
          name: "Ethereum",
          totalCirculatingUSD: { peggedUSD: 90_000_000_000 },
          totalCirculatingPrevDayUSD: { peggedUSD: 89_500_000_000 },
          totalCirculatingPrevWeekUSD: { peggedUSD: 88_000_000_000 },
          totalCirculatingPrevMonthUSD: { peggedUSD: 85_000_000_000 },
        },
      ]),
    );

    const { output, provenance } = await exec({ chain: "ethereum" });

    expect(output.query_type).toBe("chain");
    expect(output.chain).toBe("Ethereum");
    expect(output.total_supply_usd).toBe(90_000_000_000);
    expect(provenance.source).toBe("stablecoins.llama.fi");

    await expect(exec({ chain: "UnknownChain" })).rejects.toThrow(/Chain "UnknownChain" not found/);
  });

  it("returns market summary on empty input, looks up specific stablecoins, and rejects unknown stablecoins", async () => {
    fetchMock.mockResolvedValueOnce(ok(PEGGED_ASSETS));

    const summary = await exec({});
    expect(summary.output.query_type).toBe("market_summary");
    expect(summary.output.total_supply_usd).toBe(160_000_000_000);
    expect(summary.output.stablecoin_count).toBe(2);
    const top5 = summary.output.top_5 as Array<Record<string, unknown>>;
    expect(top5[0].symbol).toBe("USDT");
    expect(top5[0].market_share_pct).toBe(75);
    expect(top5[1].symbol).toBe("USDC");
    expect(top5[1].market_share_pct).toBe(25);

    const coin = await exec({ stablecoin: "usdc" });
    expect(coin.output.query_type).toBe("stablecoin");
    expect(coin.output.stablecoin).toBe("USDC");
    expect(coin.output.total_supply_usd).toBe(40_000_000_000);

    await expect(exec({ stablecoin: "FAKEUSD" })).rejects.toThrow(/Stablecoin "FAKEUSD" not found/);
  });
});
