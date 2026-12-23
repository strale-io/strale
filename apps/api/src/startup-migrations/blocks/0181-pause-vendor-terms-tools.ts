import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0181 — pause four tools whose upstream terms do not permit our use,
 * and withhold any solution built on them (2026-12-23).
 *
 * - `brazilian-company-data` (EUR 0.05) calls ReceitaWS (receitaws.com.br).
 *   Its terms (https://receitaws.com.br/terms.pdf, clause 8, read 2026-12-23)
 *   allow use of the returned data only for the user's own benefit: "não sendo
 *   permitida qualquer comercialização através de outros sites ou qualquer
 *   outro meio".
 * - `public-holiday-lookup` (EUR 0.03), `holiday-calendar` and
 *   `business-day-check` (EUR 0.02 each) use Nager.Date. Its terms
 *   (https://nagerholidays.com/legal/termsofservice, read 2026-12-23): "The
 *   Web API can be used for private or non-profit projects. For commercial
 *   purposes we require active sponsorship." No sponsorship is on record.
 *
 * All four are DEC-20261023-A never items (reselling against vendor terms).
 * Deactivating revenue earners is founder-gated (DEC-20260812-A): Petter
 * approved all four in session on 2026-12-23 ("Pause all four tools"), until
 * their sources are replaced. Record:
 * docs/strategy/2026-12-23-founder-approvals.md.
 *
 * Same shape and guards as block 0168, per slug:
 *
 * 1. The capability. Each slug is in the DEACTIVATED map (auto-register.ts),
 *    whose boot sync runs before startup migrations (index.ts) and clears
 *    is_active, visible and x402_enabled without touching the reason. So this
 *    writes only the reason, only once all three flags are already false, and
 *    only over no reason or a vendor-control-tower `vendor:` marker: any other
 *    reason is a deliberate decision by someone else, left alone.
 *
 * 2. The solutions. The boot sync does not cascade to bundles. Every solution
 *    with one of these steps is switched off on both rails with a reason that
 *    wasDeactivatedDeliberately() (lib/solution-activation.ts) treats as
 *    deliberate. No solution in the repository's catalogue
 *    (db/solution-catalogue.ts) has any of the four as a step on 2026-12-23;
 *    this covers a bundle that exists only in the production database.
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
 * "once" would record the block as done and leave any bundle on sale.
 *
 * Four capability rows and the solutions with one of their steps; no bulk
 * operation (DEC-20260504-B). Only strings are bound and timestamps are now()
 * in SQL (DEC-20260504-A).
 */
const NAGER_CAUSE =
  "the terms of its holiday source, Nager.Date, allow the Web API for private or non-profit projects and require active sponsorship for commercial purposes, and no sponsorship is on record";

const nagerTool = (slug: string) => ({
  slug,
  capabilityReason: `paused 2026-12-23 (block 0181, Petter): ${NAGER_CAUSE}; reselling against vendor terms is a never item under DEC-20261023-A. Relist only on a holiday source whose terms permit commercial use`,
  solutionReason: `withheld 2026-12-23 (block 0181, Petter): a step, ${slug}, is paused because ${NAGER_CAUSE} (DEC-20261023-A). Relist after rebuilding the bundle without that step, or once ${slug} is relisted on another source`,
});

export const VENDOR_TERMS_TOOLS_0181: readonly {
  slug: string;
  capabilityReason: string;
  solutionReason: string;
}[] = [
  {
    slug: "brazilian-company-data",
    capabilityReason:
      "paused 2026-12-23 (block 0181, Petter): it calls ReceitaWS, whose terms (receitaws.com.br/terms.pdf, clause 8) allow the returned data only for the user's own benefit and permit no commercialisation by any means; reselling against vendor terms is a never item under DEC-20261023-A. Relist only on a source of Brazilian CNPJ register data whose terms permit commercial use",
    solutionReason:
      "withheld 2026-12-23 (block 0181, Petter): a step, brazilian-company-data, is paused because the terms of its source, ReceitaWS, permit no commercialisation of the returned data (DEC-20261023-A). Relist after rebuilding the bundle without that step, or once brazilian-company-data is relisted on another source",
  },
  nagerTool("public-holiday-lookup"),
  nagerTool("holiday-calendar"),
  nagerTool("business-day-check"),
];

export async function runMigration0181_pauseVendorTermsTools(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();
  let capAffected = 0;
  let solAffected = 0;

  for (const tool of VENDOR_TERMS_TOOLS_0181) {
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
    block: "0181_pauseVendorTermsTools",
    outcome:
      affected === 0
        ? "no change (the four tools already carry a reason and no listed solution has one as a step, or they are listed)"
        : `vendor-terms tools paused — reason recorded on ${capAffected} capability row(s), ${solAffected} solution(s) withheld`,
    rows_affected: affected,
    duration_ms: Date.now() - startedAt,
  };
}
