/**
 * Block 0182 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): the tools go back on sale with their own description, data source and
 * input schema in the same statement. The boot manifest sync writes that text
 * too, but only after the API is listening.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { VENDOR_TERMS_TOOLS_0181 } from "../startup-migrations/blocks/0181-pause-vendor-terms-tools.js";
import { RELISTED_SLUGS_0182, runMigration0182_relistHolidayTools, shippedManifest } from "../startup-migrations/blocks/0182-relist-holiday-tools.js";
import "../capabilities/public-holiday-lookup.js";
import "../capabilities/holiday-calendar.js";
import "../capabilities/business-day-check.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

const OLD = { description: "Currently unavailable. Public holidays.", data_source: "Nager.Date API", input_schema: { type: "object", properties: { old: {} } } };

/** The rows as block 0181 and the manifests of that day left them. */
async function pausedRows(): Promise<PGlite> {
  const db = await realSchemaDb();
  for (const slug of RELISTED_SLUGS_0182) {
    await db.query(
      `INSERT INTO capabilities (slug, name, description, category, data_source, input_schema, output_schema, price_cents,
                                 is_active, visible, x402_enabled, lifecycle_state, deactivation_reason)
       VALUES ($1, $1, $2, 'data-extraction', $3, $4, '{}', 2, false, false, false, 'active', $5)`,
      [slug, OLD.description, OLD.data_source, JSON.stringify(OLD.input_schema), VENDOR_TERMS_TOOLS_0181.find((t) => t.slug === slug)!.capabilityReason],
    );
  }
  return db;
}
const rows = async (db: PGlite) =>
  (await db.query<Record<string, unknown>>(`SELECT slug, is_active, visible, x402_enabled, description, data_source, input_schema FROM capabilities ORDER BY slug`)).rows;

describe("block 0182 against the real schema", { timeout: 60_000 }, () => {
  it("relists each tool with its new text in the one statement that switches it on", async () => {
    const db = await pausedRows();
    const { tx, params, statements } = recordingExecutor(db);
    expect((await runMigration0182_relistHolidayTools(tx)).rows_affected).toBe(3);

    const after = await rows(db);
    expect(after).toHaveLength(3);
    for (const row of after) {
      const manifest = (await shippedManifest(row.slug as string))!;
      expect(row).toMatchObject({ is_active: true, visible: true, x402_enabled: true });
      expect(row.description).toBe(manifest.description);
      expect(row.description).not.toMatch(/unavailable/i);
      expect(row.data_source).toBe(manifest.data_source);
      expect(row.data_source).toMatch(/vacanza\/holidays/);
      expect(row.input_schema).toEqual(manifest.input_schema);
    }
    const updates = statements.filter((s) => /UPDATE capabilities/.test(s));
    expect(updates).toHaveLength(3);
    for (const s of updates) for (const column of ["is_active = true", "description =", "data_source =", "input_schema ="]) expect(s).toContain(column);
    for (const p of params) expect(typeof p).toBe("string");
    await db.close();
  });

  it("keeps a tool off, with no ledger row, while its manifest cannot be read, and relists it next boot", async () => {
    const db = await pausedRows();
    const { tx } = recordingExecutor(db);
    const first = await runMigration0182_relistHolidayTools(tx, async () => true, async (s) => (s === "holiday-calendar" ? null : shippedManifest(s)));
    expect(first.rows_affected).toBe(2);
    expect(first.outcome).toContain("NOT relisted, its manifest could not be read, the next boot tries again: holiday-calendar");
    expect((await rows(db)).find((r) => r.slug === "holiday-calendar")).toMatchObject({ is_active: false, description: OLD.description });
    expect((await runMigration0182_relistHolidayTools(tx)).rows_affected).toBe(1);
    expect((await rows(db)).every((r) => r.is_active)).toBe(true);
    await db.close();
  });
});
