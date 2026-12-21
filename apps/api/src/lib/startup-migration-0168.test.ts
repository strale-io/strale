import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import {
  VENDOR_TERMS_TOOLS_0168,
  runMigration0168_deactivateVendorTermsTools,
} from "../startup-migrations/blocks/0168-deactivate-vendor-terms-tools.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import type { MigrationExecutor } from "../startup-migrations/types.js";
import { getDeactivatedCapabilities } from "../capabilities/auto-register.js";
import { PROHIBITED_UPSTREAM_HOSTS, VENDOR_TERMS_RECORDS, prohibitedHostsIn } from "./vendor-terms.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { wasDeactivatedDeliberately } from "./solution-activation.js";

/**
 * Petter approved on 2026-12-21 ("2-4 are ok") switching off three tools whose
 * upstream terms do not permit Strale's use (DEC-20261023-A never lane:
 * reselling against vendor terms): us-sec-filings-extended (sec-api.io, resale
 * only on its Enterprise plan) and stock-quote / ticker-lookup (undocumented
 * Yahoo Finance endpoints). Every assertion below fails on main.
 *
 * The SQL assertions compare the generated text and parameters: there is no
 * Postgres-backed harness for startup-migration blocks (CLAUDE.md
 * test-harness exemption, DEC-20260504-A).
 */

const SLUGS = ["us-sec-filings-extended", "stock-quote", "ticker-lookup"] as const;

const dialect = new PgDialect();
function recordingTx(counts: number[]) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const tx = {
    execute: async (q: SQL) => {
      queries.push(dialect.sqlToQuery(q));
      return { count: counts[queries.length - 1] ?? 0 };
    },
  } as unknown as MigrationExecutor;
  return { tx, queries };
}
const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const repoRoot = resolve(import.meta.dirname, "../../../..");

