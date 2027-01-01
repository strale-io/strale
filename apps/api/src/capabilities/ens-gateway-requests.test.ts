/**
 * Both ENS tools with real viem over a stubbed RPC: a name that keeps its
 * records offchain names its own gateway, which is asked with limits on URLs,
 * requests, time and size (lib/ens-gateway.ts). Hosts under example.test are
 * answered by the stub; anything else uses the real fetch and a local listener.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeAbiParameters,
  encodeAbiParameters,
  encodeErrorResult,
  encodeFunctionData,
  parseAbi,
  toFunctionSelector,
  type Hex,
} from "viem";

vi.mock("dns/promises", () => {
  const resolve4 = async (host: string) => [host === "elsewhere.example.test" ? "10.1.2.3" : "93.184.215.14"];
  const dns = { resolve4, resolve6: async () => [] };
  return { ...dns, default: dns };
});
/** The most characters that a viem decoder was given by code outside viem. */
let decoded = 0;
vi.mock("viem", async (importOriginal) => {
  const real = await importOriginal<typeof import("viem")>();
  const watch = (decode: (...args: never[]) => unknown) => (...args: unknown[]) => {
    for (const arg of args) {
      const data = typeof arg === "string" ? arg : (arg as { data?: unknown } | undefined)?.data;
      if (typeof data === "string") decoded = Math.max(decoded, data.length);
    }
    return decode(...(args as never[]));
  };
  const decoders = Object.entries(real).filter(([name, value]) => name.startsWith("decode") && typeof value === "function");
  return { ...real, ...Object.fromEntries(decoders.map(([name, value]) => [name, watch(value as never)])) };
});
// The real limits, with times a test can wait for.
vi.mock("../lib/ens-gateway.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/ens-gateway.js")>();
  return { ...real, createEnsGateway: () => real.createEnsGateway({ ...real.ENS_GATEWAY_LIMITS, requestMs: 200, totalMs: 500 }) };
});

import { getDirectExecutor } from "./index.js";
import "./ens-resolve.js";
import "./ens-reverse-lookup.js";
import { ENS_GATEWAY_LIMITS } from "../lib/ens-gateway.js";
import { ENS_OFFCHAIN_GATEWAY } from "../lib/eth-rpc-endpoints.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

const KEY = "abcDEF123456ghiJKL";
const OWNER = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const ZERO = "0x0000000000000000000000000000000000000000";
const RESOLVER = "0x231b0Ee14048e9dCcD1d247744d114a4EB5E8E63";
const NAME = "alice.cb.id";
const BATCH = "x-batch-gateway:true";
const ANSWER = "0xfeedbeef";
const GET = "https://gateway.example.test/{sender}/{data}.json";
const POST = "https://gateway.example.test/lookup";

const batchAbi = parseAbi([
  "struct Query { address sender; string[] urls; bytes data; }",
  "function query(Query[] queries) view returns (bool[] failures, bytes[] responses)",
]);
const errorAbi = parseAbi([
  "error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)",
  "error ResolverError(bytes errorData)",
  "error ResolverNotFound(bytes name)",
  "error UnsupportedResolverProfile(bytes4 selector)",
  "error ReverseAddressMismatch(string primary, bytes primaryAddress)",
]);
const SEL = {
  resolver: toFunctionSelector("resolver(bytes32)"),
  addr: toFunctionSelector("addr(bytes32)"),
  text: toFunctionSelector("text(bytes32,string)"),
  reverse: toFunctionSelector("reverseWithGateways(bytes,uint256,string[])"),
  forward: toFunctionSelector("resolveWithGateways(bytes,bytes,string[])"),
  callback: "0x12345678",
} as const;

type RpcAnswer = { result: Hex } | { error: { code: number; message: string; data?: Hex } } | { status: number };
const revertWith = (data: Hex): RpcAnswer => ({ error: { code: 3, message: "execution reverted", data } });
const address = (a: string): RpcAnswer => ({ result: encodeAbiParameters([{ type: "address" }], [a as Hex]) });

