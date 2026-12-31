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
const verify = vi.hoisted(() => vi.fn<() => Promise<{ valid: boolean; verified?: unknown; error?: string }>>());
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
await import("../capabilities/diff-json.js");
const { captureX402RecordingFailure } = await import("../lib/x402-recording.js");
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
let answer: Record<string, unknown> = {};

beforeEach(async () => {
  __resetX402CacheForTests();
  settle.mockClear();
  verify.mockReset();
  verify.mockResolvedValue({ valid: true, verified: { payload: {}, requirements: {} } });
  ran = [];
  toolFails = false;
  answer = { found: true };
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
      return { output: answer, provenance: { source: "test", fetched_at: "2026-12-31T00:00:00.000Z" } };
    });
    await pg.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, is_active, visible,
                                 x402_enabled, marketplace_eligible, lifecycle_state, is_free_tier, avg_latency_ms)
       VALUES ($1, $1, 'd', 'validation', '{"type":"object","properties":{"company_name":{"type":"string"}},"required":["company_name"]}',
               '{"type":"object","properties":{}}', $2, true, true, true, true, 'active', $3, $4)`,
      [slug, price, price === 0, latency],
    );
  }
  await pg.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, is_active, visible,
                               x402_enabled, marketplace_eligible, lifecycle_state, is_free_tier, avg_latency_ms)
     VALUES ('diff-json', 'diff-json', 'd', 'validation', '{"type":"object","properties":{"before":{},"after":{}},"required":["before","after"]}',
             '{"type":"object","properties":{}}', $1, true, true, true, true, 'active', false, 50)`,
    [PRICE],
  );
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

const orphans = async () => (await pg.query<{ raw_args: Record<string, unknown>; failure_reason: string }>(`SELECT raw_args, failure_reason FROM x402_orphan_settlements`)).rows;

/** `text` inside lists, this many levels deep. */
const nestedList = (levels: number, text = "x\u0000"): unknown =>
  JSON.parse("[".repeat(levels) + JSON.stringify(text) + "]".repeat(levels));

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
  { name: "POST /x402/v2/:slug, free tool", price: 0, noReplay: true, call: (inputs) => post("/x402/v2/probe-free", inputs) },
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

  it("an input nested too deep is refused before anything is claimed, run or paid", async () => {
    const nested = (levels: number) => ({ company_name: "A", more: nestedList(levels - 1) });
    const refused = await rail.call(nested(101));
    expect(refused.text).toContain("nested more than 100 levels deep. Nothing was run or charged.");
    if (!rail.overRpc) expect(refused.http).toBe(400);
    expect(settle).not.toHaveBeenCalled();
    expect(ran).toEqual([]);
    expect(await stored()).toEqual([]);
    expect(await spent()).toBe(0);

    // The deepest that is taken is recorded, with the character at the bottom left out.
    await rail.call(nested(100));
    const rows = await settledRows(rail);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("completed");
    expect(JSON.stringify(rows[0].input)).toContain('["x"]');
  });

  it("an answer nested too deep to be recorded is a failure of ours, and costs nothing", async () => {
    answer = { found: true, more: nestedList(200) };
    const first = await rail.call({ company_name: "A" });
    const rows = await settledRows(rail);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "failed", x402_settlement_id: null });
    if (!rail.background) expect(first.text).toMatch(/not charged/i);
    expect(ran).toHaveLength(1);
    expect(settle).not.toHaveBeenCalled();
    expect(await spent()).toBe(0);
    expect(await orphans()).toEqual([]);
    // Nothing is held against the tool.
    const { rows: verdicts } = await pg.query(`SELECT failure_class, fault, counts_against_capability FROM capability_invocations`);
    expect(verdicts).toEqual([{ failure_class: "internal_error", fault: "strale", counts_against_capability: false }]);
  });

  it("the deepest answer that is taken is paid for and recorded", async () => {
    answer = { found: true, more: nestedList(199) };
    await rail.call({ company_name: "A" });
    const rows = await settledRows(rail);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "completed", price_cents: rail.price });
  });
});

describe.each(RAILS.filter((r) => r.x402))("$name: the payment is looked at first", { timeout: 60_000 }, (rail) => {
  it("a payment that does not verify gets its 402, whatever the input", async () => {
    verify.mockResolvedValueOnce({ valid: false, error: "bad signature" });
    const res = await rail.call({ company_name: "A", more: nestedList(600) });
    expect(res.http, res.text).toBe(402);
    expect(res.text).toContain("bad signature");
    expect(await stored()).toEqual([]);
  });

  it("one that verifies is checked, and then the input is refused", async () => {
    const res = await rail.call({ company_name: "A", more: nestedList(600) });
    expect(res.http, res.text).toBe(400);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(settle).not.toHaveBeenCalled();
    expect(await stored()).toEqual([]);
  });
});

