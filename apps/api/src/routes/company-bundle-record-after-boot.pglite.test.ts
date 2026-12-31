/**
 * What the startup blocks leave behind is what gets sold. Block 0196 repairs
 * bundles that already exist, block 0198 writes the record gates, block 0199
 * changes texts and step inputs of five bundles, and block 0214 the company name
 * that two of them look for; they ship in one release or in several. From the rows as production holds them before either,
 * through the real planning of the runner, every way ends at the definitions: every
 * bundle with a company register is gated, and none is charged without a record.
 *
 * Real schema in PGlite, the real wallet and x402 routes. Every tool is a stub
 * that answers, except the registers, which are down. No network.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import { Hono } from "hono";
import type { PGlite } from "@electric-sql/pglite";
import * as schema from "../db/schema.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { requestContext } from "../middleware/request-context.js";
import type { AppEnv } from "../types.js";
import { realSchemaDb, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { BUNDLES_WITHOUT_RECORD_GATE, SOLUTIONS, type SolutionDef } from "../db/solution-catalogue.js";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { LEDGER_BY_FUNCTION, planBlock, readApplied, recordApplied } from "../startup-migrations/applied.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { BUNDLE_REPAIRS_0196, VAT_INPUT_TEXTS_0196 } from "../startup-migrations/data/bundle-repairs-0196.js";
import { runMigration0131_startupMigrationApplied } from "../startup-migrations/blocks/0131-startup-migration-applied.js";
import { runMigration0196_repairBundleInputs } from "../startup-migrations/blocks/0196-repair-bundle-inputs.js";
import { runMigration0198_companyRecordGate } from "../startup-migrations/blocks/0198-company-record-gate.js";
import {
  AGENT_DESCRIPTIONS_0199, DESCRIPTIONS_0199, GREEK_EXAMPLES_0199, LONG_DESCRIPTIONS_0199, NUMBER_FIELD_0199, OWNERS_INPUT_0199,
  REGISTER_INPUT_0199, runMigration0199_diligenceBundleRecords,
} from "../startup-migrations/blocks/0199-diligence-bundle-records.js";
import { STEP_INPUTS_0214, runMigration0214_bundleRegisterNameFirst } from "../startup-migrations/blocks/0214-bundle-register-name-first.js";
import { BLOCKS } from "../lib/startup-migrations.js";

const held = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../db/index.js", () => ({ getDb: () => held.db }));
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
// More calls a second than one key may make.
vi.mock("../lib/rate-limit.js", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  rateLimitByKey: () => async (_c: unknown, next: () => Promise<void>) => next(),
}));
const settle = vi.hoisted(() => vi.fn(async () => ({ valid: true, settlementId: "0xplaceholder" })));
vi.mock("../lib/x402-settle.js", () => ({ settleX402Execution: settle }));

process.env.EUR_USD_RATE = "1.08";
process.env.X402_NETWORK = "base-sepolia";
process.env.X402_WALLET_ADDRESS = "0x2222222222222222222222222222222222222222";

const { registerCapability } = await import("../capabilities/index.js");
const { __resetX402CacheForTests, x402GatewayV2 } = await import("./x402-gateway-v2.js");
const { solutionExecuteRoute } = await import("./solution-execute.js");

const KEY = "sk_live_" + "ef".repeat(32);
const app = new Hono<AppEnv>()
  .use("*", requestContext())
  .route("/v1/solutions", solutionExecuteRoute)
  .route("/x402", x402GatewayV2);

const isRegister = (slug: string) => slug.endsWith("-company-data");
const CATALOGUE = [...SOLUTIONS, ...(buildAllKybSolutions() as SolutionDef[])];
const REPAIRED = new Map(BUNDLE_REPAIRS_0196.map((r) => [r.slug, r]));
const OLD_VAT_TEXT = new Map(VAT_INPUT_TEXTS_0196.map((t) => [t.slug, t.from]));
const COMPANY_CHECKS = CATALOGUE.filter((b) => b.steps.some((s) => isRegister(s.capabilitySlug)));
const oldOf = (changes: ReadonlyArray<{ slug: string; from: string }>, slug: string) => changes.find((c) => c.slug === slug)?.from;
/** The input map a step had before blocks 0199 and 0214. */
const oldInputMap = (bundle: string, step: string) =>
  [REGISTER_INPUT_0199, OWNERS_INPUT_0199, ...STEP_INPUTS_0214].find((c) => c.slug === bundle && c.capability === step)?.from;
