/**
 * Onboarding Gates — blocking validation for solution and capability changes.
 *
 * Gates 1, 3, 4a run as blocking checks before any solution or capability
 * write lands in the database.
 *
 * Escape hatch: per-call `ctx.skipGates: [{gate, reason}]` on
 * `validateCapability`. Replaces the old module-scoped
 * SKIP_ONBOARDING_GATES env var (DEC-20260420-K OQ-5, Cluster 2 Phase 2).
 * Benefits: per-capability granularity, audit-trailed reason string,
 * no production-env blast radius from an accidentally-set var.
 */

import { parseDataAccess } from "./data-access.js";
import { sql as sqlTag } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { capabilities, solutions, solutionSteps } from "../db/schema.js";
import { eq, inArray } from "drizzle-orm";
import { logWarn } from "./log.js";
import { unreadableRef } from "./solution-step-groups.js";
import type { Manifest } from "./capability-manifest-types.js";
import {
  getKnownAnswerFixtures,
  getKnownRateLimits,
  KNOWN_RATE_LIMIT_UNITS,
} from "./capability-manifest-types.js";
// Cluster 2 Phase 4a: canonical FIELD_CATEGORIES lives in its own module.
import {
  FIELD_CATEGORIES as AUTHORITY_FIELDS,
  decideFieldAuthority,
  AuthorityViolationError,
  valuesEqual,
} from "./capability-field-authority.js";

const INPUT_REF = /^\$input\.(.+)$/;
const STEP_REF = /^\$steps\[(\d+)\]\.(.+)$/;
const AUTO_INJECTED = new Set(["registration_number", "jurisdiction", "entity_name"]);

interface GateViolation {
  gate: string;
  severity: "error" | "warning";
  detail: string;
}

function parseSchema(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "string") { try { return JSON.parse(raw); } catch { return null; } }
  if (typeof raw === "object" && raw !== null) {
    try { return JSON.parse(JSON.stringify(raw)); } catch { return raw as Record<string, unknown>; }
  }
  return null;
}

/**
 * Validate a solution against all three gates.
 * Called before solution INSERT or UPDATE.
 *
 * @param solutionSlug - The solution being created/updated
 * @param inputSchema - The solution's input_schema
 * @param steps - The solution's step definitions, in step order
 * @returns Array of violations (empty = all gates pass)
 */
