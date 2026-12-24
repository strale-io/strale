/**
 * A bundle's answer carries the source notices its steps owe, on every rail
 * that runs one and on a replay: the real routes, executor and payment claims
 * on a database with the real schema. Only the steps' own answers and the x402
 * verification and settlement are stubbed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import { Hono } from "hono";
import type { PGlite } from "@electric-sql/pglite";
import * as schema from "../db/schema.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { settleExecutionReceipt } from "../lib/receipt/settle.js";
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
const settle = vi.hoisted(() => vi.fn(async () => ({ valid: true, settlementId: "0xsettlement-placeholder" })));
vi.mock("../lib/x402-settle.js", () => ({ settleX402Execution: settle }));

process.env.EUR_USD_RATE = "1.08";
process.env.X402_NETWORK = "base-sepolia";
process.env.X402_WALLET_ADDRESS = "0x2222222222222222222222222222222222222222";

const { registerCapability } = await import("../capabilities/index.js");
const { x402GatewayV2, __resetX402CacheForTests } = await import("./x402-gateway-v2.js");
const { solutionExecuteRoute } = await import("./solution-execute.js");
const { transactionsRoute } = await import("./transactions.js");

const FETCHED = "2026-12-24T10:00:00.000Z";
const ran = vi.fn();
let registerFails: false | "always" | "second run" = false;
let registerFiles: { name: string; content_type: string; data: Buffer }[] | undefined;
registerCapability("test-register", async () => {
  ran();
  if (registerFails === "always" || (registerFails && ran.mock.calls.length > 1)) throw new Error("upstream returned HTTP 503");
  return {
    ...(registerFiles ? { files: registerFiles } : {}),
    output: { name: "Example AB" },
    provenance: { source: "register.example", fetched_at: FETCHED, attribution: "Source: Example Register", license: "CC BY 4.0", license_url: "https://example.com/by" },
  };
});
registerCapability("test-places", async () => ({
  output: { place: "Example" },
  provenance: { source: "places.example", fetched_at: FETCHED, attribution: ["© Map One", "© Map Two"] },
}));
registerCapability("test-plain", async () => ({
  output: { ok: true },
  provenance: { source: "computed", fetched_at: FETCHED },
}));

const REGISTER = { tool: "test-register", attribution: "Source: Example Register", license: "CC BY 4.0", license_url: "https://example.com/by" };
const PLACES = [{ tool: "test-places", attribution: "© Map One" }, { tool: "test-places", attribution: "© Map Two" }];
const NOTICES = { source: "register.example; places.example", fetched_at: FETCHED, attributions: [REGISTER, ...PLACES] };
const STEPS = { "test-register": { name: "Example AB" }, "test-places": { place: "Example" }, "test-plain": { ok: true } };

const KEY = "sk_live_" + "cd".repeat(32);
const app = new Hono<AppEnv>()
  .use("*", requestContext())
  .route("/v1/solutions", solutionExecuteRoute)
  .route("/v1/transactions", transactionsRoute)
  .route("/x402", x402GatewayV2);

let pg: PGlite;

async function bundle(slug: string, steps: string[], gate: string | null = null) {
  const { rows } = await pg.query<{ id: string }>(
    `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier, maintenance_level,
                            geography, input_schema, example_input, example_output, is_active, x402_enabled)
     VALUES ($1, 'b', 'd', 'compliance-verification', 90, 45, 'compliance', 'low', 'eu', '{}', '{}', '{}', true, true)
     RETURNING id`, [slug]);
  for (const [i, step] of steps.entries()) {
    await pg.query(
      `INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map, gate_condition)
       VALUES ($1, $2, $3, false, $3, '{"q":"$input.q"}', $4)`,
      [rows[0].id, step, i + 1, i === 0 ? gate : null]);
  }
}

beforeEach(async () => {
  __resetX402CacheForTests();
  settle.mockClear();
  ran.mockClear();
  registerFails = false;
  registerFiles = undefined;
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
  for (const slug of ["test-register", "test-places", "test-plain"]) {
    await pg.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents,
                                 is_active, visible, x402_enabled, marketplace_eligible, lifecycle_state)
       VALUES ($1, $1, 'd', 'compliance', '{"type":"object","properties":{"q":{"type":"string"}}}', '{"type":"object","properties":{}}', 15, true, true, true, true, 'active')`,
      [slug]);
  }
  const { rows } = await pg.query<{ id: string }>(
    `INSERT INTO users (email, api_key_hash, key_prefix) VALUES ('buyer@example.com', $1, $2) RETURNING id`,
    [hashApiKey(KEY), getKeyPrefix(KEY)]);
  await pg.query(`INSERT INTO wallets (user_id, balance_cents) VALUES ($1, 1000)`, [rows[0].id]);
  await bundle("noticed", ["test-register", "test-places", "test-plain"]);
  await bundle("plain", ["test-plain"]);
  await bundle("twice", ["test-register", "test-register", "test-places"]);
  await bundle("gated", ["test-register", "test-plain"], '{"field":"name","equals":"Example AB","reason":"stopped"}');
}, 60_000);

const post = async (path: string, body: unknown, headers: Record<string, string>) => {
  const res = await app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
};
const wallet = (slug: string, headers: Record<string, string> = {}) =>
  post(`/v1/solutions/${slug}/execute`, { inputs: { q: "x" }, max_price_cents: 90 }, { authorization: `Bearer ${KEY}`, ...headers });
const x402 = (path: string) => post(`/x402/${path}`, { q: "x" }, { "x-payment": "signed-payment-placeholder" });
const spent = async () => 1000 - (await pg.query<{ balance_cents: number }>(`SELECT balance_cents FROM wallets`)).rows[0].balance_cents;
const stored = async () =>
  (await pg.query<{ provenance: unknown; output: any }>(`SELECT provenance, output FROM transactions`)).rows;

describe("wallet", { timeout: 60_000 }, () => {
  it("returns and stores the notices; steps and charge are as before", async () => {
    const { status, body } = await wallet("noticed");
    expect(status).toBe(200);
    expect(body.result.provenance).toEqual(NOTICES);
    expect(body.result.steps).toEqual(STEPS);
    expect(await spent()).toBe(90);
    expect(await stored()).toEqual([{ provenance: NOTICES, output: STEPS }]);
  });

  it("returns them on an idempotent replay, without a second run or charge", async () => {
    await wallet("noticed", { "idempotency-key": "k1" });
    const { status, body } = await wallet("noticed", { "idempotency-key": "k1" });
    expect(status).toBe(200);
    expect(body.result.provenance).toEqual(NOTICES);
    expect(body.result.steps).toEqual(STEPS);
    expect(ran).toHaveBeenCalledTimes(1);
    expect(await spent()).toBe(90);
  });

  it("returns them when the stored run is read back", async () => {
    const run = await wallet("noticed");
    const res = await app.request(`/v1/transactions/${run.body.result.transaction_id}`, { headers: { authorization: `Bearer ${KEY}` } });
    expect(((await res.json()) as Record<string, unknown>).provenance).toEqual(NOTICES);
  });

  it("returns them with the steps of a run a gate stopped, which is not charged", async () => {
    const { body } = await wallet("gated");
    expect(body.result.steps["test-register"]).toEqual({ name: "Example AB" });
    expect(body.result.provenance.attributions).toEqual([REGISTER]);
    expect(await spent()).toBe(0);
  });

  it("names no source whose step failed", async () => {
    registerFails = "always";
    const { body } = await wallet("noticed");
    expect(body.result.provenance.attributions).toEqual(PLACES);
  });

  it("names no source whose step was withheld because it returned files", async () => {
    registerFiles = [{ name: "report.pdf", content_type: "application/pdf", data: Buffer.from("x") }];
    const { body } = await wallet("noticed");
    expect(body.result.steps["test-register"]).toMatchObject({ platform_withheld: true });
    expect(body.result.provenance.attributions).toEqual(PLACES);
  });

  it("names no source for a tool that ran twice and shows its second run's error", async () => {
    registerFails = "second run";
    const { body } = await wallet("twice");
    expect(body.result.steps["test-register"]).toEqual({ error: expect.any(String) });
    expect(body.result.provenance.attributions).toEqual(PLACES);
  });

  it("adds nothing to a bundle whose steps owe no notice", async () => {
    const { body } = await wallet("plain");
    expect(body.result).not.toHaveProperty("provenance");
    expect((await stored())[0].provenance).toBeNull();
  });
});

describe("x402", { timeout: 60_000 }, () => {
  it.each(["solutions/noticed", "v2/solutions/noticed"])("%s returns and stores the notices, and a replay returns them", async (path) => {
    const first = await x402(path);
    expect(first.status).toBe(200);
    expect(first.body._meta.provenance).toEqual(NOTICES);
    expect(first.body.steps).toEqual(STEPS);
    expect((await stored())[0].provenance).toEqual(NOTICES);

    const replay = await x402(path);
    expect(replay.body._meta).toMatchObject({ replayed: true, provenance: NOTICES });
    expect(replay.body.steps).toEqual(STEPS);
    expect(ran).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it("returns them with the steps of a run a gate stopped, which is not settled", async () => {
    const { status, body } = await x402("solutions/gated");
    expect(status).toBe(502);
    expect(body.steps["test-register"]).toEqual({ name: "Example AB" });
    expect(body._meta.provenance.attributions).toEqual([REGISTER]);
    expect((await stored())[0].provenance).toMatchObject({ attributions: [REGISTER] });
    expect(settle).not.toHaveBeenCalled();
  });

  it("adds nothing to a bundle whose steps owe no notice", async () => {
    const { body } = await x402("solutions/plain");
    expect(body._meta).not.toHaveProperty("provenance");
    expect((await stored())[0].provenance).toBeNull();
  });
});

it("a bundle's receipt commits to the same content with and without the notices", { timeout: 60_000 }, async () => {
  const id = (await wallet("noticed")).body.result.transaction_id as string;
  const digest = async () => {
    await pg.query(`UPDATE transactions SET receipt_status = 'pending', receipt_failure_reason = 'not_yet_built', receipt_digest = NULL`);
    await settleExecutionReceipt(state.db as never, { transactionId: id, solutionSlug: "noticed", ranStepSlugs: Object.keys(STEPS) });
    const { rows } = await pg.query<Record<string, unknown>>(`SELECT receipt_status, receipt_failure_reason, receipt_digest FROM transactions`);
    return rows[0];
  };
  const withNotices = await digest();
  await pg.query(`UPDATE transactions SET provenance = NULL`);
  expect(withNotices).toMatchObject({ receipt_status: "complete", receipt_digest: expect.stringMatching(/^sha256:/) });
  expect(await digest()).toEqual(withNotices);
});
