/**
 * Read-only chain lookups for x402 settlements that ended in doubt (audit 1.6).
 *
 * When the facilitator call throws, nobody on our side knows whether USDC
 * moved. The chain does. A payment is an EIP-3009 authorization signed by the
 * payer; USDC records each one as spent under (payer, nonce) and exposes it
 * through `authorizationState(address,bytes32)`. That is a free `eth_call` to
 * any public Base node, so no new vendor and nothing paid.
 *
 *   spent                      → the settlement happened. The transaction hash
 *                                is found from the `AuthorizationUsed` log so
 *                                the row can carry the real settlement id.
 *   not spent, past validBefore → the authorization can never be spent again.
 *                                Nothing moved and nothing will.
 *   not spent, before validBefore → still possible. Ask again later.
 *
 * Nothing here writes anywhere or signs anything. Every call has a timeout and
 * every failure is returned as `unknown`, never thrown, so a flaky node cannot
 * turn into a wrong answer about money.
 */

import { x402ChainTarget } from "./x402-gateway.js";
import { logError } from "./log.js";
import { readJsonWithLimit } from "./resource-limits.js";

const AUTHORIZATION_STATE_SELECTOR = "0xe94a0102"; // authorizationState(address,bytes32)
const AUTHORIZATION_USED_TOPIC =
  "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5"; // AuthorizationUsed(address,bytes32)

const TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"; // Transfer(address,address,uint256)

const RPC_TIMEOUT_MS = 5_000;
/** Public nodes cap a log query's block span; stay well under the common 10,000. */
const LOG_CHUNK_BLOCKS = 9_000;
/** At most this many log queries per intent (about 15 hours of Base blocks). */
const MAX_LOG_CHUNKS = 3;
/** Base produces a block every 2 seconds. Used only to size the log window. */
const BLOCK_SECONDS = 2;
/** Slack added to the log window on each side, in blocks. */
const LOG_WINDOW_SLACK_BLOCKS = 600;

const PUBLIC_RPC: Record<string, string> = {
  base: "https://mainnet.base.org",
  "base-sepolia": "https://sepolia.base.org",
};

export type ChainVerdict =
  /** The authorization was spent by a transfer; `settlementId` is that transaction's hash. */
  | { kind: "spent"; settlementId: string }
  /**
   * The authorization was used, but not to pay us: the transaction that spent
   * it has no USDC transfer from the payer to our wallet for the price. A
   * payer can burn the same nonce on another payee. Nothing reached us, so this
   * is never recorded as paid; a person looks.
   */
  | { kind: "spent_elsewhere"; settlementId: string; reason: string }
  /**
   * The chain says the pair is used, but no AuthorizationUsed transaction was
   * found. A payer can also cancel an authorization, which looks the same from
   * `authorizationState`, so this is NOT treated as money moved. A person looks.
   */
  | { kind: "spent_unlocated"; reason: string }
  /** Not spent, and the chain clock is past validBefore: it never will be. */
  | { kind: "expired_unspent" }
  /** Not spent yet, signature still valid. Ask again later. */
  | { kind: "pending" }
  /** The lookup itself failed. Says nothing about the money. */
  | { kind: "unknown"; reason: string };

export interface AuthorizationRef {
  payerAddress: string;
  nonce: string;
  validBefore: Date;
  /** When the intent was opened; sizes the log window for the hash lookup. */
  openedAt: Date;
  /** Smallest USDC amount (atomic units) a transfer to us must carry to count as paid. */
  minAtomic: bigint;
}

function rpcUrl(): string {
  const configured = process.env.X402_CHAIN_RPC_URL?.trim();
  if (configured) return configured;
  const { network } = x402ChainTarget();
  return PUBLIC_RPC[network] ?? PUBLIC_RPC["base-sepolia"];
}

const EXPECTED_CHAIN_ID: Record<string, number> = { base: 8453, "base-sepolia": 84532 };

let rpcId = 0;
async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(rpcUrl(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
    signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`rpc http ${res.status}`);
  const body = (await readJsonWithLimit<{ result?: T; error?: { message?: string } }>(res, 2_000_000, "rpc", "the chain node")) as { result?: T; error?: { message?: string } };
  if (body.error) throw new Error(`rpc error: ${body.error.message ?? "unknown"}`);
  if (body.result === undefined) throw new Error("rpc returned no result");
  return body.result;
}

const hex32 = /^0x[0-9a-fA-F]{64}$/;
const addr = /^0x[0-9a-fA-F]{40}$/;

/** `authorizationState` is `true` once the (payer, nonce) pair has been used or cancelled. */
async function authorizationSpent(payer: string, nonce: string, blockTag: string): Promise<boolean> {
  const { usdcAddress } = x402ChainTarget();
  const data =
    AUTHORIZATION_STATE_SELECTOR +
    payer.toLowerCase().replace(/^0x/, "").padStart(64, "0") +
    nonce.toLowerCase().replace(/^0x/, "");
  const out = await rpc<string>("eth_call", [{ to: usdcAddress, data }, blockTag]);
  if (!hex32.test(out)) throw new Error(`unexpected eth_call result: ${String(out).slice(0, 80)}`);
  return BigInt(out) !== 0n;
}

/**
 * Did this transaction move at least `minAtomic` USDC from the payer to our
 * wallet? An AuthorizationUsed event alone only says the payer's nonce was
 * burned, not who got paid.
 */
