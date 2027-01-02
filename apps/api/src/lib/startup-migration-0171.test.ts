import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { ENDING_COPY_CHANGES_0231, ENDING_INPUT_CHANGES_0231 } from "../startup-migrations/blocks/0231-narrow-whois-endings-copy.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { SOLUTIONS, DELISTED_SOLUTIONS } from "../db/solution-catalogue.js";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { runMigration0171_repairBrokenBundles } from "../startup-migrations/blocks/0171-repair-broken-bundles.js";
import { runMigration0170_listCobaltWhenKeyed } from "../startup-migrations/blocks/0170-list-cobalt-when-keyed.js";
import {
  BUNDLE_REPAIRS_0171,
  DELISTED_BUNDLES_0171,
} from "../startup-migrations/data/bundle-repairs-0171.js";
import { COMPONENT_SUMS_0193 } from "../startup-migrations/blocks/0193-reprice-pep-check.js";
import { REPRICES_0216 } from "../startup-migrations/blocks/0216-reprice-nine-tools.js";

const dialect = new PgDialect();
const ALL = [...SOLUTIONS, ...buildAllKybSolutions()];

async function capture() {
  const stmts: Array<{ sql: string; params: unknown[] }> = [];
  const tx = {
    execute: async (q: SQL) => {
      const { sql, params } = dialect.sqlToQuery(q);
      stmts.push({ sql, params });
      const r: any = [{ deleted: 1 }];
      r.count = 1;
      return r;
    },
  };
  const result = await runMigration0171_repairBrokenBundles(tx as never);
  return { stmts, result };
}

/** Cents that block 0216 took off the prices of these steps, together. */
const loweredBy0216 = (steps: Array<{ capabilitySlug: string }>) =>
  steps.reduce((sum, st) => {
    const r = REPRICES_0216.find((p) => p.slug === st.capabilitySlug);
    return sum + (r ? r.from - r.to : 0);
  }, 0);

