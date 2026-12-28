import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0207 — officer-pep-screen back from 60 to 25 cents (2026-12-28).
 *
 * The way back from block 0194. Reverting 0194 in code does not move the live
 * price: a manifest's price_cents is only read when a row is first inserted
 * (capability-field-authority.ts).
 *
 * What it writes:
 *   - capabilities.price_cents = 25 for officer-pep-screen, only while it is
 *     exactly 60, the value 0194 leaves;
 *   - solutions.component_sum_cents for the seven kyb-complete bundles that run
 *     the step, only when the price moved in this run and only from the exact
 *     sum 0194 leaves. Each goes to the sum of its steps' prices with this one
 *     at 25, so 35 lower, and not to the frozen 195 from before 0194.
 * No bundle's own price changes. An x402 price needs no write: the gateway
 * converts price_cents on every quote (x402-gateway-v2.ts).
 *
 * updated_at is not moved, for the reason block 0194 gives.
 *
 * Once only (startup_migration_ledger key and run policy "once"): a later price
 * change, to 60 included, is not undone, even on a forced run.
 *
 * Eight rows at most, so not a bulk operation (DEC-20260504-B). Only strings
 * and integers are bound (DEC-20260504-A).
 *
 * Authority: the founder's standing yes for prices within EUR 0.02-1.00
 * (AGENTS.md rule 2, docs/company/CHARTER.md, DEC-20260815-A).
 */

export const OFFICER_PEP_PRICE_0207 = { slug: "officer-pep-screen", from: 60, to: 25 } as const;

export const COMPONENT_SUMS_0207 = [
  { slug: "kyb-complete-no", from: 166, to: 131 },
  { slug: "kyb-complete-uk", from: 163, to: 128 },
  { slug: "kyb-complete-de", from: 176, to: 141 },
  { slug: "kyb-complete-fr", from: 166, to: 131 },
  { slug: "kyb-complete-at", from: 161, to: 126 },
  { slug: "kyb-complete-es", from: 161, to: 126 },
  { slug: "kyb-complete-gr", from: 161, to: 126 },
] as const;

/** Block label and startup_migration_ledger key. */
const BLOCK = "0207_officerPepScreenPriceBack";
export const OFFICER_PEP_PRICE_0207_LEDGER_KEY = BLOCK;

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0207_officerPepScreenPriceBack(tx: MigrationExecutor): Promise<BlockResult> {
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

  const { slug, from, to } = OFFICER_PEP_PRICE_0207;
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
    for (const bundle of COMPONENT_SUMS_0207) {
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
