import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0156 — narrow the compliance coverage listed on solutions
 * (2026-12-19, founder request "make sure that we are not falsely
 * representing anywhere").
 *
 * GET /v1/solutions returns a compliance_coverage list for each solution,
 * written by seed-solutions.ts (a manual script). 36 live solutions listed
 * a "Trust Service Criteria CC7.2 (SOC 2)" row promising "continuous quality
 * monitoring with automated health tracking". Strale has no SOC 2
 * attestation, and paid tools are not monitored continuously; both claims
 * are forbidden in docs/company/claims.yaml (soc2-certified,
 * every-tool-continuously-tested). An independent review then compared every
 * other row with what a solution run actually stores (routes/solution-execute.ts
 * buildInlineAudit: one request time, and per step its status and latency;
 * routes/audit.ts adds each step's data source and algorithmic/AI label when
 * the audit page is shown). It found no per-step timestamps, no schema
 * validation or input fingerprinting per run, and no human-oversight measure,
 * and sanctions screening runs through Dilisense's consolidated database and
 * only when the step runs. Runs paid over x402 store no per-step record and
 * belong to no account, so the record and access/erasure texts now name
 * API-key runs. seed-solutions.ts now writes texts that say only
 * that; this block delivers the same change to the live rows.
 *
 * Two statements, both guarded on the exact text they change, so a later
 * edit is never overwritten and a second run writes 0 rows:
 *  1. drop the SOC 2 and EU AI Act Article 14 elements (matched on reference
 *     and exact text); a row left with no element becomes [], never NULL;
 *  2. rewrite straleProvides of seven texts, element by element, keeping
 *     array order.
 * The "from" strings are the texts read from GET /v1/solutions on 2026-12-19
 * (SOC 2 row on 36 solutions, the others on 14 to 36) and equal what
 * seed-solutions.ts wrote before this change. Rows whose compliance_coverage
 * is NULL or not an array are never touched.
 *
 * Narrowing only (DEC-20260822-A part 2). solutions.updated_at is not
 * written (copy-only, as in blocks 0123, 0143 and 0154). At most 36 rows;
 * no bulk operation (DEC-20260504-B). Only strings are bound; no Date
 * reaches a sql template (DEC-20260504-A).
 */
export interface CoverageRemoval {
  reference: string;
  text: string;
}

export const COVERAGE_REMOVALS: readonly CoverageRemoval[] = [
  {
    reference: "Trust Service Criteria CC7.2 (SOC 2)",
    text: "Continuous quality monitoring with automated health tracking — supports audit trail documentation for SOC 2 reviews",
  },
  {
    reference: "Article 14",
    text: "Human oversight classification documented per step — demonstrates to regulators which steps involve AI decision-making and which are fully deterministic",
  },
];

export interface CoverageTextUpdate {
  from: string;
  to: string;
}

export const COVERAGE_TEXT_UPDATES: readonly CoverageTextUpdate[] = [
  {
    from: "Per-step timestamps, data sources, latency, schema validation, and input fingerprinting on every transaction",
    to: "Runs paid with an API key are recorded with their request time and each step's status and latency",
  },
  {
    from: "Provides detailed execution logging with per-step timestamps, data sources, and latency metrics beyond typical API audit trails",
    to: "Logs each run paid with an API key with its request time and each step's status and latency",
  },
  {
    from: "Logs AI involvement per step (LLM, algorithmic, or none)",
    to: "The audit view labels each step as algorithmic or AI-assisted",
  },
  {
    from: "Provides complete processing record with per-step data classifications and source documentation",
    to: "Provides a processing record with each step's source type and data source",
  },
  {
    from: "Automated screening against OFAC SDN, EU consolidated, and UN sanctions databases on every execution",
    to: "Screens against OFAC SDN, EU and UN sanctions lists, among others, through the Dilisense consolidated database whenever the sanctions step runs",
  },
  {
    from: "Every data point traced to its authoritative source with classification, timestamp, and AI involvement level",
    to: "The audit view names each step's data source and labels it algorithmic or AI-assisted",
  },
  {
    from: "Transaction data accessible via API and deletable via DELETE endpoint",
    to: "For API-key accounts, transaction data is accessible via API and deletable via DELETE endpoint",
  },
];

export async function runMigration0156_narrowSolutionComplianceCoverage(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();
  const rowCount = (res: unknown) => (res as { count?: number }).count ?? 0;

  const removals = sql.join(
    COVERAGE_REMOVALS.map((r) => sql`(${r.reference}, ${r.text})`),
    sql`, `,
  );
  const removed = rowCount(
    await tx.execute(sql`
      WITH r(reference, text) AS (VALUES ${removals})
      UPDATE solutions
         SET compliance_coverage = COALESCE((
               SELECT jsonb_agg(e ORDER BY ord)
                 FROM jsonb_array_elements(compliance_coverage) WITH ORDINALITY AS t(e, ord)
                WHERE NOT EXISTS (
                        SELECT 1 FROM r
                         WHERE r.reference = e ->> 'reference'
                           AND r.text = e ->> 'straleProvides')
             ), '[]'::jsonb)
       WHERE jsonb_typeof(compliance_coverage) = 'array'
         AND EXISTS (
               SELECT 1 FROM jsonb_array_elements(compliance_coverage) AS x(e)
                 JOIN r ON r.reference = e ->> 'reference' AND r.text = e ->> 'straleProvides')
    `),
  );

  const pairs = sql.join(
    COVERAGE_TEXT_UPDATES.map((u) => sql`(${u.from}, ${u.to})`),
    sql`, `,
  );
  const narrowed = rowCount(
    await tx.execute(sql`
      WITH v(from_text, to_text) AS (VALUES ${pairs})
      UPDATE solutions
         SET compliance_coverage = (
               SELECT jsonb_agg(
                        CASE WHEN v2.to_text IS NULL THEN e
                             ELSE jsonb_set(e, '{straleProvides}', to_jsonb(v2.to_text)) END
                        ORDER BY ord)
                 FROM jsonb_array_elements(compliance_coverage) WITH ORDINALITY AS t(e, ord)
                 LEFT JOIN v AS v2 ON v2.from_text = e ->> 'straleProvides'
             )
       WHERE jsonb_typeof(compliance_coverage) = 'array'
         AND EXISTS (
               SELECT 1 FROM jsonb_array_elements(compliance_coverage) AS x(e)
                 JOIN v ON v.from_text = e ->> 'straleProvides')
    `),
  );

  const total = removed + narrowed;
  return {
    block: "0156_narrowSolutionComplianceCoverage",
    outcome:
      total === 0
        ? "no change (compliance coverage already narrowed, or edited since)"
        : `solution compliance coverage narrowed (elements removed on ${removed}, text narrowed on ${narrowed})`,
    rows_affected: total,
    duration_ms: Date.now() - startedAt,
  };
}
