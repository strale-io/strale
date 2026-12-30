/**
 * One whole run of the import, with a stand-in `unzip` on PATH and an in-memory
 * database. Every person here is invented.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  /** kirje_id → last_synced_at */
  rows: new Map<number, string>(),
  success: null as number | null,
  binds: [] as unknown[],
  batchDelayMs: 0,
  hangOnInsert: false,
  shutdownOnInsert: false,
  shuttingDown: false,
  options: [] as Array<Record<string, unknown>>,
  ended: 0,
  warnings: [] as unknown[][],
}));

vi.mock("../lib/shutdown.js", async (original) => ({
  ...(await original<typeof import("../lib/shutdown.js")>()),
  isShuttingDown: () => db.shuttingDown,
}));

vi.mock("../lib/log.js", async (original) => ({
  ...(await original<typeof import("../lib/log.js")>()),
  logWarn: (...args: unknown[]) => { db.warnings.push(args); },
}));

vi.mock("postgres", () => ({
  default: (_url: string, options: Record<string, unknown>) => {
    db.options.push(options);
    const run = async (text: string, values: unknown[]): Promise<unknown> => {
      if (text.includes("pg_try_advisory_lock")) return [{ acquired: true }];
      if (text.includes("INSERT INTO ee_directors_sync")) {
        db.binds.push(...values);
        if (text.includes("last_success_at")) db.success = values[1] as number;
        return [];
      }
      if (text.includes("INSERT INTO ee_directors")) {
        if (db.shutdownOnInsert) db.shuttingDown = true;
        if (db.hangOnInsert) await new Promise(() => {});
        if (db.batchDelayMs) await new Promise((r) => setTimeout(r, db.batchDelayMs));
        for (const row of values[0] as Array<Record<string, unknown>>) {
          db.binds.push(...Object.values(row));
          db.rows.set(row.kirje_id as number, row.last_synced_at as string);
        }
        return [];
      }
      if (text.includes("AS unseen")) {
        db.binds.push(...values);
        return [{ total: db.rows.size, unseen: [...db.rows.values()].filter((at) => at < (values[0] as string)).length }];
      }
      if (text.includes("DELETE FROM ee_directors")) {
        const gone = [...db.rows].filter(([, at]) => at < (values[0] as string));
        for (const [id] of gone) db.rows.delete(id);
        return Object.assign([], { count: gone.length });
      }
      return [];
    };
    const client = (first: unknown, ...values: unknown[]) =>
      Array.isArray(first) && "raw" in first ? run(first.join("?"), values) : first;
    return Object.assign(client, { end: async () => { db.ended++; } });
  },
}));

const { runIngestOnce } = await import("./ingest-ee-directors.js");

const OLD = "2026-01-01T00:00:00.000Z";
let dir: string;

function people(count: number): string {
  return JSON.stringify(Array.from({ length: count }, (_, i) => ({
    ariregistri_kood: 90000000 + i,
    nimi: `Example ${i} OÜ`,
    kaardile_kantud_isikud: [{
      kirje_id: i + 1, isiku_tyyp: "F", isiku_roll: "JUHL", isiku_roll_tekstina: "Juhatuse liige",
      eesnimi: "Example", nimi_arinimi: `Person ${i}`, algus_kpv: "05.06.2023", lopp_kpv: null,
    }],
  })));
}

/** Puts an `unzip` on PATH that prints `json` and then runs `after`. */
function standInUnzip(json: string, after = "exit 0"): void {
  writeFileSync(join(dir, "out.json"), json);
  const file = join(dir, "bin", "unzip");
  writeFileSync(file, `#!/bin/sh\necho $$ > '${join(dir, "pid")}'\ncat '${join(dir, "out.json")}'\n${after}\n`);
  chmodSync(file, 0o755);
}

function unzipIsRunning(): boolean {
  try {
    process.kill(Number(readFileSync(join(dir, "pid"), "utf8")), 0);
    return true;
  } catch {
    return false;
  }
}

const zipsLeft = () => readdirSync(join(dir, "tmp")).filter((f) => f.startsWith("ee_persons_"));

beforeEach(() => {
  Object.assign(db, {
    success: null, binds: [], batchDelayMs: 0, hangOnInsert: false, shutdownOnInsert: false,
    shuttingDown: false, options: [], ended: 0, warnings: [],
  });
  db.rows.clear();
  dir = mkdtempSync(join(tmpdir(), "ee-ingest-"));
  mkdirSync(join(dir, "bin"));
  mkdirSync(join(dir, "tmp"));
  vi.stubEnv("PATH", `${join(dir, "bin")}:/usr/bin:/bin`);
  vi.stubEnv("TMPDIR", join(dir, "tmp"));
  vi.stubEnv("DATABASE_URL", "postgres://stand-in.invalid/none");
  vi.stubGlobal("fetch", async () =>
    new Response("zip", { status: 200, headers: { "last-modified": "Thu, 24 Dec 2026 10:37:00 GMT" } }));
});

