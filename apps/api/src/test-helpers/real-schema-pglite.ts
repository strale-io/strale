/**
 * A PGlite database carrying the real production schema, generated from
 * src/db/schema.ts by drizzle-kit (the same diff `drizzle-kit generate` runs,
 * from an empty schema), so a test of a startup-migration block meets every
 * NOT NULL, default, foreign key and unique index the live tables have,
 * rather than a hand-written subset that can drift.
 *
 * Test-only. Building the first database takes a second or two, so its data
 * directory is kept for the process and every realSchemaDb call loads a copy
 * of it: meant to be called once per test, each call returning a fresh, empty
 * database.
 */
import { onTestFinished } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import type { MigrationExecutor } from "../startup-migrations/types.js";
import * as schema from "../db/schema.js";

let ddlPromise: Promise<string[]> | null = null;

/** The CREATE statements for the whole schema, generated once per process. */
export function realSchemaDdl(): Promise<string[]> {
  ddlPromise ??= (async () => {
    const { generateDrizzleJson, generateMigration } = await import("drizzle-kit/api");
    return generateMigration(generateDrizzleJson({}), generateDrizzleJson(schema as Record<string, unknown>));
  })();
  return ddlPromise;
}

let dataDirPromise: Promise<File | Blob> | null = null;

/** The data directory of an empty database with the schema applied, built once per process. */
function realSchemaDataDir(): Promise<File | Blob> {
  dataDirPromise ??= (async () => {
    const db = new PGlite();
    for (const stmt of await realSchemaDdl()) await db.exec(stmt);
    const dir = await db.dumpDataDir("none");
    await db.close();
    return dir;
  })();
  return dataDirPromise;
}

/** A fresh in-memory Postgres with the real schema applied. */
export async function realSchemaDb(): Promise<PGlite> {
  const db = new PGlite({ loadDataDir: await realSchemaDataDir() });
  await db.waitReady;
  // An unclosed copy keeps about 200 MB for the life of the process, so each one
  // closes when its test ends. Outside a test (beforeAll) the caller closes it.
  try {
    onTestFinished(async () => {
      if (!db.closed) await db.close();
    });
  } catch {
    // Not inside a test.
  }
  return db;
}

const dialect = new PgDialect();

/**
 * A MigrationExecutor over the database that also records every bound
 * parameter, so a test can assert no Date or Buffer reaches a sql template
 * (DEC-20260504-A).
 */
export function recordingExecutor(db: PGlite): { tx: MigrationExecutor; params: unknown[]; statements: string[] } {
  const params: unknown[] = [];
  const statements: string[] = [];
  const tx: MigrationExecutor = {
    execute: async (q: SQL) => {
      const { sql, params: p } = dialect.sqlToQuery(q);
      statements.push(sql);
      params.push(...p);
      const res = await db.query(sql, p as unknown[]);
      return Object.assign([...res.rows], { count: res.affectedRows ?? 0 });
    },
  };
  return { tx, params, statements };
}