it.each(["/x402/v2/probe", "/x402/v2/solutions/probe-bundle"])("%s: the body is not read before the payment verifies", async (path) => {
  verify.mockResolvedValueOnce({ valid: false, error: "bad signature" });
  const request = new Request(`http://strale-api.test${path}`, {
    method: "POST", headers: { "content-type": "application/json", "x-payment": "placeholder" }, body: JSON.stringify({ company_name: "A" }),
  });
  expect((await app.request(request)).status).toBe(402);
  expect(request.bodyUsed).toBe(false);
});

describe.each(["/x402/v2/diff-json", "/v1/do"])("diff-json over %s, which hands its input back", { timeout: 60_000 }, (path) => {
  const call = (inputs: Record<string, unknown>) =>
    post(path, path === "/v1/do" ? { capability_slug: "diff-json", inputs } : inputs, { "x-payment": "placeholder" });
  // `after` is one level of the input, its key another.
  const echoed = (levels: number) => ({ before: {}, after: { k: nestedList(levels - 2) } });

  it("an input at the limit is paid for, recorded and repeatable", async () => {
    const first = await call(echoed(100));
    expect(first.http, first.text).toBe(200);
    expect(await stored()).toMatchObject([{ status: "completed", price_cents: PRICE, x402_settlement_id: "0xplaceholder" }]);
    expect((await call(echoed(100))).http).toBe(200);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(await orphans()).toEqual([]);
  });

  it("200 levels in all is refused, and nothing is paid", async () => {
    expect((await call(echoed(200))).http).toBe(400);
    expect(settle).not.toHaveBeenCalled();
    expect(await stored()).toEqual([]);
  });

  it("JSON sent as text, 250 levels deep, is an answer that cannot be kept: not paid, and recorded as failed", async () => {
    const res = await call({ before: "{}", after: JSON.stringify({ k: nestedList(249) }) });
    expect(res.text).toContain("Strale could not record the answer: it has lists or objects nested more than 200 levels deep. You were not charged.");
    expect(settle).not.toHaveBeenCalled();
    expect(await stored()).toMatchObject([{ status: "failed", x402_settlement_id: null }]);
  });
});

describe.each(RAILS.filter((r) => r.noHash))("$name, of two tools", { timeout: 60_000 }, (rail) => {
  it("one answer that cannot be recorded: nothing is charged, though the other tool answered", async () => {
    registerCapability("probe-free", async () => ({
      output: { more: nestedList(200) }, provenance: { source: "test", fetched_at: "2026-12-31T00:00:00.000Z" },
    }));
    await pg.query(
      `INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, input_map)
       SELECT id, 'probe-free', 2, false, '{"company_name":"$input.company_name"}' FROM solutions WHERE slug = 'probe-bundle'`,
    );
    const res = await rail.call({ company_name: "A" });
    expect(ran).toHaveLength(1);
    expect(res.text).toMatch(/not charged/i);
    expect(settle).not.toHaveBeenCalled();
    expect(await spent()).toBe(0);
    // By wallet the part that answered is still handed over, for nothing.
    expect(await stored()).toMatchObject([{ status: rail.x402 ? "failed" : "completed", price_cents: 0, x402_settlement_id: null }]);
  });
});

it("a free bundle over x402 has the same limit for its input", async () => {
  await pg.query(`UPDATE solutions SET price_cents = 0`);
  const levels = (n: number) => post("/x402/v2/solutions/probe-bundle", { company_name: "A", more: nestedList(n - 1) });
  const refused = await levels(101);
  expect(refused.http, refused.text).toBe(400);
  expect(refused.text).toContain("nested more than 100 levels deep. Nothing was run or charged.");
  expect(ran).toEqual([]);
  await levels(100);
  expect(ran).toHaveLength(1);
});

describe("a settled call whose record could not be written", () => {
  const settled = (output: unknown) => captureX402RecordingFailure(state.db as never, {
    settlementId: "0xplaceholder", capabilityId: null, solutionSlug: "probe-bundle", slug: "probe-bundle",
    priceUsd: 0.5, priceCents: BUNDLE_PRICE, inputs: { company_name: "Wrong \u0000 Co" }, output,
  } as never, new Error("could not write \u0000"));

  it.each([1, 150, 201, 300, 20_000])("is kept for us to settle by hand, with an answer %i levels deep", async (levels) => {
    await settled({ found: "yes \u0000", more: nestedList(levels) });
    const [row, ...others] = await orphans();
    expect(others).toEqual([]);
    expect(row.failure_reason).toBe("could not write ");
    expect(row.raw_args).toMatchObject({ slug: "probe-bundle", inputs: { company_name: "Wrong  Co" }, output: { found: "yes " } });
    expect(JSON.stringify(row.raw_args)).toContain(levels > 190 ? "[nested too deep to be recorded]" : '["x"]');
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
