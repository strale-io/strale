import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0161 — stop six older bundles from running the PEP check on a
 * company's name (audit item 3, approved by Petter on 2026-12-20).
 *
 * A politically exposed person is a person. kyc-sweden, kyc-norway,
 * kyc-finland, verify-us-company and enhanced-due-diligence (all live in
 * GET /v1/solutions on 2026-12-21) and kyc-denmark (not served) passed the
 * company name to pep-check. That step cost the buyer a vendor call, could
 * only ever match a person who shares the company's name, and let the bundle
 * say "PEP check" when no person had been screened. The kyb-complete bundles
 * are unaffected: they screen the optional contact_name, a person.
 *
 * Two statements, both guarded so a second run writes 0 rows:
 *  1. delete the pep-check step of these six slugs, matched on the exact
 *     input map ({"name": "$steps[0].company_name"} or
 *     {"name": "$input.company_name"}). solution_steps has no inbound
 *     reference; every remaining step reads $steps[0] or $input, so the
 *     positional $steps[N] of the other steps is unchanged. The later step
 *     moves down one place, so step_order stays 1..n as
 *     db/solution-catalogue.ts declares it.
 *  2. per slug, rewrite the copy that named the PEP check, drop the PEP
 *     fields from example_output and take pep-check's 5 cents out of
 *     component_sum_cents, guarded on the exact description read from
 *     GET /v1/solutions/:slug on 2026-12-21 (equal to the catalogue text).
 *     The price is unchanged.
 *
 * Narrowing only (DEC-20260822-A part 2). solutions.updated_at is not
 * written (copy-only, as in blocks 0123 and 0156). Six step rows and six
 * solution rows at most; no bulk operation (DEC-20260504-B). Only strings
 * are bound; no Date reaches a sql template (DEC-20260504-A).
 */
export const COMPANY_NAME_PEP_SLUGS = [
  "kyc-sweden",
  "kyc-norway",
  "kyc-denmark",
  "kyc-finland",
  "verify-us-company",
  "enhanced-due-diligence",
] as const;

export const COMPANY_NAME_INPUT_MAPS = [
  JSON.stringify({ name: "$steps[0].company_name" }),
  JSON.stringify({ name: "$input.company_name" }),
] as const;

export interface BundleCopyUpdate {
  slug: (typeof COMPANY_NAME_PEP_SLUGS)[number];
  fromDescription: string;
  toDescription: string;
  /** Replaced only when it equals `from`; absent means unchanged. */
  longDescription?: { from: string; to: string };
  agentDescription?: { from: string; to: string };
}

const nordic = (country: string): Pick<BundleCopyUpdate, "fromDescription" | "toDescription"> => ({
  fromDescription: `Check if a ${country} company is real and safe to do business with. Official registry data, VAT validation, sanctions screening, PEP check, and adverse media scan in one call.`,
  toDescription: `Check if a ${country} company is real and safe to do business with. Official registry data, VAT validation, sanctions screening and adverse media scan in one call.`,
});

export const BUNDLE_COPY_UPDATES: readonly BundleCopyUpdate[] = [
  { slug: "kyc-sweden", ...nordic("Swedish") },
  { slug: "kyc-norway", ...nordic("Norwegian") },
  { slug: "kyc-denmark", ...nordic("Danish") },
  { slug: "kyc-finland", ...nordic("Finnish") },
  {
    slug: "verify-us-company",
    fromDescription:
      "Look up any US company using SEC EDGAR data, screen against international sanctions lists, check for politically exposed persons (PEP), and scan for adverse media coverage. Filing data, company status, sanctions, PEP, and media check.",
    toDescription:
      "Look up any US company using SEC EDGAR data, screen it against international sanctions lists, and scan for adverse media coverage. Filing data, company status, sanctions and media check.",
  },
  {
    slug: "enhanced-due-diligence",
    fromDescription:
      "Comprehensive due diligence on a company: registry verification, beneficial ownership, sanctions screening, PEP screening, and adverse media analysis. Returns everything a compliance officer needs in one call.",
    toDescription:
      "Comprehensive due diligence on a company: registry verification, beneficial ownership, sanctions screening and adverse media analysis. Returns everything a compliance officer needs in one call.",
    longDescription: {
      from: "Runs a full Enhanced Due Diligence (EDD) workflow: fetches official company registry data, looks up beneficial owners via Companies House for UK companies, screens against international sanctions lists, checks for Politically Exposed Persons, and searches for adverse media coverage. All steps run in parallel where possible for fast results.",
      to: "Runs a full Enhanced Due Diligence (EDD) workflow: fetches official company registry data, looks up beneficial owners via Companies House for UK companies, screens against international sanctions lists, and searches for adverse media coverage. All steps run in parallel where possible for fast results.",
    },
    agentDescription: {
      from: "full company due diligence, EDD check, enhanced due diligence company, KYC AML company check, compliance screening company, beneficial ownership sanctions PEP adverse media",
      to: "full company due diligence, EDD check, enhanced due diligence company, KYC AML company check, compliance screening company, beneficial ownership sanctions adverse media",
    },
  },
];

