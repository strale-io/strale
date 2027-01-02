import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0230 — pause `hacker-news-search` (EUR 0.02), and withhold any solution
 * built on it (2027-01-02, DEC-20270102-G).
 *
 * Y Combinator's Terms of Use bar commercial use of Hacker News unless it is
 * expressly authorized. Petter, 2027-01-02: "Stop it and ask". The tool returns
 * if Y Combinator says yes in writing.
 *
 * Same shape and guards as blocks 0181, 0189 and 0201:
 *
 * 1. The capability. The slug is in the DEACTIVATED map (auto-register.ts),
 *    whose boot sync runs before startup migrations (index.ts) and clears
 *    is_active, visible and x402_enabled without touching the reason. So this
 *    writes only the reason, only once all three flags are already false, and
 *    only over no reason or a vendor-control-tower `vendor:` marker.
 *
 * 2. The solutions. The boot sync does not cascade to bundles, so a solution
 *    with this step that is still on some rail is switched off on both. On
 *    2027-01-02 no solution in the catalogue has this step.
 *
 * Relisting: remove the slug from DEACTIVATED and, in a later block, set the
 * three flags and clear the reason written here (blocks 0178 and 0182 are the
 * pattern). On that boot this block runs first and matches nothing, because the
 * reason it wrote is already there; afterwards it matches nothing because the
 * flags are on.
 *
 * Every boot, not once: if the boot sync fails on the boot that ships this
 * (it logs and does not retry), both steps match nothing and return normally;
 * "once" would record the block as done without the reason.
 *
 * One capability row and the solutions with it as a step; no bulk operation
 * (DEC-20260504-B). Only strings are bound and timestamps are now() in SQL
 * (DEC-20260504-A).
 */
export const PAUSED_SLUG_0230 = "hacker-news-search";
export const CAPABILITY_REASON_0230 =
  "paused 2027-01-02 (block 0230, DEC-20270102-G): Y Combinator's terms bar commercial use of Hacker News without its permission. Relist only once it has given that permission in writing";
export const SOLUTION_REASON_0230 =
  `withheld 2027-01-02 (block 0230, DEC-20270102-G): a step, ${PAUSED_SLUG_0230}, is paused until its source gives written permission. Relist after rebuilding the bundle on tools that are switched on, or once the step is relisted`;

export async function runMigration0230_pauseHackerNewsSearch(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();

  const capRes = await tx.execute(sql`
    UPDATE capabilities
       SET deactivation_reason = ${CAPABILITY_REASON_0230},
           updated_at = now()
     WHERE slug = ${PAUSED_SLUG_0230}
       AND is_active = false AND visible = false AND x402_enabled = false
       AND (deactivation_reason IS NULL OR deactivation_reason LIKE 'vendor:%')
  `);
  const capAffected = (capRes as { count?: number }).count ?? 0;

  const solRes = await tx.execute(sql`
    UPDATE solutions
       SET is_active = false,
           x402_enabled = false,
           deactivation_reason = ${SOLUTION_REASON_0230},
           updated_at = now()
     WHERE id IN (SELECT solution_id FROM solution_steps WHERE capability_slug = ${PAUSED_SLUG_0230})
       AND (is_active = true OR x402_enabled = true OR deactivation_reason LIKE 'vendor:%')
       AND EXISTS (
         SELECT 1 FROM capabilities
          WHERE slug = ${PAUSED_SLUG_0230}
            AND is_active = false AND visible = false AND x402_enabled = false)
  `);
  const solAffected = (solRes as { count?: number }).count ?? 0;

  const affected = capAffected + solAffected;
  return {
    block: "0230_pauseHackerNewsSearch",
    outcome:
      affected === 0
        ? "no change (the tool already carries a reason and no listed solution has it as a step, or it is listed)"
        : `hacker-news-search paused — reason recorded on ${capAffected} capability row(s), ${solAffected} solution(s) withheld`,
    rows_affected: affected,
    duration_ms: Date.now() - startedAt,
  };
}
