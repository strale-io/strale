/**
 * Recovery gap 1.6: the chain recheck only works if the payer's EIP-3009
 * authorization is read off the payment and stored on the intent, and the
 * settle call is cut off by us before the intent counts as stale.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let settleImpl: () => Promise<unknown> = async () => ({ success: true, transaction: "0xdead" });
vi.mock("@x402/core/server", () => ({
  HTTPFacilitatorClient: class {
    async verify() { return { isValid: true }; }
    async settle() { return settleImpl(); }
  },
}));
vi.mock("@coinbase/x402", () => ({ createFacilitatorConfig: () => ({ url: "https://facilitator.test" }) }));

const opened = vi.hoisted(() => vi.fn());
vi.mock("./x402-payment-claims.js", () => ({
  openClaimedX402Intent: async (...args: unknown[]) => { opened(...args); return { id: "intent-1" }; },
}));
vi.mock("./x402-settlement-intent.js", async (orig) => ({
  ...(await orig<typeof import("./x402-settlement-intent.js")>()),
  markSettled: vi.fn(async () => true),
  markFailed: vi.fn(async () => true),
}));
vi.mock("../db/index.js", () => ({ getDb: () => ({}) }));

const ORIGINAL_ENV = { ...process.env };
const PAYER = "0x" + "AB".repeat(20);
const NONCE = "0x" + "CD".repeat(32);

/** Shaped like a decoded v2 `exact` payment: what the facilitator was verified with. */
const verifiedWith = (inner: Record<string, unknown>) =>
  ({
    payload: { x402Version: 2, accepted: { scheme: "exact" }, payload: inner },
    requirements: {},
  }) as never;

const goodInner = () => ({
  signature: "0x" + "11".repeat(65),
  authorization: {
    from: PAYER,
    to: "0x" + "22".repeat(20),
    value: "54000",
    validAfter: "0",
    validBefore: "1900000000",
    nonce: NONCE,
  },
});

beforeEach(() => {
  process.env.X402_NETWORK = "base";
  process.env.X402_WALLET_ADDRESS = "0x" + "22".repeat(20);
  vi.resetModules();
  opened.mockClear();
  settleImpl = async () => ({ success: true, transaction: "0xdead" });
});
afterEach(() => {
  vi.useRealTimers();
  process.env = { ...ORIGINAL_ENV };
});

describe("extractChainAuthorization", () => {
  it("reads payer, nonce and expiry from an EIP-3009 payload (lower-cased, expiry as a date)", async () => {
    const { extractChainAuthorization } = await import("./x402-gateway.js");
    expect(extractChainAuthorization(verifiedWith(goodInner()))).toEqual({
      payerAddress: PAYER.toLowerCase(),
      nonce: NONCE.toLowerCase(),
      validBefore: new Date(1_900_000_000 * 1000),
    });
  });

  it.each([
    ["no authorization", { signature: "0x1" }],
    ["a non-EIP-3009 shape (extra field)", { ...goodInner(), permit2: {} }],
    ["a short nonce", { ...goodInner(), authorization: { ...goodInner().authorization, nonce: "0x1234" } }],
    ["a bad payer address", { ...goodInner(), authorization: { ...goodInner().authorization, from: "0x12" } }],
    ["no expiry", { ...goodInner(), authorization: { ...goodInner().authorization, validBefore: undefined } }],
    ["an absurd expiry", { ...goodInner(), authorization: { ...goodInner().authorization, validBefore: "99999999999999" } }],
  ])("%s -> null", async (_name, inner) => {
    const { extractChainAuthorization } = await import("./x402-gateway.js");
    expect(extractChainAuthorization(verifiedWith(inner as Record<string, unknown>))).toBeNull();
  });
});

describe("settleX402Execution stores the authorization on the intent", () => {
  const run = async (inner: Record<string, unknown>) => {
    const { settleX402Execution } = await import("./x402-settle.js");
    await settleX402Execution({
      verified: verifiedWith(inner),
      paymentHash: "hash-1",
      intent: { slug: "probe", priceCents: 5 } as never,
      policy: { claimId: "claim-1", setReleaseClaim: () => {} },
      answer: { output: { ok: true } },
    });
    return opened.mock.calls[0];
  };

  it("a real-shaped payload reaches openIntent with payer, nonce and expiry", async () => {
    const [, params] = await run(goodInner());
    expect(params.authorization).toEqual({
      payerAddress: PAYER.toLowerCase(),
      nonce: NONCE.toLowerCase(),
      validBefore: new Date(1_900_000_000 * 1000),
    });
  });

  it("a malformed payload reaches openIntent as null (older path: a person checks)", async () => {
    const [, params] = await run({ signature: "0x1" });
    expect(params.authorization).toBeNull();
  });
});

describe("settle call timeout", () => {
  it("is clearly below the intent's stale threshold", async () => {
    const { SETTLE_TIMEOUT_MS } = await import("./x402-gateway.js");
    const { INTENT_STALE_AFTER_MS } = await import("./x402-settlement-intent.js");
    expect(SETTLE_TIMEOUT_MS).toBeLessThanOrEqual(INTENT_STALE_AFTER_MS / 2);
  });

  it("a facilitator that never answers is cut off and reported as settlement unknown", async () => {
    vi.useFakeTimers();
    settleImpl = () => new Promise(() => {});
    const { settleX402Payment, SETTLE_TIMEOUT_MS } = await import("./x402-gateway.js");
    const pending = settleX402Payment(verifiedWith(goodInner()));
    await vi.advanceTimersByTimeAsync(SETTLE_TIMEOUT_MS + 1);
    const result = await pending;
    expect(result.valid).toBe(false);
    expect(result).toMatchObject({ settlementUnknown: true });
  });
});
