import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0193 — pep-check from 5 to 20 cents (2026-12-23).
 *
 * Once the free monthly allowance is used, a pep-check call costs more at the
 * screening vendor than the 5 cents it sold for. 20 cents is what
 * sanctions-check, the same vendor's other list search, already sells for.
 *
 * A manifest's price_cents is only read when a row is first inserted
 * (capability-field-authority.ts), so the manifest change alone leaves the live
 * price at 5. This block is what moves it.
 *
 * What it writes:
 *   - capabilities.price_cents = 20 for pep-check, only while it is still 5;
 *   - solutions.component_sum_cents, the published sum of a bundle's step
 *     prices, for the two bundles whose sum is kept equal to their steps
 *     (solution-catalogue.integrity.test.ts), only when the price moved in this
 *     run and only from the exact old sum. The other bundles with a pep-check
 *     step carry older, frozen sums and are left alone.
 * No bundle's own price changes. The x402 price needs no write: the gateway
 * converts price_cents on every quote (x402-gateway-v2.ts).
 *
 * updated_at is not moved, as POST /v1/admin/reprice does not move it either:
 * invariant-checker.ts reads it as "the tool's behaviour changed".
 *
 * Once only (startup_migration_ledger key and run policy "once"): a later price
 * change, back to 5 included, is not undone, even on a forced run.
 *
 * Three rows at most, so not a bulk operation (DEC-20260504-B). Only strings
 * and integers are bound (DEC-20260504-A).
 *
 * Authority: the founder's standing yes for prices within EUR 0.02-1.00
 * (AGENTS.md rule 2, docs/company/CHARTER.md, DEC-20260815-A).
 */

export const PEP_CHECK_PRICE_0193 = { slug: "pep-check", from: 5, to: 20 } as const;

export const COMPONENT_SUMS_0193 = [
  { slug: "customer-risk-screen", from: 45, to: 60 },
  { slug: "web3-counterparty-dd", from: 49, to: 64 },
] as const;

/** Block label and startup_migration_ledger key. */
const BLOCK = "0193_repricePepCheck";
export const PEP_CHECK_PRICE_0193_LEDGER_KEY = BLOCK;

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0193_repricePepCheck(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS startup_migration_ledger (
      block text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now(),
      rows_affected integer NOT NULL DEFAULT 0
    )`);

  const prior = rowsOf(
    await tx.execute(sql`SELECT block FROM startup_migration_ledger WHERE block = ${BLOCK}`),
  );
  if (prior.length > 0) {
    return {
      block: BLOCK,
      outcome: "no change (already applied once; a later price change is not undone)",
      rows_affected: 0,
      duration_ms: Date.now() - startedAt,
    };
  }

  const { slug, from, to } = PEP_CHECK_PRICE_0193;
  const repriced = rowsOf(
    await tx.execute(sql`
      UPDATE capabilities
         SET price_cents = ${to}::int
       WHERE slug = ${slug}
         AND price_cents = ${from}::int
      RETURNING slug
    `),
  ).length;

  let sums = 0;
  if (repriced > 0) {
    for (const bundle of COMPONENT_SUMS_0193) {
      sums += rowsOf(
        await tx.execute(sql`
          UPDATE solutions
             SET component_sum_cents = ${bundle.to}::int
           WHERE slug = ${bundle.slug}
             AND component_sum_cents = ${bundle.from}::int
          RETURNING slug
        `),
      ).length;
    }
  }

  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, ${repriced + sums}::int)
    ON CONFLICT (block) DO NOTHING
  `);

  return {
    block: BLOCK,
    outcome:
      repriced > 0
        ? `${slug} ${from} -> ${to} cents; ${sums} bundle component sum(s) moved`
        : `no change (${slug} is not at ${from} cents)`,
    rows_affected: repriced + sums,
    duration_ms: Date.now() - startedAt,
  };
}
