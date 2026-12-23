import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0194 — officer-pep-screen from 25 to 60 cents (2026-12-23).
 *
 * One call makes a charged lookup at the screening vendor for each officer, up
 * to five. Once the free monthly allowance is used, five lookups cost more than
 * the 25 cents it sold for. 60 cents is just above that worst case.
 *
 * A manifest's price_cents is only read when a row is first inserted
 * (capability-field-authority.ts), so the manifest change alone leaves the live
 * price at 25. This block is what moves it.
 *
 * What it writes:
 *   - capabilities.price_cents = 60 for officer-pep-screen, only while it is
 *     still 25;
 *   - solutions.component_sum_cents, the published sum of a bundle's step
 *     prices, for the seven kyb-complete bundles that run this step (block
 *     0162), only when the price moved in this run and only from the exact old
 *     sum. The old 195 was a frozen figure that never matched the steps;
 *     solution-catalogue.integrity.test.ts requires the true sum once one is
 *     touched, so each goes to the sum of its steps' prices, pep-check at its
 *     price after block 0193.
 * No bundle's own price changes. An x402 price needs no write: the gateway
 * converts price_cents on every quote (x402-gateway-v2.ts).
 *
 * updated_at is not moved, as POST /v1/admin/reprice does not move it either:
 * invariant-checker.ts reads it as "the tool's behaviour changed".
 *
 * Once only (startup_migration_ledger key and run policy "once"): a later price
 * change, back to 25 included, is not undone, even on a forced run.
 *
 * Eight rows at most, so not a bulk operation (DEC-20260504-B). Only strings
 * and integers are bound (DEC-20260504-A).
 *
 * Authority: the founder's standing yes for prices within EUR 0.02-1.00
 * (AGENTS.md rule 2, docs/company/CHARTER.md, DEC-20260815-A).
 */

export const OFFICER_PEP_PRICE_0194 = { slug: "officer-pep-screen", from: 25, to: 60 } as const;

export const COMPONENT_SUMS_0194 = [
  { slug: "kyb-complete-no", from: 195, to: 166 },
  { slug: "kyb-complete-uk", from: 195, to: 163 },
  { slug: "kyb-complete-de", from: 195, to: 176 },
  { slug: "kyb-complete-fr", from: 195, to: 166 },
  { slug: "kyb-complete-at", from: 195, to: 161 },
  { slug: "kyb-complete-es", from: 195, to: 161 },
  { slug: "kyb-complete-gr", from: 195, to: 161 },
] as const;

/** Block label and startup_migration_ledger key. */
const BLOCK = "0194_repriceOfficerPepScreen";
export const OFFICER_PEP_PRICE_0194_LEDGER_KEY = BLOCK;

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0194_repriceOfficerPepScreen(tx: MigrationExecutor): Promise<BlockResult> {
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

  const { slug, from, to } = OFFICER_PEP_PRICE_0194;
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
    for (const bundle of COMPONENT_SUMS_0194) {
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
