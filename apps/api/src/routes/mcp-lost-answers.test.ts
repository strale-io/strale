/**
 * A client that stops waiting for a paid call and asks again, against the
 * hosted endpoints: a real server, a real MCP client and real connections.
 * Only the REST API behind the tools is a stand-in. Like Strale, it charges
 * once per Idempotency-Key.
 */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { serve, type ServerType } from "@hono/node-server";
import { Hono } from "hono";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const revoked = vi.hoisted(() => new Set<string>());
const API = vi.hoisted(() => (process.env.STRALE_BASE_URL = "http://strale-api.test"));
vi.mock("../lib/attribution.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/attribution.js")>()),
  recordDiscoveryHit: vi.fn(),
}));
vi.mock("../lib/api-keys.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/api-keys.js")>()),
  authenticateApiKey: vi.fn(async (key: string) => {
    if (key.includes("unchecked")) throw new Error("database down");
    return revoked.has(key) ? null : { user: { id: "user" }, apiKeyId: null };
  }),
}));

import { mcpRoute } from "./mcp.js";

const TOOL = { slug: "vat-validate", name: "VAT", description: "v", category: "validation", price_cents: 2, is_free_tier: false, input_schema: { type: "object", properties: { vat_number: { type: "string" } } }, output_schema: null };
const BUNDLE = { slug: "kyb-bundle", name: "KYB", description: "k", category: "compliance", price_cents: 250, geography: "eu", step_count: 2, capabilities: [] };
/** Its answers are posts by other people: NOT_KEPT_OUTPUTS, lib/not-kept-outputs.ts. */
const POSTS_TOOL = { ...TOOL, slug: "hacker-news-search", name: "HN", input_schema: { type: "object", properties: { query: { type: "string" } } } };
const POSTS = { type: "story", total_results: 1, results: [{ title: "zqpostwordzq", author: "zqauthorwordzq" }] };
const SHARED = /Nothing was charged again/;
const SLOW_MS = 500;

let server: ServerType;
let origin: string;
let runs: { account: string; key: string }[];
let answer: (run: number) => { status: number; body: unknown };
const unhandled = vi.fn();

beforeAll(async () => {
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith(API)) return realFetch(input, init);
    if (url.includes("/v1/capabilities")) return Response.json({ capabilities: [TOOL, POSTS_TOOL] });
    if (init?.method !== "POST") return Response.json({ solutions: [BUNDLE] });
    const headers = new Headers(init.headers);
    if (revoked.has(headers.get("Authorization")!.slice(7))) return Response.json({ error_code: "unauthorized", message: "Invalid API key." }, { status: 401 });
    const run = runs.push({ account: headers.get("Authorization")!, key: headers.get("Idempotency-Key")! });
    await sleep(SLOW_MS);
    if (String(init.body).includes(POSTS_TOOL.slug)) return Response.json(postsAnswer(url, run));
    const { status, body } = answer(run);
    return Response.json(body, { status });
  });
  process.on("unhandledRejection", unhandled);
  await new Promise<void>((listening) => {
    server = serve({ fetch: new Hono().route("/mcp", mcpRoute).fetch, port: 0, hostname: "127.0.0.1" }, (info: AddressInfo) => {
      origin = `http://127.0.0.1:${info.port}`;
      listening();
    });
  });
});
afterAll(() => {
  process.off("unhandledRejection", unhandled);
  server.close();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  runs = [];
  answer = (run) => ({ status: 200, body: { batch_id: `b-${run}`, result: { transaction_id: `t-${run}`, status: "completed", price_cents: 2, output: { run } }, meta: {} } });
  unhandled.mockClear();
});

/** What the API answers for a tool, a batch and a bundle that return posts. */
function postsAnswer(url: string, run: number) {
  if (url.endsWith("/batch")) return { batch_id: `b-${run}`, status: "completed", results: [{ index: 0, output: POSTS }] };
  if (url.includes("/solutions/")) return { result: { solution_slug: "kyb-bundle", transaction_id: `t-${run}`, status: "completed", steps: { [POSTS_TOOL.slug]: POSTS, other: { ok: true } } }, meta: {} };
  return { result: { transaction_id: `t-${run}`, status: "completed", price_cents: 2, output: POSTS }, meta: {} };
}

type Call = [name: string, args: Record<string, unknown>];
const tool: Call = ["strale_execute", { slug: "vat-validate", inputs: { vat_number: "SE1" } }];

/** Each test has its own account, so that no answer is left over from another. */
const newKey = () => `sk_live_${randomUUID()}`;

