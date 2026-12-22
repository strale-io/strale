/**
 * The facilitator client's request deadline after the @x402/core 2.10 → 2.34.0
 * upgrade (2026-12-22, PR "x402 discovery examples").
 *
 * 2.10's HTTPFacilitatorClient had no deadline of its own; settleX402Payment
 * races settle against SETTLE_TIMEOUT_MS (120 s) and treats a timeout as
 * "settlement unknown", resolved against the chain by the reconciler. From
 * 2.11 the client aborts verify and settle after 90 s by default. Left at that
 * default, a settle between 90 and 120 s would end earlier than the race was
 * designed for. getFacilitator pins the client's deadline to the same 120 s,
 * so the upgrade does not move the moment a slow settle becomes "unknown".
 */
import { afterEach, describe, expect, it, vi } from "vitest";

describe("the installed @x402/core client has a request deadline", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("honours timeoutMs, and its default is shorter than our settle race", async () => {
    const { HTTPFacilitatorClient } = await import("@x402/core/server");
    const { FACILITATOR_TIMEOUT_MS, SETTLE_TIMEOUT_MS } = await import("./x402-gateway.js");
    expect(FACILITATOR_TIMEOUT_MS).toBe(SETTLE_TIMEOUT_MS);
    expect(new HTTPFacilitatorClient({ url: "https://facilitator.test", timeoutMs: FACILITATOR_TIMEOUT_MS }).timeoutMs).toBe(FACILITATOR_TIMEOUT_MS);
    // The reason for the pin: the library default would end a settle earlier.
    expect(new HTTPFacilitatorClient({ url: "https://facilitator.test" }).timeoutMs).toBeLessThan(SETTLE_TIMEOUT_MS);
  });

  it("aborts a settle that outlives the deadline (it rejects, which settleX402Payment reads as unknown)", async () => {
    vi.stubGlobal("fetch", (_url: string, init: { signal: AbortSignal }) => new Promise((_, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason));
    }));
    const { HTTPFacilitatorClient } = await import("@x402/core/server");
    const client = new HTTPFacilitatorClient({ url: "https://facilitator.test", timeoutMs: 25 });
    await expect(client.settle({ x402Version: 2 } as never, {} as never)).rejects.toThrow(/timed out|timeout/i);
  });
});

describe("getFacilitator passes the pinned deadline to the client", () => {
  afterEach(() => { vi.resetModules(); vi.doUnmock("@x402/core/server"); vi.doUnmock("@coinbase/x402"); });

  it("constructs the client with timeoutMs = FACILITATOR_TIMEOUT_MS", async () => {
    const configs: Array<Record<string, unknown>> = [];
    vi.resetModules();
    vi.doMock("@x402/core/server", () => ({
      HTTPFacilitatorClient: class {
        constructor(config: Record<string, unknown>) { configs.push(config); }
        async verify() { return { isValid: true }; }
        async settle() { return { success: true, transaction: "0xdead", network: "eip155:8453" }; }
      },
    }));
    vi.doMock("@coinbase/x402", () => ({ createFacilitatorConfig: () => ({ url: "https://facilitator.test" }) }));
    const { settleX402Payment, FACILITATOR_TIMEOUT_MS } = await import("./x402-gateway.js");
    const result = await settleX402Payment({ payload: { x402Version: 2 }, requirements: {} } as never);
    expect(result).toMatchObject({ valid: true, settlementId: "0xdead" });
    expect(configs).toHaveLength(1);
    expect(configs[0].timeoutMs).toBe(FACILITATOR_TIMEOUT_MS);
  });
});
