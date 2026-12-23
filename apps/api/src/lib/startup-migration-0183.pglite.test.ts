/**
 * Block 0183 against real Postgres (PGlite): only email-audit's two old texts
 * are replaced, once, and the new text is what the catalogue says.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import {
  EMAIL_AUDIT_DESCRIPTION,
  EMAIL_AUDIT_LONG_DESCRIPTION,
  runMigration0183_narrowEmailAuditCopy,
} from "../startup-migrations/blocks/0183-narrow-email-audit-copy.js";
import type { MigrationExecutor } from "../startup-migrations/types.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { BLOCKS } from "./startup-migrations.js";

const dialect = new PgDialect();
let pg: PGlite;
let params: unknown[];
let tx: MigrationExecutor;

beforeEach(async () => {
  pg = new PGlite();
  await pg.exec(`
    CREATE TABLE solutions (
      slug text PRIMARY KEY, description text NOT NULL, long_description text,
      updated_at timestamptz NOT NULL DEFAULT '2026-01-01'
    );
  `);
  params = [];
  tx = {
    execute: async (q: SQL) => {
      const built = dialect.sqlToQuery(q);
      params.push(...built.params);
      const res = await pg.query(built.sql, built.params as unknown[]);
      return Object.assign(res.rows as object[], { count: res.affectedRows });
    },
  } as unknown as MigrationExecutor;
});
afterEach(async () => {
  await pg.close();
});

const insert = (slug: string, description: string, long: string) =>
  pg.query("INSERT INTO solutions (slug, description, long_description) VALUES ($1, $2, $3)", [slug, description, long]);
const row = async (slug: string) =>
  (await pg.query<{ description: string; long_description: string; updated_at: Date }>(
    "SELECT description, long_description, updated_at FROM solutions WHERE slug = $1", [slug],
  )).rows[0]!;

describe("block 0183: narrow the email-audit bundle's copy", () => {
  it("replaces both texts, leaves updated_at and every other bundle alone, and does nothing the second time", async () => {
    await insert("email-audit", EMAIL_AUDIT_DESCRIPTION.from, EMAIL_AUDIT_LONG_DESCRIPTION.from);
    await insert("other", EMAIL_AUDIT_DESCRIPTION.from, EMAIL_AUDIT_LONG_DESCRIPTION.from);

    expect((await runMigration0183_narrowEmailAuditCopy(tx)).rows_affected).toBe(2);
    expect(await row("email-audit")).toEqual({
      description: EMAIL_AUDIT_DESCRIPTION.to,
      long_description: EMAIL_AUDIT_LONG_DESCRIPTION.to,
      updated_at: new Date("2026-01-01"),
    });
    expect((await row("other")).description).toBe(EMAIL_AUDIT_DESCRIPTION.from);
    expect((await row("other")).long_description).toBe(EMAIL_AUDIT_LONG_DESCRIPTION.from);

    const again = await runMigration0183_narrowEmailAuditCopy(tx);
    expect(again.rows_affected).toBe(0);
    expect(again.outcome).toMatch(/^no change/);
    for (const p of params) expect(typeof p).toBe("string");
  });

  it("does not overwrite a text edited since; the two columns are guarded separately", async () => {
    await insert("email-audit", "Edited by hand.", EMAIL_AUDIT_LONG_DESCRIPTION.from);
    expect((await runMigration0183_narrowEmailAuditCopy(tx)).rows_affected).toBe(1);
    expect(await row("email-audit")).toMatchObject({
      description: "Edited by hand.",
      long_description: EMAIL_AUDIT_LONG_DESCRIPTION.to,
    });
  });

  it("writes what the catalogue says, names the one list and whose address it checks, and drops the overclaims", () => {
    const source = SOLUTIONS.find((s) => s.slug === "email-audit")!;
    expect(source.description).toBe(EMAIL_AUDIT_DESCRIPTION.to);
    expect(source.longDescription).toBe(EMAIL_AUDIT_LONG_DESCRIPTION.to);
    for (const text of [EMAIL_AUDIT_DESCRIPTION.to, EMAIL_AUDIT_LONG_DESCRIPTION.to]) {
      expect(text).not.toMatch(/complete|every factor|inbox placement/i);
      expect(text).toContain("one public blocklist (SpamCop)");
      expect(text).toMatch(/website's (IPv4 )?address/);
    }
  });

  it("is registered with run policy once", () => {
    expect(BLOCKS).toContain(runMigration0183_narrowEmailAuditCopy);
    expect(BLOCK_RUN_POLICY.runMigration0183_narrowEmailAuditCopy?.policy).toBe("once");
  });
});
