/**
 * Fourth review of us-company-data-cobalt, second round, N2: POST /v1/do
 * restarts the call's budget after x402 verification, so an unbounded
 * facilitator verify would add its whole wait to the budget. Verification is
 * now bounded on that path: a facilitator that does not answer in time is a
 * failed verification, and nothing is settled.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const facilitator = vi.hoisted(() => ({
  verify: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  settle: vi.fn(async () => ({ success: true, transaction: "0xdead" })),
}));
vi.mock("@x402/core/server", () => ({
  HTTPFacilitatorClient: class {
    verify(...args: unknown[]) { return facilitator.verify(...args); }
    settle() { return facilitator.settle(); }
  },
}));
vi.mock("@coinbase/x402", () => ({ createFacilitatorConfig: () => ({ url: "https://facilitator.test" }) }));

const HEADER = Buffer.from(JSON.stringify({
  x402Version: 2,
  accepted: {
    scheme: "exact", network: "eip155:8453", amount: "54000",
    asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    payTo: "0x2222222222222222222222222222222222222222", maxTimeoutSeconds: 300, extra: {},
  },
  payload: { signature: "0xsig", authorization: { from: "0x3333333333333333333333333333333333333333" } },
})).toString("base64");

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  process.env.X402_NETWORK = "base";
  process.env.X402_WALLET_ADDRESS = "0x2222222222222222222222222222222222222222";
  process.env.EUR_USD_RATE = "1.08";
  vi.resetModules();
  facilitator.verify.mockReset();
  facilitator.settle.mockClear();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  process.env = { ...ORIGINAL_ENV };
});

/** A facilitator that answers only when the test says so. */
function hangingVerify(): (answer: unknown) => void {
  let release!: (answer: unknown) => void;
  facilitator.verify.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
  return (answer) => release(answer);
}

describe("x402 verification on POST /v1/do is bounded (N2)", () => {
  it("the bound is 10 s", async () => {
    const { X402_VERIFY_TIMEOUT_MS } = await import("./do/timeout.js");
    expect(X402_VERIFY_TIMEOUT_MS).toBe(10_000);
  });

  it("a facilitator that does not answer in 10 s is a failed verification, and nothing is settled", async () => {
    const release = hangingVerify();
    const { verifyX402PaymentOnly } = await import("./x402-gateway.js");
    const { X402_VERIFY_TIMEOUT_MS } = await import("./do/timeout.js");
    let result: unknown;
    void verifyX402PaymentOnly(HEADER, 5, undefined, undefined, { timeoutMs: X402_VERIFY_TIMEOUT_MS }).then((r) => { result = r; });

    await vi.advanceTimersByTimeAsync(X402_VERIFY_TIMEOUT_MS - 1);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toEqual({ valid: false, timedOut: true, error: "facilitator verify timed out after 10000ms" });
    expect(facilitator.verify).toHaveBeenCalledTimes(1);
    expect(facilitator.settle).not.toHaveBeenCalled();

    // A late answer changes nothing and raises no unhandled rejection.
    release({ isValid: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(result).toEqual({ valid: false, timedOut: true, error: "facilitator verify timed out after 10000ms" });
  });

  it("an answer inside the bound is used as before, and leaves no timer behind", async () => {
    const release = hangingVerify();
    const { verifyX402PaymentOnly } = await import("./x402-gateway.js");
    const pending = verifyX402PaymentOnly(HEADER, 5, undefined, undefined, { timeoutMs: 10_000 });
    await vi.advanceTimersByTimeAsync(3_000);
    release({ isValid: true });
    const result = await pending;
    expect(result.valid).toBe(true);
    expect(result.verified).toBeDefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a facilitator decline inside the bound is reported as before", async () => {
    facilitator.verify.mockResolvedValue({ isValid: false, invalidReason: "insufficient_funds" });
    const { verifyX402PaymentOnly } = await import("./x402-gateway.js");
    expect(await verifyX402PaymentOnly(HEADER, 5, undefined, undefined, { timeoutMs: 10_000 }))
      .toEqual({ valid: false, error: "insufficient_funds" });
  });

  it("control: other callers, which pass no bound, still wait for the facilitator", async () => {
    const release = hangingVerify();
    const { verifyX402PaymentOnly } = await import("./x402-gateway.js");
    let result: { valid: boolean } | undefined;
    void verifyX402PaymentOnly(HEADER, 5).then((r) => { result = r; });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(result).toBeUndefined();
    release({ isValid: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(result?.valid).toBe(true);
  });
});