async function connect(path: string, key: string) {
  const client = new Client({ name: "test", version: "1" });
  // A fresh address for the limit of 60 requests a minute.
  const headers = { Authorization: `Bearer ${key}`, "X-Forwarded-For": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 250)).join(".")}` };
  await client.connect(new StreamableHTTPClientTransport(new URL(origin + path), { requestInit: { headers } }));
  const call = async ([name, args]: Call, timeout = 10_000) =>
    ((await client.callTool({ name, arguments: args }, undefined, { timeout })).content as { text: string }[]).map((c) => c.text).join("\n");
  /** Stops waiting and says so with notifications/cancelled, as the MCP SDKs do. */
  const givesUp = (c: Call) => expect(call(c, 150)).rejects.toThrow(/timed out/i);
  /** Stops waiting by closing the connection, as newer protocol versions do. */
  const hangsUp = ([name, args]: Call) => expect(fetch(origin + path, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 900, method: "tools/call", params: { name, arguments: args } }),
    signal: AbortSignal.timeout(150),
  }).then((r) => r.text())).rejects.toThrow();
  const post = (body: string) => fetch(origin + path, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body,
  });
  return { call, givesUp, hangsUp, post };
}
type Connection = Awaited<ReturnType<typeof connect>>;
const leaving: [string, "givesUp" | "hangsUp"][] = [["says that it stopped waiting", "givesUp"], ["closes the connection", "hangsUp"]];

const places: [string, string, Call][] = [
  ["a tool on /mcp", "/mcp", tool],
  ["a bundle on /mcp", "/mcp", ["strale_execute", { slug: "kyb-bundle", inputs: { name: "A" } }]],
  ["a batch on /mcp", "/mcp", ["strale_execute_batch", { slug: "vat-validate", inputs: [{ vat_number: "SE1" }], max_total_price_cents: 2 }]],
  ["a tool on /mcp/connector", "/mcp/connector", tool],
  ["a tool on a narrow entry point", "/mcp/eu-vat-check", ["vat-validate", { vat_number: "SE1" }]],
];

for (const [how, leave] of leaving) {
  it.concurrent.each(places)(`%s: the client ${how} and asks again later: one charge`, async (_name, path, args) => {
    const key = newKey();
    const client: Connection = await connect(path, key);
    await client[leave](args);
    await sleep(SLOW_MS);
    const again = await client.call(args);
    expect(again).toMatch(SHARED);
    expect(chargesTo(key)).toBe(1);
  });
}

const postsCalls: [string, string, Call][] = [
  ["a tool on /mcp", "/mcp", ["strale_execute", { slug: POSTS_TOOL.slug, inputs: { query: "q" } }]],
  ["a tool on /mcp/connector", "/mcp/connector", ["strale_execute", { slug: POSTS_TOOL.slug, inputs: { query: "q" } }]],
  ["a batch", "/mcp", ["strale_execute_batch", { slug: POSTS_TOOL.slug, inputs: [{ query: "q" }], max_total_price_cents: 2 }]],
  ["a bundle with such a step", "/mcp", ["strale_execute", { slug: "kyb-bundle", inputs: { name: POSTS_TOOL.slug } }]],
];
for (const [how, leave] of leaving) {
  it.concurrent.each(postsCalls)(`posts by other people, %s: nothing of them stays when the client ${how}`, async (_name, path, args) => {
    const key = newKey();
    const client = await connect(path, key);
    await client[leave](args);
    await sleep(SLOW_MS);
    const again = await client.call(args);
    expect(again).toMatch(SHARED);
    expect(again).toContain("is not kept");
    expect(again).toMatch(/"(transaction_id|batch_id)": "[tb]-/);
    expect(again).not.toMatch(/zqpostwordzq|zqauthorwordzq/);
    expect(chargesTo(key)).toBe(1);
    // Collected once. The next one is a new call, with the posts.
    expect(await client.call(args)).toContain("zqpostwordzq");
    expect(chargesTo(key)).toBe(2);
  });
}

const chargesTo = (key: string) => runs.filter((r) => r.account === `Bearer ${key}`).length;

it.concurrent.each(leaving)("the client %s and asks again while the call runs: one charge", async (_name, leave) => {
  const key = newKey();
  const client = await connect("/mcp", key);
  await client[leave](tool);
  expect(await client.call(tool)).toMatch(SHARED);
  expect(chargesTo(key)).toBe(1);
});

it.concurrent.each(leaving)("a new connection finds the answer after the client %s, once", async (_name, leave) => {
  const key = newKey();
  await (await connect("/mcp", key))[leave](tool);
  await sleep(SLOW_MS);
  const later = await connect("/mcp", key);
  expect(await later.call(tool)).toMatch(SHARED);
  expect(await later.call(tool)).not.toMatch(SHARED);
  expect(chargesTo(key)).toBe(2);
});

it.concurrent("a repeat after an answer that arrived is a new, charged call", async () => {
  const key = newKey();
  const client = await connect("/mcp", key);
  await client.call(tool);
  expect(await client.call(tool)).not.toMatch(SHARED);
  expect(chargesTo(key)).toBe(2);
});

it.concurrent("an answer never reaches another account, no account or another endpoint", async () => {
  const [key, other] = [newKey(), newKey()];
  await (await connect("/mcp", key)).givesUp(tool);
  // One call while the first still runs, one after it ended.
  for (const pause of [0, SLOW_MS]) {
    await sleep(pause);
    expect(await (await connect("/mcp", other)).call(tool)).not.toMatch(SHARED);
    expect(await (await connect("/mcp", "")).call(tool)).toMatch(/Authentication required/);
    expect(await (await connect("/mcp/connector", key)).call(tool)).not.toMatch(SHARED);
  }
  expect(chargesTo(other)).toBe(2);
  expect(chargesTo(key)).toBe(3);
  expect(await (await connect("/mcp", key)).call(tool)).toMatch(SHARED);
});

it.concurrent("two clients of one account use the same request id: one leaves, the other gets its answer", async () => {
  const key = newKey();
  const [leaves, stays] = [await connect("/mcp", key), await connect("/mcp", key)];
  const staying = stays.call(["strale_execute", { slug: "vat-validate", inputs: { vat_number: "DK2" } }]);
  await sleep(100); // the call that stays is the first with this id
  await leaves.givesUp(tool);
  expect(await staying).toContain('"run"');
  await sleep(SLOW_MS); // both calls have ended
  expect(await leaves.call(tool)).toMatch(SHARED);
  expect(chargesTo(key)).toBe(2);
});

it.concurrent("another account cannot mark a call as unseen", async () => {
  const key = newKey();
  const [client, stranger] = [await connect("/mcp", key), await connect("/mcp", newKey())];
  const waiting = client.call(tool);
  await stranger.givesUp(tool);
  await waiting;
  expect(await client.call(tool)).not.toMatch(SHARED);
  expect(chargesTo(key)).toBe(2);
});

it.concurrent("a revoked key does not collect an answer", async () => {
  const key = newKey();
  const client = await connect("/mcp", key);
  await client.givesUp(tool);
  await sleep(SLOW_MS);
  revoked.add(key);
  const refused = await client.call(tool);
  expect(refused).toMatch(/unauthorized/i);
  expect(refused).not.toContain("t-");
  expect(chargesTo(key)).toBe(1);
});

it.concurrent("an answer is handed over when its key cannot be checked", async () => {
  const key = `sk_live_unchecked${randomUUID()}`;
  const client = await connect("/mcp", key);
  await client.givesUp(tool);
  await sleep(SLOW_MS);
  expect(await client.call(tool)).toMatch(SHARED);
  expect(chargesTo(key)).toBe(1);
});

it.concurrent("two calls in one POST: cancelling one leaves the other alone", async () => {
  const key = newKey();
  const client = await connect("/mcp", key);
  const other: Call = ["strale_execute", { slug: "vat-validate", inputs: { vat_number: "DK2" } }];
  const both = client.post(JSON.stringify([tool, other].map(([name, args], i) => ({ jsonrpc: "2.0", id: 701 + i, method: "tools/call", params: { name, arguments: args } }))));
  await sleep(150);
  await client.post('{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":701}}');
  await (await both).text();
  expect(await client.call(other)).not.toMatch(SHARED);
  expect(await client.call(tool)).toMatch(SHARED);
  expect(chargesTo(key)).toBe(3);
});

it.concurrent("a cancel with a request id that is no id does no harm", async () => {
  const client = await connect("/mcp", newKey());
  const nested = "[".repeat(100_000) + "]".repeat(100_000);
  for (const id of [nested, "null", "{}"]) {
    const sent = await client.post(`{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":${id}}}`);
    expect(sent.status).toBeLessThan(500);
  }
});

it("a closed connection leaves no unhandled rejection", async () => {
  await (await connect("/mcp", newKey())).hangsUp(tool);
  await sleep(SLOW_MS + 200);
  expect(unhandled).not.toHaveBeenCalled();
});
