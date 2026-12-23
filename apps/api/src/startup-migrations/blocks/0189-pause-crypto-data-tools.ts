import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0189 — pause the three crypto-data tools whose source's terms do not
 * cover our use, and withhold every solution built on them (2026-12-23).
 *
 * `protocol-tvl-lookup`, `protocol-fees-lookup` and `stablecoin-flow-check`
 * (EUR 0.02 each) read DefiLlama's public API. Its terms
 * (https://defillama.com/terms, effective 24 June 2025, read 2026-12-23)
 * license the service, public API included, "for personal, non-commercial
 * purposes" (clause 7) and ask users not to "resell the data or resell access
 * to the data through your plan without permission" (clause 8).
 * Selling each lookup per call is a use not covered by the source's terms, a
 * DEC-20261023-A never item.
 *
 * Deactivating revenue earners is founder-gated (DEC-20260812-A): Petter
 * approved the three in session on 2026-12-23 ("Pause the three crypto-data
 * tools? - yes, see if we can find replacements"). Record:
 * docs/strategy/2026-12-23-founder-approvals.md.
 *
 * Same shape and guards as block 0181, per slug:
 *
 * 1. The capability. Each slug is in the DEACTIVATED map (auto-register.ts),
 *    whose boot sync runs before startup migrations (index.ts) and clears
 *    is_active, visible and x402_enabled without touching the reason. So this
 *    writes only the reason, only once all three flags are already false, and
 *    only over no reason or a vendor-control-tower `vendor:` marker: any other
 *    reason is a deliberate decision by someone else, left alone.
 *
 * 2. The solutions. The boot sync does not cascade to bundles. Every solution
 *    with one of these steps that is still on some rail is switched off on both
 *    with a reason that wasDeactivatedDeliberately()
 *    (lib/solution-activation.ts) treats as deliberate. On 2026-12-23 that is
 *    one bundle on sale, web3-protocol-health: it matches on its
 *    protocol-tvl-lookup step, and the two later passes find it already off.
 *    web3-pre-trade also has a protocol-tvl-lookup step in the database, but
 *    block 0171 withheld it on 2026-12-21; its reason is left alone.
 *
 * Guards: the solution UPDATE matches only while the capability is off on
 * every surface, and only bundles still on some rail or carrying a vendor
 * marker. A relisting matches nothing.
 *
 * Relisting: remove the slug from DEACTIVATED and, in a later block, set the
 * three flags and clear the reason written here (block 0178 is the pattern).
 * On that boot this block runs first and matches nothing, because the reason
 * it wrote is already there; afterwards it matches nothing because the flags
 * are on.
 *
 * Every boot, not once: if the boot sync fails on the boot that ships this
 * (it logs and does not retry), both steps match nothing and return normally;
 * "once" would record the block as done and leave the bundle on sale.
 *
 * Three capability rows and the solutions with one of their steps; no bulk
 * operation (DEC-20260504-B). Only strings are bound and timestamps are now()
 * in SQL (DEC-20260504-A).
 */
const CAUSE =
  "the terms of its source, DefiLlama (https://defillama.com/terms, read 2026-12-23), do not cover this use: they license the service, public API included, for personal, non-commercial purposes";

export const CRYPTO_DATA_TOOLS_0189: readonly {
  slug: string;
  capabilityReason: string;
  solutionReason: string;
}[] = ["protocol-tvl-lookup", "protocol-fees-lookup", "stablecoin-flow-check"].map((slug) => ({
  slug,
  capabilityReason: `paused 2026-12-23 (block 0189, Petter): ${CAUSE} (never lane, DEC-20261023-A). Relist only on a source whose terms permit commercial use`,
  solutionReason: `withheld 2026-12-23 (block 0189, Petter): a step, ${slug}, is paused because ${CAUSE} (DEC-20261023-A). Relist after rebuilding the bundle on tools that are switched on, or once every paused step is relisted on another source`,
}));

export async function runMigration0189_pauseCryptoDataTools(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();
  let capAffected = 0;
  let solAffected = 0;

  for (const tool of CRYPTO_DATA_TOOLS_0189) {
    const capRes = await tx.execute(sql`
      UPDATE capabilities
         SET deactivation_reason = ${tool.capabilityReason},
             updated_at = now()
       WHERE slug = ${tool.slug}
         AND is_active = false AND visible = false AND x402_enabled = false
         AND (deactivation_reason IS NULL OR deactivation_reason LIKE 'vendor:%')
    `);
    capAffected += (capRes as { count?: number }).count ?? 0;

    const solRes = await tx.execute(sql`
      UPDATE solutions
         SET is_active = false,
             x402_enabled = false,
             deactivation_reason = ${tool.solutionReason},
             updated_at = now()
       WHERE id IN (SELECT solution_id FROM solution_steps WHERE capability_slug = ${tool.slug})
         AND (is_active = true OR x402_enabled = true OR deactivation_reason LIKE 'vendor:%')
         AND EXISTS (
           SELECT 1 FROM capabilities
            WHERE slug = ${tool.slug}
              AND is_active = false AND visible = false AND x402_enabled = false)
    `);
    solAffected += (solRes as { count?: number }).count ?? 0;
  }

  const affected = capAffected + solAffected;
  return {
    block: "0189_pauseCryptoDataTools",
    outcome:
      affected === 0
        ? "no change (the three tools already carry a reason and no listed solution has one as a step, or they are listed)"
        : `crypto-data tools paused — reason recorded on ${capAffected} capability row(s), ${solAffected} solution(s) withheld`,
    rows_affected: affected,
    duration_ms: Date.now() - startedAt,
  };
}
