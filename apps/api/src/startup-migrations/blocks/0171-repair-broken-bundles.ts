import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";
import {
  BUNDLE_REPAIRS_0171,
  DELISTED_BUNDLES_0171,
  type BundleFieldChange,
} from "../data/bundle-repairs-0171.js";

// migration-data: apps/api/src/startup-migrations/data/bundle-repairs-0171.ts

/**
 * Block 0171 — repair the bundles the Google round-2 audit found broken
 * (each finding re-verified in code on 2026-12-21).
 *
 * Production's bundles come from manual seed scripts, which never overwrite
 * an existing bundle's price, steps or copy, so a catalogue edit alone does
 * not reach them; this block does. Three parts, every statement guarded so a
 * second run writes 0 rows and a row that has drifted from the text the
 * catalogue held before this change is left alone (counted, not touched):
 *
 *  1. Delist five bundles whose core step is a deactivated tool
 *     (is_active=false, x402_enabled=false, a non-vendor deactivation_reason
 *     so no seed or scheduler reactivates them). Skipped when a row already
 *     carries a non-vendor reason.
 *  2. Per repaired bundle (data file): delete a dead step matched on
 *     capability and exact input map and close the gap in step_order; rewrite
 *     an input map matched on capability and its exact old map (kvk_number
 *     and company_name to vat_number for nl/it/pt, invoice_data to invoice
 *     for the invoice-validate step, host for ssl-certificate-chain, ...).
 *  3. Per repaired bundle: rewrite copy, schema, examples, geography and
 *     component_sum_cents, each only when the column still equals the old
 *     value; raise the price to the new one only when it is lower (never
 *     lowers a price, never leaves the €0.02–€1.00 band).
 *
 * ai-act-assess is repaired but not relisted: block 0153 withheld it and
 * relisting is Petter's call. At most ~65 solution rows and ~70 step rows;
 * no bulk operation (DEC-20260504-B). Only strings are bound, ints as
 * ::int casts of strings, timestamps via now() (DEC-20260504-A).
 */
const COLUMN: Record<string, { col: string; kind: "text" | "json" }> = {
  description: { col: "description", kind: "text" },
  longDescription: { col: "long_description", kind: "text" },
  agentDescription: { col: "agent_description", kind: "text" },
  geography: { col: "geography", kind: "text" },
  inputSchema: { col: "input_schema", kind: "json" },
  exampleInput: { col: "example_input", kind: "json" },
  exampleOutput: { col: "example_output", kind: "json" },
};

const rowCount = (res: unknown) => (res as { count?: number }).count ?? 0;

