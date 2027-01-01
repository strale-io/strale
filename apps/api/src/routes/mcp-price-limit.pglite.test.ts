/**
 * What a call through the hosted MCP server costs, from the MCP request to the
 * wallet: the real /mcp routes, catalogue, POST /v1/do and bundle route on a
 * database with the real schema. Only the tool's own answer is a stand-in.
 * With no maximum the ceiling is the price in the catalogue the server holds;
 * a maximum that is set is respected, and a refused call is not charged.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import { Hono } from "hono";
import type { PGlite } from "@electric-sql/pglite";
import * as schema from "../db/schema.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { requestContext } from "../middleware/request-context.js";
import type { AppEnv } from "../types.js";
import { realSchemaDb } from "../test-helpers/real-schema-pglite.js";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../db/index.js", () => ({ getDb: () => state.db }));
vi.mock("../capabilities/guarded-executor.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  assertGuardedAllow: vi.fn(async () => undefined),
}));
// Ten calls a second per key; these tests make more.
vi.mock("../lib/rate-limit.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  rateLimitByKey: () => async (_c: unknown, next: () => Promise<void>) => next(),
}));
vi.mock("../lib/attribution.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/attribution.js")>()),
  recordDiscoveryHit: vi.fn(),
}));

const { registerCapability } = await import("../capabilities/index.js");
const { capabilitiesRoute } = await import("./capabilities.js");
const { doRoute } = await import("./do.js");
const { mcpRoute } = await import("./mcp.js");
const { solutionsRoute } = await import("./solutions.js");
const { solutionExecuteRoute } = await import("./solution-execute.js");

const ran = vi.fn();
for (const slug of ["test-dear", "test-repriced", "test-late", "test-raised"]) {
  registerCapability(slug, async () => {
    ran();
    return { output: { ok: true }, provenance: { source: "register.example", fetched_at: "2026-12-24T10:00:00.000Z" } };
  });
}

const KEY = "sk_live_" + "ef".repeat(32);
const START = 5000;
const app = new Hono<AppEnv>()
  .use("*", requestContext())
  .route("/v1", doRoute)
  .route("/v1/capabilities", capabilitiesRoute)
  .route("/v1/solutions", solutionsRoute)
  .route("/v1/solutions", solutionExecuteRoute)
  .route("/mcp", mcpRoute);

let pg: PGlite;
const tool = (slug: string, priceCents: number) =>
  pg.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents,
                               is_active, visible, marketplace_eligible, lifecycle_state)
     VALUES ($1, $1, 'd', 'compliance', '{"type":"object","properties":{"q":{"type":"string"}}}', '{"type":"object","properties":{}}', $2, true, true, true, 'active')`,
    [slug, priceCents]);

const call = async (slug: string, args: Record<string, unknown> = {}, path = "/mcp", server: { request: typeof app.request } = app) => {
  const res = await server.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "strale_execute", arguments: { slug, inputs: { q: "x" }, ...args } } }),
  });
  const raw = await res.text();
  const data = raw.match(/^data: (.*)$/m)?.[1] ?? raw;
  const { result } = JSON.parse(data) as { result: { isError?: boolean; content: { text: string }[] } };
  return { error: result.isError === true, text: result.content[0].text };
};
const spent = async () => START - (await pg.query<{ balance_cents: number }>(`SELECT balance_cents FROM wallets`)).rows[0].balance_cents;
const search = async (query: string) =>
  JSON.parse(JSON.parse((await (await app.request("/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "strale_search", arguments: { query, category: "compliance" } } }),
  })).text()).match(/^data: (.*)$/m)![1]).result.content[0].text).results as { slug: string; price_cents: number; price_formatted: string; max_price_cents?: number }[];

beforeAll(async () => {
  pg = await realSchemaDb();
  const db = drizzle(pg, { schema });
  // postgres-js hands back the rows themselves; PGlite wraps them.
  const unwrap = <T extends { execute: unknown }>(d: T): T => {
    const execute = (d.execute as (q: never) => Promise<{ rows: unknown[] }>).bind(d);
    return Object.assign(d, { execute: async (q: never) => (await execute(q)).rows });
  };
  const transaction = db.transaction.bind(db);
  state.db = Object.assign(unwrap(db), {
    transaction: (cb: (tx: never) => Promise<unknown>) => transaction((tx) => cb(unwrap(tx) as never)),
  });
  await tool("test-dear", 300);
  await tool("test-repriced", 300);
  await tool("test-raised", 300);
  const { rows: [bundle] } = await pg.query<{ id: string }>(
    `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier, maintenance_level,
                            geography, input_schema, example_input, example_output, is_active)
     VALUES ('test-dear-bundle', 'b', 'd', 'compliance-verification', 450, 300, 'compliance', 'low', 'eu', '{}', '{}', '{}', true) RETURNING id`);
  await pg.query(
    `INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map)
     VALUES ($1, 'test-dear', 1, false, 1, '{"q":"$input.q"}')`, [bundle.id]);
  const { rows: [user] } = await pg.query<{ id: string }>(
    `INSERT INTO users (email, api_key_hash, key_prefix, max_spend_per_hour_cents) VALUES ('buyer@example.com', $1, $2, 100000) RETURNING id`,
    [hashApiKey(KEY), getKeyPrefix(KEY)]);
  await pg.query(`INSERT INTO wallets (user_id, balance_cents) VALUES ($1, $2)`, [user.id, START]);

  // The MCP server calls its own API over HTTP; here that is the same app.
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const { pathname, search: query } = new URL(url);
    return app.request(pathname + query, init);
  });
  // Load the catalogue, then change what it does not know about.
  await search("test");
  await pg.query(`UPDATE capabilities SET price_cents = 350 WHERE slug = 'test-repriced'`);
  await tool("test-late", 300);
}, 60_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await pg.close();
});

beforeEach(async () => {
  ran.mockClear();
  await pg.query(`UPDATE wallets SET balance_cents = $1`, [START]);
});

describe("price limit of a call through the hosted MCP server", { timeout: 60_000 }, () => {
  it("search shows the price of a tool and a bundle above EUR 2", async () => {
    const found = Object.fromEntries((await search("test dear")).map((r) => [r.slug, [r.price_cents, r.price_formatted]]));
    expect(found).toMatchObject({ "test-dear": [300, "€3.00"], "test-dear-bundle": [450, "€4.50"] });
  });

  it.each(["/mcp", "/mcp/connector"])("%s: with no maximum, a EUR 3 tool and a EUR 4.50 bundle run and cost exactly that", async (path) => {
    const one = await call("test-dear", {}, path);
    expect(one.error, one.text).toBe(false);
    expect(JSON.parse(one.text)).toMatchObject({ price_cents: 300, output: { ok: true } });
    expect(await spent()).toBe(300);
    const bundle = await call("test-dear-bundle", {}, path);
    expect(bundle.error, bundle.text).toBe(false);
    expect(JSON.parse(bundle.text)).toMatchObject({ price_cents: 450 });
    expect(await spent()).toBe(750);
  });

  it.each([["test-dear", 299, 300], ["test-dear-bundle", 449, 450]])("%s: a caller's maximum below the price is refused and uncharged", async (slug, max, price) => {
    const refused = await call(slug, { max_price_cents: max });
    expect(refused.error).toBe(true);
    expect(refused.text).toContain(`exceeds your max_price_cents of ${max}`);
    expect(refused.text).toContain(`costs €${(price / 100).toFixed(2)}`);
    expect(ran).not.toHaveBeenCalled();
    expect(await spent()).toBe(0);
  });

  it("a limit set by whoever runs the server is respected, and the refusal says whose it is and both amounts", async () => {
    vi.stubEnv("STRALE_MAX_PRICE_CENTS", "200");
    vi.resetModules();
    const limited = new Hono().route("/mcp", (await import("./mcp.js")).mcpRoute);
    vi.unstubAllEnvs();
    for (const [slug, price] of [["test-dear", "€3.00 (300 cents)"], ["test-dear-bundle", "€4.50 (450 cents)"]]) {
      const refused = await call(slug, {}, "/mcp", limited);
      expect(refused.error).toBe(true);
      expect(refused.text).toContain(`costs ${price}, more than the limit of €2.00 (200 cents) per call set by whoever runs this server`);
    }
    expect(ran).not.toHaveBeenCalled();
    expect(await spent()).toBe(0);
  });

  it("a price that rose since the catalogue was loaded is refused and uncharged until the caller accepts it", async () => {
    const refused = await call("test-repriced");
    expect(refused.error).toBe(true);
    expect(refused.text).toMatch(/costs €3\.50 \(350 cents\) now, more than the €3\.00/);
    expect(await spent()).toBe(0);
    expect((await call("test-repriced", { max_price_cents: 350 })).error).toBe(false);
    expect(await spent()).toBe(350);
  });

  // The limit without a maximum is the price at that moment, so only sending the
  // price the search showed protects a caller when the server has restarted since.
  it("a price raised after the search, with a restart in between, is refused and uncharged when the seen price is sent", async () => {
    const seen = (await search("test raised")).find((r) => r.slug === "test-raised");
    expect(seen).toMatchObject({ price_cents: 300, max_price_cents: 300 });
    await pg.query(`UPDATE capabilities SET price_cents = 900 WHERE slug = 'test-raised'`);
    vi.resetModules();
    const fresh = (await import("./capabilities.js")).capabilitiesRoute;
    const restartedApi = new Hono<AppEnv>().route("/v1/capabilities", fresh).route("/", app);
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const { pathname, search: query } = new URL(url);
      return restartedApi.request(pathname + query, init);
    });
    const restarted = new Hono().route("/mcp", (await import("./mcp.js")).mcpRoute);

    const refused = await call("test-raised", { max_price_cents: seen?.max_price_cents }, "/mcp", restarted);
    expect(refused.error).toBe(true);
    expect(refused.text).toContain("costs €9.00 (900 cents) which exceeds your max_price_cents of 300");
    expect(ran).not.toHaveBeenCalled();
    expect(await spent()).toBe(0);

    // The restarted server holds the new price, and that is the limit when none is sent.
    expect((await call("test-raised", {}, "/mcp", restarted)).error).toBe(false);
    expect(await spent()).toBe(900);
  });

  it("a tool whose price the server does not know is refused and uncharged, and the answer names the price", async () => {
    const refused = await call("test-late");
    expect(refused.error).toBe(true);
    expect(refused.text).toMatch(/costs €3\.00 \(300 cents\), but this server had no price for it/);
    expect(ran).not.toHaveBeenCalled();
    expect(await spent()).toBe(0);
  });
});
