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

import { isHex, HttpRequestError, type CcipRequestParameters, type Hex } from "viem";
import {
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

/** Make one for each run of a tool: it counts that run's requests. */
export function createEnsGateway(limits: { [K in keyof typeof ENS_GATEWAY_LIMITS]: number } = ENS_GATEWAY_LIMITS) {
  let requests = 0;
  let deadline: number | undefined;
  let lastFailure: UpstreamUnavailableError | undefined;

  async function ask(url: string, data: Hex, sender: string): Promise<Hex> {
    deadline ??= performance.now() + limits.totalMs;
    const leftMs = Math.ceil(Math.min(limits.requestMs, deadline - performance.now()));
    if (leftMs <= 0) throw gatewaySilent();
    if (requests >= limits.requests) throw gatewayUnusable();
    requests++;

    const get = url.includes("{data}");
    const target = url.replace("{sender}", sender.toLowerCase()).replace("{data}", data);
    if (!/^https:\/\//i.test(target)) throw gatewayUnusable();

    let response: Response;
    let text: string;
    try {
      response = await safeFetch(target, {
        method: get ? "GET" : "POST",
        headers: { "User-Agent": STRALE_USER_AGENT, ...(get ? {} : { "Content-Type": "application/json" }) },
        body: get ? undefined : JSON.stringify({ data, sender }),
        timeoutMs: leftMs,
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
   * Run one lookup through the Universal Resolver. It passes gateway failures
   * on as a contract revert, which viem answers with null, as it does for a
   * name that is not registered. A null or a revert after a gateway failed is
   * that failure, so it is thrown. An RPC failure is thrown as it is.
   */
  async function lookup<T>(read: () => Promise<T | null>): Promise<T | null> {
    lastFailure = undefined;
    let value: T | null;
    try {
      value = await read();
    } catch (err) {
      if (lastFailure && !(ethRpcFailure("Ethereum RPC", "ENS lookup failed", err) instanceof UpstreamUnavailableError)) throw lastFailure;
      throw err;
    }
    if (value === null && lastFailure) throw lastFailure;
    return value;
  }

  return { ccipRead: { request }, lookup };
}

export type EnsGateway = ReturnType<typeof createEnsGateway>;
