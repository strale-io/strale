/**
 * An input that holds a character PostgreSQL cannot store: U+0000, or half of an
 * emoji. On every rail the call runs on the input as it was sent, is charged once
 * and is recorded with the character left out, and a repeat gets the first answer.
 *
 * The real routes on the real schema. The tool is a stub, the payment's check and
 * settlement are stand-ins, and A2A and MCP reach /v1/do inside this process.
 */
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import { Hono } from "hono";
import type { PGlite } from "@electric-sql/pglite";
import * as schema from "../db/schema.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { requestContext } from "../middleware/request-context.js";
import { realSchemaDb } from "../test-helpers/real-schema-pglite.js";
import type { AppEnv } from "../types.js";

const state = vi.hoisted(() => {
  process.env.STRALE_BASE_URL = "http://strale-api.test";
  process.env.EUR_USD_RATE = "1.08";
  process.env.X402_NETWORK = "base-sepolia";
  process.env.X402_WALLET_ADDRESS = "0x2222222222222222222222222222222222222222";
  return { db: null as unknown };
});
vi.mock("../db/index.js", () => ({ getDb: () => state.db }));
vi.mock("../capabilities/guarded-executor.js", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  assertGuardedAllow: async () => undefined,
}));
const verify = vi.hoisted(() => vi.fn(async () => ({ valid: true, verified: { payload: {}, requirements: {} } })));
vi.mock("../lib/x402-gateway.js", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  verifyX402PaymentOnly: verify,
  extractPayerAddress: () => null,
}));
const settle = vi.hoisted(() => vi.fn(async ({ policy }: { policy: { setReleaseClaim: (release: boolean) => void } }) => {
  policy.setReleaseClaim(false);
  return { valid: true, settlementId: "0xplaceholder" };
}));
vi.mock("../lib/x402-settle.js", () => ({ settleX402Execution: settle }));

const { registerCapability } = await import("../capabilities/index.js");
const { __resetX402CacheForTests, x402GatewayV2 } = await import("./x402-gateway-v2.js");
const { solutionExecuteRoute } = await import("./solution-execute.js");
const { doRoute } = await import("./do.js");
const { doBatchRoute } = await import("./do-batch.js");
const { a2aRoute } = await import("./a2a.js");
const { mcpRoute } = await import("./mcp.js");

const KEY = "sk_live_" + "cd".repeat(32);
const app = new Hono<AppEnv>()
  .use("*", requestContext())
  .route("/v1", doRoute)
  .route("/v1", doBatchRoute)
  .route("/v1/solutions", solutionExecuteRoute)
  .route("/x402", x402GatewayV2)
  .route("/a2a", a2aRoute)
  .route("/mcp", mcpRoute);

const START = 1000;
const PRICE = 20;
const BUNDLE_PRICE = 50;

let pg: PGlite;
let ran: unknown[] = [];
let toolFails = false;

