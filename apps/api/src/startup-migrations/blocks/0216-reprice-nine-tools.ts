import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0216 — nine tools get a lower price (2027-01-01).
 *
 * A manifest's price_cents is only read when a row is first inserted
 * (capability-field-authority.ts), so the manifest change alone leaves the live
 * price where it was. This block is what moves it.
 *
 * What it writes:
 *   - capabilities.price_cents, per tool and only while it is still the old
 *     price, so a price somebody changed in the meantime stays;
 *   - solutions.component_sum_cents of every bundle that runs a tool this run
 *     moved. GET /v1/solutions/:slug publishes that figure next to the steps and
 *     their prices, so it is set to the sum of those prices, read from the same
 *     rows. Most of these bundles still carried the round figure they were
 *     seeded with, which never was the sum.
 * No bundle's own price changes. An x402 price needs no write: the gateway
 * converts price_cents on every quote (x402-gateway-v2.ts).
 *
 * updated_at is not moved, as POST /v1/admin/reprice does not move it either:
 * invariant-checker.ts reads it as "the tool's behaviour changed".
 *
 * Once only (startup_migration_ledger key and run policy "once"): a later price
 * change, back to an old price included, is not undone, even on a forced run.
 *
 * About sixty rows, one short statement each or fewer, so not a bulk operation
 * (DEC-20260504-B). Only strings and integers are bound (DEC-20260504-A).
 *
 * To go back: a copy of this block under a new number with every from and to
 * swapped. The steps are in handoff/_general/from-code/2027-01-01-price-review.md.
 *
 * Authority: the founder's standing yes for prices within EUR 0.02-1.00
 * (AGENTS.md rule 2, docs/company/CHARTER.md, DEC-20260815-A).
 */

export const REPRICES_0216 = [
  { slug: "google-search", from: 10, to: 3 },
  { slug: "backlink-check", from: 15, to: 5 },
  { slug: "keyword-rank-check", from: 15, to: 5 },
  { slug: "screenshot-url", from: 5, to: 2 },
  { slug: "whois-lookup", from: 5, to: 2 },
  { slug: "canadian-company-data", from: 80, to: 10 },
  { slug: "japanese-company-data", from: 80, to: 10 },
  { slug: "ted-procurement", from: 50, to: 10 },
  { slug: "company-enrich", from: 50, to: 15 },
] as const;

/** Block label and startup_migration_ledger key. */
const BLOCK = "0216_repriceNineTools";
export const REPRICE_0216_LEDGER_KEY = BLOCK;

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0216_repriceNineTools(tx: MigrationExecutor): Promise<BlockResult> {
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

  const moved: string[] = [];
  const skipped: string[] = [];
  for (const { slug, from, to } of REPRICES_0216) {
    const changed = rowsOf(
      await tx.execute(sql`
        UPDATE capabilities
           SET price_cents = ${to}::int
         WHERE slug = ${slug}
           AND price_cents = ${from}::int
        RETURNING slug
      `),
    ).length;
    (changed > 0 ? moved : skipped).push(slug);
  }

  const bundles = new Set<string>();
  for (const slug of moved) {
    const rows = rowsOf(
      await tx.execute(sql`
        UPDATE solutions s
           SET component_sum_cents = parts.total
          FROM (
            SELECT ss.solution_id, SUM(c.price_cents)::int AS total
              FROM solution_steps ss
              JOIN capabilities c ON c.slug = ss.capability_slug
             GROUP BY ss.solution_id
          ) parts
         WHERE parts.solution_id = s.id
           AND s.component_sum_cents IS DISTINCT FROM parts.total
           AND EXISTS (
             SELECT 1 FROM solution_steps mine
              WHERE mine.solution_id = s.id AND mine.capability_slug = ${slug}
           )
        RETURNING s.slug
      `),
    );
    for (const row of rows) bundles.add(String(row.slug));
  }

  const affected = moved.length + bundles.size;
  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, ${affected}::int)
    ON CONFLICT (block) DO NOTHING
  `);

  return {
    block: BLOCK,
    outcome:
      `${moved.length} price(s) moved, ${bundles.size} bundle step sum(s) corrected` +
      (skipped.length > 0 ? `; not at the old price, left alone: ${skipped.join(", ")}` : ""),
    rows_affected: affected,
    duration_ms: Date.now() - startedAt,
  };
}
