/**
 * POST /v1/admin/reprice against a database with the real schema. Changing one
 * tool's price must leave the price of every bundle that contains it alone.
 * Bundle prices are set by hand; the call used to overwrite them, unasked, with
 * "sum of the parts times a markup".
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import { Hono } from "hono";
import type { PGlite } from "@electric-sql/pglite";
import * as schema from "../db/schema.js";
import { realSchemaDb } from "../test-helpers/real-schema-pglite.js";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../db/index.js", () => ({ getDb: () => state.db }));

const SECRET = "unit-test-admin-secret-plenty-of-entropy-0123456789";
process.env.ADMIN_SECRET = SECRET;
const { adminRoute } = await import("./admin.js");
const app = new Hono<{ Variables: { log: unknown } }>()
  .use("*", async (c, next) => { c.set("log", { info: () => {}, error: () => {} }); await next(); })
  .route("/v1/admin", adminRoute);

let pg: PGlite;

beforeEach(async () => {
  pg = await realSchemaDb();
  const db = drizzle(pg, { schema });
  const execute = db.execute.bind(db);
  state.db = Object.assign(db, { execute: async (q: never) => ((await execute(q)) as { rows: unknown[] }).rows });
  await pg.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, is_active)
     VALUES ('part-a', 'A', 'd', 'validation', '{}', '{}', 50, true), ('part-b', 'B', 'd', 'validation', '{}', '{}', 30, true)`,
  );
  const { rows } = await pg.query<{ id: string }>(
    `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier, maintenance_level, geography, input_schema)
     VALUES ('hand-priced', 'Hand priced', 'd', 'validation', 250, 80, 'compliance', 'low', 'global', '{}') RETURNING id`,
  );
  await pg.query(
    `INSERT INTO solution_steps (solution_id, capability_slug, step_order, input_map)
     VALUES ($1, 'part-a', 1, '{}'), ($1, 'part-b', 2, '{}')`,
    [rows[0].id],
  );
}, 60_000);

const reprice = async (body: unknown) => {
  const res = await app.request("/v1/admin/reprice", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const bundle = async () =>
  (await pg.query(`SELECT price_cents, component_sum_cents FROM solutions WHERE slug = 'hand-priced'`)).rows[0];
const tool = async () =>
  (await pg.query(`SELECT price_cents FROM capabilities WHERE slug = 'part-a'`)).rows[0];

describe("POST /v1/admin/reprice", { timeout: 60_000 }, () => {
  it("changes the tool and leaves the bundle's price alone", async () => {
    const res = await reprice({ slug: "part-a", price_cents: 10 });
    expect(res.status).toBe(200);
    expect(await tool()).toEqual({ price_cents: 10 });
    expect(await bundle()).toMatchObject({ price_cents: 250 });
  });

  it("keeps the stored sum of the parts true, and names the bundles it left alone", async () => {
    const res = await reprice({ slug: "part-a", price_cents: 10 });
    expect(await bundle()).toEqual({ price_cents: 250, component_sum_cents: 40 });
    expect(res.body).toMatchObject({
      solutions_recomputed: [],
      solutions_unchanged: [{ slug: "hand-priced", price_cents: 250, component_sum_cents: 40 }],
    });
  });

  it("counts a tool once for every step that uses it", async () => {
    await pg.query(
      `INSERT INTO solution_steps (solution_id, capability_slug, step_order, input_map)
       SELECT id, 'part-a', 3, '{}' FROM solutions WHERE slug = 'hand-priced'`,
    );
    await pg.query(`UPDATE solutions SET component_sum_cents = 130 WHERE slug = 'hand-priced'`);
    await reprice({ slug: "part-a", price_cents: 10 });
    expect(await bundle()).toEqual({ price_cents: 250, component_sum_cents: 50 });
  });

  it("recalculates the bundle's price only when asked", async () => {
    const res = await reprice({ slug: "part-a", price_cents: 10, recompute_bundles: true });
    expect(res.body.solutions_recomputed).toEqual([{ slug: "hand-priced", oldPrice: 250, newPrice: 70 }]);
    expect(await bundle()).toEqual({ price_cents: 70, component_sum_cents: 40 });
  });

  it.each(["true", 1, "yes"])("refuses recompute_bundles %j and changes nothing", async (value) => {
    const res = await reprice({ slug: "part-a", price_cents: 10, recompute_bundles: value });
    expect(res.status).toBe(400);
    expect(await tool()).toEqual({ price_cents: 50 });
    expect(await bundle()).toEqual({ price_cents: 250, component_sum_cents: 80 });
  });
});