describe("block 0171: repair broken bundles (Google round-2 audit)", () => {
  it("is registered right after block 0170, with run policy once", () => {
    const at = BLOCKS.indexOf(runMigration0171_repairBrokenBundles);
    expect(at).toBeGreaterThan(0);
    expect(BLOCKS[at - 1]).toBe(runMigration0170_listCobaltWhenKeyed);
    expect(BLOCK_RUN_POLICY.runMigration0171_repairBrokenBundles?.policy).toBe("once");
  });

  it("delists exactly the catalogue's delisted bundles, with its reasons", () => {
    // The catalogue also lists bundles a later block withheld (0189), each naming its block.
    const by0171 = Object.fromEntries(Object.entries(DELISTED_SOLUTIONS).filter(([, reason]) => reason.includes("(block 0171)")));
    expect(DELISTED_BUNDLES_0171).toEqual(by0171);
    expect(Object.keys(DELISTED_BUNDLES_0171)).toHaveLength(5);
  });

  it("writes the values the catalogue now declares (final state matches)", () => {
    for (const r of BUNDLE_REPAIRS_0171) {
      const def = ALL.find((s) => s.slug === r.slug) as any;
      expect(def, r.slug).toBeTruthy();
      for (const [k, c] of Object.entries(r.fields)) {
        // Block 0193 moves one of these sums on, from exactly the value written here.
        const later = k === "componentSumCents" ? COMPONENT_SUMS_0193.find((b) => b.slug === r.slug) : undefined;
        if (later) expect(later.from, `${r.slug}.${k}`).toEqual(c.to);
        // Block 0231 later names the endings whois-lookup does not cover, one phrase in the text written here.
        const ending = k === "longDescription" ? ENDING_COPY_CHANGES_0231.find((b) => b.slug === r.slug) : undefined;
        if (ending) {
          expect(c.to, r.slug).toContain(ending.from);
          expect(def[k], `${r.slug}.${k}`).toBe(String(c.to).replace(ending.from, ending.to));
          continue;
        }
        // ... and, at the input that takes the domain, one description in the schema written here.
        const input = k === "inputSchema" ? ENDING_INPUT_CHANGES_0231.find((b) => r.slug.startsWith(b.slug.slice(0, -1))) : undefined;
        if (input) {
          const schema = structuredClone(c.to) as { properties: Record<string, { description: string }> };
          expect(schema.properties[input.input].description, r.slug).toBe(input.from);
          schema.properties[input.input].description = input.to;
          expect(def[k], `${r.slug}.${k}`).toEqual(schema);
          continue;
        }
        // Block 0216 then lowers a sum by what its steps' prices came down.
        const lowered = k === "componentSumCents" ? loweredBy0216(def.steps) : 0;
        expect(def[k] ?? null, `${r.slug}.${k}`).toEqual(lowered ? Number(later ? later.to : c.to) - lowered : later ? later.to : c.to);
      }
      for (const m of r.mapChanges) {
        expect(def.steps.some((s: any) => s.capabilitySlug === m.capability && JSON.stringify(s.inputMap) === JSON.stringify(m.to)), `${r.slug} ${m.capability}`).toBe(true);
      }
      for (const d of r.dropped) {
        expect(def.steps.some((s: any) => s.capabilitySlug === d.capability), `${r.slug} still has ${d.capability}`).toBe(false);
      }
    }
  });

  it("covers the audited repairs", () => {
    const by = new Map(BUNDLE_REPAIRS_0171.map((r) => [r.slug, r]));
    expect(by.get("web3-vasp-check")?.fields.priceCents).toEqual({ from: 10, to: 51 });
    expect(by.get("web3-protocol-health")?.fields.priceCents).toEqual({ from: 8, to: 18 });
    expect(Number(by.get("invoice-process")?.fields.priceCents?.to)).toBeGreaterThanOrEqual(59);
    for (const cc of ["nl", "it", "pt"]) {
      for (const k of ["kyb-essentials", "kyb-complete", "invoice-verify"]) {
        const m = by.get(`${k}-${cc}`)!.mapChanges.find((x) => x.to.vat_number === "$input.vat_number");
        expect(m, `${k}-${cc}`).toBeTruthy();
      }
    }
    expect(by.get("dependency-risk-check")?.mapChanges[0].to).toMatchObject({ licenses: "$steps[0].license.spdx_list" });
    expect(by.get("invoice-verify-se")?.mapChanges[0].to).toEqual({ invoice: "$input.invoice_data" });
  });

  it("every price stays inside 2 to 100 cents", () => {
    for (const r of BUNDLE_REPAIRS_0171) {
      const p = r.fields.priceCents;
      if (p) expect(Number(p.to)).toBeGreaterThanOrEqual(2), expect(Number(p.to)).toBeLessThanOrEqual(100);
    }
  });

  it("binds only strings or null, never Date or Buffer, and writes updated_at via now()", async () => {
    const { stmts, result } = await capture();
    expect(stmts.length).toBeGreaterThan(40);
    for (const s of stmts) {
      for (const p of s.params) {
        expect(p === null || typeof p === "string", s.sql).toBe(true);
        expect(p instanceof Date).toBe(false);
        expect(Buffer.isBuffer(p)).toBe(false);
      }
      expect(s.sql).not.toMatch(/ANY\(/i);
    }
    expect(result.block).toBe("0171_repairBrokenBundles");
    expect(result.rows_affected).toBeGreaterThan(0);
  });

  it("every write is guarded on the old value; the delist never touches a deliberate reason", async () => {
    const { stmts } = await capture();
    const first = stmts[0].sql;
    expect(first).toMatch(/deactivation_reason IS NULL OR deactivation_reason LIKE 'vendor:%'/);
    expect(first).toMatch(/is_active OR x402_enabled/);
    for (const s of stmts.slice(1)) {
      expect(s.sql, s.sql).toMatch(/WHERE|DELETE FROM solution_steps/);
      if (/^\s*UPDATE solutions SET (?!is_active)/.test(s.sql) && !/price_cents/.test(s.sql)) {
        expect(s.sql).toMatch(/IS NOT DISTINCT FROM/);
      }
    }
    // price never lowered: only raised while the stored price is lower
    const priceStmts = stmts.filter((s) => /price_cents = CASE/.test(s.sql));
    expect(priceStmts.length).toBeGreaterThan(0);
    for (const s of priceStmts) expect(s.sql).toMatch(/price_cents < /);
  });

  it("a second run against already-repaired rows reports no change", async () => {
    const tx = { execute: async () => Object.assign([{ deleted: 0 }], { count: 0 }) };
    const r = await runMigration0171_repairBrokenBundles(tx as never);
    expect(r.rows_affected).toBe(0);
    expect(r.outcome).toMatch(/^no change/);
  });
});