/** Every bundle that starts from a register, and every other one that block 0196 writes. */
const SEEDED = [...COMPANY_CHECKS, ...CATALOGUE.filter((b) => REPAIRED.has(b.slug) && !COMPANY_CHECKS.includes(b))];

const stepsOf = (b: SolutionDef) =>
  b.steps.map((s) => ({
    capability_slug: s.capabilitySlug, step_order: s.stepOrder, can_parallel: s.canParallel, parallel_group: s.parallelGroup,
    input_map: s.inputMap, gate_condition: s.gateCondition ?? null,
  }));

/** Production before the four blocks: old steps and texts where 0196, 0199 or 0214 changes them, and no gate on any register. */
async function production(): Promise<PGlite> {
  const pg = await realSchemaDb();
  for (const slug of new Set(SEEDED.flatMap((b) => b.steps.map((s) => s.capabilitySlug)))) {
    registerCapability(slug, async () => {
      if (isRegister(slug)) throw new Error("The register is not answering.");
      return { output: { checked: true }, provenance: { source: "test", fetched_at: new Date().toISOString() } };
    });
    await pg.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, is_active, visible,
                                 x402_enabled, marketplace_eligible, lifecycle_state)
       VALUES ($1, $1, 'd', 'compliance', '{"type":"object","properties":{}}', '{"type":"object","properties":{}}', 20, true, true, true, true, 'active')`,
      [slug],
    );
  }
  for (const b of SEEDED) {
    const repair = REPAIRED.get(b.slug);
    const now = {
      description: oldOf(DESCRIPTIONS_0199, b.slug) ?? b.description,
      long_description: oldOf(LONG_DESCRIPTIONS_0199, b.slug) ?? b.longDescription ?? null,
      agent_description: oldOf(AGENT_DESCRIPTIONS_0199, b.slug) ?? b.agentDescription ?? null,
      input_schema: structuredClone(b.inputSchema) as { properties: Record<string, { description: string }> },
      example_input: { ...(b.exampleInput as object), ...(oldOf(GREEK_EXAMPLES_0199, b.slug) && { gemi_number: oldOf(GREEK_EXAMPLES_0199, b.slug) }) },
      example_output: b.exampleOutput ?? null,
      ...repair?.from,
    };
    const vat = OLD_VAT_TEXT.get(b.slug);
    if (vat) (now.input_schema as { properties: Record<string, { description: string }> }).properties.vat_number.description = vat;
    if (b.slug === NUMBER_FIELD_0199.slug) {
      (now.input_schema as { properties: Record<string, { description: string }> }).properties.company_number.description = NUMBER_FIELD_0199.from;
    }
    const { rows } = await pg.query<{ id: string }>(
      `INSERT INTO solutions (slug, name, category, price_cents, component_sum_cents, value_tier, maintenance_level, geography, is_active,
                              x402_enabled, description, long_description, agent_description, input_schema, example_input, example_output)
       VALUES ($1, $1, $2, $3, $4, $5, $6, $7, true, true, $8, $9, $10, $11, $12, $13) RETURNING id`,
      [b.slug, b.category, b.priceCents, b.componentSumCents, b.valueTier, b.maintenanceLevel, b.geography, now.description, now.long_description,
        now.agent_description, JSON.stringify(now.input_schema), JSON.stringify(now.example_input), JSON.stringify(now.example_output)],
    );
    for (const s of repair ? repair.stepsFrom.map((x) => ({ ...x, gate_condition: null })) : stepsOf(b)) {
      const gate = isRegister(s.capability_slug) ? null : s.gate_condition;
      await pg.query(
        `INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map, gate_condition)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [rows[0].id, s.capability_slug, s.step_order, s.can_parallel, s.parallel_group, JSON.stringify(oldInputMap(b.slug, s.capability_slug) ?? s.input_map), gate && JSON.stringify(gate)],
      );
    }
  }
  const { rows } = await pg.query<{ id: string }>(
    `INSERT INTO users (email, api_key_hash, key_prefix, max_spend_per_hour_cents) VALUES ('buyer@example.com', $1, $2, 1000000) RETURNING id`,
    [hashApiKey(KEY), getKeyPrefix(KEY)],
  );
  await pg.query(`INSERT INTO wallets (user_id, balance_cents) VALUES ($1, 1000)`, [rows[0].id]);
  return pg;
}

