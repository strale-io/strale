/**
 * Offchain (CCIP-read, EIP-3668) gateway requests for the ENS tools.
 *
 * A name such as `jesse.cb.id` keeps its records outside the chain: its
 * resolver answers with a list of gateway URLs, and the client asks one of
 * them and hands the answer back to the resolver. The name's owner chooses
 * those URLs, so each request goes through `safeFetch`, like any other address
 * Strale did not choose, with the limits below. viem calls `request` for every
 * gateway query, the ones inside a local batch (`x-batch-gateway:true`, which
 * the Universal Resolver uses) and the ones of a nested lookup included.
 */

import {
  BaseError,
  ContractFunctionRevertedError,
  decodeAbiParameters,
  decodeErrorResult,
  decodeFunctionData,
  decodeFunctionResult,
  HttpRequestError,
  isHex,
  offchainLookupAbiItem,
  offchainLookupSignature,
  parseAbi,
  type CcipRequestParameters,
  type Hex,
  type HttpTransport,
} from "viem";
import {
  ENS_OFFCHAIN_GATEWAY,
  ethRpcFailure,
  gatewayDataUnusable,
  gatewayHttpFailure,
  gatewaySilent,
  gatewayUnusable,
} from "./eth-rpc-endpoints.js";
import { readTextWithLimit, ResourceLimitError } from "./resource-limits.js";
import { discardBody, safeFetch } from "./safe-fetch.js";
import { fetchUnavailable, UpstreamUnavailableError } from "./upstream-result.js";
import { STRALE_USER_AGENT } from "./user-agent.js";

/**
 * One run of a tool makes two lookups of one or two gateway queries each.
 * A gateway that does not answer is tried in a second run (lib/retry.ts), and
 * both must fit POST /v1/do's 30 seconds together with the RPC calls.
 */
export const ENS_GATEWAY_LIMITS = {
  /** Gateway URLs tried for one query. */
  urlsPerQuery: 3,
  /** Gateway URLs tried in one run of the tool. */
  requests: 8,
  /** Redirects, name lookup and reading the answer included. */
  requestMs: 6_000,
  /** From the first gateway request of the run to the end of the last. */
  totalMs: 12_000,
  /** An answer with storage proofs is tens of kilobytes. */
  answerBytes: 1024 * 1024,
} as const;

/** Reverts of the Universal Resolver that say there is no such record. */
const NO_RECORD: ReadonlySet<string> = new Set([
  "ResolverNotContract",
  "ResolverNotFound",
  "ReverseAddressMismatch",
  "UnsupportedResolverProfile",
]);
/** Its reverts for a name's resolver that failed; a gateway's failure when the lookup was handed off. */
const RESOLVER_FAILED: ReadonlySet<string> = new Set(["HttpError", "ResolverError"]);

/** The error names in viem's chain, and the contract's own error when it was decoded. */
function describeError(err: unknown): { names: string[]; revert: string | undefined } {
  const names: string[] = [];
  let revert: string | undefined;
  for (let e = err, depth = 0; e && depth < 8; e = (e as { cause?: unknown }).cause, depth++) {
    names.push(String((e as { name?: unknown }).name));
    if (e instanceof ContractFunctionRevertedError) revert ??= e.data?.errorName;
  }
  return { names, revert };
}

const LOCAL_BATCH = "x-batch-gateway:true";
const batchAbi = parseAbi([
  "struct Query { address sender; string[] urls; bytes data; }",
  "function query(Query[] queries) view returns (bool[] failures, bytes[] responses)",
]);

/** The contract's hand-off to a gateway, when that is what an RPC error holds. */
function readHandOff(err: unknown): { urls: readonly string[]; callData: Hex; callback: Hex } | undefined {
  const found = err instanceof BaseError ? (err.walk() as { data?: unknown }).data : undefined;
  const data = typeof found === "object" ? (found as { data?: unknown } | null)?.data : found;
  if (!isHex(data) || !data.startsWith(offchainLookupSignature)) return undefined;
  const [, urls, callData, callback] = decodeErrorResult({ abi: [offchainLookupAbiItem], data }).args;
  return { urls, callData, callback };
}

/** Whether any query of a batch failed, in the answer viem made for it. */
function batchFailed(callData: Hex, answer: Hex): boolean {
  const [queries] = decodeFunctionData({ abi: batchAbi, data: callData }).args;
  const [failures, responses] = decodeFunctionResult({ abi: batchAbi, functionName: "query", data: answer });
  return queries.some(({ urls, data }, i) => failures[i] || (urls.includes(LOCAL_BATCH) && batchFailed(data, responses[i])));
}