describe("three vendor-terms tools are switched off (Petter, 2026-12-21)", () => {
  it.each(SLUGS)("%s is in DEACTIVATED with the approval and the rule, so auto-register skips it", (slug) => {
    const reason = getDeactivatedCapabilities().get(slug);
    expect(reason, `${slug} must be in DEACTIVATED`).toBeDefined();
    expect(reason).toContain("Petter, 2026-12-21");
    expect(reason).toContain("DEC-20261023-A");
    expect(reason).toContain("Block 0168");
    expect(reason).toMatch(/Relist only/);
  });

  it("names the vendor term that is the problem for each", () => {
    const d = getDeactivatedCapabilities();
    expect(d.get("us-sec-filings-extended")).toContain("Enterprise & Institutions");
    for (const slug of ["stock-quote", "ticker-lookup"]) {
      expect(d.get(slug)).toContain("query1.finance.yahoo.com");
      expect(d.get(slug)).toContain("for any commercial purpose");
    }
  });

  it("both upstream hosts are prohibited, so no live code path can reach them again unnoticed", () => {
    expect(PROHIBITED_UPSTREAM_HOSTS.has("api.sec-api.io")).toBe(true);
    expect(PROHIBITED_UPSTREAM_HOSTS.has("query1.finance.yahoo.com")).toBe(true);
    for (const [file, host] of [
      ["us-sec-filings-extended.ts", "api.sec-api.io"],
      ["stock-quote.ts", "query1.finance.yahoo.com"],
      ["ticker-lookup.ts", "query1.finance.yahoo.com"],
    ] as const) {
      const src = readFileSync(resolve(repoRoot, "apps/api/src/capabilities", file), "utf8");
      expect(prohibitedHostsIn(src), file).toContain(host);
    }
  });

  it("the vendor-terms register records both vendors as prohibited, with the tools that call them", () => {
    const sec = VENDOR_TERMS_RECORDS.find((r) => r.hosts.includes("api.sec-api.io"));
    const yahoo = VENDOR_TERMS_RECORDS.find((r) => r.hosts.includes("query1.finance.yahoo.com"));
    expect(sec?.resale).toBe("prohibited");
    expect(sec?.capabilities).toEqual(["us-sec-filings-extended"]);
    expect(sec?.terms_url).toBe("https://sec-api.io/pricing");
    expect(yahoo?.resale).toBe("prohibited");
    expect(yahoo?.capabilities).toEqual(["stock-quote", "ticker-lookup"]);
    expect(yahoo?.terms_url).toBe("https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html");
    for (const r of [sec!, yahoo!]) expect(r.decision_ref).toContain("2026-12-21");
  });

  it.each(SLUGS)("%s's manifest says it is unavailable", (slug) => {
    const manifest = readFileSync(resolve(repoRoot, `manifests/${slug}.yaml`), "utf8");
    expect(manifest).toMatch(/^description: "Currently unavailable\. /m);
  });
});

describe("block 0168: records the reasons and withholds every solution with one of the steps", () => {
  it("is registered to run at startup, on every boot", () => {
    expect(BLOCKS).toContain(runMigration0168_deactivateVendorTermsTools);
    // Not "once": if the DEACTIVATED boot sync fails on the shipping boot,
    // every step matches nothing and returns normally, and "once" would record
    // the block as done with any bundle still on sale.
    expect(BLOCK_RUN_POLICY.runMigration0168_deactivateVendorTermsTools?.policy).toBe("every_boot");
  });

  it("covers exactly the three approved slugs, each with its own reasons", () => {
    expect(VENDOR_TERMS_TOOLS_0168.map((t) => t.slug)).toEqual([...SLUGS]);
    for (const t of VENDOR_TERMS_TOOLS_0168) {
      expect(t.capabilityReason).toContain("block 0168, Petter");
      expect(t.solutionReason).toContain(t.slug);
      expect(t.capabilityReason.startsWith("vendor:")).toBe(false);
      // No automated sweep may switch a withheld bundle back on.
      expect(wasDeactivatedDeliberately(t.solutionReason)).toBe(true);
    }
  });

  it("writes each capability reason only once the boot sync has cleared all three flags, and only over no reason or a vendor: marker", async () => {
    const { tx, queries } = recordingTx([1, 0, 1, 0, 1, 0]);
    const result = await runMigration0168_deactivateVendorTermsTools(tx);
    expect(queries).toHaveLength(6);
    VENDOR_TERMS_TOOLS_0168.forEach((t, i) => {
      const q = queries[i * 2];
      expect(flat(q.sql)).toBe(
        "UPDATE capabilities SET deactivation_reason = $1, updated_at = now() WHERE slug = $2 AND is_active = false AND visible = false AND x402_enabled = false AND (deactivation_reason IS NULL OR deactivation_reason LIKE 'vendor:%')",
      );
      expect(q.params).toEqual([t.capabilityReason, t.slug]);
    });
    expect(result.block).toBe("0168_deactivateVendorTermsTools");
    expect(result.rows_affected).toBe(3);
  });

  it("switches off, on both rails, the solutions that still have the step while the capability stays off", async () => {
    const { tx, queries } = recordingTx([0, 1, 0, 0, 0, 2]);
    const result = await runMigration0168_deactivateVendorTermsTools(tx);
    VENDOR_TERMS_TOOLS_0168.forEach((t, i) => {
      const q = queries[i * 2 + 1];
      expect(flat(q.sql)).toBe(
        "UPDATE solutions SET is_active = false, x402_enabled = false, deactivation_reason = $1, updated_at = now() " +
          "WHERE id IN (SELECT solution_id FROM solution_steps WHERE capability_slug = $2) AND (is_active = true OR x402_enabled = true OR deactivation_reason LIKE 'vendor:%') " +
          "AND EXISTS ( SELECT 1 FROM capabilities WHERE slug = $3 AND is_active = false AND visible = false AND x402_enabled = false)",
      );
      expect(q.params).toEqual([t.solutionReason, t.slug, t.slug]);
    });
    expect(result.rows_affected).toBe(3);
    expect(result.outcome).toContain("3 solution(s) withheld");
  });

  it("cannot undo a relisting: it never sets a capability flag, and every step needs all three flags false", async () => {
    const { tx, queries } = recordingTx([]);
    await runMigration0168_deactivateVendorTermsTools(tx);
    for (let i = 0; i < queries.length; i += 2) {
      const capSql = flat(queries[i].sql).toLowerCase();
      expect(capSql.slice(capSql.indexOf(" set "), capSql.indexOf(" where "))).not.toMatch(/is_active|visible|x402_enabled/);
      expect(capSql.match(/\bor\b/g)).toHaveLength(1);
      const solSql = flat(queries[i + 1].sql).toLowerCase();
      expect(solSql.slice(solSql.indexOf("exists"))).toContain("is_active = false and visible = false and x402_enabled = false");
    }
  });

  it("is a no-op on a second run and binds only strings (no Date or Buffer)", async () => {
    const { tx, queries } = recordingTx([]);
    const result = await runMigration0168_deactivateVendorTermsTools(tx);
    for (const q of queries) for (const p of q.params) expect(typeof p).toBe("string");
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no change/);
  });

  it("no catalogue solution has one of the three as a step today", () => {
    // The block matches on the step, not on a slug list, so a bundle that
    // exists only in production, or one added later, is covered too.
    const withStep = SOLUTIONS.filter((s) => s.steps.some((st) => (SLUGS as readonly string[]).includes(st.capabilitySlug)));
    expect(withStep.map((s) => s.slug)).toEqual([]);
  });
});