type Block = (typeof BLOCKS)[number];
/** What each release adds; a boot takes the blocks in the runner's order. */
const release = (...blocks: Block[]) => BLOCKS.filter((b) => [runMigration0131_startupMigrationApplied, ...blocks].includes(b));
const REPAIRS = release(runMigration0196_repairBundleInputs);
const WITH_GATES = release(runMigration0196_repairBundleInputs, runMigration0198_companyRecordGate);
const WITH_TEXTS = release(runMigration0196_repairBundleInputs, runMigration0198_companyRecordGate, runMigration0199_diligenceBundleRecords);
const ALL = release(
  runMigration0196_repairBundleInputs, runMigration0198_companyRecordGate, runMigration0199_diligenceBundleRecords, runMigration0214_bundleRegisterNameFirst,
);
const WITHOUT_REPAIRS = ALL.filter((b) => b !== runMigration0196_repairBundleInputs);

/** One start of the API: plan, run and record each block as runStartupMigrations does. */
async function boot(pg: PGlite, blocks: Block[]): Promise<Record<string, string>> {
  const { tx } = recordingExecutor(pg);
  const outcomes: Record<string, string> = {};
  for (const block of blocks) {
    const row = LEDGER_BY_FUNCTION.get(block.name)!;
    const recorded = (await readApplied(tx))?.get(block.name);
    const plan = planBlock(block.name, row, recorded, BLOCK_RUN_POLICY[block.name]?.policy, false);
    outcomes[block.name] = plan.action === "skip" ? "skipped" : (await block(tx)).outcome;
    if (plan.action === "run") await recordApplied(tx, row);
  }
  return outcomes;
}

async function liveSteps(pg: PGlite) {
  const { rows } = await pg.query<{ slug: string } & Record<string, unknown>>(
    `SELECT s.slug, st.capability_slug, st.step_order, st.can_parallel, st.parallel_group, st.input_map, st.gate_condition
       FROM solution_steps st JOIN solutions s ON s.id = st.solution_id ORDER BY s.slug, st.step_order`,
  );
  const bySlug: Record<string, unknown[]> = {};
  for (const { slug, ...step } of rows) (bySlug[slug] ??= []).push(step);
  return bySlug;
}

/** The columns the blocks write texts to. */
async function liveTexts(pg: PGlite) {
  const { rows } = await pg.query<{ slug: string }>(
    `SELECT slug, description, long_description, agent_description, input_schema, example_input, example_output FROM solutions`,
  );
  return Object.fromEntries(rows.map(({ slug, ...texts }) => [slug, texts]));
}
const textsOf = (b: SolutionDef) => ({
  description: b.description, long_description: b.longDescription ?? null, agent_description: b.agentDescription ?? null,
  input_schema: b.inputSchema, example_input: b.exampleInput, example_output: b.exampleOutput ?? null,
});

/** Points the routes at the rows in this database. */
function serve(pg: PGlite) {
  const db = drizzle(pg, { schema });
  type Raw = { execute: (q: never) => Promise<{ rows: unknown }> };
  // postgres-js hands back the rows themselves, PGlite an object around them.
  const unwrap = <T extends object>(d: T): T => {
    const execute = (d as unknown as Raw).execute.bind(d);
    return Object.assign(d, { execute: async (q: never) => (await execute(q)).rows });
  };
  const transaction = db.transaction.bind(db);
  held.db = Object.assign(unwrap(db), { transaction: (run: (tx: unknown) => Promise<unknown>) => transaction((tx) => run(unwrap(tx))) });
  __resetX402CacheForTests();
  vi.stubGlobal("fetch", async () => {
    throw new Error("no network in this test");
  });
}

const post = (path: string, body: unknown, headers: Record<string, string>) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