/** The contract handing its lookup to `urls`, or to a local batch of queries. */
function handOff(to: Hex, { urls, batch = 0 }: { urls: string[]; batch?: number }): RpcAnswer {
  const callData = batch
    ? encodeFunctionData({ abi: batchAbi, args: [Array.from({ length: batch }, () => ({ sender: to, urls, data: "0xabcdef" as Hex }))] })
    : "0xabcdef";
  return revertWith(
    encodeErrorResult({ abi: errorAbi, errorName: "OffchainLookup", args: [to, batch ? [BATCH] : urls, callData, SEL.callback, "0x"] }),
  );
}

let rpc: Record<string, (to: Hex, data: Hex) => RpcAnswer>;
let gateway: (url: string, init: RequestInit) => Response | Promise<Response>;
let asked: { url: string; init: RequestInit }[];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const realFetch = globalThis.fetch;
const fetchStub = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
  const url = String(input instanceof Request ? input.url : input);
  const host = new URL(url).hostname;
  if (host.endsWith(".example.test")) {
    asked.push({ url, init });
    const response = await gateway(url, init);
    const location = response.headers.get("location");
    // As fetch does it: only a caller that asks for "manual" sees the 3xx.
    return location && init.redirect !== "manual" ? fetchStub(location, init) : response;
  }
  if (host !== "eth-mainnet.g.alchemy.com") return realFetch(url, init);
  const body = JSON.parse(String(init.body)) as { id: number; params: [{ to: Hex; data: Hex }] };
  const { to, data } = body.params[0];
  const answer = (rpc[data.slice(0, 10)] ?? (() => ({ error: { code: -32602, message: "unexpected call" } })))(to, data);
  return "status" in answer ? new Response("", { status: answer.status }) : json({ jsonrpc: "2.0", id: body.id, ...answer });
};

let local: Server;
let port: number;
let connections = 0;
let savedKey: string | undefined;
beforeAll(async () => {
  savedKey = process.env.ALCHEMY_API_KEY;
  process.env.ALCHEMY_API_KEY = KEY;
  globalThis.fetch = fetchStub as typeof fetch;
  local = createServer((_req, res) => res.setHeader("content-type", "application/json").end(JSON.stringify({ data: ANSWER })));
  local.on("connection", () => connections++);
  await new Promise<void>((done) => local.listen(0, "127.0.0.1", done));
  port = (local.address() as AddressInfo).port;
});
afterAll(async () => {
  globalThis.fetch = realFetch;
  if (savedKey === undefined) delete process.env.ALCHEMY_API_KEY;
  else process.env.ALCHEMY_API_KEY = savedKey;
  local.closeAllConnections();
  await new Promise((done) => local.close(done));
});

interface Tool {
  slug: string;
  input: Record<string, string>;
  /** The call that the name's resolver hands to its gateway. */
  handsOff: Hex;
  /** The contract's answer once the gateway has answered. */
  resolved: RpcAnswer;
  output: Record<string, unknown>;
}
const reverseAnswer: RpcAnswer = {
  result: encodeAbiParameters([{ type: "string" }, { type: "address" }, { type: "address" }], [NAME, RESOLVER, RESOLVER]),
};
const forwardAnswer: RpcAnswer = {
  result: encodeAbiParameters([{ type: "bytes" }, { type: "address" }], [encodeAbiParameters([{ type: "address" }], [OWNER]), RESOLVER]),
};
const tools: [string, Tool][] = [
  ["ens-resolve", { slug: "ens-resolve", input: { name: NAME }, handsOff: SEL.addr, resolved: address(OWNER), output: { resolved: true, address: OWNER } }],
  ["ens-reverse-lookup, the name", { slug: "ens-reverse-lookup", input: { address: OWNER }, handsOff: SEL.reverse, resolved: reverseAnswer, output: { ens_name: NAME, verified: true } }],
  ["ens-reverse-lookup, the check back", { slug: "ens-reverse-lookup", input: { address: OWNER }, handsOff: SEL.forward, resolved: forwardAnswer, output: { ens_name: NAME, verified: true } }],
];

