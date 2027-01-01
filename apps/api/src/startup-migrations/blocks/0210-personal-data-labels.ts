import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0210 — four tools are labelled as handling personal data (2026-12-31).
 *
 * Their answers can name people: news headlines, the owner's own name and
 * address on a sole trader's LEI record, and the author of a software package.
 * Petter approved it on 2026-12-31:
 * docs/strategy/2026-12-31-personal-data-labels-approval.md.
 *
 * Why a block: the manifests carry the label, but the manifest text sync at
 * boot does not write these two columns, so an existing database would keep the
 * old "no". New databases get the label from the manifests.
 *
 * What it writes: capabilities.processes_personal_data and
 * personal_data_categories on the four rows and nowhere else. Receipts read
 * the row when a call runs, so new receipts say yes; stored ones stay as they
 * are.
 *
 * Guards: only a row that still says "no". Once only (startup_migration_ledger
 * key and run policy "once"): a label that is changed later is not put back.
 * Four rows, so not a bulk operation (DEC-20260504-B). Only strings and
 * integers are bound (DEC-20260504-A).
 */
export const PERSONAL_DATA_LABELS_0210: Readonly<Record<string, readonly string[]>> = {
  "company-news": ["name"],
  "lei-lookup": ["name", "address"],
  "npm-package-info": ["name"],
  "pypi-package-info": ["name", "email"],
};

/** Block label and startup_migration_ledger key. */
const BLOCK = "0210_personalDataLabels";
export const LEDGER_KEY_0210 = BLOCK;

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0210_personalDataLabels(tx: MigrationExecutor): Promise<BlockResult> {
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
      outcome: "no change (already applied once; a label that was changed since is not put back)",
      rows_affected: 0,
      duration_ms: Date.now() - startedAt,
    };
  }

  const labelled: string[] = [];
  for (const [slug, categories] of Object.entries(PERSONAL_DATA_LABELS_0210)) {
    const rows = rowsOf(
      await tx.execute(sql`
        UPDATE capabilities
           SET processes_personal_data = true,
               personal_data_categories = string_to_array(${categories.join(",")}::text, ',')
         WHERE slug = ${slug}
           AND processes_personal_data = false
        RETURNING slug
      `),
    );
    if (rows.length > 0) labelled.push(slug);
  }

  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, ${labelled.length}::int)
    ON CONFLICT (block) DO NOTHING
  `);

  return {
    block: BLOCK,
    outcome:
      labelled.length > 0
        ? `labelled as handling personal data: ${labelled.join(", ")}`
        : "no change (the tools are absent or already labelled)",
    rows_affected: labelled.length,
    duration_ms: Date.now() - startedAt,
  };
}
