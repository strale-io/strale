import { sql } from "drizzle-orm";
import type { KnownAnswerCheck } from "../../lib/known-answer-checks.js";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0190 — give seven free company registers their scheduled tests
 * (2026-12-23).
 *
 * All seven were classed `paid_prepaid` because free text goes through a
 * Claude call that picks out the company name, so the guarded executor refused
 * every scheduled test. The register lookup itself is free and a registration
 * number never reaches the paid step (free-registry-number-path.test.ts);
 * lib/paid-call-guard.ts refuses a paid call inside a test run whatever the
 * class.
 *
 * 1. Reclassify, guarded on the class still being `paid_prepaid`.
 * 2. Make their suites eligible. Block 0069 derives that at every boot but has
 *    already run by now. `updated_at` is left alone, as 0069 does: it means
 *    "suite edited" and would discard baselines.
 * 3. Add the known-answer suites the manifests declare and the database lacks:
 *    the registration-number inputs and three companies known to have failed.
 *    An existing suite with the same name or the same input is never touched.
 *
 * A database without these capabilities gets the same values from the
 * manifests when they are onboarded. The data below repeats the manifests
 * because a block cannot read them at deploy time;
 * startup-migration-0190.pglite.test.ts holds the two equal.
 */
interface FreeRegistry {
  slug: string;
  /** Daily ceiling where the register documents a limit; null = free_unlimited. */
  quotaCap: number | null;
}

export const FREE_REGISTRIES: readonly FreeRegistry[] = [
  { slug: "norwegian-company-data", quotaCap: null },
  { slug: "finnish-company-data", quotaCap: null },
  { slug: "estonian-company-data", quotaCap: null },
  { slug: "french-company-data", quotaCap: 600 },
  { slug: "uk-company-data", quotaCap: 600 },
  { slug: "cz-company-data", quotaCap: 600 },
  { slug: "us-company-data", quotaCap: 600 },
];

interface RegistrySuite {
  slug: string;
  testName: string;
  input: Record<string, string>;
  checks: readonly KnownAnswerCheck[];
}

const present = (...fields: string[]): KnownAnswerCheck[] =>
  fields.map((field) => ({ field, operator: "not_null" }));
/** Present, and text. */
const text = (...fields: string[]): KnownAnswerCheck[] =>
  fields.flatMap((field) => [{ field, operator: "not_null" }, { field, operator: "type", value: "string" }]);

export const REGISTRY_SUITES: readonly RegistrySuite[] = [
  {
    slug: "norwegian-company-data",
    testName: "norwegian-company-data-known-answer-2",
    input: { org_number: "923609016" },
    checks: [
      { field: "org_number", operator: "equals", value: "923609016" },
      { field: "company_name", operator: "contains", value: "EQUINOR" },
    ],
  },
  {
    // Deleted from the register.
    slug: "norwegian-company-data",
    testName: "norwegian-company-data-known-answer-3",
    input: { org_number: "994387057" },
    checks: [
      { field: "org_number", operator: "equals", value: "994387057" },
      { field: "status", operator: "equals", value: "deleted" },
    ],
  },
  {
    slug: "finnish-company-data",
    testName: "finnish-company-data-known-answer-2",
    input: { business_id: "0112038-9" },
    checks: [
      { field: "business_id", operator: "equals", value: "0112038-9" },
      { field: "company_name", operator: "contains", value: "Nokia" },
      { field: "status", operator: "not_null" },
    ],
  },
  {
    slug: "estonian-company-data",
    testName: "estonian-company-data-known-answer",
    input: { registry_code: "17449106" },
    checks: [
      ...text("status", "address", "company_name", "business_type"),
      { field: "jurisdiction", operator: "equals", value: "EE" },
    ],
  },
  {
    // In liquidation.
    slug: "estonian-company-data",
    testName: "estonian-company-data-known-answer-2",
    input: { registry_code: "16157985" },
    checks: [
      { field: "registry_code", operator: "equals", value: "16157985" },
      { field: "status", operator: "in", values: ["in_liquidation", "in_bankruptcy", "deleted"] },
    ],
  },
  {
    slug: "french-company-data",
    testName: "french-company-data-known-answer",
    input: { siren: "542051180" },
    checks: [...present("company_name"), ...text("siren", "siret", "status", "address")],
  },
  {
    slug: "uk-company-data",
    testName: "uk-company-data-known-answer",
    input: { company_number: "00445790" },
    checks: text("status", "address", "company_name", "business_type"),
  },
  {
    slug: "cz-company-data",
    testName: "cz-company-data-known-answer",
    input: { ico: "00177041" },
    checks: present(
      "ico", "company_name", "address", "legal_form_code", "vat_number", "nace_codes",
      "registration_date", "last_updated", "status", "primary_source", "jurisdiction",
    ),
  },
  {
    // In liquidation.
    slug: "cz-company-data",
    testName: "cz-company-data-known-answer-2",
    input: { ico: "01485377" },
    checks: [
      { field: "ico", operator: "equals", value: "01485377" },
      { field: "status", operator: "in", values: ["liquidation", "insolvency", "dissolved"] },
    ],
  },
  {
    slug: "us-company-data",
    testName: "us-company-data-known-answer",
    input: { company: "320193" },
    checks: present("company_name"),
  },
];

