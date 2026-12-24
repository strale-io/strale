import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0201 — pause `shipping-cost-estimate` (EUR 0.15) until its prices have
 * a source, and withhold any solution built on it (2026-12-24).
 *
 * Its 36 base prices and its weight steps name no carrier price list, and none
 * was found for them. Switching off a tool that earns money is Petter's
 * decision; the pull request that ships this block waits for it.
 *
 * Same shape and guards as blocks 0181 and 0189:
 *
 * 1. The capability. The slug is in the DEACTIVATED map (auto-register.ts),
 *    whose boot sync runs before startup migrations (index.ts) and clears
 *    is_active, visible and x402_enabled without touching the reason. So this
 *    writes only the reason, only once all three flags are already false, and
 *    only over no reason or a vendor-control-tower `vendor:` marker.
 *
 * 2. The solutions. The boot sync does not cascade to bundles, so a solution
 *    with this step that is still on some rail is switched off on both. On
 *    2026-12-24 no solution in the catalogue or on sale has this step.
 *
 * Relisting: remove the slug from DEACTIVATED and, in a later block, set the
 * three flags and clear the reason written here (block 0178 is the pattern).
 * On that boot this block runs first and matches nothing, because the reason
 * it wrote is already there; afterwards it matches nothing because the flags
 * are on.
 *
 * Every boot, not once: if the boot sync fails on the boot that ships this
 * (it logs and does not retry), both steps match nothing and return normally;
 * "once" would record the block as done without the reason.
 *
 * One capability row and the solutions with it as a step; no bulk operation
 * (DEC-20260504-B). Only strings are bound and timestamps are now() in SQL
 * (DEC-20260504-A).
 */
export const PAUSED_SLUG_0201 = "shipping-cost-estimate";
export const CAPABILITY_REASON_0201 =
  "paused 2026-12-24 (block 0201) until its prices have a source. Relist only once every price comes from a named carrier price list whose terms permit this use";
export const SOLUTION_REASON_0201 =
  `withheld 2026-12-24 (block 0201): a step, ${PAUSED_SLUG_0201}, is paused until its prices have a source. Relist after rebuilding the bundle on tools that are switched on, or once the step is relisted`;

export async function runMigration0201_pauseShippingCostEstimate(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();

  const capRes = await tx.execute(sql`
    UPDATE capabilities
       SET deactivation_reason = ${CAPABILITY_REASON_0201},
           updated_at = now()
     WHERE slug = ${PAUSED_SLUG_0201}
       AND is_active = false AND visible = false AND x402_enabled = false
       AND (deactivation_reason IS NULL OR deactivation_reason LIKE 'vendor:%')
  `);
  const capAffected = (capRes as { count?: number }).count ?? 0;

  const solRes = await tx.execute(sql`
    UPDATE solutions
       SET is_active = false,
           x402_enabled = false,
           deactivation_reason = ${SOLUTION_REASON_0201},
           updated_at = now()
     WHERE id IN (SELECT solution_id FROM solution_steps WHERE capability_slug = ${PAUSED_SLUG_0201})
       AND (is_active = true OR x402_enabled = true OR deactivation_reason LIKE 'vendor:%')
       AND EXISTS (
         SELECT 1 FROM capabilities
          WHERE slug = ${PAUSED_SLUG_0201}
            AND is_active = false AND visible = false AND x402_enabled = false)
  `);
  const solAffected = (solRes as { count?: number }).count ?? 0;

  const affected = capAffected + solAffected;
  return {
    block: "0201_pauseShippingCostEstimate",
    outcome:
      affected === 0
        ? "no change (the tool already carries a reason and no listed solution has it as a step, or it is listed)"
        : `shipping-cost-estimate paused — reason recorded on ${capAffected} capability row(s), ${solAffected} solution(s) withheld`,
    rows_affected: affected,
    duration_ms: Date.now() - startedAt,
  };
}
