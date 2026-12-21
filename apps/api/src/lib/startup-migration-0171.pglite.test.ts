import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { runMigration0171_repairBrokenBundles } from "../startup-migrations/blocks/0171-repair-broken-bundles.js";
import { BUNDLE_REPAIRS_0171, DELISTED_BUNDLES_0171 } from "../startup-migrations/data/bundle-repairs-0171.js";

/**
 * Real Postgres (PGlite, Postgres 16 in WASM). The unique index on
 * (solution_id, step_order) is checked row by row, so the one-statement
 * "lower every later step by 1" that block 0171 first used fails with 23505
 * when the plan updates rows out of ascending order. A mock executor cannot
 * see that; this file runs the block's real SQL.
 */
const dialect = new PgDialect();

const SCHEMA = `
  CREATE TABLE solutions (
    id serial PRIMARY KEY, slug text UNIQUE NOT NULL,
    description text NOT NULL DEFAULT '', long_description text, agent_description text,
    geography varchar(50) NOT NULL DEFAULT 'eu',
    price_cents int NOT NULL DEFAULT 0, component_sum_cents int NOT NULL DEFAULT 0,
    input_schema jsonb NOT NULL DEFAULT '{}', example_input jsonb, example_output jsonb,
    is_active boolean NOT NULL DEFAULT true, x402_enabled boolean NOT NULL DEFAULT false,
    deactivation_reason text, updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE solution_steps (
    id serial PRIMARY KEY, solution_id int NOT NULL, capability_slug text NOT NULL,
    step_order int NOT NULL, input_map jsonb
  );
  CREATE INDEX ON solution_steps(solution_id);
  CREATE UNIQUE INDEX solution_steps_solution_order_unique ON solution_steps(solution_id, step_order);
`;

// The block's first version, verbatim: one UPDATE that lowers every later step.
const OLD_CTE = `WITH deleted AS (
  DELETE FROM solution_steps st USING solutions s
   WHERE st.solution_id = s.id AND s.slug = 'b' AND st.capability_slug = 'c3' AND st.step_order = 3
  RETURNING st.solution_id, st.step_order
), moved AS (
  UPDATE solution_steps later SET step_order = later.step_order - 1
    FROM deleted x WHERE later.solution_id = x.solution_id AND later.step_order > x.step_order
  RETURNING later.id
) SELECT (SELECT count(*) FROM deleted)::int AS deleted`;

/** Nine steps for bundle 'b', step 4 rewritten so its row moves on disk, index scans off. */
async function reviewerLayout(db: PGlite) {
  await db.exec(SCHEMA);
  await db.exec(`INSERT INTO solutions(slug) VALUES ('a'),('b');`);
  for (let o = 1; o <= 9; o++) {
    await db.query(`INSERT INTO solution_steps(solution_id,capability_slug,step_order,input_map) VALUES (2,'c'||$1::text,$1::int,'{}')`, [o]);
  }
  await db.exec(`UPDATE solution_steps SET input_map='{"k":1}' WHERE solution_id=2 AND step_order=4`);
  await db.exec(`SET enable_indexscan=off; SET enable_bitmapscan=off;`);
}

function executorFor(db: PGlite) {
  return {
    execute: async (q: SQL) => {
      const { sql, params } = dialect.sqlToQuery(q);
      const res = await db.query(sql, params as unknown[]);
      return Object.assign([...res.rows], { count: res.affectedRows ?? 0 });
    },
  };
}

