/**
 * Google round-2 report 08, finding 5: a facilitator `settlement_pending`
 * answer means the transfer was broadcast but not confirmed in time. It must
 * not be treated as a decline: the claim stays held, the intent stays at
 * 'settling' (the settlement reconciler checks the chain), and the caller is
 * told not to sign a new payment.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

let settleImpl: () => Promise<unknown> = async () => ({ success: true, transaction: "0xdead" });
vi.mock("@x402/core/server", () => ({
  HTTPFacilitatorClient: class {
    async verify() { return { isValid: true }; }
    async settle() { return settleImpl(); }
  },
}));
vi.mock("@coinbase/x402", () => ({ createFacilitatorConfig: () => ({ url: "https://facilitator.test" }) }));
vi.mock("./x402-payment-claims.js", () => ({
  openClaimedX402Intent: async () => ({ id: "intent-1" }),
}));
const marks = vi.hoisted(() => ({ settled: vi.fn(async () => true), failed: vi.fn(async () => true) }));
vi.mock("./x402-settlement-intent.js", async (orig) => ({
  ...(await orig<typeof import("./x402-settlement-intent.js")>()),
  markSettled: marks.settled,
  markFailed: marks.failed,
}));
vi.mock("../db/index.js", () => ({ getDb: () => ({}) }));

const verified = {
  payload: {
    x402Version: 2,
    accepted: { scheme: "exact" },
    payload: {
      signature: "0x" + "11".repeat(65),
      authorization: {
        from: "0x" + "AB".repeat(20), to: "0x" + "22".repeat(20), value: "54000",
        validAfter: "0", validBefore: "1900000000", nonce: "0x" + "CD".repeat(32),
      },
    },
  },
  requirements: {},
} as never;

const PENDING = {
  success: false,
  errorReason: "settlement_pending",
  transaction: "0x" + "ef".repeat(32),
  network: "eip155:8453",
};

async function settleWithPolicy() {
  const releases: boolean[] = [];
  const { settleX402Execution } = await import("./x402-settle.js");
  const result = await settleX402Execution({
    verified,
    paymentHash: "hash-1",
    intent: { slug: "probe", solutionSlug: null, priceCents: 5 } as never,
    policy: { claimId: "claim-1", setReleaseClaim: (r) => releases.push(r) },
    answer: { output: { ok: true } },
  });
  return { result, releases };
}

beforeEach(() => {
  process.env.X402_NETWORK = "base";
  process.env.X402_WALLET_ADDRESS = "0x" + "22".repeat(20);
  vi.resetModules();
  marks.settled.mockClear();
  marks.failed.mockClear();
});

describe("settlement_pending is not a failure", () => {
  it("settleX402Payment reports it as unknown + pending, keeping the broadcast hash", async () => {
    settleImpl = async () => PENDING;
    const { settleX402Payment } = await import("./x402-gateway.js");
    const r = await settleX402Payment(verified);
    expect(r).toMatchObject({
      valid: false,
      settlementUnknown: true,
      settlementPending: true,
      pendingTransaction: PENDING.transaction,
    });
    expect(r.error).toContain(PENDING.transaction);
    expect(r.error).toMatch(/do not sign a new payment/i);
  });

  it("the claim is never released and the intent is left for the reconciler", async () => {
    settleImpl = async () => PENDING;
    const { result, releases } = await settleWithPolicy();
    expect(result.settlementUnknown).toBe(true);
    // Last word on the claim: keep it.
    expect(releases.at(-1)).toBe(false);
    expect(releases).not.toContain(true);
    expect(marks.failed).not.toHaveBeenCalled();
    expect(marks.settled).not.toHaveBeenCalled();
  });

  it("a real decline still releases the claim and fails the intent", async () => {
    settleImpl = async () => ({ success: false, errorReason: "invalid_exact_evm_payload_authorization_valid_before", transaction: "", network: "eip155:8453" });
    const { result, releases } = await settleWithPolicy();
    expect(result.settlementUnknown).toBeFalsy();
    expect(releases.at(-1)).toBe(true);
    expect(marks.failed).toHaveBeenCalledTimes(1);
  });

  it("isSettlementPending only matches the pending reason", async () => {
    const { isSettlementPending } = await import("./x402-gateway.js");
    expect(isSettlementPending("settlement_pending")).toBe(true);
    expect(isSettlementPending("SETTLEMENT_PENDING")).toBe(true);
    expect(isSettlementPending("settlement_failed")).toBe(false);
    expect(isSettlementPending(undefined)).toBe(false);
  });
});