async function paidUs(txHash: string, payer: string, minAtomic: bigint): Promise<boolean> {
  const { usdcAddress, payTo } = x402ChainTarget();
  // Our own misconfiguration says nothing about the payment: retry, don't judge.
  if (!addr.test(payTo)) throw new Error("x402 payTo address is not configured");
  const receipt = await rpc<{ status?: string; logs?: Array<{ address?: string; topics?: string[]; data?: string }> } | null>(
    "eth_getTransactionReceipt",
    [txHash],
  );
  // A mined transaction can still read as null on a lagging node. Not an answer.
  if (!receipt) throw new Error("transaction receipt not available yet");
  if (receipt.status === "0x0") return false;
  if (receipt.status !== "0x1") throw new Error(`unexpected receipt status: ${String(receipt.status)}`);
  const pad = (a: string) => "0x" + a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  let total = 0n;
  for (const log of receipt.logs ?? []) {
    if (log.address?.toLowerCase() !== usdcAddress.toLowerCase()) continue;
    const t = log.topics ?? [];
    if (t[0]?.toLowerCase() !== TRANSFER_TOPIC) continue;
    if (t[1]?.toLowerCase() !== pad(payer) || t[2]?.toLowerCase() !== pad(payTo)) continue;
    if (typeof log.data === "string" && hex32.test(log.data)) total += BigInt(log.data);
  }
  return total >= minAtomic;
}

async function findSettlementTx(payer: string, nonce: string, openedAt: Date): Promise<string | null> {
  const { usdcAddress } = x402ChainTarget();
  const latestHex = await rpc<string>("eth_blockNumber", []);
  const latest = Number(BigInt(latestHex));
  const ageBlocks = Math.max(0, Math.ceil((Date.now() - openedAt.getTime()) / 1000 / BLOCK_SECONDS));
  const earliest = Math.max(0, latest - ageBlocks - LOG_WINDOW_SLACK_BLOCKS);
  const topics = [
    AUTHORIZATION_USED_TOPIC,
    "0x" + payer.toLowerCase().replace(/^0x/, "").padStart(64, "0"),
    nonce.toLowerCase(),
  ];
  let to = latest;
  for (let i = 0; i < MAX_LOG_CHUNKS && to >= earliest; i++) {
    const from = Math.max(earliest, to - LOG_CHUNK_BLOCKS + 1);
    const logs = await rpc<Array<{ transactionHash?: string }>>("eth_getLogs", [
      { address: usdcAddress, topics, fromBlock: "0x" + from.toString(16), toBlock: "0x" + to.toString(16) },
    ]);
    const hash = logs.find((l) => typeof l.transactionHash === "string" && hex32.test(l.transactionHash))
      ?.transactionHash;
    if (hash) return hash.toLowerCase();
    to = from - 1;
  }
  return null;
}

/**
 * The newest block, as its number and timestamp. The authorization state is
 * then read AT that block number, so "not spent" and "past validBefore" come
 * from the same block. A public endpoint is load-balanced; two separate
 * "latest" reads can land on nodes at different heights, and a lagging node
 * saying "not spent" next to a current node's clock would wrongly read as
 * "expired" for a payment that had in fact settled.
 */
async function latestBlock(): Promise<{ tag: string; timestamp: number }> {
  const block = await rpc<{ number?: string; timestamp?: string }>("eth_getBlockByNumber", ["latest", false]);
  if (!block?.timestamp || !block.number) throw new Error("latest block had no number or timestamp");
  return { tag: block.number, timestamp: Number(BigInt(block.timestamp)) };
}

export async function checkAuthorizationOnChain(ref: AuthorizationRef): Promise<ChainVerdict> {
  if (!addr.test(ref.payerAddress) || !hex32.test(ref.nonce)) {
    return { kind: "unknown", reason: "stored authorization is not a plain EIP-3009 pair" };
  }
  try {
    // A node on the wrong chain (a testnet URL in a production setting, say)
    // would answer "not spent" for a payment that settled elsewhere. Refuse to
    // judge anything unless the node is on the chain we expect.
    const expectedChain = EXPECTED_CHAIN_ID[x402ChainTarget().network];
    const chainId = Number(BigInt(await rpc<string>("eth_chainId", [])));
    if (expectedChain === undefined || chainId !== expectedChain) {
      return { kind: "unknown", reason: `rpc node is on chain ${chainId}, expected ${expectedChain ?? "a known network"}` };
    }
    const block = await latestBlock();
    if (await authorizationSpent(ref.payerAddress, ref.nonce, block.tag)) {
      try {
        const settlementId = await findSettlementTx(ref.payerAddress, ref.nonce, ref.openedAt);
        if (settlementId) {
          if (await paidUs(settlementId, ref.payerAddress, ref.minAtomic)) return { kind: "spent", settlementId };
          return {
            kind: "spent_elsewhere",
            settlementId,
            reason: "the authorization was spent, but that transaction has no USDC transfer from the payer to our wallet for the price",
          };
        }
        return {
          kind: "spent_unlocated",
          reason: "authorization is used or cancelled on chain but no transfer for it was found in the searched block range",
        };
      } catch (err) {
        return {
          kind: "spent_unlocated",
          reason: `authorization is used or cancelled on chain; the transfer lookup failed: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
    const now = block.timestamp;
    // A margin past validBefore: the contract rejects at `now >= validBefore`,
    // and a block can land a moment after the one we read.
    if (now > Math.floor(ref.validBefore.getTime() / 1000) + 30) return { kind: "expired_unspent" };
    return { kind: "pending" };
  } catch (err) {
    logError("x402-chain-check-failed", err);
    return { kind: "unknown", reason: err instanceof Error ? err.message : String(err) };
  }
}
