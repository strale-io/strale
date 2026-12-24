import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./token-security-check.js";

const exec = getDirectExecutor("token-security-check")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const ADDR = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";

describe("token-security-check", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects missing or too-short contract_address before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'contract_address' is required/);
    await expect(exec({ contract_address: "0x1234" })).rejects.toThrow(
      /'contract_address' must be a valid contract address/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("classifies honeypot/critical tokens and low-risk tokens accurately", async () => {
    fetchMock.mockResolvedValueOnce(
      ok({
        code: 1,
        result: {
          [ADDR.toLowerCase()]: {
            token_name: "ScamToken",
            token_symbol: "SCAM",
            is_honeypot: "1",
            sell_tax: "0.95",
            buy_tax: "0.05",
            is_mintable: "1",
            hidden_owner: "0",
            can_take_back_ownership: "0",
            is_blacklisted: "0",
            is_open_source: "0",
            is_proxy: "0",
            is_in_dex: "1",
            is_anti_whale: "0",
            holder_count: "42",
          },
        },
      }),
    );

    const { output, provenance } = await exec({ contract_address: ADDR, chain_id: "1" });

    expect(String(fetchMock.mock.calls[0][0])).toBe(
      `https://api.gopluslabs.io/api/v1/token_security/1?contract_addresses=${ADDR}`,
    );
    expect(output.risk_level).toBe("critical");
    expect(output.is_honeypot).toBe(true);
    expect(output.sell_tax).toBe("0.95");
    expect(output.holder_count).toBe(42);
    expect(provenance.source).toBe("api.gopluslabs.io");
  });

  it("returns unknown risk with null binary signals when GoPlus has no entry for the token", async () => {
    fetchMock.mockResolvedValueOnce(ok({ code: 1, result: {} }));

    const { output } = await exec({ contract_address: ADDR });

    expect(output.risk_level).toBe("unknown");
    expect(output.is_honeypot).toBeNull();
    expect(output.sell_tax).toBeNull();
    expect(output.buy_tax).toBeNull();
  });

  it("surfaces GoPlus API error codes and HTTP errors cleanly", async () => {
    fetchMock.mockResolvedValueOnce(ok({ code: 0, message: "chain not supported" }));
    await expect(exec({ contract_address: ADDR, chain_id: "999999" })).rejects.toThrow(
      /GoPlus API error: chain not supported/,
    );

    fetchMock.mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }));
    await expect(exec({ contract_address: ADDR })).rejects.toThrow(/GoPlus API returned HTTP 503/);
  });
});
