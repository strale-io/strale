/**
 * One vendor HTTP 503 among a screening's lookups, on each customer rail:
 * the real route, the real executor and a database with the real schema. Only
 * the vendor and the x402 payment itself are stubbed.
 *
 * Before 2026-12-23 each rail reran the whole tool, so five officers cost nine
 * charged lookups and an unclear company name cost three. The tool now repeats
 * the failed lookup itself and marks a final failure, and no rail may rerun it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
vi.mock("../lib/x402-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyX402PaymentOnly: vi.fn(async () => ({ valid: true, verified: { payload: {}, requirements: {} } })),
  extractPayerAddress: vi.fn(() => null),
}));
vi.mock("../lib/x402-payment-claims.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  claimX402Payment: vi.fn(async () => "44444444-4444-4444-4444-444444444444"),
  findCachedX402Response: vi.fn(async () => null),
  beginX402Execution: vi.fn(async () => undefined),
  releaseX402Claim: vi.fn(async () => undefined),
  x402PaymentBoundElsewhere: vi.fn(() => false),
}));
const settle = vi.hoisted(() => vi.fn(async () => ({ valid: true, settlementId: "0xsettlement-placeholder" })));
vi.mock("../lib/x402-settle.js", () => ({ settleX402Execution: settle }));

process.env.EUR_USD_RATE = "1.08";
process.env.X402_NETWORK = "base-sepolia";
process.env.X402_WALLET_ADDRESS = "0x2222222222222222222222222222222222222222";
process.env.DILISENSE_API_KEY = "test-key-never-sent";

await import("../capabilities/officer-pep-screen.js");
await import("../capabilities/sanctions-check.js");
const { doRoute } = await import("./do.js");
const { x402GatewayV2, __resetX402CacheForTests } = await import("./x402-gateway-v2.js");
const { solutionExecuteRoute } = await import("./solution-execute.js");

const KEY = "sk_live_" + "cd".repeat(32);
// The app's own first middleware, so a call has its deadline and the retry sees it.
const app = new Hono<AppEnv>()
  .use("*", requestContext())
  .route("/v1", doRoute).route("/v1/solutions", solutionExecuteRoute).route("/x402", x402GatewayV2);

const TOOLS = {
  "officer-pep-screen": {
    price: 25,
    input: { officers: ["Anna One", "Bo Two", "Cia Three", "Dan Four", "Eva Five"] },
    schema: { type: "object", required: ["officers"], properties: { officers: { type: "array", items: { type: "string" } } } },
    fails: "names=Eva+Five",
    lookups: 5,
  },
  "sanctions-check": {
    price: 20,
    input: { name: "Rosneft" },
    schema: { type: "object", required: ["name"], properties: { name: { type: "string" } } },
    fails: "/checkEntity",
    lookups: 2,
  },
} as const;
type Slug = keyof typeof TOOLS;
const SLUGS = Object.keys(TOOLS) as Slug[];

let pg: PGlite;
let sent: Array<{ url: string; status: number }> = [];
const charged = () => sent.filter((s) => s.status === 200).length;

/** The vendor answers `failures` of the matching lookups with 503, then answers. */
function vendor(match: string, failures: number) {
  sent = [];
  let left = failures;
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
    const url = String(input);
    if (!url.startsWith("https://api.dilisense.com/")) throw new Error(`unexpected outbound call: ${url}`);
    const status = url.includes(match) && left-- > 0 ? 503 : 200;
    sent.push({ url, status });
    return status === 200 ? Response.json({ found_records: [] }) : new Response("", { status });
  }));
}

