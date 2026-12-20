import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0159 — correct pep-check's accuracy limitation (audit 2026-12-20).
 *
 * The published row told users to "Provide date_of_birth and an ISO country
 * code", but the country input never restricts the provider search; it is
 * only echoed in country_filter (now with country_filter_applied: false).
 * sanctions-check already says so (block 0151). This narrows the pep-check
 * text to match: no new claim. Approval: Petter in session on 2026-12-20
 * ("Yes to all", item 8; docs/strategy/2026-12-20-audit-founder-approvals.md).
 *
 * Updates only the one active pep-check accuracy row whose text is exactly the
 * text block 0150 published, so a later edit is never overwritten. Run policy
 * "once"; at most one row; only strings are bound (DEC-20260504-A). The seed
 * and manifest must match these values (startup-migration-0159.test.ts).
 */
export const PEP_ACCURACY_LIMITATION_0159 = {
  category: "accuracy",
  title: "Common names can produce false matches",
  text: "Common names may produce false-positive matches. No match confidence score is returned. Provide date_of_birth (YYYY-MM-DD) for disambiguation. The country input is echoed in country_filter but does not restrict the provider search.",
  workaround: "Provide date_of_birth when you have it, and compare names and identifying details with the primary source. Do not treat a potential match as a confirmed identity or an empty result as clearance.",
  oldText: "Common names may produce false-positive matches. Provide date_of_birth for disambiguation.",
} as const;

export async function runMigration0159_correctPepCheckAccuracyLimitation(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  const row = PEP_ACCURACY_LIMITATION_0159;
  const result = await tx.execute(sql`
    UPDATE capability_limitations
       SET title = ${row.title}, limitation_text = ${row.text}, workaround = ${row.workaround}
     WHERE capability_slug = 'pep-check'
       AND active = true
       AND category = ${row.category}
       AND limitation_text = ${row.oldText}
  `);
  const total = (result as { count?: number }).count ?? 0;
  return {
    block: "0159_correctPepCheckAccuracyLimitation",
    outcome: total ? `corrected ${total} pep-check limitation row` : "no change (old pep-check text absent)",
    rows_affected: total,
    duration_ms: Date.now() - startedAt,
  };
}
