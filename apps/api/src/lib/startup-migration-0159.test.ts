import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import yaml from "js-yaml";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { PEP_ACCURACY_LIMITATION_0159, runMigration0159_correctPepCheckAccuracyLimitation } from "../startup-migrations/blocks/0159-correct-pep-check-accuracy-limitation.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";

// Audit 2026-12-20: pep-check's published limitation advised an ISO country
// code that never restricts the provider search.
describe("pep-check accuracy limitation correction", () => {
  it("runs once at startup, after block 0150 published the row it corrects", () => {
    expect(BLOCKS.indexOf(runMigration0159_correctPepCheckAccuracyLimitation)).toBeGreaterThan(BLOCKS.findIndex((b) => b.name.startsWith("runMigration0150_")));
    expect(BLOCK_RUN_POLICY.runMigration0159_correctPepCheckAccuracyLimitation?.policy).toBe("once");
  });

  it("writes bound strings only, scoped to the active pep-check accuracy row with the exact old text", async () => {
    const queries: { sql: string; params: unknown[] }[] = [];
    const result = await runMigration0159_correctPepCheckAccuracyLimitation({ execute: async (q: SQL) => { queries.push(new PgDialect().sqlToQuery(q)); return { count: 1 }; } });
    expect(result.rows_affected).toBe(1);
    expect(queries).toHaveLength(1);
    const [q] = queries;
    const row = PEP_ACCURACY_LIMITATION_0159;
    expect(q.sql.replace(/\s+/g, " ")).toMatch(/WHERE capability_slug = 'pep-check' AND active = true AND category = \$4 AND limitation_text = \$5/);
    expect(q.sql).not.toMatch(/DELETE|INSERT/);
    expect(q.params).toEqual([row.title, row.text, row.workaround, row.category, row.oldText]);
    for (const p of q.params) expect(typeof p).toBe("string");
  });

  it("reports no change when the old row is absent or already corrected", async () => {
    expect((await runMigration0159_correctPepCheckAccuracyLimitation({ execute: async () => ({ count: 0 }) })).rows_affected).toBe(0);
  });

  it("no longer advises a country code, and names the echo", () => {
    expect(PEP_ACCURACY_LIMITATION_0159.workaround).not.toMatch(/country code/i);
    expect(PEP_ACCURACY_LIMITATION_0159.text).toContain("does not restrict the provider search");
  });

  it("keeps the manifest and fresh-database seed consistent with the published correction", () => {
    const root = resolve(import.meta.dirname, "../../../..");
    const manifest = yaml.load(readFileSync(resolve(root, "manifests/pep-check.yaml"), "utf8")) as { limitations: Record<string, string>[] };
    const seed = readFileSync(resolve(root, "apps/api/src/db/seed-limitations.ts"), "utf8").split("// ── pep-check ──")[1].split("// ── adverse-media-check ──")[0];
    const row = PEP_ACCURACY_LIMITATION_0159;
    expect(manifest.limitations.find((l) => l.category === row.category)).toMatchObject({ title: row.title, text: row.text, workaround: row.workaround });
    for (const text of [row.title, row.text, row.workaround]) expect(seed).toContain(JSON.stringify(text));
  });
});
