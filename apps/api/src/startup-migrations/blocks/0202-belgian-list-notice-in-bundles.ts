import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0202 — bundles that can name a Belgian bank say the list is free (2026-12-24).
 *
 * bank-bic-lookup and iban-to-bank name Belgian banks from the National Bank of
 * Belgium's list. Its terms ask whoever provides the list for a fee to say
 * beforehand that it is also free on the bank's website (vendor-terms.data.json).
 * Both tools say so in their descriptions. The bundles that run them, the
 * invoice-verify family, did not.
 *
 * `solutions.description` is what every surface shows before payment: GET
 * /v1/solutions, the x402 catalogue, the 402 answer and the website page. The
 * 402 answer cuts it at 256 characters, so the sentence goes in second place
 * and not at the end. Nothing syncs a bundle's text from the code to its live
 * row, so this block is what writes it.
 *
 * Which rows: every bundle with one of the two tools as a step, sold or not,
 * read from solution_steps so that a bundle the code no longer builds is
 * covered too. The sentence is added to the text that is there; a row that
 * already has it is left alone, and so is updated_at (a copy change). A text
 * that someone else changes while the block runs is never overwritten: the row
 * is read again, once, and the sentence goes into the new text.
 *
 * Once only (startup_migration_ledger key and run policy "once"): a later edit
 * is not undone, even on a forced run. About twenty rows, so not a bulk
 * operation (DEC-20260504-B). Only strings and integers are bound
 * (DEC-20260504-A).
 */

export const BELGIAN_LIST_NOTICE_0202 =
  "Belgian bank names come from the National Bank of Belgium's list, which is also free of charge at www.nbb.be.";

/** Block label and startup_migration_ledger key. */
const BLOCK = "0202_belgianListNoticeInBundles";
export const BELGIAN_LIST_NOTICE_0202_LEDGER_KEY = BLOCK;

/** The notice after the first sentence, or at the end of a text that has only one. */
export function withBelgianListNotice0202(description: string): string {
  if (description.includes(BELGIAN_LIST_NOTICE_0202)) return description;
  const text = description.trimEnd();
  const end = text.indexOf(". ");
  if (end >= 0) return `${text.slice(0, end + 1)} ${BELGIAN_LIST_NOTICE_0202} ${text.slice(end + 2)}`;
  return `${text}${/[.!?]$/.test(text) ? "" : "."} ${BELGIAN_LIST_NOTICE_0202}`;
}

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0202_belgianListNoticeInBundles(tx: MigrationExecutor): Promise<BlockResult> {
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
      outcome: "no change (already applied once; a later edit is not undone)",
      rows_affected: 0,
      duration_ms: Date.now() - startedAt,
    };
  }

  const bundles = rowsOf(
    await tx.execute(sql`
      SELECT slug, description
        FROM solutions AS s
       WHERE EXISTS (
         SELECT 1 FROM solution_steps AS st
          WHERE st.solution_id = s.id
            AND st.capability_slug IN ('bank-bic-lookup', 'iban-to-bank'))
       ORDER BY slug
    `),
  );
  let written = 0;
  const missed: string[] = [];
  /** False when the row no longer has the text that was read. */
  const write = async (slug: string, from: string): Promise<boolean> => {
    const to = withBelgianListNotice0202(from);
    if (to === from) return true;
    const updated = rowsOf(
      await tx.execute(sql`
        UPDATE solutions
           SET description = ${to}
         WHERE slug = ${slug}
           AND description = ${from}
        RETURNING slug
      `),
    ).length;
    written += updated;
    return updated > 0;
  };
  for (const row of bundles) {
    const slug = String(row.slug);
    if (await write(slug, String(row.description))) continue;
    const [now] = rowsOf(await tx.execute(sql`SELECT description FROM solutions WHERE slug = ${slug}`));
    if (now && !(await write(slug, String(now.description)))) missed.push(slug);
  }

  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, ${written}::int)
    ON CONFLICT (block) DO NOTHING
  `);

  return {
    block: BLOCK,
    outcome: `${written} of ${bundles.length} bundle(s) that can name a Belgian bank now say the list is free${missed.length > 0 ? `; NOT written, the text kept changing: ${missed.join(", ")}` : ""}`,
    rows_affected: written,
    duration_ms: Date.now() - startedAt,
  };
}
