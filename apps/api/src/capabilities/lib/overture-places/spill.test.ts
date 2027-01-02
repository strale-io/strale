import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spillFolder } from "./spill.js";

describe("spillFolder", () => {
  let root: string;
  const folder = (pid: number) => join(root, `strale-overture-places-spill-${pid}`);
  const fill = (path: string) => {
    mkdirSync(path);
    writeFileSync(join(path, "duckdb_temp_storage.tmp"), "x");
  };
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), "spill-test-")); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("is this process's own, and removes only what processes that are gone left behind", () => {
    const gone = spawnSync(process.execPath, ["-e", ""]).pid;
    const others = ["strale-overture-places-index-2026-12-16.0.json", "strale-overture-places-spill-x"].map((name) => join(root, name));
    for (const path of [folder(gone), folder(process.pid), folder(process.ppid), ...others]) fill(path);
    expect(spillFolder(root)).toBe(folder(process.pid));
    expect([folder(gone), folder(process.pid)].map(existsSync)).toEqual([false, false]);
    expect([folder(process.ppid), ...others].map(existsSync)).toEqual([true, true, true]);
  });
});