export async function validateSolution(
  solutionSlug: string,
  inputSchema: unknown,
  steps: Array<{ capabilitySlug: string; stepOrder: number; parallelGroup: number | null; inputMap: unknown }>,
): Promise<GateViolation[]> {
  const violations: GateViolation[] = [];
  const db = getDb();

  const parsedInputSchema = parseSchema(inputSchema) as { properties?: Record<string, unknown> } | null;
  const declaredInputFields = parsedInputSchema?.properties ? Object.keys(parsedInputSchema.properties) : [];

  // Load capability schemas for all referenced capabilities
  const capSlugs = [...new Set(steps.map((s) => s.capabilitySlug))];
  const capRows = capSlugs.length > 0
    ? await db.select({ slug: capabilities.slug, inputSchema: capabilities.inputSchema, outputSchema: capabilities.outputSchema })
        .from(capabilities).where(inArray(capabilities.slug, capSlugs))
    : [];
  const capSchemas = new Map<string, { input: Record<string, unknown> | null; output: Record<string, unknown> | null }>();
  for (const c of capRows) {
    capSchemas.set(c.slug, {
      input: parseSchema(c.inputSchema),
      output: parseSchema(c.outputSchema),
    });
  }

  // Build step output field map
  const stepOutputFields = new Map<number, Set<string>>();
  for (let i = 0; i < steps.length; i++) {
    const cap = capSchemas.get(steps[i].capabilitySlug);
    const props = (cap?.output as Record<string, unknown>)?.properties;
    stepOutputFields.set(i, props ? new Set(Object.keys(props as Record<string, unknown>)) : new Set());
  }

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const inputMap = parseInputMap(step.inputMap);

    for (const [destField, sourceExpr] of Object.entries(inputMap)) {
      // Gate 4a: the step must be able to read what it refers to when it runs.
      const unreadable = unreadableRef(steps, i, sourceExpr);
      if (unreadable) {
        violations.push({
          gate: "gate4a_step_ordering",
          severity: "error",
          detail: `${solutionSlug} step ${step.stepOrder} (${step.capabilitySlug}): '${destField}' reads ${sourceExpr}, but ${unreadable}`,
        });
      }
      if (sourceExpr === "$all_results") continue;

      // Gate 1: $input.X references
      const inputMatch = INPUT_REF.exec(sourceExpr);
      if (inputMatch) {
        const topField = inputMatch[1].split(/[.\[]/)[0];
        if (!declaredInputFields.includes(topField)) {
          violations.push({
            gate: "gate1_input_mapping",
            severity: "error",
            detail: `${solutionSlug} step ${step.stepOrder} (${step.capabilitySlug}): $input.${topField} not in solution input schema. Available: [${declaredInputFields.join(", ")}]`,
          });
        }
      }

      // Gate 4a: $steps[N].Y references
      const stepMatch = STEP_REF.exec(sourceExpr);
      if (stepMatch) {
        const refIdx = parseInt(stepMatch[1], 10);
        const refField = stepMatch[2].split(/[.\[]/)[0];

        // Field exists in referenced step's output
        const refFields = stepOutputFields.get(refIdx);
        if (refFields && refFields.size > 0 && !refFields.has(refField)) {
          violations.push({
            gate: "gate4a_step_ref",
            severity: "error",
            detail: `${solutionSlug} step ${step.stepOrder} (${step.capabilitySlug}): $steps[${refIdx}].${refField} not in ${steps[refIdx]?.capabilitySlug} output schema`,
          });
        }
      }
    }
  }

  return violations;
}

/**
 * Validate a capability's schema coherence.
 * Called before capability INSERT or schema UPDATE.
 *
 * @param slug - Capability slug
 * @param inputSchema - The capability's input_schema
 * @returns Array of violations
 */
export function validateCapabilitySchema(
  slug: string,
  inputSchema: unknown,
): GateViolation[] {
  const violations: GateViolation[] = [];
  const parsed = parseSchema(inputSchema) as {
    type?: string;
    required?: string[];
    properties?: Record<string, unknown>;
  } | null;

  if (!parsed || typeof parsed !== "object") {
    violations.push({
      gate: "gate3_schema_coherence",
      severity: "error",
      detail: `${slug}: input_schema is null or not an object`,
    });
    return violations;
  }

  const properties = parsed.properties ? Object.keys(parsed.properties) : [];
  const required = Array.isArray(parsed.required) ? parsed.required : [];

  for (const field of required) {
    if (!properties.includes(field)) {
      violations.push({
        gate: "gate3_schema_coherence",
        severity: "error",
        detail: `${slug}: required field '${field}' not in properties. Properties: [${properties.join(", ")}]`,
      });
    }
  }

  return violations;
}

/**
 * Run all gates and throw if any violations found.
 * Call this before writing to the database.
 */
export function enforceGates(violations: GateViolation[]): void {
  const errors = violations.filter((v) => v.severity === "error");
  if (errors.length === 0) return;

  const messages = errors.map((v) => `[${v.gate}] ${v.detail}`);
  throw new Error(
    `Onboarding gate check failed (${errors.length} violation${errors.length > 1 ? "s" : ""}):\n` +
    messages.join("\n"),
  );
}

/**
 * Gate 1: Structural validation (blocking at insert time).
 * Checks 1-12 from validate-capability.ts — the subset that can run
 * before fixtures/limitations exist. Checks 13-16 (test suites,
 * limitations, field reliability, Gate 5) remain post-insert.
 */

// Cluster 2 Phase 1 (F-B-007): these three enums were previously duplicated
// between scripts/onboard.ts (pre-insert validateManifest) and this module
// (post-insert validateCapabilityStructure). Exported now as the single
// canonical source; onboard.ts imports rather than redeclaring.
export const VALID_CATEGORIES = [
  "company-data", "compliance", "developer-tools", "finance",
  "data-processing", "web-scraping", "monitoring", "validation",
  "data-extraction", "legal-regulatory", "file-conversion",
  "agent-tooling", "competitive-intelligence", "content-writing",
  "document-extraction", "financial", "media", "security",
  "text-processing", "trade", "utility", "web-intelligence", "web3",
];

// Includes `null` to accept capabilities that haven't declared a tag yet.
// Phase 5 (Cluster 2 design) removes the null option once detectTransparencyTag
// heuristic is deleted and transparency_tag becomes required at authoring time.
export const VALID_TRANSPARENCY_TAGS = ["algorithmic", "ai_generated", "mixed", null];

export const VALID_MAINTENANCE_CLASSES = [
  "free-stable-api",
  "commercial-stable-api",
  "pure-computation",
  "scraping-stable-target",
  "scraping-fragile-target",
  "requires-domain-expertise",
];

// SA.2b (F-A-003, F-A-009): canonical PII category taxonomy. Declared
// per-capability in manifest as `personal_data_categories: string[]`.
// Enforced by validateCapabilityStructure (DB-row re-validation) and by
// validateManifest() in scripts/onboard.ts (pre-insert authoring gate).
export const PII_CATEGORY_ENUM = [
  "name",
  "email",
  "phone",
  "address",
  "date_of_birth",
  "government_id",
  "financial",
  "professional",
  "behavioral",
  "biometric",
  "health",
  "sensitive_special",
  // Added 2026-04-30 to cover sanctions/PEP screening manifests.
  // `nationality` is country-of-citizenship; `political_affiliation`
  // is an Art. 9 special-category attribute for PEP records.
  "nationality",
  "political_affiliation",
] as const;

export type PiiCategory = typeof PII_CATEGORY_ENUM[number];

// Bucket C — GDPR Art. 22 classification. Optional in manifest YAML;
// omitted = `data_lookup` (the safe default — non-decision-supporting
// data). Set explicitly to `screening_signal` (e.g. sanctions-check,
// pep-check, adverse-media-check, insolvency-check) when the
// capability produces matches/findings the customer uses to decide,
// or `risk_synthesis` (e.g. risk-narrative-generate) when the
// capability is itself an AI synthesis producing a recommendation.
// Surfaced in the audit body's gdpr block per cert-audit Bucket C.
export const VALID_GDPR_ART_22_CLASSIFICATIONS = [
  "data_lookup",
  "screening_signal",
  "risk_synthesis",
] as const;
export type Art22Classification = typeof VALID_GDPR_ART_22_CLASSIFICATIONS[number];

export function validateCapabilityStructure(cap: {
  slug: string;
  name: string | null;
  description: string | null;
  category: string;
  priceCents: number;
  isFreeTier: boolean | null;
  inputSchema: unknown;
  outputSchema: unknown;
  dataSource: string | null;
  dataClassification: string | null;
  transparencyTag: string | null;
  maintenanceClass: string | null;
  processesPersonalData?: boolean | null;
  personalDataCategories?: string[] | null;
  // Bucket C — optional; default 'data_lookup' applied at the DB layer.
  gdprArt22Classification?: string | null;
  // Per DEC-20260503-A — marketplace surfacing flag. NOT NULL with DB
  // default true; reason required only when explicitly set false.
  marketplaceEligible?: boolean | null;
  marketplaceEligibleReason?: string | null;
}): GateViolation[] {
  const violations: GateViolation[] = [];

  // Check 3: Name is not empty
  if (!cap.name || cap.name.trim().length === 0) {
    violations.push({ gate: "gate1_structure", severity: "error", detail: `${cap.slug}: name is null or empty` });
  }

  // Check 4: Slug matches URL-safe pattern
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(cap.slug)) {
    violations.push({ gate: "gate1_structure", severity: "error", detail: `${cap.slug}: slug is not URL-safe (expected lowercase, hyphens, no spaces)` });
  }

  // Check 5: Description >= 20 chars
  if (!cap.description || cap.description.trim().length < 20) {
    violations.push({ gate: "gate1_structure", severity: "error", detail: `${cap.slug}: description is ${cap.description?.length ?? 0} chars (minimum 20)` });
  }

  // Check 6: Category is valid
  if (!VALID_CATEGORIES.includes(cap.category)) {
    violations.push({ gate: "gate1_structure", severity: "error", detail: `${cap.slug}: category '${cap.category}' not valid. Options: ${VALID_CATEGORIES.join(", ")}` });
  }

  // Check 7: Price is valid
  const priceOk = cap.isFreeTier ? cap.priceCents >= 0 : cap.priceCents > 0;
  if (!priceOk) {
    violations.push({ gate: "gate1_structure", severity: "error", detail: `${cap.slug}: priceCents is ${cap.priceCents} (must be > 0 for non-free-tier)` });
  }

  // Check 8: Input schema is valid
  const inputParsed = parseSchema(cap.inputSchema);
  if (!inputParsed || (inputParsed as any).type !== "object") {
    violations.push({ gate: "gate1_structure", severity: "error", detail: `${cap.slug}: inputSchema missing type:object or not parseable` });
  }

  // Check 9: Output schema is valid
  const outputParsed = parseSchema(cap.outputSchema);
  if (!outputParsed || (outputParsed as any).type !== "object") {
    violations.push({ gate: "gate1_structure", severity: "error", detail: `${cap.slug}: outputSchema missing type:object or not parseable` });
  }

  // Check 10: Data source is not empty
  if (!cap.dataSource || cap.dataSource.trim().length === 0) {
    violations.push({ gate: "gate1_structure", severity: "error", detail: `${cap.slug}: dataSource is null or empty` });
  }

  // Check 12: Transparency tag is valid
  if (!VALID_TRANSPARENCY_TAGS.includes(cap.transparencyTag)) {
    violations.push({ gate: "gate1_structure", severity: "error", detail: `${cap.slug}: transparencyTag '${cap.transparencyTag}' not valid. Options: algorithmic, ai_generated, mixed, null` });
  }

  // Check 13: maintenance_class is required and valid
  if (!cap.maintenanceClass || !VALID_MAINTENANCE_CLASSES.includes(cap.maintenanceClass)) {
    violations.push({
      gate: "gate1_structure",
      severity: "error",
      detail: `${cap.slug}: maintenance_class is required. Choose from: ${VALID_MAINTENANCE_CLASSES.join(", ")}`,
    });
  }

  // Check 14 (SA.2b F-A-003, F-A-009): PII classification required.
  // Blocking for capabilities onboarded post-SA.2b.b. Pre-existing rows
  // with NULL values are grandfathered via runtime fallback until SA.2b.c.
  // This gate fires on re-validation (e.g. manifest re-application); the
  // authoring-time gate lives in scripts/onboard.ts:validateManifest().
  if (cap.processesPersonalData === undefined) {
    violations.push({
      gate: "gate1_structure",
      severity: "error",
      detail: `${cap.slug}: processes_personal_data is required. Declare 'false' for pure-algorithmic or infrastructure capabilities; 'true' with populated personal_data_categories for anything processing user-identifiable data at any stage.`,
    });
  }

  if (cap.personalDataCategories && cap.personalDataCategories.length > 0) {
    for (const cat of cap.personalDataCategories) {
      if (!(PII_CATEGORY_ENUM as readonly string[]).includes(cat)) {
        violations.push({
          gate: "gate1_structure",
          severity: "error",
          detail: `${cap.slug}: personal_data_categories entry '${cat}' is not in the canonical taxonomy. Allowed: ${PII_CATEGORY_ENUM.join(", ")}`,
        });
      }
    }
    if (cap.processesPersonalData === false) {
      violations.push({
        gate: "gate1_structure",
        severity: "error",
        detail: `${cap.slug}: personal_data_categories is populated but processes_personal_data is false. Either set processes_personal_data: true, or clear the categories.`,
      });
    }
  }

  // Check 15 (Bucket C): Art. 22 classification, when set, must be one
  // of the canonical values. Missing/null is allowed — the DB layer
  // applies the 'data_lookup' default. Surfacing as a gate failure on
  // unknown values keeps the manifest schema disciplined as new
  // compliance capabilities ship.
  if (
    cap.gdprArt22Classification != null &&
    !(VALID_GDPR_ART_22_CLASSIFICATIONS as readonly string[]).includes(cap.gdprArt22Classification)
  ) {
    violations.push({
      gate: "gate1_structure",
      severity: "error",
      detail: `${cap.slug}: gdpr_art_22_classification '${cap.gdprArt22Classification}' is not valid. Options: ${VALID_GDPR_ART_22_CLASSIFICATIONS.join(", ")} (or omit for the 'data_lookup' default).`,
    });
  }

  // Check 16 (DEC-20260503-A): marketplace_eligible cross-field rule.
  // Mirrors the validateManifest gate for DB-row re-validation: when a
  // capability is explicitly hidden from the strale.dev marketplace, an
  // operator-readable rationale is required. See CLASSIFICATION.md for
  // the cost-shape, maintenance-burden, and ToS-posture criteria.
  if (cap.marketplaceEligible === false) {
    const reason = cap.marketplaceEligibleReason;
    if (!reason || typeof reason !== "string" || reason.trim().length === 0) {
      violations.push({
        gate: "gate1_structure",
        severity: "error",
        detail: `${cap.slug}: marketplace_eligible_reason is required and must be non-empty when marketplace_eligible is false. See manifests/CLASSIFICATION.md.`,
      });
    }
  }

  return violations;
}