beforeEach(() => {
  asked = [];
  connections = 0;
  gateway = () => json({ data: ANSWER });
  rpc = {
    [SEL.resolver]: () => address(RESOLVER),
    [SEL.addr]: () => address(OWNER),
    [SEL.text]: () => ({ result: encodeAbiParameters([{ type: "string" }], [""]) }),
    [SEL.reverse]: () => reverseAnswer,
    [SEL.forward]: () => forwardAnswer,
  };
});

const resolverError = (data: Hex) => revertWith(encodeErrorResult({ abi: errorAbi, errorName: "ResolverError", args: [data] }));
/** What a resolver reverts with when it does not accept the gateway's answer. */
const SIGNATURE_EXPIRED = toFunctionSelector("SignatureExpired()");
const rejects = (tool: Tool): RpcAnswer => (tool.slug === "ens-resolve" ? revertWith(SIGNATURE_EXPIRED) : resolverError(SIGNATURE_EXPIRED));

/**
 * The callback as the contracts do it: a plain lookup gets the answer, a batch
 * gets each query's answer or error, and the Universal Resolver reverts with
 * that error, wrapped in ResolverError when it is not an HttpError.
 */
const callback = (tool: Tool, batch: boolean) => (_to: Hex, data: Hex): RpcAnswer => {
  const [result] = decodeAbiParameters([{ type: "bytes" }, { type: "bytes" }], `0x${data.slice(10)}`);
  if (!batch) return result === ANSWER ? tool.resolved : rejects(tool);
  const [failures, responses] = decodeAbiParameters([{ type: "bool[]" }, { type: "bytes[]" }], result);
  if (!failures[0]) return responses[0] === ANSWER ? tool.resolved : rejects(tool);
  const isHttpError = responses[0].startsWith(toFunctionSelector("HttpError(uint16,string)"));
  return isHttpError ? revertWith(responses[0]) : resolverError(responses[0]);
};

function arrange(tool: Tool, urls: string[], batch: number) {
  rpc[tool.handsOff] = (to) => handOff(to, { urls, batch });
  rpc[SEL.callback] = callback(tool, batch > 0);
}
const run = (tool: Tool) => getDirectExecutor(tool.slug)!(tool.input) as Promise<{ output: Record<string, unknown> }>;
const failure = (tool: Tool) =>
  run(tool).then(
    (r) => {
      throw new Error(`expected a throw, got a billable result: ${JSON.stringify(r.output)}`);
    },
    (e: unknown) => e as UpstreamUnavailableError,
  );

/** Not billed, the name's fault and not Alchemy's, and nothing of the gateway's in the text. */
function expectGatewayFailure(err: UpstreamUnavailableError, retryable: boolean) {
  expect(err).toBeInstanceOf(UpstreamUnavailableError);
  expect(err.upstream).toBe(ENS_OFFCHAIN_GATEWAY);
  expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "target", counts_against_capability: false });
  expect(err.retryable).toBe(retryable);
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    expect(String((e as Error).message)).not.toMatch(/example\.test|127\.0\.0\.1|secret words|restricted/);
  }
}

