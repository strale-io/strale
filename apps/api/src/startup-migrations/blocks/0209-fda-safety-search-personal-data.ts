import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0209: fda-safety-search handles personal data (2026-12-31).
 *
 * The tool was onboarded, hidden, on 2026-09-06 with processes_personal_data
 * false. Its answer names the recalling firm with its city and state, and a few
 * firms are named after a person. The founder approved the launch with the
 * personal-data label on 2026-12-30, and the manifest now says so.
 *
 * The manifest alone leaves the row as it was. The boot sync writes only text
 * (TEXT_COLUMNS in lib/manifest-publication-policy.ts), and a backfill run does
 * not overwrite the label but stops on it: a manifest-owned field that differs
 * from the row is refused (applyAuthorityEnforcement in
 * lib/capability-manifest.ts). So without this block the tool could not get its
 * new known answer either.
 *
 * One row, only while it still says false, and once (run policy), so a later
 * change is not undone. Only strings are bound (DEC-20260504-A). updated_at is
 * not moved: the tool's behaviour is the same.
 */
export const PERSONAL_DATA_0209 = { slug: "fda-safety-search", categories: ["name", "address"] } as const;

export async function runMigration0209_fdaSafetySearchPersonalData(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  const { slug, categories } = PERSONAL_DATA_0209;
  const res = await tx.execute(sql`
    UPDATE capabilities
       SET processes_personal_data = true,
           personal_data_categories = string_to_array(${categories.join(",")}, ',')
     WHERE slug = ${slug}
       AND processes_personal_data = false
  `);
  const rows = (res as { count?: number }).count ?? 0;
  return {
    block: "0209_fdaSafetySearchPersonalData",
    outcome: rows > 0 ? `${slug}: labelled for personal data (${categories.join(", ")})` : `no change (${slug} is absent or already labelled)`,
    rows_affected: rows,
    duration_ms: Date.now() - startedAt,
  };
}
