/**
 * Whole runs of the import against an in-memory database. A file that is not
 * the register's file, or only part of it, must not remove stored directors.
 * Every person here is invented.
 */
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  /** primary key → last_synced_at */
  rows: new Map<string, string>(),
  success: null as number | null,
  /** row_count of a successful run before the test */
  earlier: null as number | null,
  binds: [] as unknown[],
  errors: [] as unknown[][],
}));

vi.mock("../lib/log.js", async (original) => ({
  ...(await original<typeof import("../lib/log.js")>()),
  logError: (...args: unknown[]) => { db.errors.push(args); },
}));

vi.mock("postgres", () => ({
  default: () => {
    const run = async (text: string, values: unknown[]): Promise<unknown> => {
      if (text.includes("pg_try_advisory_lock")) return [{ acquired: true }];
      if (text.includes("FROM cy_directors_sync")) {
        const rowCount = db.success ?? db.earlier;
        return rowCount === null ? [] : [{ last_modified_upstream: null, row_count: rowCount }];
      }
      if (text.includes("INSERT INTO cy_directors_sync")) {
        db.binds.push(...values);
        if (text.includes("last_success_at")) db.success = values[1] as number;
        return [];
      }
      if (text.includes("INSERT INTO cy_directors")) {
        for (const row of values[0] as Array<Record<string, string>>) {
          db.binds.push(...Object.values(row));
          db.rows.set(key(row.entity_reg_code, row.person_or_organisation_name), row.last_synced_at);
        }
        return [];
      }
      if (text.includes("AS stored")) return [{ stored: db.rows.size }];
      if (text.includes("AS unseen")) {
        db.binds.push(...values);
        return [{ unseen: [...db.rows.values()].filter((at) => at < (values[0] as string)).length }];
      }
      if (text.includes("DELETE FROM cy_directors")) {
        db.binds.push(...values);
        const gone = [...db.rows].filter(([, at]) => at < (values[0] as string));
        for (const [id] of gone) db.rows.delete(id);
        return Object.assign([], { count: gone.length });
      }
      return [];
    };
    const client = (first: unknown, ...values: unknown[]) =>
      Array.isArray(first) && "raw" in first ? run(first.join("?"), values) : first;
    return Object.assign(client, { end: async () => {} });
  },
}));

const { runIngestOnce } = await import("./ingest-cy-directors.js");

const HEADER =
  "ORGANISATION_NAME,REGISTRATION_NO,ORGANISATION_TYPE_CODE,ORGANISATION_TYPE,PERSON_OR_ORGANISATION_NAME,OFFICIAL_POSITION";
const ERROR_PAGE =
  "<!DOCTYPE html>\n<html><head><title>Service unavailable</title></head>\n<body><p>Please try again later.</p></body></html>\n";

const key = (regCode: string, name: string) => `${regCode}|${name}`;

/** The register's file with directors `from` to `to` - 1. */
function registerFile(to: number, from = 0): string {
  const lines = Array.from({ length: to - from }, (_, n) => {
    const i = from + n;
    return `Example ${i} Ltd,${1000 + i},C,Company,Example Person ${i},Διευθυντής`;
  });
  return `\uFEFF${[HEADER, ...lines].join("\r\n")}\r\n`;
}

/** Directors 0 to `count` - 1, as an earlier run left them. */
function store(count: number): void {
  for (let i = 0; i < count; i++) {
    db.rows.set(key(String(1000 + i), `Example Person ${i}`), "2026-01-01T00:00:00.000Z");
  }
}

/** The source answers both requests with HTTP 200 and `body`. */
function source(body: string): void {
  vi.stubGlobal("fetch", async () =>
    new Response(body, { status: 200, headers: { "last-modified": "Thu, 24 Dec 2026 07:35:00 GMT" } }));
}

let dir: string;

