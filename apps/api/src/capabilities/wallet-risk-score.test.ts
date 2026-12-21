import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./wallet-risk-score.js";

const exec = getDirectExecutor("wallet-risk-score")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const WALLET = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";

describe("wallet-risk-score", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects missing or too-short address before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'address' is required/);
    await expect(exec({ address: "0x123" })).rejects.toThrow(/'address' must be a valid wallet address/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("parses flat GoPlus risk fields and flags malicious wallets as high risk", async () => {
    fetchMock.mockResolvedValueOnce(
      ok({
        code: 1,
        result: {
          cybercrime: "0",
          phishing_activities: "1",
          money_laundering: "1",
          blacklist_doubt: "0",
        },
      }),
    );

    const { output, provenance } = await exec({ address: WALLET, chain_id: "1" });

    expect(String(fetchMock.mock.calls[0][0])).toBe(
      `https://api.gopluslabs.io/api/v1/address_security/${WALLET}?chain_id=1`,
    );
    expect(output.risk_level).toBe("high");
    expect(output.is_malicious).toBe(true);
    expect(output.risk_labels).toEqual(["phishing", "money_laundering"]);
    expect(provenance.source).toBe("api.gopluslabs.io");
  });

  it("returns unknown risk with null is_malicious when GoPlus has no entry", async () => {
    fetchMock.mockResolvedValueOnce(ok({ code: 1, result: {} }));

    const { output } = await exec({ wallet: WALLET });

    expect(output.risk_level).toBe("unknown");
    expect(output.is_malicious).toBeNull();
    expect(output.risk_labels).toEqual([]);
    expect(output.details).toBeNull();
  });

  it("surfaces GoPlus error codes and HTTP failures cleanly", async () => {
    fetchMock.mockResolvedValueOnce(ok({ code: 2, message: "rate limited" }));
    await expect(exec({ address: WALLET })).rejects.toThrow(/GoPlus API error: rate limited/);

    fetchMock.mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }));
    await expect(exec({ address: WALLET })).rejects.toThrow(/GoPlus API returned HTTP 503/);
  });
});
