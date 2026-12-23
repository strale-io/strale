import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import {
  CRYPTO_DATA_TOOLS_0189,
  runMigration0189_pauseCryptoDataTools,
} from "../startup-migrations/blocks/0189-pause-crypto-data-tools.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import type { MigrationExecutor } from "../startup-migrations/types.js";
import { wasDeactivatedDeliberately } from "./solution-activation.js";

/**
 * Block 0189 records why protocol-tvl-lookup, protocol-fees-lookup and
 * stablecoin-flow-check are paused (Petter, 2026-12-23) and withholds every
 * solution with one of them as a step. The paused state itself is held by
 * crypto-data-tools-paused.test.ts.
 *
 * The SQL assertions compare the generated text and parameters: there is no
 * Postgres-backed harness for this block (CLAUDE.md test-harness exemption,
 * DEC-20260504-A).
 */

const SLUGS = ["protocol-tvl-lookup", "protocol-fees-lookup", "stablecoin-flow-check"];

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

describe("block 0189: records the reasons and withholds every solution with one of the steps", () => {
  it("is registered to run at startup, on every boot", () => {
    expect(BLOCKS).toContain(runMigration0189_pauseCryptoDataTools);
    // Not "once": if the DEACTIVATED boot sync fails on the shipping boot,
    // every step matches nothing and returns normally, and "once" would record
    // the block as done with web3-protocol-health still on sale.
    expect(BLOCK_RUN_POLICY.runMigration0189_pauseCryptoDataTools?.policy).toBe("every_boot");
  });

  it("covers exactly the three approved slugs, each with its own reasons", () => {
    expect(CRYPTO_DATA_TOOLS_0189.map((t) => t.slug)).toEqual(SLUGS);
    for (const t of CRYPTO_DATA_TOOLS_0189) {
      expect(t.capabilityReason).toContain("block 0189, Petter");
      expect(t.capabilityReason).toContain("DEC-20261023-A");
      expect(t.capabilityReason.startsWith("vendor:")).toBe(false);
      expect(t.solutionReason).toContain(t.slug);
      // No automated sweep may switch a withheld bundle back on.
      expect(wasDeactivatedDeliberately(t.solutionReason)).toBe(true);
    }
  });

  it("writes each capability reason only once the boot sync has cleared all three flags, and only over no reason or a vendor: marker", async () => {
    const { tx, queries } = recordingTx([1, 0, 1, 0, 1, 0]);
    const result = await runMigration0189_pauseCryptoDataTools(tx);
    expect(queries).toHaveLength(6);
    CRYPTO_DATA_TOOLS_0189.forEach((t, i) => {
      const q = queries[i * 2];
      expect(flat(q.sql)).toBe(
        "UPDATE capabilities SET deactivation_reason = $1, updated_at = now() WHERE slug = $2 AND is_active = false AND visible = false AND x402_enabled = false AND (deactivation_reason IS NULL OR deactivation_reason LIKE 'vendor:%')",
      );
      expect(q.params).toEqual([t.capabilityReason, t.slug]);
    });
    expect(result.block).toBe("0189_pauseCryptoDataTools");
    expect(result.rows_affected).toBe(3);
  });

  it("switches off, on both rails, the solutions that still have the step while the capability stays off", async () => {
    const { tx, queries } = recordingTx([0, 1, 0, 0, 0, 0]);
    const result = await runMigration0189_pauseCryptoDataTools(tx);
    CRYPTO_DATA_TOOLS_0189.forEach((t, i) => {
      const q = queries[i * 2 + 1];
      expect(flat(q.sql)).toBe(
        "UPDATE solutions SET is_active = false, x402_enabled = false, deactivation_reason = $1, updated_at = now() " +
          "WHERE id IN (SELECT solution_id FROM solution_steps WHERE capability_slug = $2) AND (is_active = true OR x402_enabled = true OR deactivation_reason LIKE 'vendor:%') " +
          "AND EXISTS ( SELECT 1 FROM capabilities WHERE slug = $3 AND is_active = false AND visible = false AND x402_enabled = false)",
      );
      expect(q.params).toEqual([t.solutionReason, t.slug, t.slug]);
    });
    expect(result.rows_affected).toBe(1);
    expect(result.outcome).toContain("1 solution(s) withheld");
  });

  it("cannot undo a relisting: it never sets a capability flag, and every step needs all three flags false", async () => {
    const { tx, queries } = recordingTx([]);
    await runMigration0189_pauseCryptoDataTools(tx);
    for (let i = 0; i < queries.length; i += 2) {
      const capSql = flat(queries[i].sql).toLowerCase();
      expect(capSql.slice(capSql.indexOf(" set "), capSql.indexOf(" where "))).not.toMatch(/is_active|visible|x402_enabled/);
      const solSql = flat(queries[i + 1].sql).toLowerCase();
      expect(solSql.slice(solSql.indexOf("exists"))).toContain("is_active = false and visible = false and x402_enabled = false");
    }
  });

  it("is a no-op on a second run and binds only strings (no Date or Buffer)", async () => {
    const { tx, queries } = recordingTx([]);
    const result = await runMigration0189_pauseCryptoDataTools(tx);
    for (const q of queries) for (const p of q.params) expect(typeof p).toBe("string");
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/no change/);
  });
});