beforeEach(() => {
  Object.assign(db, { success: null, earlier: null, binds: [], errors: [] });
  db.rows.clear();
  dir = mkdtempSync(join(tmpdir(), "cy-ingest-"));
  vi.stubEnv("TMPDIR", dir);
  vi.stubEnv("DATABASE_URL", "postgres://stand-in.invalid/none");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe("one run of the Cypriot directors import", () => {
  it.each([
    ["an error page marked as success", ERROR_PAGE],
    ["an empty body", ""],
    ["only the header line", registerFile(0)],
  ])("removes nothing and fails when the download is %s", async (_what, body) => {
    source(body);
    store(100);
    const result = await runIngestOnce();
    expect(result.outcome).toBe("errored");
    expect(result.detail).toContain("no usable rows");
    expect(db.rows.size).toBe(100);
    expect(db.success).toBeNull();
    expect(db.errors.map((e) => e[0])).toEqual(["ingest-cy-directors-failed"]);
    expect(readdirSync(dir)).toEqual([]);
  });

  const lines = registerFile(3).slice(1).split("\r\n");
  /** The same file with the registration number and the person's name in each other's column. */
  const swapped = lines.map((line) => {
    const cols = line.split(",");
    if (cols.length === 6) [cols[1], cols[4]] = [cols[4], cols[1]];
    return cols.join(",");
  });

  it.each([
    ["two columns have changed places", swapped.join("\r\n")],
    ["the header line is missing", lines.slice(1).join("\r\n")],
  ])("writes nothing when %s, so the next good file still loads", async (_what, body) => {
    source(body);
    store(3);
    const result = await runIngestOnce();
    expect(result.outcome).toBe("errored");
    expect(result.detail).toContain("expected header line");
    expect([...db.rows.keys()]).toEqual([0, 1, 2].map((i) => key(String(1000 + i), `Example Person ${i}`)));
    expect(db.success).toBeNull();
    expect(db.errors.map((e) => e[0])).toEqual(["ingest-cy-directors-failed"]);

    source(registerFile(3));
    expect(await runIngestOnce()).toMatchObject({ outcome: "completed", rows_deleted: 0 });
  });

  it("does not record a success when an empty table gets no usable rows", async () => {
    source(ERROR_PAGE);
    expect(await runIngestOnce()).toMatchObject({ outcome: "errored" });
    expect(db.success).toBeNull();
  });

  it("removes nothing when the file misses more than a tenth of the table", async () => {
    source(registerFile(89));
    store(100);
    const result = await runIngestOnce();
    expect(result.outcome).toBe("errored");
    expect(result.detail).toContain("11 of 100");
    expect(db.rows.size).toBe(100);
    expect(db.success).toBeNull();
    expect(db.errors.map((e) => e[0])).toEqual(["ingest-cy-directors-failed"]);
  });

  it.each([
    ["no earlier run is recorded", null],
    ["the last good run recorded more rows than are stored", 200],
  ])("does not let the rows a file adds raise what it may remove, when %s", async (_what, earlier) => {
    source(registerFile(140, 12));
    store(100);
    db.earlier = earlier;
    const result = await runIngestOnce();
    expect(result.outcome).toBe("errored");
    expect(result.detail).toContain("12 of 100");
    expect(db.rows.size).toBe(140);
    expect(db.success).toBeNull();
  });

  it("refuses the same file again, after the refused run stored its new rows", async () => {
    source(registerFile(140, 12));
    store(100);
    db.earlier = 100;
    expect(await runIngestOnce()).toMatchObject({ outcome: "errored" });
    const again = await runIngestOnce();
    expect(again.outcome).toBe("errored");
    expect(again.detail).toContain("12 of 140");
    expect(db.rows.size).toBe(140);
    expect(db.success).toBeNull();
  });

  it("removes the rows a file no longer has, up to a tenth of the table", async () => {
    source(registerFile(90));
    store(100);
    expect(await runIngestOnce()).toMatchObject({ outcome: "completed", rows_upserted: 90, rows_deleted: 10 });
    expect(db.rows.size).toBe(90);
    expect(db.success).toBe(90);
    expect(db.binds.some((v) => v instanceof Date || Buffer.isBuffer(v))).toBe(false);
  });

  it("loads the first file into an empty table", async () => {
    source(registerFile(3));
    expect(await runIngestOnce()).toMatchObject({ outcome: "completed", rows_upserted: 3, rows_deleted: 0 });
    expect(db.success).toBe(3);
  });
});