/**
 * Gate 4b: Solution dry-run composition check (DEC-20260409-D Layer B).
 * Threads mock outputs through the step chain to catch composition failures.
 */
export { runSolutionDryRun, retrospectiveSolutionDryRun } from "./gate4b-solution-dryrun.js";

/**
 * Gate 5: Path coverage enforcement (DEC-20260411-B).
 * Checks that multi-path capabilities have fixtures for all entry points.
 * Called after fixture generation, since it requires fixtures to exist.
 */
export { runGate5, retrospectiveCheck } from "./gate5-path-coverage.js";

function parseInputMap(raw: unknown): Record<string, string> {
  if (!raw) return {};
  if (typeof raw === "string") {
    try { return JSON.parse(raw); } catch { return {}; }
  }
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      result[k] = typeof v === "string" ? v : String(v);
    }
    return result;
  }
  return {};
}

// ─── Cluster 2 Phase 2: validateManifest + validateCapability orchestrator ──
//
// validateManifest was previously in scripts/onboard.ts. Moved here (unchanged
// body) so the src-local orchestrator can call it without a scripts->src
// cross-boundary import that the build-scope tsconfig doesn't allow.

/**
 * Gate 1 (manifest): authoring-time, pre-insert validation of a YAML manifest.
 * Returns a list of error message strings (empty = pass).
 */
