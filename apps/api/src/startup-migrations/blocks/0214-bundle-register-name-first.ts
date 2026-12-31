import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0214 — vendor-onboard and enhanced-due-diligence look for the company
 * that the register named, not for the text the buyer typed (2026-12-31).
 *
 * Their sanctions, adverse media and owners checks took `company_name` from the
 * buyer, also when the register step had given the company's name. With a wrong
 * name or a register number typed there, the checks looked for something else
 * and found nothing. A reference to the register step falls back on the typed
 * name when that step did not run or gave no name (resolveInputRef in
 * lib/solution-executor.ts), so a run without a number is as before.
 *
 * What it writes: solution_steps.input_map of the four steps below, and, in the
 * same statement, solutions.updated_at of the bundle (solution_steps has no such
 * column). New databases get the same input from db/solution-catalogue.ts;
 * the values are frozen here so a later edit there does not change what this
 * block wrote.
 *
 * Guards: only a step whose input is still exactly the old one, in a bundle
 * whose first step is still that register, because the new input points at the
 * first step. Block 0199 writes the owners input that is the old one here and
 * runs before this block. The outcome names every step as changed, already so,
 * or left alone. No price.
 *
 * Once only (startup_migration_ledger key and run policy "once"): an input set
 * back on purpose stays. Four rows, so not a bulk operation (DEC-20260504-B).
 * Only strings and integers are bound; timestamps are now() (DEC-20260504-A).
 */
export interface StepInput0214 {
  slug: string;
  register: string;
  capability: string;
  from: Readonly<Record<string, string>>;
  to: Readonly<Record<string, string>>;
}

const TYPED = "$input.company_name";
const REGISTERED = "$steps[0].company_name";
const EDD = { slug: "enhanced-due-diligence", register: "uk-company-data" };
const OWNERS = { jurisdiction: "$input.country_code", company_number: "$steps[0].company_number" };

export const STEP_INPUTS_0214: readonly StepInput0214[] = [
  {
    ...EDD, capability: "beneficial-ownership-lookup",
    from: { company_name: TYPED, ...OWNERS }, to: { company_name: REGISTERED, ...OWNERS },
  },
  { ...EDD, capability: "sanctions-check", from: { name: TYPED }, to: { name: REGISTERED } },
  { ...EDD, capability: "adverse-media-check", from: { name: TYPED }, to: { name: REGISTERED } },
  {
    slug: "vendor-onboard", register: "swedish-company-data", capability: "sanctions-check",
    from: { name: TYPED }, to: { name: REGISTERED },
  },
];

/** Block label and startup_migration_ledger key. */
const BLOCK = "0214_bundleRegisterNameFirst";
export const LEDGER_KEY_0214 = BLOCK;

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0214_bundleRegisterNameFirst(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS startup_migration_ledger (
      block text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now(),
      rows_affected integer NOT NULL DEFAULT 0
    )`);

  const prior = rowsOf(
    await tx.execute(sql`SELECT block FROM startup_migration_ledger WHERE block = ${BLOCK}`),
  );
  if (prior.length > 0) {
    return {
      block: BLOCK,
      outcome: "no change (already applied once; an input that was changed since is not put back)",
      rows_affected: 0,
      duration_ms: Date.now() - startedAt,
    };
  }

  const changed: string[] = [];
  const already: string[] = [];
  const left: string[] = [];
  for (const { slug, register, capability, from, to } of STEP_INPUTS_0214) {
    const label = `${slug} ${capability}`;
    // ::text first, so no driver encodes the JSON a second time.
    const changeStep = sql`
      UPDATE solution_steps AS st
         SET input_map = ${JSON.stringify(to)}::text::jsonb
        FROM solutions AS s
       WHERE st.solution_id = s.id
         AND s.slug = ${slug}
         AND st.capability_slug = ${capability}
         AND st.input_map = ${JSON.stringify(from)}::text::jsonb
         AND ${register}::text = (
           SELECT opening.capability_slug FROM solution_steps AS opening
            WHERE opening.solution_id = s.id ORDER BY opening.step_order LIMIT 1
         )
      RETURNING st.solution_id`;
    // One statement, so that a start that breaks off never leaves a changed step
    // in a bundle without the time: the next start finds the step already changed.
    const written = rowsOf(await tx.execute(sql`
      WITH changed AS (${changeStep})
      UPDATE solutions SET updated_at = now() WHERE id IN (SELECT solution_id FROM changed)
      RETURNING slug`));
    if (written.length > 0) {
      changed.push(label);
      continue;
    }
    const current = rowsOf(await tx.execute(sql`
      SELECT s.slug FROM solution_steps AS st JOIN solutions AS s ON s.id = st.solution_id
       WHERE s.slug = ${slug} AND st.capability_slug = ${capability}
         AND st.input_map = ${JSON.stringify(to)}::text::jsonb`));
    (current.length > 0 ? already : left).push(label);
  }

  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, ${changed.length}::int)
    ON CONFLICT (block) DO NOTHING
  `);

  return {
    block: BLOCK,
    outcome:
      `changed: ${changed.join(", ") || "nothing"}` +
      (already.length ? `; already so: ${already.join(", ")}` : "") +
      (left.length ? `; left alone (absent, or not as expected): ${left.join(", ")}` : ""),
    rows_affected: changed.length,
    duration_ms: Date.now() - startedAt,
  };
}
