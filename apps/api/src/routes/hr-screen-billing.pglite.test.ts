/**
 * hr-candidate-screen is sold on the sanctions and PEP checks, and both take the
 * candidate's name from the resume. When the resume gives no name, nobody is
 * screened: the run stops, the buyer reads why, and pays nothing on either rail.
 * Nor do they pay when there is a name but neither of the two checks answers.
 *
 * The bundle as production holds it (its first step has no gate), startup block
 * 0205, then the real wallet and x402 routes on the real schema. Every tool is a
 * stub. No network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import { Hono } from "hono";
import type { PGlite } from "@electric-sql/pglite";
import * as schema from "../db/schema.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { requestContext } from "../middleware/request-context.js";
import { GATE_0205, runMigration0205_hrScreenNameGate } from "../startup-migrations/blocks/0205-hr-screen-name-gate.js";
import { realSchemaDb, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import type { AppEnv } from "../types.js";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../db/index.js", () => ({ getDb: () => state.db }));
vi.mock("../capabilities/guarded-executor.js", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  assertGuardedAllow: async () => undefined,
}));
vi.mock("../lib/x402-gateway.js", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  verifyX402PaymentOnly: async () => ({ valid: true, verified: { payload: {}, requirements: {} } }),
  extractPayerAddress: () => null,
}));
vi.mock("../lib/x402-payment-claims.js", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  claimX402Payment: async () => "44444444-4444-4444-4444-444444444444",
  findCachedX402Response: async () => null,
  beginX402Execution: async () => undefined,
  releaseX402Claim: async () => undefined,
  x402PaymentBoundElsewhere: () => false,
}));
const settle = vi.hoisted(() => vi.fn(async () => ({ valid: true, settlementId: "0xplaceholder" })));
vi.mock("../lib/x402-settle.js", () => ({ settleX402Execution: settle }));

process.env.EUR_USD_RATE = "1.08";
process.env.X402_NETWORK = "base-sepolia";
process.env.X402_WALLET_ADDRESS = "0x2222222222222222222222222222222222222222";

const { registerCapability } = await import("../capabilities/index.js");
const { __resetX402CacheForTests, x402GatewayV2 } = await import("./x402-gateway-v2.js");
const { solutionExecuteRoute } = await import("./solution-execute.js");

const KEY = "sk_live_" + "cd".repeat(32);
const app = new Hono<AppEnv>()
  .use("*", requestContext())
  .route("/v1/solutions", solutionExecuteRoute)
  .route("/x402", x402GatewayV2);

const BUNDLE = SOLUTIONS.find((s) => s.slug === "hr-candidate-screen")!;
const LATER = ["email-validate", "phone-validate", "sanctions-check", "pep-check"];
const START = 1000;
const INPUTS = {
  resume_text: "Senior Engineer at Acme Corp. Skills: Java, SQL.",
  email: "jane@example.com",
  phone_number: "+447911123456",
};

let pg: PGlite;
let resume: () => Record<string, unknown>;
/** Tools that are down, by slug. */
let down: Record<string, () => never> = {};
let ran: Array<[string, unknown]> = [];

beforeEach(async () => {
  __resetX402CacheForTests();
  settle.mockClear();
  ran = [];
  down = {};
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
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("no network in this test"); }));

  for (const { capabilitySlug: slug } of BUNDLE.steps) {
    registerCapability(slug, async (input) => {
      ran.push([slug, input]);
      down[slug]?.();
      const output = slug === "resume-parse" ? resume() : { answer: slug };
      return { output, provenance: { source: "test", fetched_at: new Date().toISOString() } };
    });
    await pg.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, is_active, visible,
                                 x402_enabled, marketplace_eligible, lifecycle_state)
       VALUES ($1, $1, 'd', 'compliance', '{"type":"object","properties":{}}', '{"type":"object","properties":{}}', 20, true, true, true, true, 'active')`,
      [slug],
    );
  }
  const { rows: [user] } = await pg.query<{ id: string }>(
    `INSERT INTO users (email, api_key_hash, key_prefix) VALUES ('buyer@example.com', $1, $2) RETURNING id`,
    [hashApiKey(KEY), getKeyPrefix(KEY)],
  );
  await pg.query(`INSERT INTO wallets (user_id, balance_cents) VALUES ($1, $2)`, [user.id, START]);
  const { rows: [made] } = await pg.query<{ id: string }>(
    `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier, maintenance_level,
                            geography, input_schema, example_input, example_output, is_active, x402_enabled)
     VALUES ($1, $1, 'd', $2, $3, $4, 'verification', 'low', 'global', $5, '{}', '{}', true, true) RETURNING id`,
    [BUNDLE.slug, BUNDLE.category, BUNDLE.priceCents, BUNDLE.componentSumCents, JSON.stringify(BUNDLE.inputSchema)],
  );
  for (const s of BUNDLE.steps) {
    await pg.query(
      `INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [made.id, s.capabilitySlug, s.stepOrder, s.canParallel, s.parallelGroup, JSON.stringify(s.inputMap)],
    );
  }
  await runMigration0205_hrScreenNameGate(recordingExecutor(pg).tx);
}, 60_000);
afterEach(() => { vi.unstubAllGlobals(); });

