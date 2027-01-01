/** The one real call before a new tool goes on sale: the customer's code, our account, no charge. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { realSchemaDb, realSchemaDdl } from "../test-helpers/real-schema-pglite.js";
import { isInternalAccountEmail } from "./internal-accounts.js";

let pg: PGlite;
const tool = vi.hoisted(() => ({ run: (async () => ({})) as (input: Record<string, unknown>) => Promise<unknown>, inputs: [] as unknown[] }));
vi.mock("../db/index.js", async (original) => ({ ...(await original<object>()), getDb: () => drizzle(pg) }));
vi.mock("../capabilities/index.js", async (original) => ({
  ...(await original<object>()),
  getExecutor: () => async (input: Record<string, unknown>) => { tool.inputs.push(input); return tool.run(input); },
}));
const { makeLaunchCall } = await import("./launch-call.js");

const SLUG = "us-bank-check";
const good = async () => ({ output: { name: "A Bank" }, provenance: { source: "test", fetched_at: new Date().toISOString() } });
const rows = async () => (await pg.query<Record<string, unknown>>(
  `SELECT t.id, t.status, t.price_cents, t.client_meta, u.email FROM transactions t JOIN users u ON u.id = t.user_id`)).rows;

beforeAll(async () => { await realSchemaDdl(); }, 60_000);
beforeEach(async () => {
  pg = await realSchemaDb();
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
    expect(tool.inputs).toEqual([{ q: "x" }]);
    const [row, ...more] = await rows();
    expect(more).toEqual([]);
    expect(row).toMatchObject({ id: result.transactionId, status: "completed", price_cents: 0, client_meta: { client_header: "strale-launch-check" } });
    expect(isInternalAccountEmail(row.email as string)).toBe(true);
  });
  it("fails when the tool fails, and records that", async () => {
    tool.run = async () => { throw new Error("upstream answered HTTP 500"); };
    expect(await makeLaunchCall(SLUG)).toMatchObject({ passed: false, transactionId: expect.any(String) });
    expect((await rows())[0]).toMatchObject({ status: "failed" });
  });
  it.each([["paid_prepaid", "cost_class = 'paid_prepaid'"], ["unclassified", "cost_class = NULL"], ["switched off", "is_active = false"]])(
    "never runs a tool that is %s", async (_why, over) => {
      await pg.query(`UPDATE capabilities SET ${over}`);
      expect((await makeLaunchCall(SLUG)).passed).toBe(false);
      expect(tool.inputs).toEqual([]);
    });
});