describe.each(tools)("%s", (_label, tool) => {
  describe.each([
    ["the resolver's own gateway list", 0],
    ["a local batch", 1],
  ])("through %s", (_how, batch) => {
    it.each([
      ["GET", GET],
      ["POST", POST],
    ])("a gateway that answers %s resolves the name", async (method, url) => {
      arrange(tool, [url], batch);
      expect((await run(tool)).output).toMatchObject(tool.output);
      expect(asked).toHaveLength(1);
      expect(asked[0].init.method).toBe(method);
      if (method === "GET") expect(asked[0].url).toMatch(/^https:\/\/gateway\.example\.test\/0x[0-9a-f]{40}\/0xabcdef\.json$/);
      else expect(JSON.parse(String(asked[0].init.body))).toMatchObject({ data: "0xabcdef", sender: expect.stringMatching(/^0x/) });
    });

    it.each([
      ["http GET", () => `http://127.0.0.1:${port}/{data}`],
      ["http POST", () => `http://127.0.0.1:${port}/`],
      ["https GET", () => `https://127.0.0.1:${port}/{data}`],
      ["https POST", () => `https://127.0.0.1:${port}/`],
      ["https by name", () => `https://localhost:${port}/{data}`],
      ["http elsewhere", () => "http://other.example.test/"],
      ["http after a space", () => " http://other.example.test/"],
    ])("an unsupported gateway URL fails uncharged: %s", async (_kind, url) => {
      arrange(tool, [url()], batch);
      expectGatewayFailure(await failure(tool), false);
      expect(asked).toHaveLength(0);
      expect(connections).toBe(0);
    });

    it("an unsupported gateway host fails uncharged", async () => {
      arrange(tool, ["https://elsewhere.example.test/{data}"], batch);
      expectGatewayFailure(await failure(tool), false);
      expect(asked).toHaveLength(0);
    });

    it.each([
      ["GET 302", GET, 302, () => `http://127.0.0.1:${port}/`],
      ["POST 302", POST, 302, () => `http://127.0.0.1:${port}/`],
      ["POST 307", POST, 307, () => `http://127.0.0.1:${port}/`],
      ["GET 302 to http", GET, 302, () => "http://other.example.test/"],
      ["POST 302 to http", POST, 302, () => "http://other.example.test/"],
      ["POST 307 to http", POST, 307, () => "http://gateway.example.test/"],
      ["POST 308 to another host", POST, 308, () => "https://other.example.test/"],
    ])("an unsupported redirect fails uncharged: %s", async (_kind, url, status, location) => {
      gateway = (at) => (new URL(at).pathname === "/" ? json({ data: ANSWER }) : new Response(null, { status, headers: { location: location() } }));
      arrange(tool, [url], batch);
      expectGatewayFailure(await failure(tool), false);
      expect(asked).toHaveLength(1);
      expect(connections).toBe(0);
    });

    it("the next gateway is asked when one fails", async () => {
      gateway = (url) => (url.includes("down") ? json({ message: "secret words" }, 503) : json({ data: ANSWER }));
      arrange(tool, [`http://127.0.0.1:${port}/`, "https://down.example.test/{data}", GET], batch);
      expect((await run(tool)).output).toMatchObject(tool.output);
      expect(asked).toHaveLength(2);
      expect(connections).toBe(0);
    });

    it("at most three gateways are asked for one query", async () => {
      gateway = () => json({ message: "secret words" }, 404);
      arrange(tool, Array.from({ length: 20 }, () => GET), batch);
      const err = await failure(tool);
      expectGatewayFailure(err, false);
      expect(asked).toHaveLength(ENS_GATEWAY_LIMITS.urlsPerQuery);
    });

    it("an answer over the size limit is not read to its end", async () => {
      let sent = 0;
      const chunk = new Uint8Array(64 * 1024).fill(0x61);
      gateway = () =>
        new Response(
          new ReadableStream({
            pull(stream) {
              if (sent >= 50 * 1024 * 1024) return stream.close();
              sent += chunk.length;
              stream.enqueue(chunk);
            },
          }),
        );
      arrange(tool, [GET], batch);
      expectGatewayFailure(await failure(tool), false);
      expect(sent).toBeLessThan(2 * ENS_GATEWAY_LIMITS.answerBytes);
    });

    it.each(["before the headers", "in the body"])("gateways that stall %s are given up on within the time limit", async (where) => {
      const until = (signal: AbortSignal | null | undefined, stop: (reason: unknown) => void) =>
        signal?.addEventListener("abort", () => stop(signal.reason));
      gateway = (_url, { signal }) =>
        where === "in the body"
          ? new Response(new ReadableStream({ start: (stream) => until(signal, (reason) => stream.error(reason)) }))
          : new Promise((_resolve, reject) => until(signal, reject));
      arrange(tool, Array.from({ length: 20 }, () => GET), batch);
      const started = performance.now();
      expectGatewayFailure(await failure(tool), true);
      expect(performance.now() - started).toBeLessThan(2_000);
    }, 15_000);

    it.each([
      ["not hex", () => json({ data: "secret words" })],
      ["no JSON", () => new Response("secret words", { headers: { "content-type": "application/json" } })],
      ["JSON null", () => json(null)],
    ])("an answer that is %s is the gateway's failure", async (_kind, answer) => {
      gateway = answer;
      arrange(tool, [GET], batch);
      expectGatewayFailure(await failure(tool), false);
    });

    it.each(["0xdeadbeef", "0x"])("an answer the resolver rejects is the gateway's failure: %s", async (data) => {
      gateway = () => json({ data });
      arrange(tool, [GET], batch);
      expectGatewayFailure(await failure(tool), false);
      expect(asked).toHaveLength(1);
    });

    it("a gateway's error that the contract passes on bare is the gateway's failure", async () => {
      gateway = () => json({ data: "secret words" });
      arrange(tool, [GET], batch);
      rpc[SEL.callback] = () => revertWith(encodeErrorResult({ abi: parseAbi(["error Error(string)"]), args: ["secret words"] }));
      expectGatewayFailure(await failure(tool), false);
    });

    it("a lookup that keeps handing off stops at the request limit", async () => {
      arrange(tool, [GET], batch && 20);
      rpc[SEL.callback] = (to) => handOff(to, { urls: ["https://down.example.test/{data}", "https://down.example.test/b/{data}", GET], batch: batch && 20 });
      gateway = (url) => (url.includes("down") ? json({}, 404) : json({ data: ANSWER }));
      expectGatewayFailure(await failure(tool), false);
      expect(asked).toHaveLength(ENS_GATEWAY_LIMITS.requests);
    });

    it("an RPC failure after the gateway answered stays the RPC provider's", async () => {
      arrange(tool, [GET], batch);
      rpc[SEL.callback] = () => ({ status: 503 });
      const err = await failure(tool);
      expect(err.upstream).toBe("Ethereum RPC");
      expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "provider", counts_against_capability: true });
    });
  });
});