/** Make one for each run of a tool: it counts that run's requests. */
export function createEnsGateway(limits: { [K in keyof typeof ENS_GATEWAY_LIMITS]: number } = ENS_GATEWAY_LIMITS) {
  let requests = 0;
  let deadline: number | undefined;
  let asked = false;
  /** Of the latest hand-off: a contract may hand off again after a gateway failed. */
  let lastFailure: UpstreamUnavailableError | undefined;
  let batch: { callData: Hex; callback: Hex } | undefined;

  async function ask(url: string, data: Hex, sender: string): Promise<Hex> {
    deadline ??= performance.now() + limits.totalMs;
    const leftMs = Math.ceil(Math.min(limits.requestMs, deadline - performance.now()));
    if (leftMs <= 0) throw gatewaySilent();
    if (requests >= limits.requests) throw gatewayUnusable();
    requests++;

    const get = url.includes("{data}");
    const target = url.replace("{sender}", sender.toLowerCase()).replace("{data}", data);

    let response: Response;
    let text: string;
    try {
      response = await safeFetch(target, {
        method: get ? "GET" : "POST",
        headers: { "User-Agent": STRALE_USER_AGENT, ...(get ? {} : { "Content-Type": "application/json" }) },
        body: get ? undefined : JSON.stringify({ data, sender }),
        timeoutMs: leftMs,
        httpsOnly: true,
      });
      if (!response.ok) {
        await discardBody(response, "ENS gateway error status");
        throw gatewayHttpFailure(response.status);
      }
      text = await readTextWithLimit(response, limits.answerBytes, "name", "a name whose gateway answer is");
    } catch (err) {
      if (err instanceof ResourceLimitError) throw gatewayDataUnusable("TooLarge");
      if (err instanceof UpstreamUnavailableError) throw err;
      // A timeout or a network error may pass; a URL that safeFetch refuses will not.
      throw fetchUnavailable("gateway", err) instanceof UpstreamUnavailableError ? gatewaySilent() : gatewayUnusable();
    }

    let answer: unknown = text;
    if (response.headers.get("content-type")?.startsWith("application/json")) {
      try {
        answer = (JSON.parse(text) as { data?: unknown } | null)?.data;
      } catch {
        throw gatewayDataUnusable("NotJson");
      }
    }
    if (!isHex(answer)) throw gatewayDataUnusable("NotHex");
    return answer;
  }

  /** viem's `ccipRead.request`: the first URL that answers. */
  async function request({ data, sender, urls }: CcipRequestParameters): Promise<Hex> {
    asked = true;
    let failure = gatewayUnusable();
    for (const url of urls.slice(0, limits.urlsPerQuery)) {
      try {
        return await ask(url, data, sender);
      } catch (err) {
        if (!(err instanceof UpstreamUnavailableError)) throw err;
        failure = err;
      }
    }
    lastFailure = failure;
    // Inside a batch viem passes a failure on to the contract, and the contract
    // is given the HTTP status only when the error is viem's own.
    const status = /^HTTP (\d+)$/.exec(failure.code ?? "")?.[1];
    throw status ? new HttpRequestError({ status: Number(status), url: "" }) : failure;
  }

  /**
   * The client's transport, with the hand-offs and their callbacks read on the
   * way. viem answers a query of a batch itself when it does not accept it (too
   * deep, no batch, over its limits), without calling `request`, and only the
   * callback to the contract shows that.
   */
  function transport(inner: HttpTransport): HttpTransport {
    return (options) => {
      const made = inner(options);
      const send = made.request as (args: { method: string; params?: unknown }, options?: unknown) => Promise<unknown>;
      const watched: typeof send = async (args, options) => {
        const data = args.method === "eth_call" ? (args.params as [{ data?: Hex }])[0].data : undefined;
        if (batch && data?.startsWith(batch.callback)) {
          const [answer] = decodeAbiParameters([{ type: "bytes" }, { type: "bytes" }], `0x${data.slice(10)}`);
          if (batchFailed(batch.callData, answer)) lastFailure ??= gatewayUnusable();
          batch = undefined;
        }
        try {
          return await send(args, options);
        } catch (err) {
          const handOff = readHandOff(err);
          if (handOff) {
            lastFailure = undefined;
            batch = handOff.urls.includes(LOCAL_BATCH) ? handOff : undefined;
          }
          throw err;
        }
      };
      return { ...made, request: watched as typeof made.request };
    };
  }

  /**
   * Run one lookup, and tell "no such record" (null) from a gateway that
   * failed or whose answer the contract rejected, which is thrown. viem answers
   * null for both, so call its ENS actions with `strict: true`. Any other error,
   * an RPC failure among them, is thrown as it is.
   */
  async function lookup<T>(read: () => Promise<T | null>): Promise<T | null> {
    asked = false;
    lastFailure = undefined;
    batch = undefined;
    let value: T | null;
    try {
      value = await read();
    } catch (err) {
      const failure = ethRpcFailure("Ethereum RPC", "ENS lookup failed", err);
      const typed = failure instanceof UpstreamUnavailableError;
      if (typed && failure.upstream !== ENS_OFFCHAIN_GATEWAY) throw err;
      if (lastFailure) throw lastFailure;
      const { names, revert } = describeError(err);
      // `typed` here: the revert came after the lookup was handed off.
      if (revert && (NO_RECORD.has(revert) || (!typed && RESOLVER_FAILED.has(revert)))) return null;
      if (typed) throw failure;
      // The contract passed the gateway's answer on, and it does not decode.
      if (asked && !names.some((name) => /^OffchainLookup|ZeroData/.test(name))) throw gatewayDataUnusable("NotDecodable");
      throw err;
    }
    if (value === null && lastFailure) throw lastFailure;
    return value;
  }

  return { ccipRead: { request }, transport, lookup };
}

export type EnsGateway = ReturnType<typeof createEnsGateway>;