export function validateManifest(m: Manifest, discover: boolean): string[] {
  const errors: string[] = [];

  if (!m.slug || typeof m.slug !== "string") errors.push("slug is required");
  if (!m.name || typeof m.name !== "string") errors.push("name is required");
  if (!m.description || m.description.length < 20) errors.push("description must be >= 20 chars");
  if (!m.category) errors.push("category is required");
  if (m.price_cents == null || (m.price_cents < 0)) errors.push("price_cents must be >= 0");
  if (!m.input_schema || typeof m.input_schema !== "object") errors.push("input_schema is required");
  if (!m.output_schema || typeof m.output_schema !== "object") errors.push("output_schema is required");
  if (!m.data_source) errors.push("data_source is required");
  if (!m.data_source_type) errors.push("data_source_type is required");

  // maintenance_class is required for new capabilities
  if (!m.maintenance_class || !VALID_MAINTENANCE_CLASSES.includes(m.maintenance_class)) {
    errors.push(`maintenance_class is required. Choose from: ${VALID_MAINTENANCE_CLASSES.join(", ")}`);
  }

  // Data-access lane and acquisition method (DEC-20261023-A). Presence on
  // every active manifest is enforced by data-access-manifests.test.ts; here
  // the block is checked whenever it is present.
  if (m.data_access !== undefined) {
    const access = parseDataAccess(m.data_access);
    if (!access.ok) errors.push(...access.errors);
  }

  // Slug pattern
  if (m.slug && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(m.slug)) {
    errors.push("slug must be lowercase alphanumeric with hyphens");
  }

  // Schema structure
  if (m.input_schema && ((m.input_schema as any).type !== "object" || !m.input_schema.properties)) {
    errors.push("input_schema must have type:'object' and properties");
  }
  if (m.output_schema && ((m.output_schema as any).type !== "object" || !m.output_schema.properties)) {
    errors.push("output_schema must have type:'object' and properties");
  }

  // Test fixtures — in --discover mode, expected_fields can be empty.
  // known_answer accepts either a single fixture object (legacy shape) or
  // an array of fixtures, one per entry point (Gate 5 multi-path coverage,
  // DEC-20260411-B) — getKnownAnswerFixtures() normalizes both to an array.
  const knownAnswerEntries = getKnownAnswerFixtures(m);
  if (!discover) {
    if (knownAnswerEntries.length === 0) {
      errors.push("test_fixtures.known_answer.input is required");
    } else {
      knownAnswerEntries.forEach((entry, i) => {
        const label = knownAnswerEntries.length > 1 ? ` [known_answer entry ${i + 1}]` : "";
        if (!entry?.input) {
          errors.push(`test_fixtures.known_answer.input is required${label}`);
        }
        if (!entry?.expected_fields?.length) {
          errors.push(`test_fixtures.known_answer.expected_fields must have at least 1 entry${label}`);
        }
      });
    }
  } else {
    // In discover mode, we need at least health_check_input or known_answer.input
    if (!m.test_fixtures?.health_check_input && knownAnswerEntries.length === 0) {
      errors.push("--discover requires test_fixtures.health_check_input or test_fixtures.known_answer.input");
    }
  }

  // Field reliability — in --discover mode, can be empty (will be generated)
  if (!discover) {
    if (!m.output_field_reliability || Object.keys(m.output_field_reliability).length === 0) {
      errors.push("output_field_reliability must have at least 1 field");
    }
  }

  // Limitations
  if (!m.limitations || m.limitations.length === 0) {
    errors.push("at least 1 limitation is required");
  }

  // SA.2b (F-A-003, F-A-009): PII classification required for authoring-time
  // validation. Gate mirrored in validateCapabilityStructure for DB-row
  // re-validation.
  //
  // F-B-008 (Cluster 2 Phase 3 C1): treat `null` the same as `undefined`.
  // YAML `processes_personal_data: null` previously slipped through this
  // `=== undefined` check and hit the INSERT as explicit NULL, violating
  // the schema's NOT NULL constraint with an opaque Drizzle/Postgres error.
  // Now blocks at the gate with a clear message; persistence layer also
  // omits null from the INSERT values as defense-in-depth.
  if (m.processes_personal_data === undefined || m.processes_personal_data === null) {
    errors.push(
      "processes_personal_data is required (boolean). Declare 'false' for pure-algorithmic or infrastructure capabilities; 'true' with populated personal_data_categories for anything processing user-identifiable data at any stage.",
    );
  }
  if (Array.isArray(m.personal_data_categories)) {
    for (const cat of m.personal_data_categories) {
      if (!(PII_CATEGORY_ENUM as readonly string[]).includes(cat)) {
        errors.push(`personal_data_categories entry '${cat}' is not in the canonical taxonomy. Allowed: ${PII_CATEGORY_ENUM.join(", ")}`);
      }
    }
    if (m.processes_personal_data === false && m.personal_data_categories.length > 0) {
      errors.push("personal_data_categories is populated but processes_personal_data is false. Either set processes_personal_data: true, or clear the categories.");
    }
  }

  // known_rate_limit — vendor rate-limit citation(s) (Block 0082
  // follow-up). Optional field; only its *shape* is validated here
  // (authoring-time, per-manifest gate). Cross-field consistency against
  // cost_class/quota_cap is deliberately NOT checked here — that's
  // check-cost-class-coherence.mjs's job (a repo-wide CI lint that also
  // has to catch drift in manifests nobody re-ran onboard.ts against),
  // not this per-manifest authoring gate. Single object or array (a
  // capability touching multiple throttled vendors) — see
  // getKnownRateLimits()'s doc comment for the full split rationale.
  const rateLimitEntries = getKnownRateLimits(m);
  rateLimitEntries.forEach((rl, i) => {
    const label = rateLimitEntries.length > 1 ? ` [known_rate_limit entry ${i + 1}]` : "";
    if (typeof rl.value !== "number" || !Number.isFinite(rl.value) || rl.value <= 0) {
      errors.push(`known_rate_limit.value must be a positive number${label}`);
    }
    if (!(KNOWN_RATE_LIMIT_UNITS as readonly string[]).includes(rl.unit)) {
      errors.push(`known_rate_limit.unit '${rl.unit}' is not valid. Options: ${KNOWN_RATE_LIMIT_UNITS.join(", ")}${label}`);
    }
    if (!rl.source_url || typeof rl.source_url !== "string" || !/^https?:\/\//.test(rl.source_url)) {
      errors.push(`known_rate_limit.source_url is required and must be an http(s) URL (the vendor doc page the number was read from)${label}`);
    }
  });

  // Per DEC-20260503-A — marketplace_eligible cross-field rule.
  // Field is optional; omitted/undefined → DB default true applies.
  // When the manifest explicitly sets false, a non-empty rationale is
  // required so future operators can audit why the capability is hidden
  // from strale.dev. See CLASSIFICATION.md (capability onboarding dir)
  // for the cost-shape, maintenance-burden, and ToS-posture criteria.
  if (m.marketplace_eligible === false) {
    const reason = m.marketplace_eligible_reason;
    if (!reason || typeof reason !== "string" || reason.trim().length === 0) {
      errors.push(
        "marketplace_eligible_reason is required and must be non-empty when marketplace_eligible is false. " +
          "See manifests/CLASSIFICATION.md for the cost-shape, " +
          "maintenance-burden, and ToS-posture criteria.",
      );
    }
  }

  return errors;
}

