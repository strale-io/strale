import { afterEach, describe, expect, it, vi } from "vitest";

// Read when x402-gateway loads, so it must be set before the imports run.
const PAY_TO = vi.hoisted(() => {
  process.env.X402_WALLET_ADDRESS = "0x" + "aa".repeat(20);
  return process.env.X402_WALLET_ADDRESS;
});

import { checkAuthorizationOnChain } from "./x402-chain-status.js";
import { x402ChainTarget } from "./x402-gateway.js";

const PAYER = "0x" + "ab".repeat(20);
const NONCE = "0x" + "cd".repeat(32);
const TX = "0x" + "ef".repeat(32);
const EXPECTED = (process.env.X402_NETWORK ?? "base-sepolia") === "base" ? 8453 : 84532;
const SPENT = "0x" + "0".repeat(63) + "1";
const UNSPENT = "0x" + "0".repeat(64);

const USDC = x402ChainTarget().usdcAddress;
const pad = (a: string) => "0x" + a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
/** A receipt whose USDC transfer goes `to` for `value` atomic units. */
const receipt = (to: string, value: bigint, status = "0x1") => () => ({
  status,
  logs: [{ address: USDC, topics: [TRANSFER, pad(PAYER), pad(to)], data: "0x" + value.toString(16).padStart(64, "0") }],
});

const CHAIN_ID = "0x" + EXPECTED.toString(16);

type Handler = (params: unknown[]) => unknown;

/** Fake JSON-RPC node: no network. */
function fakeNode(handlers: Record<string, Handler>) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: string }) => {
      const { method, params } = JSON.parse(init.body);
      calls.push(method);
      const h = method === "eth_chainId" && !handlers[method] ? () => CHAIN_ID : handlers[method];
      if (!h) return new Response(JSON.stringify({ error: { message: "no handler " + method } }));
      const result = h(params);
      return new Response(JSON.stringify({ result }));
    }),
  );
  return calls;
}

const ref = (over: Partial<Parameters<typeof checkAuthorizationOnChain>[0]> = {}) => ({
  payerAddress: PAYER,
  nonce: NONCE,
  validBefore: new Date(Date.now() + 3600_000),
  openedAt: new Date(Date.now() - 600_000),
  minAtomic: 1000n,
  ...over,
});

afterEach(() => vi.unstubAllGlobals());

