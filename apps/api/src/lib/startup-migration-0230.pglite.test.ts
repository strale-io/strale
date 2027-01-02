/**
 * Block 0230 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite), and the paused state of hacker-news-search it records: from the
 * state the DEACTIVATED boot sync leaves, the first boot writes one reason and
 * withholds a bundle with the step, the second writes nothing, deliberate
 * reasons and unrelated rows are left alone, and a relisting is not undone.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { getDeactivatedCapabilities } from "../capabilities/auto-register.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import {
  CAPABILITY_REASON_0230,
  PAUSED_SLUG_0230,
  SOLUTION_REASON_0230,
  runMigration0230_pauseHackerNewsSearch,
} from "../startup-migrations/blocks/0230-pause-hacker-news-search.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { wasDeactivatedDeliberately } from "./solution-activation.js";
import { BLOCKS } from "./startup-migrations.js";

describe("hacker-news-search is paused until Y Combinator permits commercial use", () => {
  it("is in DEACTIVATED with the reason and the way back, so auto-register skips it", () => {
    const reason = getDeactivatedCapabilities().get(PAUSED_SLUG_0230);
    expect(reason).toMatch(/Stop it and ask/);
    expect(reason).toContain("DEC-20270102-G");
    expect(reason).toMatch(/Relist only/);
    expect(reason).toContain("Block 0230");
  });

  it("its manifest says it is unavailable, and no bundle has it as a step", () => {
    const manifest = readFileSync(
      resolve(import.meta.dirname, `../../../../manifests/${PAUSED_SLUG_0230}.yaml`),
      "utf8",
    );
    expect(manifest).toMatch(/^description: "Currently unavailable\. /m);
    expect(SOLUTIONS.filter((s) => s.steps.some((st) => st.capabilitySlug === PAUSED_SLUG_0230))).toEqual([]);
  });

  it("block 0230 runs on every boot, and its reasons are deliberate ones no sweep may undo", () => {
    expect(BLOCKS).toContain(runMigration0230_pauseHackerNewsSearch);
    expect(BLOCK_RUN_POLICY.runMigration0230_pauseHackerNewsSearch?.policy).toBe("every_boot");
    for (const reason of [CAPABILITY_REASON_0230, SOLUTION_REASON_0230]) {
      expect(wasDeactivatedDeliberately(reason)).toBe(true);
    }
  });
});

async function addCapability(db: PGlite, slug: string, on: boolean, reason: string | null = null) {
  await db.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents,
                               is_active, visible, x402_enabled, deactivation_reason)
     VALUES ($1, $1, 'd', 'data-extraction', '{}', '{}', 2, $2, $2, $2, $3)`,
    [slug, on, reason],
  );
}

async function addSolution(db: PGlite, slug: string, steps: string[]) {
  await db.query(
    `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier,
                            maintenance_level, geography, input_schema, is_active, x402_enabled)
     VALUES ($1, $1, 'd', 'ecommerce', 18, 20, 'data-lookup', 'near-zero', 'global', '{}', true, true)`,
    [slug],
  );
  for (const [i, step] of steps.entries()) {
    await db.query(
      `INSERT INTO solution_steps (solution_id, capability_slug, step_order, input_map)
       SELECT id, $2, $3, '{}' FROM solutions WHERE slug = $1`,
      [slug, step, i + 1],
    );
  }
}

/** The boot sync has cleared the tool's flags (unless toolOn) and written no reason. */
async function pausedBoot(opts: { toolOn?: boolean; reason?: string } = {}) {
  const db = await realSchemaDb();
  await addCapability(db, PAUSED_SLUG_0230, opts.toolOn ?? false, opts.reason ?? null);
  await addCapability(db, "iso-country-lookup", true);
  await addSolution(db, "bundle-with-the-step", [PAUSED_SLUG_0230, "iso-country-lookup"]);
  await addSolution(db, "unrelated-bundle", ["iso-country-lookup"]);
  const { tx, params } = recordingExecutor(db);
  return { db, params, boot: () => runMigration0230_pauseHackerNewsSearch(tx) };
}

const snapshot = async (db: PGlite) => ({
  capabilities: (await db.query<Record<string, unknown>>(`SELECT * FROM capabilities ORDER BY slug`)).rows,
  solutions: (await db.query<Record<string, unknown>>(`SELECT * FROM solutions ORDER BY slug`)).rows,
});

// Each test builds a PGlite database, which passes the 10 s default on a busy machine.
describe("block 0230 against the real schema", { timeout: 60_000 }, () => {
  beforeAll(async () => {
    await realSchemaDdl();
  }, 60_000);

  it("first boot records the reason and withholds the bundle; everything else is untouched, and so is a second boot", async () => {
    const { db, boot, params } = await pausedBoot();
    const before = await snapshot(db);
    expect((await boot()).rows_affected).toBe(2);
    const after = await snapshot(db);
    expect(after.capabilities.find((c) => c.slug === PAUSED_SLUG_0230)).toMatchObject({
      is_active: false, visible: false, x402_enabled: false, deactivation_reason: CAPABILITY_REASON_0230,
    });
    expect(after.solutions.find((s) => s.slug === "bundle-with-the-step")).toMatchObject({
      is_active: false, x402_enabled: false, deactivation_reason: SOLUTION_REASON_0230,
    });
    for (const [table, slug] of [["capabilities", "iso-country-lookup"], ["solutions", "unrelated-bundle"]] as const) {
      expect(after[table].find((r) => r.slug === slug)).toEqual(before[table].find((r) => r.slug === slug));
    }
    for (const p of params) expect(typeof p).toBe("string");

    expect((await boot()).rows_affected).toBe(0);
    expect(await snapshot(db)).toEqual(after);
  });

  it("changes nothing while the tool is still on", async () => {
    const { db, boot } = await pausedBoot({ toolOn: true });
    const before = await snapshot(db);
    expect((await boot()).rows_affected).toBe(0);
    expect(await snapshot(db)).toEqual(before);
  });

  it("keeps a deliberate reason already on the tool, and replaces a vendor: marker", async () => {
    const reasonAfter = async (reason: string) => {
      const { db, boot } = await pausedBoot({ reason });
      await boot();
      return (await snapshot(db)).capabilities.find((c) => c.slug === PAUSED_SLUG_0230)?.deactivation_reason;
    };
    expect(await reasonAfter("retired by hand")).toBe("retired by hand");
    expect(await reasonAfter("vendor:any")).toBe(CAPABILITY_REASON_0230);
  });

  it("does not undo a relisting", async () => {
    const { db, boot } = await pausedBoot();
    await boot();
    await db.exec(`UPDATE capabilities SET is_active = true, visible = true, x402_enabled = true, deactivation_reason = NULL
                    WHERE deactivation_reason LIKE '%block 0230%'`);
    await db.exec(`UPDATE solutions SET is_active = true, x402_enabled = true, deactivation_reason = NULL
                    WHERE deactivation_reason LIKE '%block 0230%'`);
    const relisted = await snapshot(db);
    expect((await boot()).rows_affected).toBe(0);
    expect(await snapshot(db)).toEqual(relisted);
  });
});
