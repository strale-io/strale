import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0168 — switch off three tools whose upstream terms do not permit our
 * use, and withhold any solution built on them (2026-12-21).
 *
 * - `us-sec-filings-extended` (EUR 0.25) resells sec-api.io. Its pricing page
 *   (https://sec-api.io/pricing, read 2026-12-21) permits "redistribution and
 *   reselling" only on the Enterprise & Institutions plan, and Strale holds
 *   no sec-api.io plan at all. It is to be rebuilt on the SEC's own free
 *   EDGAR APIs and relisted then.
 * - `stock-quote` and `ticker-lookup` (EUR 0.05 each) call Yahoo Finance's
 *   undocumented query1.finance.yahoo.com endpoints. Yahoo's terms
 *   (https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html, read
 *   2026-12-21) bar automated collection, access other than through the
 *   interface Yahoo provides, and reuse for any commercial purpose. Relist
 *   only on a licensed market-data source.
 *
 * Both are DEC-20261023-A never items (reselling against vendor terms).
 * Deactivating revenue earners is founder-gated (DEC-20260812-A): Petter
 * approved all three in session on 2026-12-21 ("2-4 are ok"). Record:
 * docs/strategy/2026-12-21-founder-approvals.md.
 *
 * Same shape as block 0153 (gdpr-fine-lookup), per slug:
 *
 * 1. The capability. Each slug is in the DEACTIVATED map (auto-register.ts),
 *    whose boot sync runs before startup migrations (index.ts) and clears
 *    is_active, visible and x402_enabled without touching the reason. So this
 *    writes only the reason, and only once all three flags are already false
 *    (review finding H1 on #844), and only over no reason or a
 *    vendor-control-tower `vendor:` marker: any other reason is a deliberate
 *    decision by someone else, which a block running every boot must leave
 *    alone rather than rewrite on each boot.
 *
 * 2. The solutions. The boot sync does not cascade to bundles. Every solution
 *    with one of these steps is switched off on both rails with a reason that
 *    wasDeactivatedDeliberately() (lib/solution-activation.ts) treats as
 *    deliberate, so no automated sweep switches it back on. No solution in the
 *    repository's catalogue (db/solution-catalogue.ts) has any of the three as
 *    a step on 2026-12-21; this step covers a bundle that exists only in the
 *    production database, and any added later before the tools are relisted.
 *
 * Guards: the solution UPDATE matches only while the capability is off on
 * every surface, whatever its reason, and only bundles still on some rail or
 * carrying a vendor marker. A relisting (the capability back on, or a bundle
 * rebuilt without the step) matches nothing, and a bundle withheld here is
 * off both rails with a non-vendor reason, so it matches nothing again either.
 *
 * Every boot, not once: if the boot sync fails on the boot that ships this
 * (it logs and does not retry), both steps match nothing and return normally;
 * "once" would record the block as done and leave any bundle on sale.
 *
 * Three capability rows and the solutions with one of their steps; no bulk
 * operation (DEC-20260504-B). Only strings are bound and timestamps are now()
 * in SQL (DEC-20260504-A).
 */
const SEC_API_SOLUTION_CAUSE =
  "sec-api.io permits redistribution and reselling only on its Enterprise plan, which Strale does not hold";
const YAHOO_SOLUTION_CAUSE =
  "it calls undocumented Yahoo Finance endpoints, and Yahoo's terms bar automated collection and commercial reuse";

export const VENDOR_TERMS_TOOLS_0168: readonly {
  slug: string;
  capabilityReason: string;
  solutionReason: string;
}[] = [
  {
    slug: "us-sec-filings-extended",
    capabilityReason:
      "switched off 2026-12-21 (block 0168, Petter): it resells sec-api.io, whose pricing page permits redistribution and reselling only on the Enterprise & Institutions plan, and Strale holds no sec-api.io plan; reselling against vendor terms is a never item under DEC-20261023-A. Relist only after a rebuild on the SEC's own free EDGAR APIs (data.sec.gov, efts.sec.gov)",
    solutionReason: `withheld 2026-12-21 (block 0168, Petter): a step, us-sec-filings-extended, is switched off because ${SEC_API_SOLUTION_CAUSE} (DEC-20261023-A). Relist after rebuilding the bundle without that step, or once us-sec-filings-extended is relisted on the SEC's own EDGAR APIs`,
  },
  {
    slug: "stock-quote",
    capabilityReason:
      "switched off 2026-12-21 (block 0168, Petter): it calls Yahoo Finance's undocumented chart endpoint, and Yahoo's terms bar collecting data by automated means, access other than through the interface Yahoo provides, and reuse for any commercial purpose; reselling against vendor terms is a never item under DEC-20261023-A. Relist only on a licensed market-data source whose plan permits external redistribution",
    solutionReason: `withheld 2026-12-21 (block 0168, Petter): a step, stock-quote, is switched off because ${YAHOO_SOLUTION_CAUSE} (DEC-20261023-A). Relist after rebuilding the bundle without that step, or once stock-quote is relisted on a licensed market-data source`,
  },
  {
    slug: "ticker-lookup",
    capabilityReason:
      "switched off 2026-12-21 (block 0168, Petter): it calls Yahoo Finance's undocumented search endpoint, and Yahoo's terms bar collecting data by automated means, access other than through the interface Yahoo provides, and reuse for any commercial purpose; reselling against vendor terms is a never item under DEC-20261023-A. Relist only on a licensed source",
    solutionReason: `withheld 2026-12-21 (block 0168, Petter): a step, ticker-lookup, is switched off because ${YAHOO_SOLUTION_CAUSE} (DEC-20261023-A). Relist after rebuilding the bundle without that step, or once ticker-lookup is relisted on a licensed source`,
  },
];

export async function runMigration0168_deactivateVendorTermsTools(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();
  let capAffected = 0;
  let solAffected = 0;

  for (const tool of VENDOR_TERMS_TOOLS_0168) {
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
    block: "0168_deactivateVendorTermsTools",
    outcome:
      affected === 0
        ? "no change (us-sec-filings-extended, stock-quote and ticker-lookup already carry a reason and no listed solution has one as a step, or they are listed)"
        : `vendor-terms tools switched off — reason recorded on ${capAffected} capability row(s), ${solAffected} solution(s) withheld`,
    rows_affected: affected,
    duration_ms: Date.now() - startedAt,
  };
}
