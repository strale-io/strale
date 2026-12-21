/**
 * Block 0170 (DEC-20261221-C): us-company-data-cobalt is listed only while
 * COBALT_API_KEY is set. Without the key it is withdrawn from the catalogue
 * and from x402; with it, the dark onboarding row is listed once, at the
 * approved EUR 2.50, on both rails.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import yaml from "js-yaml";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import {
  COBALT_LISTING_LEDGER_KEY,
  COBALT_PRICE_CENTS,
  COBALT_SLUG,
  COBALT_WITHDRAWN_MARKER,
  runMigration0170_listCobaltWhenKeyed,
} from "../startup-migrations/blocks/0170-list-cobalt-when-keyed.js";
import type { MigrationExecutor } from "../startup-migrations/types.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";

const dialect = new PgDialect();
const ROOT = join(__dirname, "..", "..", "..", "..");

interface Db {
  ledger?: boolean;
  rowExists?: boolean;
  listable?: boolean;
  withdrawnByUs?: boolean;
  listed?: boolean;
}

function stub(db: Db) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const tx = {
    execute: async (q: SQL) => {
      const { sql: text, params } = dialect.sqlToQuery(q);
      queries.push({ sql: text, params });
      const t = text.replace(/\s+/g, " ").trim();
      if (t.startsWith("UPDATE capabilities SET visible = false")) return db.listed ? [{ slug: COBALT_SLUG }] : [];
      if (t.startsWith("UPDATE capabilities SET visible = true")) return db.withdrawnByUs ? [{ slug: COBALT_SLUG }] : [];
      if (t.startsWith("CREATE TABLE IF NOT EXISTS startup_migration_ledger")) return [];
      if (t.startsWith("SELECT block FROM startup_migration_ledger")) return db.ledger ? [{ block: COBALT_LISTING_LEDGER_KEY }] : [];
      if (t.startsWith("WITH listed AS")) return db.listable ? [{ capability_slug: COBALT_SLUG }] : [];
      if (t.startsWith("SELECT 1 AS present FROM capabilities")) return db.rowExists ? [{ present: 1 }] : [];
      if (t.startsWith("INSERT INTO startup_migration_ledger")) return [];
      throw new Error(`unexpected statement: ${t}`);
    },
  } as unknown as MigrationExecutor;
  return { tx, queries };
}

const flat = (s: string) => s.replace(/\s+/g, " ");
function assertBindShape(queries: { params: unknown[] }[]) {
  for (const { params } of queries) {
    for (const p of params) {
      expect(p).not.toBeInstanceOf(Date);
      expect(Buffer.isBuffer(p)).toBe(false);
    }
  }
}

afterEach(() => vi.unstubAllEnvs());

describe("block 0170: list us-company-data-cobalt only while COBALT_API_KEY is set", () => {
  it("is registered, with an every_boot run policy", () => {
    expect(BLOCKS).toContain(runMigration0170_listCobaltWhenKeyed);
    expect(BLOCK_RUN_POLICY.runMigration0170_listCobaltWhenKeyed?.policy).toBe("every_boot");
  });

  it("lists at the price the manifest states (EUR 2.50)", () => {
    const manifest = yaml.load(readFileSync(join(ROOT, "manifests", `${COBALT_SLUG}.yaml`), "utf8")) as { price_cents: number };
    expect(COBALT_PRICE_CENTS).toBe(250);
    expect(manifest.price_cents).toBe(COBALT_PRICE_CENTS);
  });

  describe("key unset", () => {
    it("withdraws a listed row from the catalogue and x402, and nothing else", async () => {
      const { tx, queries } = stub({ listed: true });
      const result = await runMigration0170_listCobaltWhenKeyed(tx, false);
      expect(queries).toHaveLength(1);
      const q = flat(queries[0].sql);
      expect(q).toContain("SET visible = false, x402_enabled = false, deactivation_reason = $1");
      expect(q).toContain("WHERE slug = $2 AND deactivation_reason IS NULL AND (visible = true OR x402_enabled = true)");
      expect(queries[0].params).toEqual([COBALT_WITHDRAWN_MARKER, COBALT_SLUG]);
      expect(result.rows_affected).toBe(1);
      assertBindShape(queries);
    });

    it("a re-run writes nothing", async () => {
      const { tx } = stub({});
      expect((await runMigration0170_listCobaltWhenKeyed(tx, false)).rows_affected).toBe(0);
    });

    it("reads the key through the same predicate the rails refuse on", async () => {
      vi.stubEnv("COBALT_API_KEY", "");
      const { tx, queries } = stub({});
      await runMigration0170_listCobaltWhenKeyed(tx);
      expect(flat(queries[0].sql)).toContain("SET visible = false");
      expect(queries).toHaveLength(1);
    });
  });

  describe("key set", () => {
    it("lists the dark onboarding row once: active, visible, x402, EUR 2.50, with its promotion event, then ledgers it", async () => {
      const { tx, queries } = stub({ listable: true, rowExists: true });
      const result = await runMigration0170_listCobaltWhenKeyed(tx, true);
      expect(result.rows_affected).toBe(1);

      const relist = flat(queries[0].sql);
      expect(relist).toContain("SET visible = true, x402_enabled = true, deactivation_reason = NULL");
      expect(relist).toContain("AND is_active = true AND deactivation_reason = $2");
      expect(queries[0].params).toEqual([COBALT_SLUG, COBALT_WITHDRAWN_MARKER]);

      const listing = queries.find((q) => flat(q.sql).trim().startsWith("WITH listed AS"))!;
      const l = flat(listing.sql);
      expect(l).toContain("SET lifecycle_state = 'active', visible = true, x402_enabled = true, price_cents = $1::int");
      expect(l).toContain("AND is_active = true AND visible = false AND lifecycle_state = 'validating' AND deactivation_reason IS NULL");
      expect(l).toContain("'capability_promotion'");
      expect(listing.params[0]).toBe("250");
      expect(listing.params).toContain(COBALT_SLUG);
      expect(JSON.parse(String(listing.params.at(-1)))).toMatchObject({ dec: "DEC-20261221-C", source: "startup-migration 0170" });

      const ledger = queries.at(-1)!;
      expect(flat(ledger.sql)).toContain("INSERT INTO startup_migration_ledger (block, rows_affected)");
      expect(flat(ledger.sql)).toContain("ON CONFLICT (block) DO NOTHING");
      expect(ledger.params).toEqual([COBALT_LISTING_LEDGER_KEY, "1"]);
      assertBindShape(queries);
    });

    it("never lists twice: with the ledger row present only the re-list guard runs", async () => {
      const { tx, queries } = stub({ ledger: true, listable: true, rowExists: true });
      const result = await runMigration0170_listCobaltWhenKeyed(tx, true);
      expect(result.rows_affected).toBe(0);
      expect(queries.some((q) => flat(q.sql).includes("WITH listed AS"))).toBe(false);
      expect(queries.some((q) => flat(q.sql).includes("INSERT INTO startup_migration_ledger"))).toBe(false);
    });

    it("does not ledger before the row exists, so onboarding after the key still gets listed", async () => {
      const { tx, queries } = stub({ rowExists: false });
      await runMigration0170_listCobaltWhenKeyed(tx, true);
      expect(queries.some((q) => flat(q.sql).includes("INSERT INTO startup_migration_ledger"))).toBe(false);
    });

    it("re-lists only a row it withdrew itself", async () => {
      const { tx } = stub({ ledger: true, withdrawnByUs: true });
      expect((await runMigration0170_listCobaltWhenKeyed(tx, true)).rows_affected).toBe(1);
    });

    it("reads the key through the same predicate the rails refuse on", async () => {
      vi.stubEnv("COBALT_API_KEY", "test-key-not-real");
      const { tx, queries } = stub({ ledger: true });
      await runMigration0170_listCobaltWhenKeyed(tx);
      expect(flat(queries[0].sql)).toContain("SET visible = true");
    });
  });
});
