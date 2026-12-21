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

      const relist = queries.find((q) => flat(q.sql).trim().startsWith("UPDATE capabilities SET visible = true"))!;
      expect(flat(relist.sql)).toContain("SET visible = true, x402_enabled = true, deactivation_reason = NULL");
      expect(flat(relist.sql)).toContain("AND is_active = true AND deactivation_reason = $2");
      expect(relist.params).toEqual([COBALT_SLUG, COBALT_WITHDRAWN_MARKER]);
      // The first listing runs before the re-list, so the re-list cannot clear the marker it accepts.
      expect(queries.indexOf(relist)).toBeGreaterThan(queries.findIndex((q) => flat(q.sql).includes("WITH listed AS")));

      const listing = queries.find((q) => flat(q.sql).trim().startsWith("WITH listed AS"))!;
      const l = flat(listing.sql);
      expect(l).toContain("SET lifecycle_state = 'active', visible = true, x402_enabled = true, price_cents = $1::int, deactivation_reason = NULL");
      expect(l).toContain("AND is_active = true AND lifecycle_state IN ('validating', 'probation', 'active') AND (deactivation_reason IS NULL OR deactivation_reason = $3)");
      expect(l).toContain("'capability_promotion'");
      expect(listing.params[0]).toBe("250");
      expect(listing.params).toContain(COBALT_SLUG);
      expect(listing.params).toContain(COBALT_WITHDRAWN_MARKER);
      expect(JSON.parse(String(listing.params.at(-1)))).toMatchObject({ dec: "DEC-20261221-C", source: "startup-migration 0170" });

      const ledger = queries.find((q) => flat(q.sql).includes("INSERT INTO startup_migration_ledger"))!;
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
      expect(queries.some((q) => flat(q.sql).includes("SET visible = true"))).toBe(true);
    });
  });
});

/**
 * A one-row stand-in for Postgres that evaluates each statement's own WHERE
 * and SET clauses (the small grammar block 0170 uses: =, IS NULL, AND, OR,
 * parentheses, literals and bound parameters), so a sequence of boots runs
 * against what the SQL actually says rather than against canned answers.
 */
type Row = {
  slug: string;
  is_active: boolean;
  visible: boolean;
  x402_enabled: boolean;
  lifecycle_state: string;
  deactivation_reason: string | null;
  price_cents: number;
};
const COLS = "slug|is_active|visible|x402_enabled|lifecycle_state|deactivation_reason|price_cents";