describe("checkAuthorizationOnChain", () => {
  it("a node on the wrong chain is never believed -> unknown", async () => {
    fakeNode({ eth_chainId: () => "0x1", eth_call: () => UNSPENT, eth_getBlockByNumber: () => ({ number: "0x64", timestamp: "0x1" }) });
    const v = await checkAuthorizationOnChain(ref({ validBefore: new Date(1000) }));
    expect(v.kind).toBe("unknown");
  });

  it("spent + AuthorizationUsed log -> spent with the transaction hash", async () => {
    fakeNode({
      eth_getBlockByNumber: () => ({ number: "0x64", timestamp: "0x1" }),
      eth_call: () => SPENT,
      eth_blockNumber: () => "0x64",
      eth_getLogs: () => [{ transactionHash: TX.toUpperCase().replace("0X", "0x") }],
      eth_getTransactionReceipt: receipt(PAY_TO, 1000n),
    });
    expect(await checkAuthorizationOnChain(ref())).toEqual({ kind: "spent", settlementId: TX });
  });

  it("authorization burned on a transfer to someone else -> spent_elsewhere, never spent", async () => {
    fakeNode({
      eth_getBlockByNumber: () => ({ number: "0x64", timestamp: "0x1" }),
      eth_call: () => SPENT,
      eth_blockNumber: () => "0x64",
      eth_getLogs: () => [{ transactionHash: TX }],
      eth_getTransactionReceipt: receipt("0x" + "99".repeat(20), 1000n),
    });
    expect((await checkAuthorizationOnChain(ref())).kind).toBe("spent_elsewhere");
  });

  it("a transfer to us for less than the price -> spent_elsewhere", async () => {
    fakeNode({
      eth_getBlockByNumber: () => ({ number: "0x64", timestamp: "0x1" }),
      eth_call: () => SPENT,
      eth_blockNumber: () => "0x64",
      eth_getLogs: () => [{ transactionHash: TX }],
      eth_getTransactionReceipt: receipt(PAY_TO, 999n),
    });
    expect((await checkAuthorizationOnChain(ref())).kind).toBe("spent_elsewhere");
  });

  it("a null receipt (lagging node) is not an answer -> spent_unlocated, never spent_elsewhere", async () => {
    fakeNode({
      eth_getBlockByNumber: () => ({ number: "0x64", timestamp: "0x1" }),
      eth_call: () => SPENT,
      eth_blockNumber: () => "0x64",
      eth_getLogs: () => [{ transactionHash: TX }],
      eth_getTransactionReceipt: () => null,
    });
    expect((await checkAuthorizationOnChain(ref())).kind).toBe("spent_unlocated");
  });

  it("a reverted transaction never counts as paid", async () => {
    fakeNode({
      eth_getBlockByNumber: () => ({ number: "0x64", timestamp: "0x1" }),
      eth_call: () => SPENT,
      eth_blockNumber: () => "0x64",
      eth_getLogs: () => [{ transactionHash: TX }],
      eth_getTransactionReceipt: receipt(PAY_TO, 1000n, "0x0"),
    });
    expect((await checkAuthorizationOnChain(ref())).kind).toBe("spent_elsewhere");
  });

  it("spent but no log found -> spent_unlocated (cancelled looks the same; never money moved)", async () => {
    fakeNode({ eth_getBlockByNumber: () => ({ number: "0x64", timestamp: "0x1" }), eth_call: () => SPENT, eth_blockNumber: () => "0x64", eth_getLogs: () => [] });
    expect((await checkAuthorizationOnChain(ref())).kind).toBe("spent_unlocated");
  });

  it("unspent and chain clock past validBefore -> expired_unspent", async () => {
    const now = Math.floor(Date.now() / 1000);
    fakeNode({
      eth_call: () => UNSPENT,
      eth_getBlockByNumber: () => ({ number: "0x64", timestamp: "0x" + now.toString(16) }),
    });
    const v = await checkAuthorizationOnChain(ref({ validBefore: new Date((now - 3600) * 1000) }));
    expect(v.kind).toBe("expired_unspent");
  });

  it("unspent and still valid -> pending", async () => {
    const now = Math.floor(Date.now() / 1000);
    fakeNode({
      eth_call: () => UNSPENT,
      eth_getBlockByNumber: () => ({ number: "0x64", timestamp: "0x" + now.toString(16) }),
    });
    expect((await checkAuthorizationOnChain(ref())).kind).toBe("pending");
  });

  it("expiry is judged on the chain clock, not ours", async () => {
    // Our clock says expired; the chain says an hour earlier. Must stay pending.
    const chainNow = Math.floor(Date.now() / 1000) - 7200;
    fakeNode({
      eth_call: () => UNSPENT,
      eth_getBlockByNumber: () => ({ number: "0x64", timestamp: "0x" + chainNow.toString(16) }),
    });
    const v = await checkAuthorizationOnChain(ref({ validBefore: new Date(Date.now() - 3600_000) }));
    expect(v.kind).toBe("pending");
  });

  it("state and clock come from ONE block: a lagging node cannot make a settled payment look expired", async () => {
    // The authorization was spent in block 0x2000. A request pinned to "latest"
    // can land on a lagging node that has not seen it yet. The check must ask
    // about the exact block whose timestamp it is judging.
    const now = Math.floor(Date.now() / 1000);
    const askedAbout: unknown[] = [];
    fakeNode({
      eth_getBlockByNumber: () => ({ number: "0x2000", timestamp: "0x" + now.toString(16) }),
      eth_call: (params) => {
        const tag = params[1];
        askedAbout.push(tag);
        return typeof tag === "string" && /^0x[0-9a-f]+$/.test(tag) && parseInt(tag, 16) >= 0x2000
          ? SPENT
          : UNSPENT;
      },
      eth_blockNumber: () => "0x2000",
      eth_getLogs: () => [{ transactionHash: TX }],
      eth_getTransactionReceipt: receipt(PAY_TO, 1000n),
    });
    const v = await checkAuthorizationOnChain(ref({ validBefore: new Date((now - 3600) * 1000) }));
    expect(askedAbout).toEqual(["0x2000"]);
    expect(v).toEqual({ kind: "spent", settlementId: TX });
  });

  it("RPC failure -> unknown, never throws", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network down"); }));
    expect((await checkAuthorizationOnChain(ref())).kind).toBe("unknown");
  });

  it("malformed stored authorization -> unknown without any RPC call", async () => {
    const calls = fakeNode({});
    const v = await checkAuthorizationOnChain(ref({ nonce: "0x1234" }));
    expect(v.kind).toBe("unknown");
    expect(calls).toEqual([]);
  });

  it("bounds the log search to a fixed number of chunks", async () => {
    let logCalls = 0;
    fakeNode({
      eth_getBlockByNumber: () => ({ number: "0x64", timestamp: "0x1" }),
      eth_call: () => SPENT,
      eth_blockNumber: () => "0x" + (50_000_000).toString(16),
      eth_getLogs: () => { logCalls += 1; return []; },
    });
    await checkAuthorizationOnChain(ref({ openedAt: new Date(Date.now() - 30 * 86400_000) }));
    expect(logCalls).toBeLessThanOrEqual(3);
  });
});