/** Each read with the empty answer its contract can give instead of a revert, and what that answer means. */
const emptyReads: [string, Tool, RpcAnswer, Record<string, unknown>][] = [
  ["ens-resolve, the address", tools[0][1], address(ZERO), { resolved: false, address: null }],
  ["ens-resolve, the avatar", { ...tools[0][1], handsOff: SEL.text }, { result: encodeAbiParameters([{ type: "string" }], [""]) }, { resolved: true, avatar_url: null }],
  [
    "ens-reverse-lookup, the name",
    tools[1][1],
    { result: encodeAbiParameters([{ type: "string" }, { type: "address" }, { type: "address" }], ["", RESOLVER, RESOLVER]) },
    { has_ens: false, verified: false },
  ],
  [
    "ens-reverse-lookup, the check back",
    tools[2][1],
    { result: encodeAbiParameters([{ type: "bytes" }, { type: "address" }], [encodeAbiParameters([{ type: "address" }], [ZERO]), RESOLVER]) },
    { has_ens: true, verified: false },
  ],
];

describe.each(emptyReads)("%s", (_label, tool, empty, output) => {
  const batchOf = (to: Hex, queries: { urls: string[]; data: Hex }[]) =>
    encodeFunctionData({ abi: batchAbi, args: [queries.map((query) => ({ sender: to, ...query }))] });
  const handOffBatch = (to: Hex, callData: Hex) =>
    revertWith(encodeErrorResult({ abi: errorAbi, errorName: "OffchainLookup", args: [to, [BATCH], callData, SEL.callback, "0x"] }));
  const leaf = { urls: [GET], data: "0xabcdef" as Hex };

  describe.each([
    ["nested too deep", (to: Hex) => [1, 2, 3, 4].reduce((data) => batchOf(to, [{ urls: [BATCH], data }]), batchOf(to, [leaf]))],
    ["with a part that is no batch", (to: Hex) => batchOf(to, [{ urls: [BATCH], data: "0xabcdef" }])],
    ["over viem's limit on URLs", (to: Hex) => batchOf(to, [{ ...leaf, urls: Array.from({ length: 300 }, () => GET) }, leaf])],
  ])("a batch %s", (_kind, callData) => {
    beforeEach(() => {
      rpc[tool.handsOff] = (to) => handOffBatch(to, callData(to));
    });

    it("fails uncharged when the contract reverts", async () => {
      rpc[SEL.callback] = () => rejects(tool);
      expectGatewayFailure(await failure(tool), false);
    });

    it("fails uncharged when the contract gives an empty answer", async () => {
      rpc[SEL.callback] = () => empty;
      expectGatewayFailure(await failure(tool), false);
    });
  });

  it("an empty answer after batches as deep as viem follows them is a billed answer", async () => {
    rpc[tool.handsOff] = (to) => handOffBatch(to, [1, 2, 3].reduce((data) => batchOf(to, [{ urls: [BATCH], data }]), batchOf(to, [leaf])));
    rpc[SEL.callback] = () => empty;
    expect((await run(tool)).output).toMatchObject(output);
    expect(asked).toHaveLength(1);
  });

  /** The first hand-off goes to one gateway and the contract then hands off to the other. */
  function handOffTwice(first: string, second: string) {
    let callbacks = 0;
    gateway = (url) => (url.includes("down") ? json({}, 404) : json({ data: ANSWER }));
    rpc[tool.handsOff] = (to) => handOff(to, { urls: [first], batch: 1 });
    rpc[SEL.callback] = (to) => (++callbacks % 2 ? handOff(to, { urls: [second], batch: 1 }) : empty);
  }
  const DOWN = "https://down.example.test/{data}";

  it("an empty answer is billed when a second gateway answered after the first failed", async () => {
    handOffTwice(DOWN, GET);
    expect((await run(tool)).output).toMatchObject(output);
    expect(asked).toHaveLength(2);
  });

  it("an empty answer is not billed when the contract goes on without the query that failed", async () => {
    let callbacks = 0;
    gateway = (url) => (url.includes("down") ? json({}, 404) : json({ data: ANSWER }));
    rpc[tool.handsOff] = (to) => handOffBatch(to, batchOf(to, [{ ...leaf, urls: [DOWN] }, leaf]));
    // The second time the one gateway fails and the third time it answers.
    rpc[SEL.callback] = (to) => [() => handOff(to, { urls: [DOWN], batch: 1 }), () => handOff(to, { urls: [GET], batch: 1 }), () => empty][callbacks++]();
    expectGatewayFailure(await failure(tool), false);
    expect(asked).toHaveLength(4);
  });

  it("large answers are counted and not decoded", async () => {
    gateway = () => json({ data: `0x${"ab".repeat(256 * 1024)}` });
    const inner = (to: Hex) => batchOf(to, [leaf, leaf]);
    rpc[tool.handsOff] = (to) => handOffBatch(to, batchOf(to, [{ urls: [BATCH], data: inner(to) }, { urls: [BATCH], data: inner(to) }]));
    rpc[SEL.callback] = () => empty;
    decoded = 0;
    expect((await run(tool)).output).toMatchObject(output);
    expect(asked).toHaveLength(4);
    expect(decoded).toBeGreaterThan(0);
    expect(decoded).toBeLessThan(10_000);
  });

  it("a hand-off over the size limit is not decoded, and an empty answer after it is not billed", async () => {
    rpc[tool.handsOff] = (to) => handOffBatch(to, batchOf(to, [{ ...leaf, data: `0x${"ab".repeat(64 * 1024)}` }]));
    rpc[SEL.callback] = () => empty;
    decoded = 0;
    expectGatewayFailure(await failure(tool), false);
    expect(asked).toHaveLength(1);
    expect(decoded).toBe(0);
  });

  it("an empty answer is not billed when the second gateway failed after the first answered", async () => {
    handOffTwice(GET, DOWN);
    expectGatewayFailure(await failure(tool), false);
    expect(asked).toHaveLength(2);
  });
});