/** pep-check's catalogue price, taken out of each bundle's component sum. */
export const PEP_CHECK_COMPONENT_CENTS = 5;

export async function runMigration0161_dropCompanyNamePepSteps(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();
  const rowCount = (res: unknown) => (res as { count?: number }).count ?? 0;
  const deletedCount = (res: unknown) =>
    Number((res as Array<{ deleted?: number }>)[0]?.deleted ?? 0);

  const slugs = sql.join(COMPANY_NAME_PEP_SLUGS.map((s) => sql`${s}`), sql`, `);
  const maps = sql.join(COMPANY_NAME_INPUT_MAPS.map((m) => sql`${m}::jsonb`), sql`, `);
  // One statement: delete the step, then close the gap it leaves by moving
  // each later step of the same bundle down one place. In all six bundles the
  // pep-check step is second to last, so exactly one step moves per bundle
  // and the (solution_id, step_order) unique index never sees a duplicate.
  const stepsDeleted = deletedCount(
    await tx.execute(sql`
      WITH deleted AS (
        DELETE FROM solution_steps st
         USING solutions s
         WHERE st.solution_id = s.id
           AND s.slug IN (${slugs})
           AND st.capability_slug = 'pep-check'
           AND st.input_map IN (${maps})
        RETURNING st.solution_id, st.step_order
      ), moved AS (
        UPDATE solution_steps later
           SET step_order = later.step_order - 1
          FROM deleted d
         WHERE later.solution_id = d.solution_id
           AND later.step_order > d.step_order
        RETURNING later.id
      )
      SELECT (SELECT count(*) FROM deleted)::int AS deleted, (SELECT count(*) FROM moved)::int AS moved
    `),
  );

  let copyUpdated = 0;
  for (const u of BUNDLE_COPY_UPDATES) {
    const longFrom = u.longDescription?.from ?? null;
    const longTo = u.longDescription?.to ?? null;
    const agentFrom = u.agentDescription?.from ?? null;
    const agentTo = u.agentDescription?.to ?? null;
    copyUpdated += rowCount(
      await tx.execute(sql`
        UPDATE solutions
           SET description = ${u.toDescription},
               long_description = CASE WHEN long_description = ${longFrom}::text THEN ${longTo}::text ELSE long_description END,
               agent_description = CASE WHEN agent_description = ${agentFrom}::text THEN ${agentTo}::text ELSE agent_description END,
               example_output = CASE WHEN jsonb_typeof(example_output) = 'object'
                                     THEN example_output - 'is_pep' - 'pep_match_count' - 'pep'
                                     ELSE example_output END,
               component_sum_cents = CASE WHEN component_sum_cents >= ${String(PEP_CHECK_COMPONENT_CENTS)}::int
                                          THEN component_sum_cents - ${String(PEP_CHECK_COMPONENT_CENTS)}::int
                                          ELSE component_sum_cents END
         WHERE slug = ${u.slug}
           AND description = ${u.fromDescription}
      `),
    );
  }

  const changed = stepsDeleted + copyUpdated;
  return {
    block: "0161_dropCompanyNamePepSteps",
    outcome:
      changed === 0
        ? "no change (company-name PEP steps already removed, absent, or changed)"
        : `${stepsDeleted} company-name pep-check step(s) removed; ${copyUpdated} bundle(s) re-described`,
    rows_affected: changed,
    duration_ms: Date.now() - startedAt,
  };
}