function statefulDb(row: Row | null) {
  const ledger = new Set<string>();
  const events: string[] = [];
  const bind = (params: unknown[]) => (s: string) =>
    s.replace(/\$(\d+)(::\w+)?/g, (_m, n, cast) => {
      const v = params[Number(n) - 1];
      return JSON.stringify(cast === "::int" ? Number(v) : v);
    });
  const where = (clause: string, params: unknown[], r: Row): boolean => {
    const js = bind(params)(clause)
      .replace(new RegExp(`\\b(${COLS}) IN \\(([^)]*)\\)`, "g"), "[$2].includes(r.$1)")
      .replace(new RegExp(`\\b(${COLS}) IS NULL`, "g"), "r.$1 === null")
      .replace(new RegExp(`\\b(${COLS}) IS NOT NULL`, "g"), "r.$1 !== null")
      .replace(new RegExp(`(?<!r\\.)\\b(${COLS})\\s*=(?!=)`, "g"), "r.$1 ===")
      .replace(/\bAND\b/g, "&&")
      .replace(/\bOR\b/g, "||");
    return Boolean(new Function("r", `return (${js});`)(r));
  };
  const apply = (setClause: string, params: unknown[], r: Row) => {
    for (const part of bind(params)(setClause).split(/,\s*(?=\w+\s*=)/)) {
      const [, col, expr] = /^\s*(\w+)\s*=\s*(.+?)\s*$/.exec(part)!;
      if (col === "updated_at") continue;
      const value = expr === "NULL" ? null : expr === "true" ? true : expr === "false" ? false
        : expr.startsWith("'") ? expr.slice(1, -1) : JSON.parse(expr);
      (r as any)[col] = value;
    }
  };
  const update = (t: string, params: unknown[]): number => {
    const m = /UPDATE capabilities SET (.+?) WHERE (.+?) RETURNING/.exec(t);
    if (!m) throw new Error(`unparsed UPDATE: ${t}`);
    if (!row || !where(m[2], params, row)) return 0;
    apply(m[1], params, row);
    return 1;
  };
  const tx = {
    execute: async (q: SQL) => {
      const { sql: text, params } = dialect.sqlToQuery(q);
      const t = flat(text).trim();
      if (t.startsWith("UPDATE capabilities")) return update(t, params) ? [{ slug: COBALT_SLUG }] : [];
      if (t.startsWith("WITH listed AS")) {
        const n = update(t.replace(/^WITH listed AS \(/, ""), params);
        if (n) events.push("capability_promotion");
        return n ? [{ capability_slug: COBALT_SLUG }] : [];
      }
      if (t.startsWith("CREATE TABLE IF NOT EXISTS startup_migration_ledger")) return [];
      if (t.startsWith("SELECT block FROM startup_migration_ledger")) return ledger.has(String(params[0])) ? [{ block: params[0] }] : [];
      if (t.startsWith("SELECT 1 AS present FROM capabilities")) return row ? [{ present: 1 }] : [];
      if (t.startsWith("INSERT INTO startup_migration_ledger")) { ledger.add(String(params[0])); return []; }
      throw new Error(`unexpected statement: ${t}`);
    },
  } as unknown as MigrationExecutor;
  return { tx, ledger, events };
}

const darkRow = (over: Partial<Row> = {}): Row => ({
  slug: COBALT_SLUG,
  is_active: true,
  visible: false,
  x402_enabled: false,
  lifecycle_state: "validating",
  deactivation_reason: null,
  price_cents: 200,
  ...over,
});
const LISTED = {
  lifecycle_state: "active",
  visible: true,
  x402_enabled: true,
  price_cents: 250,
  deactivation_reason: null,
};

describe("block 0170 across boots (stateful)", () => {
  it("a dark row with x402_enabled=true, a boot without the key, then one with it: listed active at EUR 2.50 on x402", async () => {
    const row = darkRow({ x402_enabled: true });
    const db = statefulDb(row);
    await runMigration0170_listCobaltWhenKeyed(db.tx, false);
    expect(row).toMatchObject({ visible: false, x402_enabled: false, deactivation_reason: COBALT_WITHDRAWN_MARKER });
    await runMigration0170_listCobaltWhenKeyed(db.tx, true);
    expect(row).toMatchObject(LISTED);
    expect(db.ledger.has(COBALT_LISTING_LEDGER_KEY)).toBe(true);
    expect(db.events).toEqual(["capability_promotion"]);
  });

  it("the plain dark row is listed on the first keyed boot, and a second keyed boot changes nothing", async () => {
    const row = darkRow();
    const db = statefulDb(row);
    await runMigration0170_listCobaltWhenKeyed(db.tx, true);
    expect(row).toMatchObject(LISTED);
    const again = await runMigration0170_listCobaltWhenKeyed(db.tx, true);
    expect(again.rows_affected).toBe(0);
    expect(db.events).toHaveLength(1);
  });

  it("key removed after listing withdraws it; key restored re-lists it, still at EUR 2.50", async () => {
    const row = darkRow();
    const db = statefulDb(row);
    await runMigration0170_listCobaltWhenKeyed(db.tx, true);
    await runMigration0170_listCobaltWhenKeyed(db.tx, false);
    expect(row).toMatchObject({ visible: false, x402_enabled: false, deactivation_reason: COBALT_WITHDRAWN_MARKER, lifecycle_state: "active" });
    await runMigration0170_listCobaltWhenKeyed(db.tx, true);
    expect(row).toMatchObject(LISTED);
    expect(db.events).toHaveLength(1);
  });

  it("a row withdrawn for another reason, or quarantined after listing, is never touched", async () => {
    const other = darkRow({ deactivation_reason: "vendor: terms" });
    const db = statefulDb(other);
    await runMigration0170_listCobaltWhenKeyed(db.tx, false);
    await runMigration0170_listCobaltWhenKeyed(db.tx, true);
    expect(other).toMatchObject({ visible: false, x402_enabled: false, deactivation_reason: "vendor: terms", lifecycle_state: "validating" });

    const row = darkRow();
    const db2 = statefulDb(row);
    await runMigration0170_listCobaltWhenKeyed(db2.tx, true);
    Object.assign(row, { visible: false, x402_enabled: false, lifecycle_state: "suspended", deactivation_reason: "quality floor" });
    await runMigration0170_listCobaltWhenKeyed(db2.tx, true);
    expect(row).toMatchObject({ visible: false, lifecycle_state: "suspended", deactivation_reason: "quality floor" });
  });

  it("a row already listed at the old EUR 2.00 is moved to EUR 2.50 on the first keyed boot", async () => {
    const row = darkRow({ visible: true, x402_enabled: true, lifecycle_state: "active" });
    const db = statefulDb(row);
    await runMigration0170_listCobaltWhenKeyed(db.tx, true);
    expect(row).toMatchObject(LISTED);
  });

  it("a probation row with x402 on, through a keyless boot, is listed on the first keyed boot", async () => {
    const row = darkRow({ lifecycle_state: "probation", x402_enabled: true });
    const db = statefulDb(row);
    await runMigration0170_listCobaltWhenKeyed(db.tx, false);
    await runMigration0170_listCobaltWhenKeyed(db.tx, true);
    expect(row).toMatchObject(LISTED);
  });

  it("a draft row (onboarding not finished) is never listed", async () => {
    const row = darkRow({ lifecycle_state: "draft" });
    const db = statefulDb(row);
    await runMigration0170_listCobaltWhenKeyed(db.tx, true);
    expect(row).toMatchObject({ lifecycle_state: "draft", visible: false, x402_enabled: false, price_cents: 200 });
  });
});
