import { sql, type SQL } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";
import {
  BUNDLE_REPAIRS_0196,
  VAT_INPUT_TEXTS_0196,
  type BundleField0196,
} from "../data/bundle-repairs-0196.js";

/**
 * Block 0196 — bundle steps that never got the input their tool reads (2026-12-24).
 *
 * repo-health-check, pre-merge-check, api-quality-check and invoice-verify-sg
 * lived only as production rows, so the catalogue guard never read them. Some of
 * their steps mapped a key the tool does not accept, or read the result of a step
 * that runs at the same time, and so could not do their check. The definitions are
 * now in solution-catalogue.ts; this block moves the live rows to them, because
 * nothing else writes an existing bundle's steps or copy. invoice-process gets
 * the default for its target currency in its input schema; its steps stay.
 *
 *  1. Per bundle, one statement: the columns that change (data file) and the
 *     steps' input maps and grouping. It writes only while every one of those
 *     columns and the whole step list still are what the data file expects, so
 *     a bundle somebody edited since is left whole, never half repaired, and is
 *     named in the outcome. No price, component sum, tool or step order changes.
 *  2. The vat_number input text of the KYB bundles whose register returns no VAT
 *     number, each only while it still is the old text.
 *
 * Once only (run policy): a later edit is not undone. At most 20 solution rows
 * and 10 step rows, so not a bulk operation (DEC-20260504-B). Only strings are
 * bound; timestamps are now() (DEC-20260504-A).
 */
const BLOCK = "0196_repairBundleInputs";

const TEXT_FIELDS: readonly BundleField0196[] = ["description", "long_description", "agent_description"];

/** ::text first, so no driver encodes the JSON a second time. */
const json = (value: unknown): SQL => sql`${JSON.stringify(value)}::text::jsonb`;
/** The value as its column's type. */
const bind = (field: BundleField0196, value: unknown): SQL =>
  TEXT_FIELDS.includes(field) ? sql`${String(value)}::text` : json(value);

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0196_repairBundleInputs(tx: MigrationExecutor): Promise<BlockResult> {
  // Inside the body, so that the ledger hash covers the data file as well.
  // migration-data: apps/api/src/startup-migrations/data/bundle-repairs-0196.ts
  const startedAt = Date.now();
  let bundles = 0;
  let steps = 0;
  const left: string[] = [];

  for (const repair of BUNDLE_REPAIRS_0196) {
    const guards = (Object.entries(repair.from) as Array<[BundleField0196, unknown]>).map(
      ([field, value]) => sql`AND s.${sql.raw(field)} IS NOT DISTINCT FROM ${bind(field, value)}`,
    );
    const sets = (Object.entries(repair.to) as Array<[BundleField0196, unknown]>).map(
      ([field, value]) => sql`${sql.raw(field)} = ${bind(field, value)},`,
    );
    const [row] = rowsOf(
      await tx.execute(sql`
        WITH target AS (
          SELECT s.id
            FROM solutions s
           WHERE s.slug = ${repair.slug}
             ${sql.join(guards, sql` `)}
             AND (
               SELECT jsonb_agg(
                        jsonb_build_object(
                          'capability_slug', st.capability_slug,
                          'step_order', st.step_order,
                          'can_parallel', st.can_parallel,
                          'parallel_group', st.parallel_group,
                          'input_map', st.input_map
                        ) ORDER BY st.step_order)
                 FROM solution_steps st
                WHERE st.solution_id = s.id
             ) = ${json(repair.stepsFrom)}
        ), bundle AS (
          UPDATE solutions
             SET ${sql.join(sets, sql` `)}
                 updated_at = now()
           WHERE id IN (SELECT id FROM target)
          RETURNING id
        ), step AS (
          UPDATE solution_steps
             SET can_parallel = n.can_parallel,
                 parallel_group = n.parallel_group,
                 input_map = n.input_map
            FROM jsonb_to_recordset(${json(repair.stepsTo)})
                   AS n(step_order int, can_parallel boolean, parallel_group int, input_map jsonb)
           WHERE solution_steps.solution_id IN (SELECT id FROM target)
             AND solution_steps.step_order = n.step_order
             AND (solution_steps.can_parallel, solution_steps.parallel_group, solution_steps.input_map)
                 IS DISTINCT FROM (n.can_parallel, n.parallel_group, n.input_map)
          RETURNING solution_steps.id
        )
        SELECT (SELECT count(*) FROM bundle)::int AS bundles, (SELECT count(*) FROM step)::int AS steps
      `),
    );
    const repaired = Number(row?.bundles ?? 0);
    if (repaired === 0) left.push(repair.slug);
    bundles += repaired;
    steps += Number(row?.steps ?? 0);
  }

  const texts = VAT_INPUT_TEXTS_0196.map((t) => ({ slug: t.slug, old_text: t.from, new_text: t.to }));
  const reworded = rowsOf(
    await tx.execute(sql`
      UPDATE solutions
         SET input_schema = jsonb_set(input_schema, '{properties,vat_number,description}', to_jsonb(t.new_text)),
             updated_at = now()
        FROM jsonb_to_recordset(${json(texts)}) AS t(slug text, old_text text, new_text text)
       WHERE solutions.slug = t.slug
         AND solutions.input_schema #>> '{properties,vat_number,description}' = t.old_text
      RETURNING solutions.slug
    `),
  ).map((r) => r.slug);
  for (const { slug } of VAT_INPUT_TEXTS_0196) if (!reworded.includes(slug)) left.push(`${slug}.vat_number`);

  const changed = bundles + steps + reworded.length;
  const leftNote = left.length ? `; left alone (absent, or not as expected): ${left.join(", ")}` : "";
  return {
    block: BLOCK,
    outcome:
      (changed === 0
        ? "no change"
        : `${bundles} bundle(s) repaired, ${steps} step(s) rewritten; ${reworded.length} vat_number text(s) corrected`) + leftNote,
    rows_affected: changed,
    duration_ms: Date.now() - startedAt,
  };
}
