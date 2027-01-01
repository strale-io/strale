import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0225 — take the posts out of the test records of hacker-news-search
 * (2027-01-01, DEC-20270101-D).
 *
 * Its answers hold posts written by people and are no longer written down
 * (lib/not-kept-outputs.ts). Two places still hold answers from before:
 * - test_suites.baseline_output, which is never deleted;
 * - test_results.actual_output, which is deleted after 30 days
 *   (jobs/db-retention.ts) and includes copies of served calls.
 *
 * Customers' own transactions are left alone. They are the customer's record,
 * their integrity hash covers the answer, and they are redacted after 90 days.
 *
 * It runs on every boot, and that is meant: during a deploy the old build can
 * write one more answer after this has run. Rows already in the new form are
 * not touched, so a second run writes nothing. One slug, found by index, and at
 * most 30 days of results, so not a bulk operation (DEC-20260504-B). Only
 * strings are bound (DEC-20260504-A). updated_at is not moved: a later
 * updated_at would mark the suite as edited.
 */
const SLUG = "hacker-news-search";

const countOf = (res: unknown): number => (Array.isArray(res) ? res.length : 0);

export async function runMigration0225_clearNotKeptAnswers(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  const suites = countOf(await tx.execute(sql`
    UPDATE test_suites
       SET baseline_output = NULL,
           baseline_captured_at = NULL
     WHERE capability_slug = ${SLUG}
       AND baseline_output IS NOT NULL
    RETURNING id
  `));
  const results = countOf(await tx.execute(sql`
    UPDATE test_results
       SET actual_output = NULL
     WHERE capability_slug = ${SLUG}
       AND actual_output IS NOT NULL
       AND NOT (actual_output ? 'answer_not_kept')
    RETURNING id
  `));
  return {
    block: "0225_clearNotKeptAnswers",
    outcome: `cleared ${suites} baseline(s) and ${results} stored test answer(s)`,
    rows_affected: suites + results,
    duration_ms: Date.now() - startedAt,
  };
}