/** The bundles a buyer pays for while every register is down, sent every input the bundle declares. */
async function chargedWithoutARecord(pg: PGlite, bundles: SolutionDef[]): Promise<string[]> {
  serve(pg);
  const charged: string[] = [];
  for (const b of bundles) {
    const fields = Object.keys((b.inputSchema as { properties: Record<string, unknown> }).properties);
    const inputs = Object.fromEntries(fields.map((f) => [f, (b.exampleInput as Record<string, unknown>)?.[f] ?? "Example"]));
    await pg.query(`UPDATE wallets SET balance_cents = 1000`);
    const wallet = await post(`/v1/solutions/${b.slug}/execute`, { inputs, max_price_cents: 1000 }, { authorization: `Bearer ${KEY}` });
    const { result } = (await wallet.json()) as { result?: { status: string } };
    if (!result) throw new Error(`${b.slug}: the wallet rail did not run it (HTTP ${wallet.status})`);
    const { rows } = await pg.query<{ balance_cents: number }>(`SELECT balance_cents FROM wallets`);
    settle.mockClear();
    const x402 = await post(`/x402/v2/solutions/${b.slug}`, inputs, { "x-payment": "placeholder" });
    if (![200, 502].includes(x402.status)) throw new Error(`${b.slug}: the x402 rail did not run it (HTTP ${x402.status})`);
    if (rows[0].balance_cents !== 1000) charged.push(`${b.slug} by wallet`);
    if (settle.mock.calls.length) charged.push(`${b.slug} by x402`);
  }
  return charged;
}

const GATED = COMPANY_CHECKS.filter((b) => !BUNDLES_WITHOUT_RECORD_GATE.has(b.slug));
const DEFINED = Object.fromEntries(SEEDED.map((b) => [b.slug, stepsOf(b)]));

describe("company checks after the startup blocks", { timeout: 300_000 }, () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each<[string, Block[][]]>([
    ["one boot with all four blocks", [ALL]],
    ["one boot per release: repairs, gates, the diligence bundles, then the register's name", [REPAIRS, WITH_GATES, WITH_TEXTS, ALL]],
    ["the same four, and a restart", [REPAIRS, WITH_GATES, WITH_TEXTS, ALL, ALL]],
    ["a boot with the repairs, then one with the other three", [REPAIRS, ALL]],
    ["a boot with the other three, then one with the repairs", [WITHOUT_REPAIRS, ALL]],
  ])("after %s every row is as defined, every company check is gated, and none is charged without a record", async (_l, boots) => {
    const pg = await production();
    const outcomes: Record<string, string> = {};
    for (const blocks of boots) {
      for (const [name, outcome] of Object.entries(await boot(pg, blocks))) if (outcome !== "skipped") outcomes[name] = outcome;
    }
    expect(outcomes.runMigration0196_repairBundleInputs).toContain(`${BUNDLE_REPAIRS_0196.length} bundle(s) repaired`);
    expect(outcomes.runMigration0199_diligenceBundleRecords).toContain("changed: ");
    expect(outcomes.runMigration0214_bundleRegisterNameFirst).toBe(`changed: ${STEP_INPUTS_0214.map((s) => `${s.slug} ${s.capability}`).join(", ")}`);
    for (const outcome of Object.values(outcomes)) expect(outcome).not.toContain("left alone");

    const live = await liveSteps(pg);
    expect(live).toEqual(DEFINED);
    expect(await liveTexts(pg)).toEqual(Object.fromEntries(SEEDED.map((b) => [b.slug, textsOf(b)])));
    const ungated = COMPANY_CHECKS.filter((b) => !(live[b.slug] as Array<{ gate_condition: unknown }>)[0].gate_condition);
    expect(ungated.map((b) => b.slug)).toEqual([...BUNDLES_WITHOUT_RECORD_GATE.keys()]);
    expect(await chargedWithoutARecord(pg, GATED)).toEqual([]);
  });

  it("it is block 0198 that does it: between the first two boots a company check without a record is still charged", async () => {
    const pg = await production();
    await boot(pg, REPAIRS);
    const singapore = GATED.filter((b) => b.slug.endsWith("-sg"));
    expect(await chargedWithoutARecord(pg, singapore)).toEqual(singapore.flatMap((b) => [`${b.slug} by wallet`, `${b.slug} by x402`]));
    expect(singapore).toHaveLength(3);
  });
});
