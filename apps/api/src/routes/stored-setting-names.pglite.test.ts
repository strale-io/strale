/**
 * Rows from before the customer's sentence existed still hold the raw text of a
 * failure that one of our own settings caused. Every route that shows such a
 * row again, on a database with the real schema: none may name the setting, and
 * nothing else in the answer may change.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import { Hono } from "hono";
import type { PGlite } from "@electric-sql/pglite";
import * as schema from "../db/schema.js";
import { getKeyPrefix, hashApiKey } from "../lib/auth.js";
import {
  FIRST_SOURCE_NOT_AVAILABLE, SETTING_FAILURE_TEXT, SETTING_FAILURE_TEXT_NOT_CHARGED, SOURCE_NOT_AVAILABLE,
} from "../lib/settings-error-text.js";
import { requestContext } from "../middleware/request-context.js";
import type { AppEnv } from "../types.js";
import { realSchemaDb } from "../test-helpers/real-schema-pglite.js";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../db/index.js", () => ({ getDb: () => state.db }));
vi.mock("../lib/x402-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyX402PaymentOnly: vi.fn(async () => ({ valid: true, verified: { payload: {}, requirements: {} } })),
  extractPayerAddress: vi.fn(() => null),
}));

process.env.EUR_USD_RATE = "1.08";
process.env.X402_NETWORK = "base-sepolia";
process.env.X402_WALLET_ADDRESS = "0x2222222222222222222222222222222222222222";

const { x402GatewayV2 } = await import("./x402-gateway-v2.js");
const { hashPaymentHeader } = await import("../lib/x402-gateway.js");
const { loadBatchResults } = await import("../lib/do/batch.js");
const { executeFreeTier } = await import("../lib/do/dispatch.js");
const { transactionsRoute } = await import("./transactions.js");
const { a2aRoute } = await import("./a2a.js");
const { internalTestsRoute } = await import("./internal-tests.js");

const app = new Hono<AppEnv>()
  .use("*", requestContext())
  .route("/v1/transactions", transactionsRoute)
  .route("/a2a", a2aRoute)
  .route("/x402", x402GatewayV2)
  .route("/tests", internalTestsRoute);

const RAW = "COMPANIES_HOUSE_API_KEY is required. Register for free at https://developer.company-information.service.gov.uk/";
const GATE = (cause: string) => `test-register gave no result (${cause}), so the remaining checks were not run. You were not charged.`;
const GATE_SHOWN = GATE("This tool isn't available right now. This isn't caused by your input");
const KEY = "sk_live_" + "ef".repeat(32);
const auth = { authorization: `Bearer ${KEY}`, "content-type": "application/json" };

let pg: PGlite;
let userId = "";
let capabilityId = "";

beforeAll(async () => {
  pg = await realSchemaDb();
  const db = drizzle(pg, { schema });
  // postgres-js hands back the rows themselves; PGlite wraps them.
  const execute = (db.execute as unknown as (q: never) => Promise<{ rows: unknown[] }>).bind(db);
  state.db = Object.assign(db, { execute: async (q: never) => (await execute(q)).rows });
  const one = async (query: string, params: unknown[]) => (await pg.query<{ id: string }>(query, params)).rows[0]!.id;
  userId = await one("INSERT INTO users (email, api_key_hash, key_prefix) VALUES ('buyer@example.com', $1, $2) RETURNING id", [hashApiKey(KEY), getKeyPrefix(KEY)]);
  capabilityId = await one(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, is_active, visible, lifecycle_state)
     VALUES ('test-register', 'Test register', 'd', 'compliance', '{"type":"object","properties":{"q":{"type":"string"}}}', '{"type":"object","properties":{}}', 15, true, true, 'active') RETURNING id`, []);
  const solutionId = await one(
    `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier, maintenance_level,
                            geography, input_schema, example_input, example_output, is_active, x402_enabled)
     VALUES ('test-bundle', 'b', 'd', 'compliance-verification', 90, 45, 'compliance', 'low', 'eu', '{}', '{}', '{}', true, true) RETURNING id`, []);
  await pg.query(`INSERT INTO solution_steps (solution_id, capability_slug, step_order, input_map) VALUES ($1, 'test-register', 1, '{"q":"$input.q"}')`, [solutionId]);
}, 60_000);

beforeEach(async () => { await pg.query("DELETE FROM transactions"); });

async function row(fields: Partial<typeof schema.transactions.$inferInsert>): Promise<string> {
  const [inserted] = await (state.db as ReturnType<typeof drizzle<typeof schema>>).insert(schema.transactions).values({
    userId, status: "completed", input: { q: "x" }, priceCents: 15, transparencyMarker: "algorithmic", dataJurisdiction: "EU",
    completedAt: new Date(), ...fields,
  }).returning({ id: schema.transactions.id });
  return inserted!.id;
}
const readBack = async (id: string) => (await (await app.request(`/v1/transactions/${id}`, { headers: auth })).json()) as Record<string, any>;
const taskGet = async (id: string) =>
  (await (await app.request("/a2a", { method: "POST", headers: auth, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tasks/get", params: { id } }) })).json()) as Record<string, any>;

describe("a bundle run", () => {
  const answered = { "test-vat": { valid: true, note: "Move ANTHROPIC_API_KEY out of the file." } };

  it("tasks/get shows its failed step without the setting, in both places", async () => {
    const id = await row({ solutionSlug: "test-bundle", output: { ...answered, "test-register": { error: RAW } } });
    const { result } = await taskGet(id);
    const shown = { ...answered, "test-register": { error: SETTING_FAILURE_TEXT } };
    expect(result.status.message.parts[0].data).toEqual(shown);
    expect(result.artifacts[0].parts[0].data).toEqual(shown);
  });

  it("tasks/get leaves a single tool's own answer alone", async () => {
    const output = { "test-register": { error: RAW } };
    const { result } = await taskGet(await row({ capabilityId, output }));
    expect(result.artifacts[0].parts[0].data).toEqual(output);
  });

  it("stopped by a gate: the reason keeps its sentence and loses the setting, in the steps and in the audit", async () => {
    const id = await row({
      solutionSlug: "test-bundle", priceCents: 0,
      output: { "test-register": { error: RAW }, "test-vat": { skipped: true, reason: `Not run — ${GATE(RAW)}` } },
      auditTrail: { refunded: true, answer: { status: "completed", refund_reason: GATE(RAW), errors: [], gated: { stopped_at: "test-register", reason: GATE(RAW), charged: false } } },
    });
    const body = await readBack(id);
    expect(body.output).toEqual({ "test-register": { error: SETTING_FAILURE_TEXT }, "test-vat": { skipped: true, reason: `Not run — ${GATE_SHOWN}` } });
    expect(body.audit_trail.answer).toMatchObject({ refund_reason: GATE_SHOWN, gated: { stopped_at: "test-register", reason: GATE_SHOWN } });
    expect(JSON.stringify(body)).not.toContain("COMPANIES_HOUSE");
  });

  it("a charged run with an error does not say that it was not charged; a failed one does", async () => {
    expect((await readBack(await row({ solutionSlug: "test-bundle", output: {}, error: RAW }))).error).toBe(SETTING_FAILURE_TEXT);
    expect((await readBack(await row({ capabilityId, status: "failed", error: RAW }))).error).toBe(SETTING_FAILURE_TEXT_NOT_CHARGED);
  });

  it("paid by x402 and sent again with the same payment", async () => {
    const payment = "signed-payment-placeholder";
    await row({
      userId: null, solutionSlug: "test-bundle", paymentMethod: "x402", x402PaymentHash: hashPaymentHeader(payment),
      output: { steps: { ...answered, "test-register": { error: RAW } }, errors: [`test-register: ${RAW}`] },
    });
    const res = await app.request("/x402/solutions/test-bundle", {
      method: "POST", headers: { "content-type": "application/json", "x-payment": payment }, body: JSON.stringify({ q: "x" }),
    });
    expect(await res.json()).toMatchObject({
      steps: { ...answered, "test-register": { error: SETTING_FAILURE_TEXT } },
      errors: [`test-register: ${SETTING_FAILURE_TEXT}`], _meta: { replayed: true },
    });
  });
});

describe("why the second source answered", () => {
  const provenance = { source: "b", fetched_at: "2026-12-30T00:00:00Z", fallback_reason: "ZEFIX_USERNAME and ZEFIX_PASSWORD are required." };
  const shown = { ...provenance, fallback_reason: FIRST_SOURCE_NOT_AVAILABLE };

  it("is shown without the setting on a read-back and in a repeated batch", async () => {
    const id = await row({ capabilityId, output: { name: "Example AB" }, provenance });
    expect((await readBack(id)).provenance).toEqual(shown);

    const wallet = (await pg.query<{ id: string }>("INSERT INTO wallets (user_id, balance_cents) VALUES ($1, 100) RETURNING id", [userId])).rows[0]!.id;
    const hold = (await pg.query<{ id: string }>(
      `INSERT INTO wallet_reservations (wallet_id, user_id, amount_cents, state, transaction_id, deadline_at) VALUES ($1, $2, 15, 'captured', $3, now()) RETURNING id`,
      [wallet, userId, id])).rows[0]!.id;
    const [item] = (await loadBatchResults(state.db as never, { itemReservationIds: [hold], unitPriceCents: 15 } as never))!;
    expect(item).toMatchObject({ status: "completed", provenance: shown });
  });

  it("is shown without the setting when a call to /v1/do is sent again with the same payment", async () => {
    await row({ userId: null, capabilityId, output: { name: "Example AB" }, provenance, x402PaymentHash: "hash-of-a-payment" });
    const paid = new Hono<AppEnv>().post("/", async (c) => {
      c.set("x402_verified" as never, { payload: {}, requirements: {} } as never);
      c.set("x402_payment_hash" as never, "hash-of-a-payment" as never);
      return executeFreeTier({ c, db: state.db, capability: { id: capabilityId, slug: "test-register", transparencyTag: "algorithmic" }, executionInput: { q: "x" } } as never);
    });
    expect(await (await paid.request("/", { method: "POST" })).json()).toMatchObject({ result: { provenance: shown }, meta: { replayed: true } });
  });
});

describe("the public test history", () => {
  it("names no setting, and gives one failure the same category on each route", async () => {
    const raw = "COMPANIES_HOUSE_API_KEY is not set";
    const other = "getaddrinfo ENOTFOUND register.example";
    for (const [name, reason] of [["a", raw], ["b", other]]) {
      await pg.query(
        `WITH s AS (INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules) VALUES ('test-register', $1, 'known_answer', '{}', '{}') RETURNING id)
         INSERT INTO test_results (test_suite_id, capability_slug, passed, response_time_ms, failure_reason, executed_at) SELECT id, 'test-register', false, 5, $2, date_trunc('hour', now()) FROM s`,
        [name, reason]);
    }
    const failures = async (path: string) => {
      const body = (await (await app.request(path)).json()) as Record<string, any>;
      return Object.fromEntries((body.failures ?? body.runs[0].failures).map((f: any) => [f.test_name, f]));
    };
    const latest = await failures("/tests/capabilities/test-register");
    const runs = await failures("/tests/capabilities/test-register/runs");
    const bundleRuns = await failures("/tests/solutions/test-bundle/runs");
    for (const seen of [latest, runs, bundleRuns]) {
      expect(seen.a).toMatchObject({ failure_reason: SETTING_FAILURE_TEXT, failure_category: "dependency_missing" });
      expect(seen.b).toMatchObject({ failure_category: "transient" });
    }
  });

  it("the health of a source names no setting", async () => {
    await pg.query(
      `INSERT INTO health_monitor_events (event_type, tier, action_taken, details) VALUES ('dependency_probe', 1, 'none', $1)`,
      [JSON.stringify({ dependency: "register", healthy: false, latency_ms: 0, error: "COMPANIES_HOUSE_API_KEY not configured" })]);
    const history = (await (await app.request("/tests/dependency-health/history?dependency=register")).json()) as Record<string, any>;
    expect(JSON.stringify(history)).toContain(SOURCE_NOT_AVAILABLE);
    const summary = await (await app.request("/tests/dependency-health/summary")).text();
    expect(summary).toContain('"register"');
    expect(JSON.stringify(history) + summary).not.toContain("COMPANIES_HOUSE");
  });
});
