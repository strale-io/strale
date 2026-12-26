import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";
import { isServableCapability } from "../../lib/x402-eligibility.js";

/**
 * Block 0188 — two bundle corrections; production bundles are built from the
 * database, so the catalogue source alone does not reach them.
 *
 *  1. KYB Essentials France gains french-insolvency-check (free official
 *     source, BODACC, Licence Ouverte) as step 5, next to sanctions and LEI.
 *     `french-company-data` reports only whether the registration is open, so
 *     the bundle could show a company in liquidation as active with nothing
 *     beside it. KYB Complete and Invoice Verify France already read BODACC
 *     through fr-bodacc-lookup. The copy names the step, the check count goes
 *     from 4 to 5 and component_sum_cents becomes the sum of the five live step
 *     prices (it held a figure from before the steps' prices were settled). The
 *     bundle price is unchanged.
 *  2. The four US bundles say what SEC EDGAR shows (a company that files with
 *     the SEC, and when it filed) instead of "exists in the official registry",
 *     "registry verification" and "company status", none of which SEC data
 *     settles. Narrowing only.
 *
 * Every statement is guarded on the text it replaces, so a second run writes
 * nothing and a hand edit is left alone. The French step is inserted before
 * its copy changes: a run stopped between the two is finished by the next boot,
 * and a step removed on purpose later is not added back. The French part waits
 * until french-insolvency-check is servable, since a step that is not is
 * withheld at run time and makes the run unbillable. Hence every_boot, so
 * putting the old state back by hand lasts only until the next boot: undoing
 * this block takes a new block.
 *
 * At most one step row and five solution rows; no bulk operation
 * (DEC-20260504-B). solutions.updated_at is not written (as blocks 0123, 0156,
 * 0161, 0162). Only strings are bound (DEC-20260504-A).
 */
export const FR_BUNDLE_SLUG = "kyb-essentials-fr";
export const FR_STEP_SLUG = "french-insolvency-check";
export const FR_STEP_ORDER = 5;
/** The five live step prices: 5 + 2 + 20 + 5 + 8 cents (solution-catalogue.integrity.test.ts). */
export const FR_COMPONENT_SUM_CENTS = 40;

export interface TextChange { from: string; to: string }

export const FR_DESCRIPTION: TextChange = {
  from: "screens against international sanctions lists, and checks LEI status.",
  to: "screens against international sanctions lists, checks LEI status, and lists insolvency notices from the official French gazette (BODACC).",
};
export const FR_LONG_DESCRIPTION: readonly TextChange[] = [
  { from: "Performs 4 automated checks", to: "Performs 5 automated checks" },
  {
    from: "sanctions screening against OFAC/EU/UN lists, and LEI (Legal Entity Identifier) lookup.",
    to: "sanctions screening against OFAC/EU/UN lists, LEI (Legal Entity Identifier) lookup, and insolvency notices from the official French gazette (BODACC).",
  },
];

export interface UsCopyChange {
  slug: string;
  column: "description" | "long_description";
  change: TextChange;
}

export const US_COPY_CHANGES: readonly UsCopyChange[] = [
  {
    slug: "verify-us-company", column: "description",
    change: { from: "Look up any US company using SEC EDGAR data,", to: "Look up a US company that files with the SEC, using EDGAR data," },
  },
  {
    slug: "verify-us-company", column: "description",
    change: { from: "Filing data, company status, sanctions and media check.", to: "Filing data and dates, sanctions and media check. SEC data does not show a company's legal status." },
  },
  {
    slug: "kyb-essentials-us", column: "description",
    change: {
      from: "Confirms the company exists in the official registry,",
      to: "Looks the company up among those that file with the SEC and returns its filing dates (SEC data does not show legal status),",
    },
  },
  {
    slug: "kyb-essentials-us", column: "long_description",
    change: { from: "official registry lookup via us-company-data,", to: "SEC filer lookup with filing dates via us-company-data," },
  },
  {
    slug: "kyb-complete-us", column: "description",
    change: { from: "including registry verification,", to: "including an SEC filer lookup with filing dates (SEC data does not show legal status)," },
  },
  {
    slug: "kyb-complete-us", column: "long_description",
    change: { from: "official registry lookup,", to: "SEC filer lookup with filing dates," },
  },
  {
    slug: "invoice-verify-us", column: "description",
    change: {
      from: "Verifies the invoicing company exists,",
      to: "Looks the invoicing company up among those that file with the SEC (SEC data does not show legal status),",
    },
  },
  {
    slug: "invoice-verify-us", column: "long_description",
    change: { from: "company registry verification,", to: "SEC filer lookup with filing dates," },
  },
];