describe("block 0171 against real Postgres", () => {
  it("fail-before: the old single-UPDATE renumbering violates the unique index on this layout", async () => {
    const db = new PGlite();
    await reviewerLayout(db);
    await expect(db.query(OLD_CTE)).rejects.toThrow(/solution_steps_solution_order_unique|duplicate key/);
  });

  it("pass-after: the block closes the gap for every bundle that drops a step, rows stored out of order", async () => {
    const dropping = BUNDLE_REPAIRS_0171.filter((r) => r.dropped.length > 0);
    expect(dropping.map((r) => r.slug).sort()).toEqual(
      ["ai-act-assess", "company-intelligence-sdr", "web3-counterparty-dd", "web3-wallet-identity", "web3-wallet-snapshot"].sort(),
    );
    for (const r of dropping) {
      const db = new PGlite();
      await db.exec(SCHEMA);
      await db.exec(`INSERT INTO solutions(slug) VALUES ('other'), ('${r.slug}');`);
      const d = r.dropped[0];
      const n = d.order + 4;
      for (let o = 1; o <= n; o++) {
        await db.query(
          `INSERT INTO solution_steps(solution_id,capability_slug,step_order,input_map) VALUES (2,$1::text,$2::int,$3::jsonb)`,
          [o === d.order ? d.capability : `filler-${o}`, String(o), JSON.stringify(o === d.order ? d.map : {})],
        );
      }
      // Rewrite the rows after the dropped step so they move on disk and are stored out of order.
      for (let o = n; o > d.order; o--) await db.exec(`UPDATE solution_steps SET input_map='{"x":1}' WHERE solution_id=2 AND step_order=${o}`);
      await db.exec(`SET enable_indexscan=off; SET enable_bitmapscan=off;`);
      const result = await runMigration0171_repairBrokenBundles(executorFor(db) as never);
      const rows = (
        await db.query<{ step_order: number; capability_slug: string }>(
          `SELECT step_order, capability_slug FROM solution_steps WHERE solution_id=2 ORDER BY step_order`,
        )
      ).rows;
      expect(rows.map((x) => x.step_order), r.slug).toEqual(Array.from({ length: n - 1 }, (_, i) => i + 1));
      expect(rows.some((x) => x.capability_slug === d.capability), r.slug).toBe(false);
      expect(rows.map((x) => x.capability_slug).filter((c) => c.startsWith("filler-")), r.slug).toEqual(
        Array.from({ length: n }, (_, i) => `filler-${i + 1}`).filter((c) => c !== `filler-${d.order}`),
      );
      expect(result.rows_affected).toBeGreaterThan(0);
    }
  }, 60_000);

  it("pass-after: steps at 2 and 1002 in one bundle neither collide nor lose their order", async () => {
    const db = new PGlite();
    await db.exec(SCHEMA);
    await db.exec(`INSERT INTO solutions(slug) VALUES ('web3-wallet-snapshot')`);
    const r = BUNDLE_REPAIRS_0171.find((x) => x.slug === "web3-wallet-snapshot")!;
    const d = r.dropped[0];
    const orders = [...Array.from({ length: d.order + 2 }, (_, i) => i + 1), d.order + 1000];
    for (const o of orders) {
      await db.query(
        `INSERT INTO solution_steps(solution_id,capability_slug,step_order,input_map) VALUES (1,$1::text,$2::int,$3::jsonb)`,
        [o === d.order ? d.capability : `s${o}`, String(o), JSON.stringify(o === d.order ? d.map : {})],
      );
    }
    await db.exec(`SET enable_indexscan=off; SET enable_bitmapscan=off;`);
    const result = await runMigration0171_repairBrokenBundles(executorFor(db) as never);
    const rows = (await db.query<{ step_order: number; capability_slug: string }>(`SELECT step_order, capability_slug FROM solution_steps ORDER BY step_order`)).rows;
    expect(rows.map((x) => x.step_order)).toEqual(Array.from({ length: orders.length - 1 }, (_, i) => i + 1));
    expect(rows[rows.length - 1].capability_slug).toBe(`s${d.order + 1000}`);
    expect(result.outcome).toMatch(/step\(s\) renumbered/);
    expect(result.rows_affected).toBeGreaterThanOrEqual(orders.length - 1);
  }, 60_000);

  it("resumes after a crash between the two passes: an all-negative bundle ends as 1..n", async () => {
    const db = new PGlite();
    await db.exec(SCHEMA);
    await db.exec(`INSERT INTO solutions(slug) VALUES ('web3-wallet-snapshot')`);
    // What pass 1 leaves when the process dies before pass 2: the dropped step is gone, the rest negated.
    for (const [cap, o] of [["a", -1], ["c", -3], ["d", -4]] as const) {
      await db.query(
        `INSERT INTO solution_steps(solution_id,capability_slug,step_order,input_map) VALUES (1,$1::text,$2::int,'{}')`,
        [cap, String(o)],
      );
    }
    await runMigration0171_repairBrokenBundles(executorFor(db) as never);
    const rows = (await db.query<{ step_order: number; capability_slug: string }>(`SELECT step_order, capability_slug FROM solution_steps ORDER BY step_order`)).rows;
    expect(rows.map((x) => `${x.capability_slug}@${x.step_order}`)).toEqual(["a@1", "c@2", "d@3"]);
  }, 60_000);

  it("applies every repair to rows holding the old values, then a second run changes nothing", async () => {
    const db = new PGlite();
    await db.exec(SCHEMA);
    const colOf: Record<string, string> = {
      description: "description", longDescription: "long_description", agentDescription: "agent_description",
      geography: "geography", inputSchema: "input_schema", exampleInput: "example_input", exampleOutput: "example_output",
      priceCents: "price_cents", componentSumCents: "component_sum_cents",
    };
    const jsonCols = new Set(["inputSchema", "exampleInput", "exampleOutput"]);
    for (const r of BUNDLE_REPAIRS_0171) {
      await db.query(`INSERT INTO solutions(slug) VALUES ($1)`, [r.slug]);
      const id = (await db.query<{ id: number }>(`SELECT id FROM solutions WHERE slug=$1`, [r.slug])).rows[0].id;
      const orders = [...r.dropped.map((d) => d.order), ...r.mapChanges.map((m) => m.order)];
      const n = Math.max(0, ...orders) + 2;
      for (let o = 1; o <= n; o++) {
        const dropped = r.dropped.find((d) => d.order === o);
        const mapped = r.mapChanges.find((m) => m.order === o);
        await db.query(
          `INSERT INTO solution_steps(solution_id,capability_slug,step_order,input_map) VALUES ($1::int,$2::text,$3::int,$4::jsonb)`,
          [String(id), dropped?.capability ?? mapped?.capability ?? `filler-${o}`, String(o), JSON.stringify(dropped?.map ?? mapped?.from ?? {})],
        );
      }
      for (const [k, c] of Object.entries(r.fields)) {
        const col = colOf[k];
        if (jsonCols.has(k)) await db.query(`UPDATE solutions SET ${col} = $1::jsonb WHERE id=$2::int`, [JSON.stringify(c.from), String(id)]);
        else if (k === "priceCents" || k === "componentSumCents") await db.query(`UPDATE solutions SET ${col} = $1::int WHERE id=$2::int`, [String(c.from), String(id)]);
        else await db.query(`UPDATE solutions SET ${col} = $1::text WHERE id=$2::int`, [c.from as string | null, String(id)]);
      }
    }
    // One bundle that IS on the delist list already carries a founder-set reason: it must stay as it is.
    const HELD = "web3-token-safety";
    expect(Object.keys(DELISTED_BUNDLES_0171)).toContain(HELD);
    for (const slug of Object.keys(DELISTED_BUNDLES_0171)) {
      if (slug === HELD) {
        await db.query(`INSERT INTO solutions(slug, is_active, x402_enabled, deactivation_reason) VALUES ($1, true, true, 'founder: hold')`, [slug]);
      } else {
        await db.query(`INSERT INTO solutions(slug, is_active, x402_enabled) VALUES ($1, true, true)`, [slug]);
      }
    }

    const first = await runMigration0171_repairBrokenBundles(executorFor(db) as never);
    expect(first.rows_affected).toBeGreaterThan(0);
    for (const r of BUNDLE_REPAIRS_0171) {
      const row = (await db.query<Record<string, unknown>>(`SELECT * FROM solutions WHERE slug=$1`, [r.slug])).rows[0];
      for (const [k, c] of Object.entries(r.fields)) expect(row[colOf[k]], `${r.slug}.${k}`).toEqual(c.to);
      const steps = (
        await db.query<{ step_order: number; capability_slug: string; input_map: unknown }>(
          `SELECT * FROM solution_steps WHERE solution_id=$1::int ORDER BY step_order`, [String(row.id)],
        )
      ).rows;
      expect(steps.map((s) => s.step_order), r.slug).toEqual(steps.map((_, i) => i + 1));
      for (const m of r.mapChanges) {
        expect(steps.some((s) => s.capability_slug === m.capability && JSON.stringify(s.input_map) === JSON.stringify(m.to)), `${r.slug} ${m.capability}`).toBe(true);
      }
    }
    const held = (await db.query<Record<string, unknown>>(`SELECT * FROM solutions WHERE slug='web3-token-safety'`)).rows[0];
    expect(held.is_active).toBe(true);
    expect(held.x402_enabled).toBe(true);
    expect(held.deactivation_reason).toBe("founder: hold");
    for (const slug of Object.keys(DELISTED_BUNDLES_0171).filter((s) => s !== "web3-token-safety")) {
      const row = (await db.query<Record<string, unknown>>(`SELECT * FROM solutions WHERE slug=$1`, [slug])).rows[0];
      expect(row.is_active).toBe(false);
      expect(row.x402_enabled).toBe(false);
      expect(row.deactivation_reason).toBe(DELISTED_BUNDLES_0171[slug]);
    }

    const second = await runMigration0171_repairBrokenBundles(executorFor(db) as never);
    expect(second.rows_affected).toBe(0);
    expect(second.outcome).toMatch(/^no change/);
    expect(second.outcome).toMatch(/matched no row/);
  }, 60_000);
});