// ─── Orchestrator (Cluster 2 Phase 2, F-B-006) ─────────────────────────────

export type ValidationMode = "insert" | "backfill";
export type CapabilitySource = "manifest" | "seed" | "api";

export interface ValidationContext {
  mode: ValidationMode;
  source: CapabilitySource;
  /** Per-call gate skips with an audit-trailed reason. Replaces
   *  SKIP_ONBOARDING_GATES env var (OQ-5 / DEC-20260420-K). */
  skipGates?: Array<{ gate: string; reason: string }>;
  /** In `--discover` mode the authoring requires relaxed expected_fields
   *  presence. Forwarded to validateManifest. */
  discover?: boolean;
}

export interface GateWarning {
  gate: string;
  detail: string;
}

/**
 * Shape of the row returned by `SELECT * FROM capabilities` (camelCase
 * per Drizzle). Used for existing-row comparison in backfill mode.
 */
export type CapabilityRow = Record<string, unknown> & { slug: string };

export interface ValidationResult {
  violations: GateViolation[];
  warnings: GateWarning[];
  /** Post-normalization view of the candidate. Phase 2 returns the manifest
   *  as-is; Phase 3 (persistCapability) adds default merging, enum casts,
   *  and null->undefined conversions per design Section 3.4. */
  normalized: Manifest;
}

