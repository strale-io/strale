import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import yaml from "js-yaml";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import {
  DATA_SOURCE_LABEL_FIXES,
  runMigration0167_narrowDataSourceLabels,
} from "../startup-migrations/blocks/0167-narrow-data-source-labels.js";
import type { MigrationExecutor } from "../startup-migrations/types.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";

const dialect = new PgDialect();
const ROOT = join(__dirname, "..", "..", "..", "..");
const manifest = (slug: string) =>
  yaml.load(readFileSync(join(ROOT, "manifests", `${slug}.yaml`), "utf8")) as Record<string, any>;
const executor = (slug: string) =>
  readFileSync(join(ROOT, "apps", "api", "src", "capabilities", `${slug}.ts`), "utf8");

// Words that claim a network call, a vendor directory or a carrier API.
const OVERSTATING = /\b(HTTP fetch|fetch|API|APIs|portals?|directory)\b/i;

// Labels corrected in a manifest after block 0167 froze its text. The boot text
// sync publishes the manifest (not a compliance tool), and the block's guard is
// the text from before 0167, so nothing writes the frozen text back.
const CORRECTED_AFTER_0167 = new Map([
  // 2026-12-24: bank-bic-lookup names Austrian and Belgian banks from the central banks' lists, and its table was checked against GLEIF's file.
  ["bank-bic-lookup", "Dated copies of the Austrian and Belgian central banks' bank-code lists, and a built-in table of about 50 large banks checked against GLEIF's BIC-to-LEI file (not the SWIFT BIC directory)"],
]);

describe("block 0167: narrowed data-source labels", () => {
  it("is registered, with a run policy", () => {
    expect(BLOCKS).toContain(runMigration0167_narrowDataSourceLabels);
    expect(BLOCK_RUN_POLICY.runMigration0167_narrowDataSourceLabels).toBeDefined();
  });

  for (const fix of DATA_SOURCE_LABEL_FIXES) {
    describe(fix.slug, () => {
      it("executor makes no direct network call (the premise of the narrowing)", () => {
        const src = executor(fix.slug);
        expect(src).not.toMatch(/\bfetch\s*\(|safeFetch|axios|https?\.request|node:(dns|net|tls|https?)/);
      });

      it("an executor that calls Anthropic is labelled as an AI call, never Algorithmic", () => {
        const callsAnthropic = /createAnthropicClient|anthropic-client/.test(executor(fix.slug));
        expect(/^AI model \(Anthropic API\)/.test(fix.newText)).toBe(callsAnthropic);
        if (callsAnthropic) expect(fix.oldText).toMatch(/^Algorithmic/);
      });

      it("manifest label equals the block's new text, or its dated correction, and no longer overstates", () => {
        const label = String(manifest(fix.slug).data_source);
        expect(label).toBe(CORRECTED_AFTER_0167.get(fix.slug) ?? fix.newText);
        expect(label).not.toBe(fix.oldText);
        // "(not the SWIFT BIC directory)" and "(no carrier lookup)" are denials, not claims.
        // An AI-call label legitimately names the "Anthropic API"; only that phrase is allowed.
        const withoutDenials = label
          .replace(/\((?:not|no)[^)]*\)/gi, "")
          .replace(/\(Anthropic API\)/g, "");
        expect(withoutDenials).not.toMatch(OVERSTATING);
      });
    });
  }

  it("UPDATE is scoped to one slug and guarded on the exact old label", async () => {
    const queries: { sql: string; params: unknown[] }[] = [];
    const tx = {
      execute: async (q: SQL) => {
        queries.push(dialect.sqlToQuery(q));
        return { count: 1 };
      },
    } as unknown as MigrationExecutor;
    const result = await runMigration0167_narrowDataSourceLabels(tx);
    expect(result.rows_affected).toBe(DATA_SOURCE_LABEL_FIXES.length);
    expect(queries).toHaveLength(DATA_SOURCE_LABEL_FIXES.length);
    DATA_SOURCE_LABEL_FIXES.forEach((fix, i) => {
      expect(queries[i].sql).toMatch(/UPDATE capabilities\s+SET data_source = \$1\s+WHERE slug = \$2\s+AND data_source = \$3/);
      expect(queries[i].params).toEqual([fix.newText, fix.slug, fix.oldText]);
      expect(queries[i].params.every((p) => typeof p === "string")).toBe(true);
    });
  });

  it("reports nothing to change when no row matches", async () => {
    const tx = { execute: async () => ({ count: 0 }) } as unknown as MigrationExecutor;
    const result = await runMigration0167_narrowDataSourceLabels(tx);
    expect(result.rows_affected).toBe(0);
  });
});