/** Bundles whose example answer said `company_exists: true` on SEC data. */
export const US_EXAMPLE_SLUGS = ["kyb-essentials-us", "kyb-complete-us", "invoice-verify-us"] as const;

export async function runMigration0188_frInsolvencyStepUsCopy(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  const rowCount = (res: unknown) => (res as { count?: number }).count ?? 0;

  // 1. France: only while the step can run, by the predicate the solution executor uses.
  const cap = ((await tx.execute(sql`
    SELECT is_active, visible, lifecycle_state FROM capabilities WHERE slug = ${FR_STEP_SLUG}
  `)) as Array<{ is_active: boolean; visible: boolean; lifecycle_state: string }>)[0];
  const servable = cap !== undefined &&
    isServableCapability({ isActive: cap.is_active, visible: cap.visible, lifecycleState: cap.lifecycle_state });

  let stepsAdded = 0;
  let frCopy = 0;
  if (servable) {
    stepsAdded = rowCount(await tx.execute(sql`
      INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map)
      SELECT s.id, ${FR_STEP_SLUG}, ${String(FR_STEP_ORDER)}::int, true, 1, ${JSON.stringify({ siren: "$steps[0].siren" })}::jsonb
        FROM solutions s
       WHERE s.slug = ${FR_BUNDLE_SLUG}
         AND strpos(s.description, ${FR_DESCRIPTION.from}) > 0
         AND (SELECT count(*) FROM solution_steps st WHERE st.solution_id = s.id) = ${String(FR_STEP_ORDER - 1)}::int
         AND NOT EXISTS (SELECT 1 FROM solution_steps o
                          WHERE o.solution_id = s.id
                            AND (o.capability_slug = ${FR_STEP_SLUG} OR o.step_order = ${String(FR_STEP_ORDER)}::int))
    `));
    const [count, checks] = FR_LONG_DESCRIPTION;
    frCopy = rowCount(await tx.execute(sql`
      UPDATE solutions
         SET component_sum_cents = ${String(FR_COMPONENT_SUM_CENTS)}::int,
             description = replace(description, ${FR_DESCRIPTION.from}, ${FR_DESCRIPTION.to}),
             long_description = replace(replace(long_description, ${count.from}, ${count.to}), ${checks.from}, ${checks.to})
       WHERE slug = ${FR_BUNDLE_SLUG}
         AND strpos(description, ${FR_DESCRIPTION.from}) > 0
         AND EXISTS (SELECT 1 FROM solution_steps o WHERE o.solution_id = solutions.id AND o.capability_slug = ${FR_STEP_SLUG})
    `));
  }

  // 2. United States: say what SEC data shows.
  let usCopy = 0;
  for (const { slug, column, change } of US_COPY_CHANGES) {
    usCopy += rowCount(await tx.execute(column === "description"
      ? sql`
          UPDATE solutions SET description = replace(description, ${change.from}, ${change.to})
           WHERE slug = ${slug} AND strpos(description, ${change.from}) > 0`
      : sql`
          UPDATE solutions SET long_description = replace(long_description, ${change.from}, ${change.to})
           WHERE slug = ${slug} AND strpos(long_description, ${change.from}) > 0`));
  }
  const exampleSlugs = sql.join(US_EXAMPLE_SLUGS.map((s) => sql`${s}`), sql`, `);
  const usExamples = rowCount(await tx.execute(sql`
    UPDATE solutions
       SET example_output = jsonb_set(example_output #- '{checks,company_exists}', '{checks,sec_filer_found}', 'true'::jsonb)
     WHERE slug IN (${exampleSlugs})
       AND example_output -> 'checks' -> 'company_exists' IS NOT NULL
  `));

  const changed = stepsAdded + frCopy + usCopy + usExamples;
  const deferred = servable ? "" : "; France deferred until french-insolvency-check can run";
  return {
    block: "0188_frInsolvencyStepUsCopy",
    outcome:
      changed === 0
        ? `no change (already applied, absent, or changed)${deferred}`
        : `${stepsAdded} French step(s) and ${frCopy} French text(s); ${usCopy} US text change(s) and ${usExamples} US example(s)${deferred}`,
    rows_affected: changed,
    duration_ms: Date.now() - startedAt,
  };
}