export class GateViolationError extends Error {
  constructor(public readonly violations: GateViolation[]) {
    super(
      `Onboarding gate failed (${violations.length} violation${violations.length === 1 ? "" : "s"}):\n` +
        violations.map((v) => `  [${v.gate}] ${v.detail}`).join("\n"),
    );
    this.name = "GateViolationError";
  }
}

// FIELD_CATEGORIES moved to capability-field-authority.ts (Phase 4a).
// Imported above as AUTHORITY_FIELDS. manifestFieldToDbField kept local —
// still used by the checkAuthorityDrift warning path below.
function manifestFieldToDbField(field: string): string {
  return field.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
}

/**
 * Phase 4a (DEC-20260421-E): authority-drift check upgraded to use the
 * canonical FIELD_CATEGORIES from capability-field-authority.ts.
 *
 * Returns warnings for db + hybrid-with-DB-set drifts (informational —
 * the normalizer's strip logic prevents the actual overwrite). Throws
 * AuthorityViolationError for manifest-canonical drifts (real bug —
 * manifest should be authoritative but DB drifted).
 */
function checkAuthorityDrift(
  manifest: Manifest,
  existing: CapabilityRow,
): GateWarning[] {
  const warnings: GateWarning[] = [];
  const manifestDrifts: Array<{ field: string; manifestValue: unknown; dbValue: unknown; reason: string }> = [];

  for (const field of Object.keys(AUTHORITY_FIELDS)) {
    const manifestVal = (manifest as unknown as Record<string, unknown>)[field];
    if (manifestVal === undefined) continue; // not declared

    const decision = decideFieldAuthority(field, manifestVal, existing);
    const entry = AUTHORITY_FIELDS[field];

    switch (decision.action) {
      case "strip-db":
      case "strip-hybrid-dbset": {
        const dbField = manifestFieldToDbField(field);
        const dbVal = existing[dbField];
        if (!valuesEqual(manifestVal, dbVal)) {
          warnings.push({
            gate: "authority",
            detail: `${field} is ${entry?.category ?? "?"}-canonical; manifest value ${JSON.stringify(manifestVal)} differs from DB value ${JSON.stringify(dbVal)} — DB value preserved (slug=${manifest.slug}). Manifest value will be stripped from the backfill payload.`,
          });
        }
        break;
      }
      case "violation-manifest":
        manifestDrifts.push({
          field,
          manifestValue: decision.manifestValue,
          dbValue: decision.dbValue,
          reason: entry?.reason ?? "(no reason registered)",
        });
        break;
      default:
        // keep / keep-hybrid-dbnull / unknown: no warning needed here
        break;
    }
  }

  if (manifestDrifts.length > 0) {
    throw new AuthorityViolationError(manifestDrifts);
  }

  return warnings;
}

