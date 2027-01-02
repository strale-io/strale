import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0233: the register step of `enhanced-due-diligence` also gets the
 * country the buyer sent (2027-01-02).
 *
 * The step asks the UK company register. Eight digits look the same in several
 * registers, and uk-company-data refuses a plain-digit number that comes with
 * another country (lib/uk-company-number.ts), but the step sent the number
 * alone, so the report on an Estonian company could hold an unrelated British
 * company's record. db/solution-catalogue.ts has the same map, but reaches
 * production only through seed-solutions.ts, a manual script.
 *
 * One step of one named bundle, and only while its map is exactly the old one,
 * so an edited map is left alone and a second run writes nothing. No text, no
 * price. Not a bulk operation (DEC-20260504-B). Only strings are bound
 * (DEC-20260504-A).
 */
export const REGISTER_INPUT_0233 = {
  slug: "enhanced-due-diligence",
  capability: "uk-company-data",
  from: { company_number: "$input.company_number" },
  to: { company_number: "$input.company_number", country_code: "$input.country_code" },
} as const;

export async function runMigration0233_diligenceRegisterCountry(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  const { slug, capability, from, to } = REGISTER_INPUT_0233;
  // ::text first, so no driver encodes the JSON a second time.
  const result = await tx.execute(sql`
    UPDATE solution_steps
       SET input_map = ${JSON.stringify(to)}::text::jsonb
     WHERE solution_id = (SELECT id FROM solutions WHERE slug = ${slug})
       AND capability_slug = ${capability}
       AND input_map = ${JSON.stringify(from)}::text::jsonb
  `);
  const changed = (result as { count?: number }).count ?? 0;
  return {
    block: "0233_diligenceRegisterCountry",
    outcome: changed === 0
      ? "no change (already applied, absent, or the step's input has changed)"
      : `${slug}: the register step gets the country (${changed} step)`,
    rows_affected: changed,
    duration_ms: Date.now() - startedAt,
  };
}