const post = (path: string, body: unknown, headers: Record<string, string>) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

async function byWallet() {
  const res = await post(`/v1/solutions/${BUNDLE.slug}/execute`, { inputs: INPUTS, max_price_cents: START }, { authorization: `Bearer ${KEY}` });
  const body = (await res.json()) as { result: Record<string, any> };
  expect(body.result, JSON.stringify(body)).toBeDefined();
  const { rows: [wallet] } = await pg.query<{ balance_cents: number }>(`SELECT balance_cents FROM wallets`);
  return { spent: START - wallet.balance_cents, result: body.result };
}
async function byX402() {
  const res = await post(`/x402/v2/solutions/${BUNDLE.slug}`, INPUTS, { "x-payment": "placeholder" });
  return { http: res.status, settled: settle.mock.calls.length, body: (await res.json()) as Record<string, unknown> };
}
const later = () => ran.map(([slug]) => slug).filter((slug) => slug !== "resume-parse");

describe("hr-candidate-screen without a candidate name", { timeout: 60_000 }, () => {
  it("a resume that cannot be read costs nothing on either rail, and no other check runs", async () => {
    resume = () => { throw new Error("Failed to parse resume."); };
    const why = "resume-parse gave no result (Failed to parse resume), so the remaining checks were not run.";

    const wallet = await byWallet();
    expect(wallet.spent).toBe(0);
    expect(wallet.result).toMatchObject({ status: "failed", price_cents: 0, gated: { stopped_at: "resume-parse", reason: `${why} You were not charged.`, charged: false } });
    const x402 = await byX402();
    expect(x402).toMatchObject({ http: 502, settled: 0 });
    expect(x402.body.error).toBe(`Solution could not run: ${why} No payment was taken.`);
    expect(later()).toEqual([]);
  });

  it.each([
    ["null", { name: null, skills: ["Java"] }],
    ["blank", { name: "  ", skills: ["Java"] }],
    ["missing", { skills: ["Java"] }],
  ])("a resume that was read but whose name is %s costs nothing on either rail", async (_label, parsed) => {
    resume = () => parsed;

    const wallet = await byWallet();
    expect(wallet.spent).toBe(0);
    expect(wallet.result).toMatchObject({
      price_cents: 0,
      gated: { stopped_at: "resume-parse", reason: GATE_0205.reason, charged: false },
      steps: { "resume-parse": { skills: ["Java"] }, "sanctions-check": { skipped: true } },
    });
    const x402 = await byX402();
    expect(x402).toMatchObject({ http: 502, settled: 0 });
    expect(x402.body.error).toMatch(/No payment was taken\.$/);
    expect(later()).toEqual([]);
  });

  it("a resume with a name is screened under that name and charged in full on both rails", async () => {
    resume = () => ({ name: "Jane Smith", skills: ["Java"] });

    const wallet = await byWallet();
    expect(wallet.spent).toBe(BUNDLE.priceCents);
    expect(wallet.result).toMatchObject({ price_cents: BUNDLE.priceCents });
    expect(wallet.result).not.toHaveProperty("gated");
    expect(later().sort()).toEqual([...LATER].sort());
    for (const slug of ["sanctions-check", "pep-check"]) expect(ran).toContainEqual([slug, { name: "Jane Smith" }]);
    expect(await byX402()).toMatchObject({ http: 200, settled: 1 });
  });
});

describe("hr-candidate-screen when the screening services are down", { timeout: 60_000 }, () => {
  const outage = () => { throw new Error("The screening service did not answer."); };
  const NOBODY = "neither the sanctions check nor the PEP check returned a result, so the candidate was not screened";
  beforeEach(() => { resume = () => ({ name: "Jane Smith", skills: ["Java"] }); });

  it("both down: costs nothing on either rail, says why, and still hands over what did answer", async () => {
    down = { "sanctions-check": outage, "pep-check": outage };

    const wallet = await byWallet();
    expect(wallet.spent).toBe(0);
    expect(wallet.result).toMatchObject({
      status: "partial",
      price_cents: 0,
      wallet_balance_cents: START,
      details: { charged: false, reason: NOBODY },
      steps: { "resume-parse": { name: "Jane Smith" }, "email-validate": { answer: "email-validate" } },
    });
    const { rows } = await pg.query(`SELECT status, price_cents FROM transactions WHERE solution_slug = $1`, [BUNDLE.slug]);
    expect(rows).toEqual([{ status: "completed", price_cents: 0 }]);

    const x402 = await byX402();
    expect(x402).toMatchObject({ http: 502, settled: 0 });
    expect(x402.body.error).toBe(`Solution could not run: ${NOBODY}. No payment was taken.`);
  });

  it.each(["sanctions-check", "pep-check"])("only %s down: the other one screened the candidate, so it is charged as before", async (slug) => {
    down = { [slug]: outage };
    expect((await byWallet()).spent).toBe(BUNDLE.priceCents);
    expect(await byX402()).toMatchObject({ http: 200, settled: 1 });
  });

  it("email and phone down: charged as before", async () => {
    down = { "email-validate": outage, "phone-validate": outage };
    expect((await byWallet()).spent).toBe(BUNDLE.priceCents);
    expect(await byX402()).toMatchObject({ http: 200, settled: 1 });
  });
});