/**
 * Single entry point for capability validation (Cluster 2 Phase 2).
 *
 * Orchestrates the three existing gate functions:
 *   - gate1_manifest  (validateManifest): authoring-time YAML shape check
 *   - gate1_structure (validateCapabilityStructure): DB-row re-validation
 *   - gate3_schema    (validateCapabilitySchema): required ⊆ properties
 *
 * Plus authority-drift warnings when mode === 'backfill' and an existing
 * row is present.
 *
 * Callers:
 *   - scripts/onboard.ts (Phase 2): manifest path
 *   - src/lib/capability-onboarding.ts (Phase 3): seed + CLI post-insert
 *     hook path; deferred because that pathway currently operates on
 *     DB-row shape, and unifying shape semantics is a Phase 3 concern
 *     coupled with persistCapability.
 */
export async function validateCapability(
  candidate: Manifest,
  existing: CapabilityRow | null,
  ctx: ValidationContext,
): Promise<ValidationResult> {
  const violations: GateViolation[] = [];
  const warnings: GateWarning[] = [];
  const skipSet = new Map((ctx.skipGates ?? []).map((s) => [s.gate, s.reason] as const));

  // Emit a skip-warning per-call per-gate (SD-4 semantics: no dedup).
  for (const [gate, reason] of skipSet) {
    logWarn(
      "gate-skipped",
      "gate-skipped by ctx.skipGates",
      {
        gate,
        reason,
        slug: candidate.slug,
        source: ctx.source,
        mode: ctx.mode,
      },
    );
  }

  // Gate 1 manifest (authoring-time)
  if (!skipSet.has("gate1_manifest")) {
    const manifestErrors = validateManifest(candidate, ctx.discover ?? false);
    for (const detail of manifestErrors) {
      violations.push({ gate: "gate1_manifest", severity: "error", detail });
    }
  }

  // Gate 3 schema coherence (required ⊆ properties) — runs on the
  // candidate's input_schema regardless of mode.
  if (!skipSet.has("gate3_schema")) {
    const schemaViolations = validateCapabilitySchema(candidate.slug, candidate.input_schema);
    violations.push(...schemaViolations);
  }

  // Authority-drift warnings (Phase 2: log only; Phase 4: preservation
  // enforcement). Only meaningful in backfill against an existing row.
  if (existing && ctx.mode === "backfill") {
    warnings.push(...checkAuthorityDrift(candidate, existing));
  }

  // gate1_structure is intentionally NOT invoked here in Phase 2: it's
  // the post-insert DB-row re-validation that runs from capability-
  // onboarding.ts (seed hook path). The CLI path has no committed row
  // to re-validate until Phase 3 adds persistCapability.

  // Normalization: Phase 2 returns the manifest as-is. Phase 3 expands.
  const normalized = candidate;

  return { violations, warnings, normalized };
}