describe("ens-resolve, the address and the avatar", () => {
  it.each([0, 1])("a gateway that fails is not billed as 'no avatar' (batch: %s)", async (batch) => {
    gateway = () => json({}, 503);
    arrange({ ...tools[0][1], handsOff: SEL.text }, [GET], batch);
    const err = await failure(tools[0][1]);
    expectGatewayFailure(err, true);
  });

  it.each(["addr", "text"] as const)("a gateway's answer to %s() that does not decode is the gateway's failure", async (read) => {
    arrange({ ...tools[0][1], handsOff: SEL[read], resolved: { result: "0xdeadbeef" } }, [GET], 0);
    expectGatewayFailure(await failure(tools[0][1]), false);
  });

  describe.each([
    ["addr", "the zero address", address(ZERO), { resolved: false, address: null }],
    ["text", "an empty text", { result: encodeAbiParameters([{ type: "string" }], [""]) }, { resolved: true, avatar_url: null }],
  ] as [("addr" | "text"), string, RpcAnswer, Record<string, unknown>][])("%s() that returns %s", (read, _what, empty, output) => {
    it("after its gateway failed is not billed", async () => {
      gateway = () => json({}, 404);
      rpc[SEL[read]] = (to) => handOff(to, { urls: [GET], batch: 1 });
      rpc[SEL.callback] = () => empty;
      expectGatewayFailure(await failure(tools[0][1]), false);
      expect(asked).toHaveLength(1);
    });

    it("after its gateway answered is a billed answer", async () => {
      rpc[SEL[read]] = (to) => handOff(to, { urls: [GET], batch: 1 });
      rpc[SEL.callback] = () => empty;
      expect((await run(tools[0][1])).output).toMatchObject(output);
      expect(asked).toHaveLength(1);
    });

    it("without a gateway is a billed answer", async () => {
      rpc[SEL[read]] = () => empty;
      expect((await run(tools[0][1])).output).toMatchObject(output);
      expect(asked).toHaveLength(0);
    });
  });

  it("a resolver without avatars is still a billed answer", async () => {
    rpc[SEL.text] = () => revertWith("0x");
    expect((await run(tools[0][1])).output).toMatchObject({ resolved: true, avatar_url: null });
  });
});

