import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./protocol-tvl-lookup.js";

const exec = getDirectExecutor("protocol-tvl-lookup")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const PROTOCOL_PAYLOAD = {
  name: "Aave V3",
  slug: "aave-v3",
  symbol: "AAVE",
  category: "Lending",
  tvl: [
    { date: 1700000000, totalLiquidityUSD: 10_000_000_000 },
    { date: 1700086400, totalLiquidityUSD: 12_500_000_000 },
  ],
  change_1d: 1.5,
  change_7d: 4.2,
  chains: ["Ethereum", "Arbitrum"],
  chainTvls: {
    Ethereum: { tvl: [{ totalLiquidityUSD: 9_000_000_000 }] },
    Arbitrum: { tvl: [{ totalLiquidityUSD: 3_500_000_000 }] },
    "Ethereum-borrowed": { tvl: [{ totalLiquidityUSD: 4_000_000_000 }] },
    staking: { tvl: [{ totalLiquidityUSD: 500_000_000 }] },
  },
  audits: "2",
  audit_links: ["https://example.com/audit.pdf"],
  openSource: true,
  url: "https://aave.com",
  description: "Decentralized liquidity protocol",
  twitter: "aave",
  github: ["aave/aave-v3-core"],
  listedAt: 1647475200,
};

describe("protocol-tvl-lookup", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects missing or too-short protocol input before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'protocol' is required/);
    await expect(exec({ protocol: "a" })).rejects.toThrow(/'protocol' must be at least 2 characters/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches direct protocol TVL and filters out borrowed/staking chainTvls", async () => {
    fetchMock.mockResolvedValueOnce(ok(PROTOCOL_PAYLOAD));

    const { output, provenance } = await exec({ protocol: "Aave V3" });

    expect(String(fetchMock.mock.calls[0][0])).toBe("https://api.llama.fi/protocol/aave-v3");
    expect(output.name).toBe("Aave V3");
    expect(output.tvl_usd).toBe(12_500_000_000);
    expect(output.chain_tvls).toEqual({
      Ethereum: 9_000_000_000,
      Arbitrum: 3_500_000_000,
    });
    expect(output.audits).toBe(2);
    expect(output.is_open_source).toBe(true);
    expect(output.listed_since).toBe(new Date(1647475200 * 1000).toISOString());
    expect(provenance.source).toBe("api.llama.fi");
  });

  it("surfaces upstream errors when protocols list lookup fails", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
      .mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }));

    await expect(exec({ protocol: "unknown-proto" })).rejects.toThrow(
      /DeFi Llama protocols list returned HTTP 503/,
    );
  });

  it("falls back to protocols list search when direct slug fails and throws on unknown protocol", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
      .mockResolvedValueOnce(ok([{ name: "Aave V3", slug: "aave-v3" }]))
      .mockResolvedValueOnce(ok(PROTOCOL_PAYLOAD));

    const { output } = await exec({ protocol: "aave" });
    expect(output.slug).toBe("aave-v3");

    fetchMock.mockResolvedValueOnce(new Response("Not Found", { status: 404 }));
    await expect(exec({ protocol: "totally-missing" })).rejects.toThrow(
      /Protocol "totally-missing" not found/,
    );
  });
});
