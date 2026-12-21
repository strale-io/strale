import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0162 — screen a company's own officers for PEP status in KYB Complete
 * (audit item 3, approved by Petter on 2026-12-20; part two of two).
 *
 * Before this block every kyb-complete bundle ran pep-check on the optional
 * contact_name only, yet its copy said "PEP screening" with no qualifier, as
 * if the company's people had been screened. Part one (PR 1149) added the
 * officer-pep-screen capability. This block:
 *
 *  1. In the seven bundles whose registry step returns an officer list (NO,
 *     UK, AT, ES: legal_representatives; DE, FR, GR: directors), inserts an
 *     officer-pep-screen step fed `$steps[0].<field>` at step_order 8 in
 *     parallel group 3. Group 3 is the domain checks, so the officer calls
 *     never run at the same time as sanctions, pep and adverse media
 *     (group 2), which would put about nine Dilisense calls in flight at once.
 *     Every later step moves up one place. Every step of these bundles reads
 *     $steps[0] or $input, so no positional reference changes meaning.
 *  2. Says who is screened, in every kyb-complete bundle: the officer bundles
 *     name "up to 5 company officers and any contact person you name", the
 *     others "a contact person you name". In the officer bundles the
 *     "Performs N automated checks" count follows the new step count and
 *     component_sum_cents gains officer-pep-screen's 25 cents. The price is
 *     unchanged.
 *
 * Statements run outside a transaction (the runner gives blocks a plain
 * session), so each is guarded to make a crash between them harmless: the
 * shift parks later steps at 100 + order (never on the unique
 * (solution_id, step_order) index's occupied values, and keeping their
 * relative order for any run that reads the steps meanwhile), the insert
 * needs order 8 free, and the final move brings parked steps back to
 * order - 99. A later boot finishes whatever an interrupted one left.
 *
 * Everything is guarded on the old copy ("sanctions screening, PEP
 * screening, adverse"), which step 2 rewrites in the same run, so a re-run
 * cannot re-add a step someone later removed on purpose. While the
 * officer-pep-screen capability row is missing (before onboarding), the
 * officer bundles are left as they are and a later boot does the work; the
 * other bundles' copy is narrowed at once. Hence every_boot.
 *
 * Narrowing only (DEC-20260822-A part 2). solutions.updated_at is not
 * written (as blocks 0123, 0156, 0161). At most seven inserted steps, about
 * a hundred moved step rows and twenty-one solution rows; no bulk operation
 * (DEC-20260504-B). Only strings are bound; no Date reaches a sql template
 * (DEC-20260504-A).
 */
export const OFFICER_SCREEN_SLUG = "officer-pep-screen";

/** Where each bundle's registry step lists the company's officers. */
export const OFFICER_LIST_FIELD: Readonly<Record<string, string>> = {
  "kyb-complete-no": "legal_representatives",
  "kyb-complete-uk": "legal_representatives",
  "kyb-complete-at": "legal_representatives",
  "kyb-complete-es": "legal_representatives",
  "kyb-complete-de": "directors",
  "kyb-complete-fr": "directors",
  "kyb-complete-gr": "directors",
};

export const OFFICER_STEP_ORDER = 8;
export const OFFICER_PARALLEL_GROUP = 3;
/** The step that held order 8 in all seven bundles on 2026-12-21. */
export const DISPLACED_STEP_SLUG = "domain-reputation";
/** officer-pep-screen's catalogue price, added to the component sum. */
export const OFFICER_SCREEN_COMPONENT_CENTS = 25;
/** Parked step orders sit at PARK_OFFSET + order while the step is inserted. */
export const PARK_OFFSET = 100;

export const OLD_PEP_CLAUSE = "sanctions screening, PEP screening, adverse";
export const OFFICER_PEP_CLAUSE =
  "sanctions screening, PEP screening of up to 5 company officers and of any contact person you name, adverse";
export const CONTACT_PEP_CLAUSE =
  "sanctions screening, PEP screening of a contact person you name, adverse";

export async function runMigration0162_kybOfficerPepScreen(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();
  const rowCount = (res: unknown) => (res as { count?: number }).count ?? 0;

  const capPresent =
    ((await tx.execute(sql`
      SELECT 1 AS present FROM capabilities WHERE slug = ${OFFICER_SCREEN_SLUG}
    `)) as Array<unknown>).length > 0;

  let inserted = 0;
  let officerCopy = 0;
  if (capPresent) {
    for (const [slug, field] of Object.entries(OFFICER_LIST_FIELD)) {
      const inputMap = JSON.stringify({ officers: `$steps[0].${field}` });
      // 1a. Park steps 8+ at 100 + order. Only on the layout seen on
      //     2026-12-21 (domain-reputation at 8 in group 3), only with the
      //     old copy and no officer step yet, and never twice.
      await tx.execute(sql`
        UPDATE solution_steps st
           SET step_order = st.step_order + ${String(PARK_OFFSET)}::int
          FROM solutions s
         WHERE st.solution_id = s.id
           AND s.slug = ${slug}
           AND strpos(s.description, ${OLD_PEP_CLAUSE}) > 0
           AND st.step_order >= ${String(OFFICER_STEP_ORDER)}::int
           AND st.step_order < ${String(PARK_OFFSET)}::int
           AND NOT EXISTS (SELECT 1 FROM solution_steps o
                            WHERE o.solution_id = s.id AND o.capability_slug = ${OFFICER_SCREEN_SLUG})
           AND EXISTS (SELECT 1 FROM solution_steps d
                        WHERE d.solution_id = s.id
                          AND d.step_order = ${String(OFFICER_STEP_ORDER)}::int
                          AND d.capability_slug = ${DISPLACED_STEP_SLUG}
                          AND d.parallel_group = ${String(OFFICER_PARALLEL_GROUP)}::int)
      `);
      // 1b. Insert the officer step at 8, only where 8 is now free.
      inserted += rowCount(
        await tx.execute(sql`
          INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map)
          SELECT s.id, ${OFFICER_SCREEN_SLUG}, ${String(OFFICER_STEP_ORDER)}::int, true,
                 ${String(OFFICER_PARALLEL_GROUP)}::int, ${inputMap}::jsonb
            FROM solutions s
           WHERE s.slug = ${slug}
             AND strpos(s.description, ${OLD_PEP_CLAUSE}) > 0
             AND NOT EXISTS (SELECT 1 FROM solution_steps o
                              WHERE o.solution_id = s.id AND o.capability_slug = ${OFFICER_SCREEN_SLUG})
             AND NOT EXISTS (SELECT 1 FROM solution_steps d
                              WHERE d.solution_id = s.id AND d.step_order = ${String(OFFICER_STEP_ORDER)}::int)
             AND EXISTS (SELECT 1 FROM solution_steps p
                          WHERE p.solution_id = s.id AND p.step_order >= ${String(PARK_OFFSET)}::int)
        `),
      );
      // 1c. Bring parked steps back one place later than they started.
      await tx.execute(sql`
        UPDATE solution_steps st
           SET step_order = st.step_order - ${String(PARK_OFFSET - 1)}::int
          FROM solutions s
         WHERE st.solution_id = s.id
           AND s.slug = ${slug}
           AND st.step_order >= ${String(PARK_OFFSET)}::int
           AND EXISTS (SELECT 1 FROM solution_steps o
                        WHERE o.solution_id = s.id AND o.capability_slug = ${OFFICER_SCREEN_SLUG})
      `);
      // 2a. Say who is screened, count the new check (every step but the
      //     closing risk narrative, as seed-kyb-solutions.ts counts) and add
      //     its cost, once the step is in place.
      officerCopy += rowCount(
        await tx.execute(sql`
          WITH counted AS (
            SELECT solution_id, count(*)::int AS steps FROM solution_steps GROUP BY solution_id
          )
          UPDATE solutions s
             SET description = replace(s.description, ${OLD_PEP_CLAUSE}, ${OFFICER_PEP_CLAUSE}),
                 long_description = regexp_replace(
                   replace(s.long_description, ${OLD_PEP_CLAUSE}, ${OFFICER_PEP_CLAUSE}),
                   '^Performs [0-9]+ automated checks',
                   'Performs ' || (counted.steps - 1)::text || ' automated checks'),
                 component_sum_cents = s.component_sum_cents + ${String(OFFICER_SCREEN_COMPONENT_CENTS)}::int
            FROM counted
           WHERE counted.solution_id = s.id
             AND s.slug = ${slug}
             AND strpos(s.description, ${OLD_PEP_CLAUSE}) > 0
             AND EXISTS (SELECT 1 FROM solution_steps o
                          WHERE o.solution_id = s.id AND o.capability_slug = ${OFFICER_SCREEN_SLUG})
             AND NOT EXISTS (SELECT 1 FROM solution_steps p
                              WHERE p.solution_id = s.id AND p.step_order >= ${String(PARK_OFFSET)}::int)
        `),
      );
      // 2c. A bundle whose layout has changed since 2026-12-21 got no step;
      //     its copy still must not claim more than the contact screen.
      officerCopy += rowCount(
        await tx.execute(sql`
          UPDATE solutions s
             SET description = replace(s.description, ${OLD_PEP_CLAUSE}, ${CONTACT_PEP_CLAUSE}),
                 long_description = replace(s.long_description, ${OLD_PEP_CLAUSE}, ${CONTACT_PEP_CLAUSE})
           WHERE s.slug = ${slug}
             AND strpos(s.description, ${OLD_PEP_CLAUSE}) > 0
             AND NOT EXISTS (SELECT 1 FROM solution_steps o
                              WHERE o.solution_id = s.id AND o.capability_slug = ${OFFICER_SCREEN_SLUG})
             AND NOT EXISTS (SELECT 1 FROM solution_steps p
                              WHERE p.solution_id = s.id AND p.step_order >= ${String(PARK_OFFSET)}::int)
        `),
      );
    }
  }

  // 2b. Every other kyb-complete bundle screens only a contact person.
  const officerSlugs = sql.join(Object.keys(OFFICER_LIST_FIELD).map((s) => sql`${s}`), sql`, `);
  const contactCopy = rowCount(
    await tx.execute(sql`
      UPDATE solutions
         SET description = replace(description, ${OLD_PEP_CLAUSE}, ${CONTACT_PEP_CLAUSE}),
             long_description = replace(long_description, ${OLD_PEP_CLAUSE}, ${CONTACT_PEP_CLAUSE})
       WHERE slug LIKE 'kyb-complete-%'
         AND slug NOT IN (${officerSlugs})
         AND strpos(description, ${OLD_PEP_CLAUSE}) > 0
    `),
  );

  const changed = inserted + officerCopy + contactCopy;
  const deferred = capPresent ? "" : "; officer bundles deferred until officer-pep-screen is onboarded";
  return {
    block: "0162_kybOfficerPepScreen",
    outcome:
      changed === 0
        ? `no change (already applied, absent, or changed)${deferred}`
        : `${inserted} officer step(s) added; ${officerCopy} officer bundle(s) and ${contactCopy} contact-only bundle(s) re-described${deferred}`,
    rows_affected: changed,
    duration_ms: Date.now() - startedAt,
  };
}