const count = (res: unknown) => (res as { count?: number }).count ?? 0;

export async function runMigration0190_freeRegistryScheduledTests(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();
  const registries = JSON.stringify(FREE_REGISTRIES.map((r) => ({ slug: r.slug, quota_cap: r.quotaCap })));

  const reclassified = count(await tx.execute(sql`
    UPDATE capabilities AS c
       SET cost_class = CASE WHEN v.quota_cap IS NULL THEN 'free_unlimited' ELSE 'free_quota' END,
           quota_window = CASE WHEN v.quota_cap IS NULL THEN 'none' ELSE 'daily' END,
           quota_cap = v.quota_cap,
           quota_reset_dom = NULL,
           updated_at = NOW()
      FROM jsonb_to_recordset(${registries}::jsonb) AS v(slug text, quota_cap integer)
     WHERE c.slug = v.slug
       AND c.cost_class = 'paid_prepaid'
  `));

  const eligible = count(await tx.execute(sql`
    UPDATE test_suites AS ts
       SET scheduled_testing_eligible = true
      FROM capabilities c, jsonb_to_recordset(${registries}::jsonb) AS v(slug text)
     WHERE c.slug = v.slug
       AND ts.capability_slug = c.slug
       AND c.cost_class IN ('free_unlimited', 'free_quota')
       AND ts.scheduled_testing_eligible = false
  `));

  const suites = JSON.stringify(REGISTRY_SUITES.map((s) => ({
    slug: s.slug, test_name: s.testName, input: s.input, rules: { checks: s.checks },
  })));
  const added = count(await tx.execute(sql`
    INSERT INTO test_suites (
      capability_slug, test_name, test_type, input, validation_rules,
      active, schedule_tier, test_mode, scheduled_testing_eligible,
      estimated_cost_cents, external_cost_cents
    )
    SELECT v.slug, v.test_name, 'known_answer', v.input, v.rules,
           true, 'B', 'live', true, 0, 0
      FROM jsonb_to_recordset(${suites}::jsonb) AS v(slug text, test_name text, input jsonb, rules jsonb)
      JOIN capabilities c ON c.slug = v.slug
     WHERE c.cost_class IN ('free_unlimited', 'free_quota')
       AND NOT EXISTS (
         SELECT 1 FROM test_suites ts
          WHERE ts.capability_slug = v.slug
            AND ts.test_type = 'known_answer'
            AND (ts.test_name = v.test_name OR ts.input = v.input)
       )
  `));

  return {
    block: "0190_freeRegistryScheduledTests",
    outcome: `reclassified ${reclassified} register tool(s), made ${eligible} suite(s) eligible, added ${added} known-answer suite(s)`,
    rows_affected: reclassified + eligible + added,
    duration_ms: Date.now() - startedAt,
  };
}