beforeEach(async () => {
  __resetX402CacheForTests();
  settle.mockClear();
  verify.mockClear();
  ran = [];
  toolFails = false;
  pg = await realSchemaDb();
  const db = drizzle(pg, { schema });
  // postgres-js hands back the rows themselves; PGlite wraps them.
  const unwrap = <T extends object>(d: T): T => {
    const execute = (d as unknown as { execute: (q: never) => Promise<{ rows: unknown }> }).execute.bind(d);
    return Object.assign(d, { execute: async (q: never) => (await execute(q)).rows });
  };
  const transaction = db.transaction.bind(db);
  state.db = Object.assign(unwrap(db), {
    transaction: (run: (tx: unknown) => Promise<unknown>) => transaction((tx) => run(unwrap(tx))),
  });
  vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const target = new URL(url instanceof Request ? url.url : url);
    if (target.host !== "strale-api.test") throw new Error("no network in this test");
    if (init?.method !== "POST") return Response.json({ capabilities: [], solutions: [] });
    return app.request(target.pathname + target.search, init);
  });

  for (const [slug, price, latency] of [["probe", PRICE, 50], ["probe-free", 0, 50], ["probe-slow", PRICE, 60_000]] as const) {
    registerCapability(slug, async (input) => {
      ran.push(input);
      if (toolFails) throw new Error("The source did not answer.");
      return { output: { found: true }, provenance: { source: "test", fetched_at: "2026-12-31T00:00:00.000Z" } };
    });
    await pg.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, is_active, visible,
                                 x402_enabled, marketplace_eligible, lifecycle_state, is_free_tier, avg_latency_ms)
       VALUES ($1, $1, 'd', 'validation', '{"type":"object","properties":{"company_name":{"type":"string"}},"required":["company_name"]}',
               '{"type":"object","properties":{}}', $2, true, true, true, true, 'active', $3, $4)`,
      [slug, price, price === 0, latency],
    );
  }
  const { rows: [user] } = await pg.query<{ id: string }>(
    `INSERT INTO users (email, api_key_hash, key_prefix) VALUES ('buyer@example.com', $1, $2) RETURNING id`,
    [hashApiKey(KEY), getKeyPrefix(KEY)],
  );
  await pg.query(`INSERT INTO wallets (user_id, balance_cents) VALUES ($1, $2)`, [user.id, START]);
  const { rows: [bundle] } = await pg.query<{ id: string }>(
    `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier, maintenance_level,
                            geography, input_schema, example_input, example_output, is_active, x402_enabled)
     VALUES ('probe-bundle', 'probe-bundle', 'd', 'compliance', $1, $2, 'verification', 'low', 'global',
             '{"type":"object","properties":{"company_name":{"type":"string"}},"required":["company_name"]}', '{}', '{}', true, true) RETURNING id`,
    [BUNDLE_PRICE, PRICE],
  );
  await pg.query(
    `INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, input_map)
     VALUES ($1, 'probe', 1, false, '{"company_name":"$input.company_name"}')`,
    [bundle.id],
  );
}, 60_000);
afterEach(() => { vi.unstubAllGlobals(); });

const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
  const res = await app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { http: res.status, text: await res.text() };
};
const account = { authorization: `Bearer ${KEY}` };
const keyed = (key = "first") => ({ ...account, "idempotency-key": key });

const spent = async () => START - (await pg.query<{ balance_cents: number }>(`SELECT balance_cents FROM wallets`)).rows[0].balance_cents;
interface Row { status: string; price_cents: number; input: unknown; audit_trail: { input_hash?: string } | null; x402_settlement_id: string | null }
const stored = async () =>
  (await pg.query<Row>(`SELECT status, price_cents, input, audit_trail, x402_settlement_id FROM transactions ORDER BY created_at`)).rows;

const hashOf = (input: unknown) => `sha256:${createHash("sha256").update(JSON.stringify(input)).digest("hex")}`;
/** What is sent, and what is kept of it. */
const INPUTS = [
  ["an ordinary name", { company_name: "Rätt 🏢 Co" }, { company_name: "Rätt 🏢 Co" }],
  ["half an emoji", { company_name: "Wrong \ud83d Co" }, { company_name: "Wrong  Co" }],
  ["a null character", { company_name: "Wrong \u0000 Co" }, { company_name: "Wrong  Co" }],
] as const;

interface Rail {
  name: string;
  /** Sends the call. The same call twice is a retry. */
  call: (input: Record<string, unknown>) => Promise<{ http: number; text: string }>;
  price: number;
  /** Paid per call instead of from the wallet. */
  x402?: true;
  /** A bundle's record over x402, and any bundle's, carries no hash of the input. */
  noHash?: true;
  /** A repeat is a new call: there is no key to send, or MCP has already delivered the answer. */
  noReplay?: true;
  /** Errors come back in a 200 answer. */
  overRpc?: true;
  /** The answer comes before the run has finished. */
  background?: true;
}
const mcpCall = (name: string, args: Record<string, unknown>) =>
  post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, {
    ...account, accept: "application/json, text/event-stream",
  });
const RAILS: Rail[] = [
  { name: "POST /v1/do", price: PRICE, call: (inputs) => post("/v1/do", { capability_slug: "probe", inputs, max_price_cents: START }, keyed()) },
  { name: "POST /v1/do, free tool, with an account", price: 0, call: (inputs) => post("/v1/do", { capability_slug: "probe-free", inputs, max_price_cents: START }, keyed()) },
  { name: "POST /v1/do, free tool, without an account", price: 0, noReplay: true, call: (inputs) => post("/v1/do", { capability_slug: "probe-free", inputs }, { "x-forwarded-for": "192.0.2.7" }) },
  { name: "POST /v1/do, slow tool", price: PRICE, background: true, call: (inputs) => post("/v1/do", { capability_slug: "probe-slow", inputs, max_price_cents: START }, keyed()) },
  { name: "POST /v1/do, a bundle", price: BUNDLE_PRICE, noHash: true, call: (inputs) => post("/v1/do", { capability_slug: "probe-bundle", inputs, max_price_cents: START }, keyed()) },
  { name: "POST /v1/do, paid per call", price: PRICE, x402: true, call: (inputs) => post("/v1/do", { capability_slug: "probe", inputs }, { "x-payment": "placeholder" }) },
  { name: "POST /v1/do/batch", price: PRICE, call: (inputs) => post("/v1/do/batch", { capability_slug: "probe", inputs: [inputs], max_total_price_cents: START }, keyed()) },
  { name: "POST /v1/solutions/:slug/execute", price: BUNDLE_PRICE, noHash: true, call: (inputs) => post("/v1/solutions/probe-bundle/execute", { inputs, max_price_cents: START }, keyed()) },
  { name: "POST /x402/v2/:slug", price: PRICE, x402: true, call: (inputs) => post("/x402/v2/probe", inputs, { "x-payment": "placeholder" }) },
  { name: "POST /x402/v2/solutions/:slug", price: BUNDLE_PRICE, x402: true, noHash: true, call: (inputs) => post("/x402/v2/solutions/probe-bundle", inputs, { "x-payment": "placeholder" }) },
  {
    name: "A2A", price: PRICE, overRpc: true,
    call: (data) => post("/a2a", {
      jsonrpc: "2.0", id: 1, method: "message/send",
      params: { skillId: "probe", message: { role: "user", messageId: "m1", parts: [{ kind: "data", data }] } },
    }, keyed()),
  },
  { name: "MCP", price: PRICE, noReplay: true, overRpc: true, call: (inputs) => mcpCall("strale_execute", { slug: "probe", inputs, max_price_cents: START }) },
  { name: "MCP, a batch", price: PRICE, noReplay: true, overRpc: true, call: (inputs) => mcpCall("strale_execute_batch", { slug: "probe", inputs: [inputs], max_total_price_cents: START }) },
];

/** The rows, once no run is still going. */
async function settledRows(rail: Rail) {
  if (rail.background) await vi.waitFor(async () => expect((await stored()).map((r) => r.status)).not.toContain("executing"), { timeout: 5000 });
  return stored();
}

describe.each(RAILS)("$name", { timeout: 60_000 }, (rail) => {
  it.each(INPUTS)("%s: the tool gets it as sent, and the call is charged once, recorded and repeatable", async (_label, sent, kept) => {
    const first = await rail.call(sent);
    expect(first.http, first.text).toBe(rail.background ? 202 : 200);
    const rows = await settledRows(rail);

    expect(ran).toEqual([sent]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "completed", price_cents: rail.price, input: kept });
    if (rail.x402) {
      expect(settle).toHaveBeenCalledTimes(1);
      expect(rows[0].x402_settlement_id).toBe("0xplaceholder");
    } else {
      expect(await spent()).toBe(rail.price);
    }
    // The hash is of the input as stored, so it can be checked against the record.
    if (!rail.noHash) expect(rows[0].audit_trail?.input_hash).toBe(hashOf(kept));

    if (rail.noReplay) return;
    const again = await rail.call(sent);
    expect(again.http, again.text).toBe(200);
    expect(ran).toHaveLength(1);
    expect(await stored()).toHaveLength(1);
    if (rail.x402) expect(settle).toHaveBeenCalledTimes(1);
    else expect(await spent()).toBe(rail.price);
  });

  it.each(INPUTS)("%s: a run that fails is recorded too, and costs nothing", async (_label, sent, kept) => {
    toolFails = true;
    await rail.call(sent);
    const rows = await settledRows(rail);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "failed", input: kept });
    expect(settle).not.toHaveBeenCalled();
    expect(await spent()).toBe(0);
  });

  it("an input nested too deep to be recorded is refused before anything is paid or run", async () => {
    const nested = (levels: number) => JSON.parse(`{"company_name":"A","more":${"[".repeat(levels - 1)}"\\u0000"${"]".repeat(levels - 1)}}`);
    const refused = await rail.call(nested(201));
    expect(refused.text).toContain("nested more than 200 levels deep. Nothing was run or charged.");
    if (!rail.overRpc) expect(refused.http).toBe(400);
    expect(verify).not.toHaveBeenCalled();
    expect(ran).toEqual([]);
    expect(await stored()).toEqual([]);
    expect(await spent()).toBe(0);

    // The deepest that is taken is recorded, with the character at the bottom left out.
    await rail.call(nested(200));
    const rows = await settledRows(rail);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("completed");
    expect(JSON.stringify(rows[0].input)).toContain('[""]');
  });
});

describe("the caller's own tag in the address", () => {
  // Kept on the call's row as well, so it could stop the row from being written.
  const TAGS = [["a null character", "a%00b", "ab"], ["an emoji where it is cut off", `${"x".repeat(299)}%F0%9F%8F%A2`, "x".repeat(299)]] as const;
  it.each(TAGS)("%s: the paid call is recorded", async (_label, tag, kept) => {
    await post(`/x402/v2/probe?src=${tag}`, { company_name: "A" }, { "x-payment": "placeholder" });
    await post(`/v1/do?src=${tag}`, { capability_slug: "probe", inputs: { company_name: "A" }, max_price_cents: START }, keyed());
    const { rows } = await pg.query(`SELECT status, price_cents, client_meta->>'src' AS src FROM transactions`);
    expect(rows).toEqual([{ status: "completed", price_cents: PRICE, src: kept }, { status: "completed", price_cents: PRICE, src: kept }]);
  });
});

describe("one idempotency key", () => {
  // The key belongs to what was sent, not to what is stored.
  it.each(RAILS.filter((r) => !r.x402 && !r.noReplay))("$name: the input without the character is another request", async (rail) => {
    await rail.call({ company_name: "Wrong \u0000 Co" });
    await settledRows(rail);
    const other = await rail.call({ company_name: "Wrong  Co" });
    expect(other.text).toMatch(/idempotency/i);
    if (!rail.overRpc) expect(other.http).toBe(409);
    expect(ran).toHaveLength(1);
    expect(await spent()).toBe(rail.price);
  });
});
