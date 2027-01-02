/** The one real call before a new tool goes on sale: the customer's code, our account, no charge. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { realSchemaDb, realSchemaDdl } from "../test-helpers/real-schema-pglite.js";
import { isInternalAccountEmail } from "./internal-accounts.js";

let pg: PGlite;
const tool = vi.hoisted(() => ({ run: (async () => ({})) as (input: Record<string, unknown>) => Promise<unknown>, inputs: [] as [string, unknown][] }));
vi.mock("../db/index.js", async (original) => ({ ...(await original<object>()), getDb: () => drizzle(pg) }));
vi.mock("../capabilities/index.js", async (original) => ({
  ...(await original<object>()),
  getExecutor: (slug: string) => async (input: Record<string, unknown>) => { tool.inputs.push([slug, input]); return tool.run(input); },
}));
const { makeLaunchCall } = await import("./launch-call.js");

/** Another one per test: the system account is looked up once, so the database is shared. */
let SLUG = "";
let nth = 0;
const good = async () => ({ output: { name: "A Bank" }, provenance: { source: "test", fetched_at: new Date().toISOString() } });
const rows = async () => (await pg.query<Record<string, unknown>>(
  `SELECT t.id, t.status, t.price_cents, t.client_meta, u.email FROM transactions t JOIN users u ON u.id = t.user_id JOIN capabilities c ON c.id = t.capability_id WHERE c.slug = $1`, [SLUG])).rows;

/** The invocation facts, which are written in the background. */
const facts = () => vi.waitFor(async () => {
  const { rows: found } = await pg.query<Record<string, unknown>>(
    `SELECT i.rail, i.context_kind, i.success, i.is_free_tier, u.email FROM capability_invocations i LEFT JOIN users u ON u.id = i.user_id WHERE i.capability_slug = $1`, [SLUG]);
  expect(found).not.toEqual([]);
  return found;
});
const FACT = { rail: "v1_do", context_kind: "customer_paid", is_free_tier: false, email: "system@strale.internal" };

beforeAll(async () => { await realSchemaDdl(); pg = await realSchemaDb(); }, 60_000);
beforeEach(async () => {
  SLUG = `tool-${++nth}`;
  tool.inputs.length = 0;
  tool.run = good;
  await pg.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, avg_latency_ms, is_active, visible,
                               lifecycle_state, x402_enabled, cost_class, transparency_tag)
     VALUES ($1, 'n', 'd', 'finance', '{"type":"object","properties":{"q":{"type":"string"}},"required":["q"]}', '{"type":"object","properties":{"name":{"type":"string"}}}',
             2, 500, true, false, 'validating', false, 'free_unlimited', 'algorithmic')`, [SLUG]);
  await pg.query(
    `INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules, active)
     VALUES ($1, 'ka', 'known_answer', '{"q":"x"}', '{"checks":[]}', true)`, [SLUG]);
}, 30_000);

describe("makeLaunchCall", { timeout: 30_000 }, () => {
  it("runs a hidden tool and records a free call by our own account", async () => {
    const result = await makeLaunchCall(SLUG);
    expect(result).toMatchObject({ passed: true, reason: null });
    expect(tool.inputs).toEqual([[SLUG, { q: "x" }]]);
    const [row, ...more] = await rows();
    expect(more).toEqual([]);
    expect(row).toMatchObject({ id: result.transactionId, status: "completed", price_cents: 0, client_meta: { client_header: "strale-launch-check" } });
    expect(isInternalAccountEmail(row.email as string)).toBe(true);
    expect(await facts()).toEqual([{ ...FACT, success: true }]);
  });
  it("fails when the tool fails, and records that", async () => {
    tool.run = async () => { throw new Error("upstream answered HTTP 500"); };
    expect(await makeLaunchCall(SLUG)).toMatchObject({ passed: false, transactionId: expect.any(String) });
    expect((await rows())[0]).toMatchObject({ status: "failed" });
    expect(await facts()).toEqual([{ ...FACT, success: false }]);
  });
  it.each([["paid_prepaid", "cost_class = 'paid_prepaid'"], ["unclassified", "cost_class = NULL"], ["switched off", "is_active = false"]])(
    "never runs a tool that is %s", async (_why, over) => {
      await pg.query(`UPDATE capabilities SET ${over} WHERE slug = $1`, [SLUG]);
      expect((await makeLaunchCall(SLUG)).passed).toBe(false);
      // Only this tool: the failed call above starts its own re-test in the background.
      expect(tool.inputs.filter(([slug]) => slug === SLUG)).toEqual([]);
    });
});