beforeEach(async () => {
  __resetX402CacheForTests();
  settle.mockClear();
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
  for (const slug of SLUGS) {
    await pg.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents,
                                 is_active, visible, x402_enabled, marketplace_eligible, lifecycle_state)
       VALUES ($1, $1, 'd', 'compliance', $2, '{"type":"object","properties":{}}', $3, true, true, true, true, 'active')`,
      [slug, JSON.stringify(TOOLS[slug].schema), TOOLS[slug].price],
    );
  }
  const { rows } = await pg.query<{ id: string }>(
    `INSERT INTO users (email, api_key_hash, key_prefix) VALUES ('buyer@example.com', $1, $2) RETURNING id`,
    [hashApiKey(KEY), getKeyPrefix(KEY)],
  );
  await pg.query(`INSERT INTO wallets (user_id, balance_cents) VALUES ($1, 1000)`, [rows[0].id]);
  const { rows: sol } = await pg.query<{ id: string }>(
    `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier, maintenance_level,
                            geography, input_schema, example_input, example_output, is_active)
     VALUES ('screening-bundle', 'b', 'd', 'compliance-verification', 250, 45, 'compliance', 'low', 'eu', '{}', '{}', '{}', true)
     RETURNING id`,
  );
  await pg.query(
    `INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map)
     VALUES ($1, 'sanctions-check', 1, true, 1, '{"name":"$input.name"}'),
            ($1, 'officer-pep-screen', 2, true, 1, '{"officers":"$input.officers"}')`,
    [sol[0].id],
  );
}, 60_000);
afterEach(() => vi.unstubAllGlobals());

const post = (path: string, body: unknown, headers: Record<string, string>) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

const walletSpent = async () => {
  const { rows } = await pg.query<{ balance_cents: number }>(`SELECT balance_cents FROM wallets`);
  return 1000 - rows[0].balance_cents;
};
type Sale = { status: number; paid: boolean; output: Record<string, unknown> | undefined };

/** Each rail: sell the tool once; say whether the buyer paid and what they got. */
const RAILS: Record<string, (slug: Slug) => Promise<Sale>> = {
  "wallet (POST /v1/do)": async (slug) => {
    const res = await post("/v1/do", { capability_slug: slug, inputs: TOOLS[slug].input, max_price_cents: 100 }, { authorization: `Bearer ${KEY}` });
    const body = (await res.json()) as Record<string, any>;
    const spent = await walletSpent();
    expect([0, TOOLS[slug].price]).toContain(spent);
    return { status: res.status, paid: spent > 0, output: body.result?.output };
  },
  "x402 (POST /x402/:slug)": async (slug) => {
    const res = await post(`/x402/${slug}`, TOOLS[slug].input, { "x-payment": "signed-payment-placeholder" });
    const body = (await res.json()) as Record<string, any>;
    return { status: res.status, paid: settle.mock.calls.length === 1, output: body };
  },
  "bundle (POST /v1/solutions/:slug/execute)": async (slug) => {
    // Only this tool gets input; the bundle's other step is skipped.
    const res = await post("/v1/solutions/screening-bundle/execute", { inputs: TOOLS[slug].input, max_price_cents: 250 }, { authorization: `Bearer ${KEY}` });
    const body = (await res.json()) as Record<string, any>;
    const spent = await walletSpent();
    expect([0, 250]).toContain(spent);
    return { status: res.status, paid: spent > 0, output: body.result?.steps?.[slug] };
  },
};

describe.each(Object.keys(RAILS))("%s", { timeout: 60_000 }, (rail) => {
  it.each(SLUGS)("%s: one 503 is repeated alone, and the sale is complete", async (slug) => {
    const tool = TOOLS[slug];
    vendor(tool.fails, 1);
    const sale = await RAILS[rail](slug);
    expect(sale).toMatchObject({ status: 200, paid: true });
    expect(charged()).toBe(tool.lookups);
    expect(sent).toHaveLength(tool.lookups + 1);
    if (slug === "officer-pep-screen") expect(sale.output).toMatchObject({ screened_count: 5, all_people_screened: true, any_pep: false });
    else expect(sale.output).toMatchObject({ screened_as: ["person", "company"], is_sanctioned: false });
  });

  it.each(SLUGS)("%s: a lookup that fails twice is no sale, no charge, no clean answer, and the rail does not rerun the tool", async (slug) => {
    const tool = TOOLS[slug];
    vendor(tool.fails, 10);
    const sale = await RAILS[rail](slug);
    expect(sale.paid).toBe(false);
    expect(sale.output ?? {}).not.toHaveProperty("any_pep");
    expect(sale.output ?? {}).not.toHaveProperty("is_sanctioned");
    expect(sent).toHaveLength(tool.lookups + 1);
    expect(charged()).toBe(tool.lookups - 1);
  });
});