export async function runMigration0171_repairBrokenBundles(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();

  // 1. Delist.
  const slugs = Object.keys(DELISTED_BUNDLES_0171);
  const inList = sql.join(slugs.map((s) => sql`${s}`), sql`, `);
  const reasonCase = sql.join(
    slugs.map((s) => sql`WHEN ${s} THEN ${DELISTED_BUNDLES_0171[s]}`),
    sql` `,
  );
  const delisted = rowCount(
    await tx.execute(sql`
      UPDATE solutions
         SET is_active = false,
             x402_enabled = false,
             deactivation_reason = CASE slug ${reasonCase} END,
             updated_at = now()
       WHERE slug IN (${inList})
         AND (is_active OR x402_enabled)
         AND (deactivation_reason IS NULL OR deactivation_reason LIKE 'vendor:%')
    `),
  );

  // 2 and 3. Repairs.
  let stepsRemoved = 0;
  let mapsRewritten = 0;
  let fieldsRewritten = 0;
  for (const r of BUNDLE_REPAIRS_0171) {
    for (const d of r.dropped) {
      const res = (await tx.execute(sql`
        WITH deleted AS (
          DELETE FROM solution_steps st
           USING solutions s
           WHERE st.solution_id = s.id
             AND s.slug = ${r.slug}
             AND st.capability_slug = ${d.capability}
             AND st.step_order = ${String(d.order)}::int
             AND st.input_map = ${JSON.stringify(d.map)}::jsonb
          RETURNING st.solution_id, st.step_order
        ), moved AS (
          UPDATE solution_steps later
             SET step_order = later.step_order - 1
            FROM deleted x
           WHERE later.solution_id = x.solution_id
             AND later.step_order > x.step_order
          RETURNING later.id
        )
        SELECT (SELECT count(*) FROM deleted)::int AS deleted
      `)) as unknown as Array<{ deleted?: number }>;
      stepsRemoved += Number(res[0]?.deleted ?? 0);
    }
    for (const m of r.mapChanges) {
      mapsRewritten += rowCount(
        await tx.execute(sql`
          UPDATE solution_steps st
             SET input_map = ${JSON.stringify(m.to)}::jsonb
            FROM solutions s
           WHERE st.solution_id = s.id
             AND s.slug = ${r.slug}
             AND st.capability_slug = ${m.capability}
             AND st.input_map = ${JSON.stringify(m.from)}::jsonb
        `),
      );
    }
    for (const [key, change] of Object.entries(r.fields) as Array<[string, BundleFieldChange]>) {
      if (key === "priceCents" || key === "componentSumCents") continue;
      const spec = COLUMN[key];
      const col = sql.raw(spec.col);
      if (spec.kind === "text") {
        const from = change.from === null ? null : String(change.from);
        const to = change.to === null ? null : String(change.to);
        fieldsRewritten += rowCount(
          await tx.execute(sql`
            UPDATE solutions SET ${col} = ${to}::text
             WHERE slug = ${r.slug} AND ${col} IS NOT DISTINCT FROM ${from}::text
          `),
        );
      } else {
        const from = change.from === null ? null : JSON.stringify(change.from);
        const to = change.to === null ? null : JSON.stringify(change.to);
        fieldsRewritten += rowCount(
          await tx.execute(sql`
            UPDATE solutions SET ${col} = ${to}::jsonb
             WHERE slug = ${r.slug} AND ${col} IS NOT DISTINCT FROM ${from}::jsonb
          `),
        );
      }
    }
    const price = r.fields.priceCents;
    const csum = r.fields.componentSumCents;
    if (price || csum) {
      const newPrice = price ? Number(price.to) : null;
      const oldPrice = price ? Number(price.from) : null;
      const newSum = csum ? Number(csum.to) : null;
      const oldSum = csum ? Number(csum.from) : null;
      fieldsRewritten += rowCount(
        await tx.execute(sql`
          UPDATE solutions
             SET price_cents = CASE WHEN ${newPrice === null ? null : String(newPrice)}::int IS NOT NULL
                                     AND price_cents < ${newPrice === null ? null : String(newPrice)}::int
                                    THEN ${newPrice === null ? null : String(newPrice)}::int
                                    ELSE price_cents END,
                 component_sum_cents = CASE WHEN ${newSum === null ? null : String(newSum)}::int IS NOT NULL
                                             AND component_sum_cents = ${oldSum === null ? null : String(oldSum)}::int
                                            THEN ${newSum === null ? null : String(newSum)}::int
                                            ELSE component_sum_cents END,
                 updated_at = now()
           WHERE slug = ${r.slug}
             AND (
               (${oldPrice === null ? null : String(oldPrice)}::int IS NOT NULL AND price_cents < ${newPrice === null ? null : String(newPrice)}::int)
               OR (${oldSum === null ? null : String(oldSum)}::int IS NOT NULL AND component_sum_cents = ${oldSum === null ? null : String(oldSum)}::int)
             )
        `),
      );
    }
  }

  const changed = delisted + stepsRemoved + mapsRewritten + fieldsRewritten;
  return {
    block: "0171_repairBrokenBundles",
    outcome:
      changed === 0
        ? "no change (bundles already repaired, absent, or edited since)"
        : `${delisted} bundle(s) delisted; ${stepsRemoved} dead step(s) removed; ${mapsRewritten} input map(s) rewritten; ${fieldsRewritten} field update(s)`,
    rows_affected: changed,
    duration_ms: Date.now() - startedAt,
  };
}