describe("ens-reverse-lookup", () => {
  it("an address without a name is still a billed answer", async () => {
    rpc[SEL.reverse] = () => ({ result: encodeAbiParameters([{ type: "string" }, { type: "address" }, { type: "address" }], ["", RESOLVER, RESOLVER]) });
    expect((await run(tools[1][1])).output).toMatchObject({ has_ens: false, ens_name: null, verified: false });
    expect(asked).toHaveLength(0);
  });
  const noRecord: [string, Hex][] = [
    ["ResolverNotFound", encodeErrorResult({ abi: errorAbi, errorName: "ResolverNotFound", args: ["0x00"] })],
    ["UnsupportedResolverProfile", encodeErrorResult({ abi: errorAbi, errorName: "UnsupportedResolverProfile", args: [SEL.addr] })],
    ["ReverseAddressMismatch", encodeErrorResult({ abi: errorAbi, errorName: "ReverseAddressMismatch", args: [NAME, RESOLVER] })],
  ];
  const legs: [string, Tool, Record<string, unknown>][] = [
    ["the name", tools[1][1], { has_ens: false, ens_name: null, verified: false }],
    ["the check back", tools[2][1], { has_ens: true, ens_name: NAME, verified: false }],
  ];
  describe.each(legs)("%s", (_leg, tool, output) => {
    it.each([...noRecord, ["ResolverError", encodeErrorResult({ abi: errorAbi, errorName: "ResolverError", args: ["0x"] })] as [string, Hex]])(
      "%s without an offchain gateway is a billed answer",
      async (_name, data) => {
        rpc[tool.handsOff] = () => revertWith(data);
        expect((await run(tool)).output).toMatchObject(output);
      },
    );

    it.each(noRecord)("%s after the gateway answered is a billed answer", async (_name, data) => {
      arrange(tool, [GET], 1);
      rpc[SEL.callback] = () => revertWith(data);
      expect((await run(tool)).output).toMatchObject(output);
      expect(asked).toHaveLength(1);
    });
  });
});