afterEach(() => {
  if (existsSync(join(dir, "pid")) && unzipIsRunning()) process.kill(Number(readFileSync(join(dir, "pid"), "utf8")), "SIGKILL");
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

// The stand-in is a shell script.
describe.skipIf(process.platform === "win32")("one run of the Estonian directors import", () => {
  it("finishes when unzip exits while the last batch is being written", async () => {
    standInUnzip(people(3));
    db.batchDelayMs = 400;
    db.rows.set(1, OLD);
    const result = await runIngestOnce();
    expect(result).toMatchObject({ outcome: "completed", rows_upserted: 3, rows_deleted: 0 });
    expect(db.success).toBe(3);
    expect(db.ended).toBe(1);
    expect(zipsLeft()).toEqual([]);
    expect(db.binds.some((v) => v instanceof Date || Buffer.isBuffer(v))).toBe(false);
  }, 5_000);

  it("keeps its connection, and with it the lock, through a long download", async () => {
    standInUnzip(people(1));
    await runIngestOnce();
    // postgres.js closes an idle connection after idle_timeout and an old one after max_lifetime.
    expect(db.options[0]).toMatchObject({ max: 1, idle_timeout: 0, max_lifetime: null });
  }, 5_000);

  it("reports a missing unzip as a failed run", async () => {
    vi.stubEnv("PATH", join(dir, "bin"));
    const result = await runIngestOnce();
    expect(result.outcome).toBe("errored");
    expect(result.detail).toContain("ENOENT");
    expect(zipsLeft()).toEqual([]);
  }, 5_000);

  it.each([
    ["exits with an error", "exit 9", "code 9"],
    ["is killed", "kill -9 $$", "SIGKILL"],
  ])("removes nothing when unzip %s", async (_what, after, detail) => {
    standInUnzip(people(20), after);
    db.rows.set(999, OLD);
    const result = await runIngestOnce();
    expect(result.outcome).toBe("errored");
    expect(result.detail).toContain(detail);
    expect(db.rows.has(999)).toBe(true);
    expect(db.success).toBeNull();
  }, 5_000);

  it("removes nothing when the file ends in the middle", async () => {
    const whole = people(20);
    standInUnzip(whole.slice(0, -40));
    db.rows.set(999, OLD);
    const result = await runIngestOnce();
    expect(result.outcome).toBe("errored");
    expect(result.detail).toContain("incomplete");
    expect(db.rows.has(999)).toBe(true);
  }, 5_000);

  it("removes nothing when the file misses more than a tenth of the table", async () => {
    standInUnzip(people(80));
    for (let i = 0; i < 20; i++) db.rows.set(1000 + i, OLD);
    const result = await runIngestOnce();
    expect(result.outcome).toBe("errored");
    expect(result.detail).toContain("20 of 100");
    expect(db.rows.size).toBe(100);
    expect(db.success).toBeNull();
  }, 5_000);

  it("removes the few rows a complete file no longer has", async () => {
    standInUnzip(people(95));
    for (let i = 0; i < 5; i++) db.rows.set(1000 + i, OLD);
    expect(await runIngestOnce()).toMatchObject({ outcome: "completed", rows_deleted: 5 });
    expect(db.rows.size).toBe(95);
  }, 5_000);

  it("does not record an empty file as a success", async () => {
    standInUnzip("[]");
    expect(await runIngestOnce()).toMatchObject({ outcome: "errored" });
    expect(db.success).toBeNull();
  }, 5_000);

  it("stops unzip when the process shuts down mid-import", async () => {
    standInUnzip(people(1500), "exec sleep 30");
    db.shutdownOnInsert = true;
    const result = await runIngestOnce();
    expect(result.detail).toContain("shutdown-during-ingest");
    await vi.waitFor(() => expect(unzipIsRunning()).toBe(false));
    expect(zipsLeft()).toEqual([]);
  }, 5_000);

  it("logs a role code nobody has classified", async () => {
    standInUnzip(people(2).replaceAll('"JUHL"', '"BRANDNEW"'));
    await runIngestOnce();
    expect(db.warnings.filter((w) => w[0] === "ee-register-unknown-role")).toHaveLength(1);
  }, 5_000);

  it("gives up at its time limit and cleans up", async () => {
    standInUnzip(people(1500), "exec sleep 30");
    db.hangOnInsert = true;
    const result = await runIngestOnce(300);
    expect(result.outcome).toBe("errored");
    expect(result.detail).toContain("did not settle");
    await vi.waitFor(() => expect(unzipIsRunning()).toBe(false));
    expect(zipsLeft()).toEqual([]);
    expect(db.ended).toBe(1);
  }, 5_000);
});
