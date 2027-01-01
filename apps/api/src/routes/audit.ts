// Runtime audit record endpoint — GET /v1/audit/:transactionId?token=...
//
// Returns a composed record of a specific transaction: the runtime facts
// (timestamps, latency, fingerprint, transaction_id) from `transactions`,
// merged with the static compliance profile (data sources, AI involvement,
// regulatory mapping) derived from capability/solution metadata.
//
// This is intentionally distinct from the compliance profile endpoint:
//   /v1/internal/trust/capabilities/:slug/compliance-profile
//     → what a capability would produce (static, no transaction)
//   /v1/audit/:transactionId
//     → what a specific call actually produced (runtime, token-gated)
//
// Both paths share the ComplianceProfile fields so the UI doesn't have to
// rebuild them twice.
//
// F-0-009 Stage 2 gate: the integrity hash is computed asynchronously by
// jobs/integrity-hash-retry.ts, so this endpoint refuses to serve a
// composed audit until the row's hash is committed to the chain.
// Transactions in `compliance_hash_state = 'pending'` return 202 +
// Retry-After; transactions in `'failed'` return 503. Only `'complete'`
// falls through to profile composition below.

import { Hono } from "hono";
import { eq, and, isNull, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { getDb } from "../db/index.js";
import { transactions, capabilities } from "../db/schema.js";
import { rateLimitByIp } from "../lib/rate-limit.js";

import { verifyAuditToken } from "../lib/audit-token.js";
import { apiError } from "../lib/errors.js";
import {
  getCapabilityProfile,
  getSolutionProfile,
  type ComplianceProfile,
} from "../lib/compliance-profile.js";
import { ownModelDescription } from "../lib/audit-helpers.js";
import { isTransactionId } from "../lib/transaction-id.js";
import { isRowRedacted, redactionReasonText } from "./verify.js";
import type { AppEnv } from "../types.js";

export const auditRoute = new Hono<AppEnv>();

// MED-4: rate-limit /v1/audit/:id at 10 req/min per IP — same shape as
// /v1/verify/:id (verify.ts:26). Pre-fix the endpoint had no rate limit
// at all. Token-gated, but a leaked or about-to-expire token can be
// hammered, and every unauthenticated call hits getCapabilityProfile +
// getSolutionProfile (cost-amplification: each request triggers DB
// lookups against the capabilities/solutions tables and runs the
// regulatory-mapping builder). 10 req/min/IP is plenty for any
// legitimate compliance workflow; abuse traffic gets 429 + Retry-After.
// Counted in its own bucket: the catalogue, discovery and status endpoints allow
// 120 a minute in the shared one, so using them would use up this 10.
auditRoute.use("*", rateLimitByIp(10, 60_000, "audit"));

interface AuditStep {
  step: number;
  capability: string;
  data_source: string;
  data_source_url?: string;
  classification: string;
  transparency: "algorithmic" | "llm_assisted" | "ai_model";
  transparency_description: string;
  // CCO #2: latency_ms is OPTIONAL. Prior code computed
  // floor(totalLatency / total_steps) and presented it as measurement;
  // for a 12-step solution where step 1 timed out at 4500ms and the rest
  // returned in 1ms, every step rendered as ~375ms — concealing the exact
  // failure pattern an auditor needs to see. Now read from
  // audit_trail.steps[].latencyMs when present; OMITTED entirely when not,
  // rather than synthesised.
  latency_ms?: number;
  // Bundles only: what the stored trail says this step did in this run.
  // Omitted when the row holds no step results, and for single tools, whose
  // result is the transaction status.
  status?: "completed" | "failed" | "skipped" | "unavailable";
  schema_valid: boolean;
}

interface AuditRecord {
  type: "solution" | "capability";
  entity_name: string;
  entity_slug: string;
  transaction_id: string;
  timestamp_start: string;
  timestamp_end: string;
  latency_s: number;
  // Null for a bundle whose step results are not stored: nothing is known.
  sources_checked: number | null;
  ai_involvement: string;
  ai_steps_count: number;
  total_steps: number;
  // Bundles only. The transaction row says "completed" when any step worked,
  // so these say how many did. Null when the row holds no step results
  // (x402 runs, content removed after 90 days) and for single tools.
  steps_recorded: number | null;
  steps_completed: number | null;
  jurisdiction: string;
  processing_location: string;
  schema_validated: boolean;
  schema_steps_passed: number;
  input_fingerprint: string;
  compliance_refs: string[];
  // F-AUDIT-07: this is a BARE PATH (no token), intended as a reference
  // identifier for the compliance UI to render. Loading it directly
  // returns 401 because there's no auth token. The full token-bearing
  // URL is `compliance.shareable_url` on the POST /v1/do response (or
  // re-issued via POST /v1/transactions/:id/audit-token). Field renamed
  // from `audit_url` so a client doesn't store this thinking it's loadable
  // and then get confused when it 401s. The original field is kept on
  // the response for backwards-compat under the new key as well.
  audit_path: string;
  /** @deprecated Use audit_path. Kept for back-compat through 2026-10. */
  audit_url: string;
  steps: AuditStep[];
  // CRIT-2 + frontend §5 Data Governance: was hardcoded "No — public
  // company and infrastructure data only" in AuditRecord.tsx. Now derived
  // from the label the call stored when it ran, else from
  // capabilities.processes_personal_data (manifest-declared per
  // SA.2b.d migration 0050; NOT NULL across all 307 capabilities).
  personal_data_processed: boolean;
  personal_data_categories: string[];
  // CCO #1: source signals whether displayable fields came from the
  // hash-protected stored audit_trail/provenance (preferred) or were
  // recomposed from current capability metadata at render time
  // (legacy rows pre-buildFullAudit; informational, not hash-protected).
  // Customers can use this to distinguish what the chain actually
  // protects from what we're showing for convenience.
  source: "stored" | "derived" | "hybrid";
  // Cert-audit Y-8: at-execution-time transparency marker
  // (algorithmic | ai_generated | hybrid) the executor stamped on the
  // row. Was previously read from the DB and silently dropped; now
  // surfaced so auditors can see the executor's own assertion alongside
  // per-step transparency. Null on legacy rows that predate the column.
  transparency_marker: string | null;
  // Bucket C — GDPR Art. 22(2)/(3) disclosure. Tells the controller
  // (API caller) which Art. 22 obligations apply for this row, and
  // tells the data subject (whose data was processed) where to
  // exercise the right to obtain human intervention.
  gdpr: {
    /**
     * Per-capability classification:
     *   data_lookup      — factual data, not decision-supporting
     *   screening_signal — produces matches/findings the customer uses to decide
     *   risk_synthesis   — AI synthesis producing a recommendation
     */
    art_22_classification: "data_lookup" | "screening_signal" | "risk_synthesis";
    /** Plain-language description of what the classification means. */
    art_22_disclosure: string;
    /**
     * URL accepting POST { reason, contact_email?, affected_field? } for
     * the data subject to challenge a recorded transaction. Surfaced
     * regardless of classification (data subjects can dispute factual
     * data too) but the audit-page UI hides it for data_lookup rows.
     */
    dispute_endpoint: string;
    dispute_endpoint_method: "POST";
    /**
     * Brief reminder that the API caller is the controller, not Strale,
     * for the Art. 22 right itself — Strale provides the infrastructure
     * but the Art. 22 right runs against the controller.
     */
    controller_obligations: string;
  };
}

// Shape of audit_trail.steps[] as written by solution-execute.ts:buildInlineAudit.
// Capability-only rows (do.ts:buildFullAudit) don't have this field — they're
// always a single step with audit_trail.latency_ms at the top level.
interface StoredSolutionStep {
  index: number;
  capabilitySlug: string;
  status: string;
  latencyMs: number;
  error: string | null;
}

export function aiInvolvementLabel(
  profile: Pick<ComplianceProfile, "entity_slug" | "ai_involvement" | "ai_steps_count" | "total_steps"> & { data_sources: { slug: string }[] },
): string {
  const { ai_involvement: level, ai_steps_count: aiSteps, total_steps: total } = profile;
  const own = ownModelDescription(profile.entity_slug);
  if (own) return own;
  if (level === "none") return "None — fully algorithmic";
  // A bundle with a step that runs Strale's own model cannot say that every AI step is an LLM.
  const what = profile.data_sources.some((s) => ownModelDescription(s.slug)) ? "AI" : "an LLM";
  if (level === "fully_ai") return `Fully AI — every step uses ${what}`;
  return `Mixed — ${aiSteps}/${total} step${total === 1 ? "" : "s"} use${aiSteps === 1 ? "s" : ""} ${what}`;
}

export function transparencyDescription(slug: string, t: "algorithmic" | "ai_generated" | "mixed"): string {
  const own = ownModelDescription(slug);
  if (own) return own;
  if (t === "ai_generated") return "LLM generates or transforms the output";
  if (t === "mixed") return "LLM-assisted with algorithmic validation";
  return "Deterministic computation; no AI involved";
}

export function stepTransparency(src: { slug: string; transparency: string }): AuditStep["transparency"] {
  if (src.transparency === "algorithmic") return "algorithmic";
  return ownModelDescription(src.slug) ? "ai_model" : "llm_assisted";
}

export function stepClassification(src: { slug: string; type: string }): string {
  if (ownModelDescription(src.slug)) return "AI model run by Strale";
  if (src.type === "ai") return "AI-assisted extraction";
  if (src.type === "scrape") return "Web source";
  if (src.type === "computed") return "Deterministic computation";
  return "Public API";
}

function mapComplianceRefs(profile: ComplianceProfile): string[] {
  // Group by framework → unique "Framework (Art. X, Y, Z)" strings
  const byFramework = new Map<string, string[]>();
  for (const r of profile.regulatory_mapping) {
    if (!byFramework.has(r.framework)) byFramework.set(r.framework, []);
    const ref = r.reference.replace(/^Article\s+/, "Art. ");
    byFramework.get(r.framework)!.push(ref);
  }
  const out: string[] = [];
  for (const [framework, refs] of byFramework.entries()) {
    if (framework === "Audit Trail") continue; // platform-level, implicit
    out.push(`${framework} (${refs.join(", ")})`);
  }
  return out;
}

// CCO #1: extract step latencies from the stored audit_trail when available.
// Returns a map of capabilitySlug → latencyMs for solutions (multi-step),
// or a single { __single: latencyMs } entry for capability rows.
// Returns empty map when no stored timings exist (legacy rows or capability
// rows without buildFullAudit data).
// Exported for unit testing.
export function extractStoredStepLatencies(
  auditTrail: unknown,
  fallbackTotalLatencyMs: number | null,
): Map<string, number> {
  const out = new Map<string, number>();

  // Try audit_trail shapes first.
  if (auditTrail && typeof auditTrail === "object") {
    const at = auditTrail as Record<string, unknown>;

    // Solution shape: audit_trail.steps[] with capabilitySlug + latencyMs.
    if (Array.isArray(at.steps)) {
      for (const s of at.steps as StoredSolutionStep[]) {
        if (typeof s?.capabilitySlug === "string" && typeof s?.latencyMs === "number") {
          out.set(s.capabilitySlug, s.latencyMs);
        }
      }
      return out; // Even if empty steps[] — caller knows it's a solution row.
    }

    // Capability shape: top-level latency_ms on the audit_trail (buildFullAudit).
    // Single-step row — total latency IS step latency, no fabrication.
    if (typeof at.latency_ms === "number") {
      out.set("__single", at.latency_ms);
      return out;
    }
  }

  // Fall through to row-level latencyMs as last-resort. Correct ONLY for
  // single-step rows (i.e. capability rows; never for solutions, which always
  // have audit_trail.steps[] populated by buildInlineAudit). Legacy capability
  // rows that predate buildFullAudit hit this path.
  if (typeof fallbackTotalLatencyMs === "number") {
    out.set("__single", fallbackTotalLatencyMs);
  }
  return out;
}

const STEP_STATUSES = ["completed", "failed", "skipped", "unavailable"] as const;
type StepStatus = (typeof STEP_STATUSES)[number];

/** Each step's result as the bundle run stored it, or null when none is stored. */
export function extractStoredStepStatuses(auditTrail: unknown): Map<string, StepStatus> | null {
  const steps = (auditTrail as { steps?: unknown } | null | undefined)?.steps;
  if (!Array.isArray(steps) || steps.length === 0) return null;
  const out = new Map<string, StepStatus>();
  for (const s of steps as Partial<StoredSolutionStep>[]) {
    if (typeof s?.capabilitySlug !== "string") return null;
    const status = STEP_STATUSES.find((known) => known === s.status);
    if (!status) return null;
    out.set(s.capabilitySlug, status);
  }
  return out;
}

/**
 * The personal-data label a single-tool call stored when it ran, or null when
 * the row stores none (bundle runs, rows older than the field, redacted rows).
 * While a row stores its label, labelling the tool later does not change the
 * record. A row emptied after 90 days falls back to the tool's label of today.
 */
export function extractStoredPersonalData(
  auditTrail: unknown,
): { processed: boolean; categories: string[] } | null {
  const stored = (auditTrail as { compliance?: Record<string, unknown> } | null | undefined)?.compliance;
  if (typeof stored?.personal_data_processed !== "boolean") return null;
  const categories = stored.personal_data_categories;
  return {
    processed: stored.personal_data_processed,
    categories: Array.isArray(categories) ? categories.filter((c): c is string => typeof c === "string") : [],
  };
}

function composeAuditRecord(args: {
  transactionId: string;
  createdAt: Date;
  completedAt: Date | null;
  latencyMs: number | null;
  input: unknown;
  profile: ComplianceProfile;
  status: string;
  // CCO #1: stored audit_trail JSONB (the hash-protected snapshot from
  // execution time). Preferred over re-derived values from `profile`.
  auditTrail: unknown;
  // CCO #1: stored provenance. Carries source-attribution and
  // upstream-vendor disclosure that buildProvenance attached at exec time.
  provenance: unknown;
  // Stored at-time-of-execution data_jurisdiction. Preferred over the
  // profile's current value (which can drift if capabilities row metadata
  // was edited after the call ran).
  storedDataJurisdiction: string | null;
  storedTransparencyMarker: string | null;
  personalDataProcessed: boolean;
  personalDataCategories: string[];
}): AuditRecord {
  const {
    transactionId, createdAt, completedAt, latencyMs, input,
    profile, status, auditTrail, provenance,
    storedDataJurisdiction, storedTransparencyMarker,
    personalDataProcessed, personalDataCategories,
  } = args;
  const completed = completedAt ?? createdAt;
  const latencyS = Math.round(((latencyMs ?? 0) / 1000) * 10) / 10;

  // CCO #2: per-step latencies come from the stored audit_trail. If the
  // capability slug isn't in the map, latency_ms is OMITTED rather than
  // synthesised. The hash protects what was stored; what we don't know,
  // we don't fabricate.
  const stepLatencies = extractStoredStepLatencies(auditTrail, latencyMs);
  const isBundle = profile.entity_type === "solution";
  const stepStatuses = isBundle ? extractStoredStepStatuses(auditTrail) : null;
  const stepsCompleted = stepStatuses
    ? [...stepStatuses.values()].filter((s) => s === "completed").length
    : null;

  const steps: AuditStep[] = profile.data_sources.map((src, i) => {
    // For solutions: look up by capability slug. For capabilities (single
    // step): the map carries one key, "__single".
    const storedMs = stepLatencies.get(isBundle ? src.slug : "__single");
    const stepStatus = stepStatuses?.get(src.slug);

    const step: AuditStep = {
      step: i + 1,
      capability: src.name,
      data_source: src.source_name ?? "Live data source",
      classification: stepClassification(src),
      transparency: stepTransparency(src),
      transparency_description: transparencyDescription(src.slug, src.transparency),
      schema_valid:
        status === "completed" && src.schema_validated && (!isBundle || stepStatus === "completed"),
    };
    if (stepStatus) step.status = stepStatus;
    // A step that never ran is stored with 0 ms, which is not a measurement.
    const neverRan = storedMs === 0 && (stepStatus === "skipped" || stepStatus === "unavailable");
    if (typeof storedMs === "number" && !neverRan) {
      step.latency_ms = storedMs;
    }
    return step;
  });

  const inputFingerprint = `sha256:${createHash("sha256")
    .update(JSON.stringify(input ?? {}))
    .digest("hex")
    .slice(0, 16)}...`;

  const schemaPassed = steps.filter((s) => s.schema_valid).length;
  const hasStoredTimings = steps.some((s) => s.latency_ms !== undefined);

  // CCO #1: source labelling. "stored" when both jurisdiction and per-step
  // timings come from auditTrail; "derived" when neither does (legacy rows);
  // "hybrid" otherwise. Customer + regulator see exactly what's hash-protected.
  const hasStoredJurisdiction = !!storedDataJurisdiction;
  const source: AuditRecord["source"] = hasStoredJurisdiction && hasStoredTimings
    ? "stored"
    : (!hasStoredJurisdiction && !hasStoredTimings)
      ? "derived"
      : "hybrid";

  // Provenance is currently surfaced via the dedicated /v1/audit response
  // wrapper at the call site, not embedded in AuditRecord. Read here so
  // future fields in this function can use it without re-plumbing.
  void provenance;

  return {
    type: profile.entity_type,
    entity_name: profile.entity_name,
    entity_slug: profile.entity_slug,
    transaction_id: transactionId,
    timestamp_start: createdAt.toISOString(),
    timestamp_end: completed.toISOString(),
    latency_s: latencyS,
    sources_checked: isBundle ? stepsCompleted : profile.total_steps,
    ai_involvement: aiInvolvementLabel(profile),
    ai_steps_count: profile.ai_steps_count,
    total_steps: profile.total_steps,
    steps_recorded: stepStatuses?.size ?? null,
    steps_completed: stepsCompleted,
    // CCO #1: stored values preferred over derived. Stored values come from
    // buildFullAudit/buildInlineAudit at execution time and are hash-protected.
    // The profile fallback covers legacy rows that predate those builders.
    jurisdiction: storedDataJurisdiction ?? profile.jurisdiction,
    processing_location: profile.processing_location,
    schema_validated:
      status === "completed" && profile.schema_validated && (!isBundle ||
        // The stored count too: a step that failed may have left the bundle since.
        (schemaPassed === steps.length && stepsCompleted === stepStatuses?.size)),
    schema_steps_passed: schemaPassed,
    input_fingerprint: inputFingerprint,
    compliance_refs: mapComplianceRefs(profile),
    // F-AUDIT-07: emit both keys for back-compat. audit_path is the new
    // canonical name (it's a path, not a loadable URL); audit_url stays
    // populated for any client that hardcoded the old name.
    audit_path: `/audit/${transactionId}`,
    audit_url: `strale.io/audit/${transactionId}`,
    steps,
    personal_data_processed: personalDataProcessed,
    personal_data_categories: personalDataCategories,
    source,
    // Cert-audit Y-8: surface the at-execution-time transparency marker
    // that the executor stamped on the row (algorithmic | ai_generated |
    // hybrid). Previously destructured here but never returned, so the
    // public response carried only per-step transparency and not the
    // executor's own assertion. Null for legacy rows.
    transparency_marker: storedTransparencyMarker,
    // Bucket C — GDPR Art. 22 disclosure + dispute infrastructure.
    // The classification comes from the per-capability/per-solution
    // column (default data_lookup). Disclosure text is derived
    // deterministically from the classification so customer/auditor
    // see the same prose for every row of that class.
    gdpr: buildGdprBlock(profile.art_22_classification, transactionId),
  };
}

// Bucket C — Art. 22 disclosure prose + dispute endpoint URL builder.
// Deterministic mapping from classification → disclosure text so the
// audit body for every row of the same class reads identically.
function buildGdprBlock(
  classification: ComplianceProfile["art_22_classification"],
  transactionId: string,
) {
  const dispute_endpoint = `/v1/transactions/${transactionId}/dispute`;
  const controller_obligations =
    "The Strale customer that initiated this call is the GDPR controller for any personal data processed. The Art. 22 right not to be subject to a decision based solely on automated processing runs against the controller, not Strale. Strale (as processor) provides this audit record + dispute endpoint to support the controller's compliance — pass the dispute_endpoint URL through to your end users.";
  switch (classification) {
    case "risk_synthesis":
      return {
        art_22_classification: "risk_synthesis" as const,
        art_22_disclosure:
          "This row is the output of an AI synthesis step that produces a risk recommendation. If your downstream workflow auto-acts on this output (e.g. blocks a customer, declines a transaction) without human review, you are operating an Art. 22 automated-decision system and must afford the data subject the right to obtain human intervention, express their point of view, and contest the decision.",
        dispute_endpoint,
        dispute_endpoint_method: "POST" as const,
        controller_obligations,
      };
    case "screening_signal":
      return {
        art_22_classification: "screening_signal" as const,
        art_22_disclosure:
          "This row produced screening signals (matches against external lists or databases). The signals themselves are factual reports of what the upstream sources contain, not decisions; if you auto-act on a positive signal without human review, your downstream workflow becomes the Art. 22 decision and the right-to-human-intervention attaches there.",
        dispute_endpoint,
        dispute_endpoint_method: "POST" as const,
        controller_obligations,
      };
    case "data_lookup":
    default:
      return {
        art_22_classification: "data_lookup" as const,
        art_22_disclosure:
          "This row returns factual data from external sources. It is not a decision and does not in itself trigger Art. 22 obligations. The dispute endpoint is provided regardless so the data subject can challenge factual claims (e.g. an outdated registry record).",
        dispute_endpoint,
        dispute_endpoint_method: "POST" as const,
        controller_obligations,
      };
  }
}

/**
 * Top-level fields that tell the reader this record's content was removed.
 * Empty when the row still holds its content. Uses the verify surfaces' rule
 * and reason text, so /v1/audit and /v1/verify say the same thing.
 */
export function contentRedactionFields(row: {
  deletedAt: Date | null;
  redactedAt: Date | null;
  deletionReason: string | null;
}): Record<string, unknown> {
  if (!isRowRedacted(row)) return {};
  const reason = row.deletionReason ?? null;
  return {
    content_redacted: true,
    content_redacted_at: (row.redactedAt ?? row.deletedAt)?.toISOString() ?? null,
    deletion_reason: reason,
    content_redaction_notice:
      redactionReasonText(reason) +
      " The input fingerprint and step latencies in this record describe what remains after that " +
      "removal, not what was sent. " +
      "GET /v1/verify/:id reports this row as redacted.",
  };
}

auditRoute.get("/:transactionId", async (c) => {
  const transactionId = c.req.param("transactionId");
  const token = c.req.query("token");
  const expiresAtRaw = c.req.query("expires_at");
  if (!isTransactionId(transactionId)) {
    return c.json(apiError("invalid_request", "Transaction id must be a UUID.", { fix: "Use the transaction_id returned by POST /v1/do or listed by GET /v1/transactions." }), 400);
  }

  if (!token) {
    return c.json(apiError("unauthorized", "Audit token required. Include ?token=<hmac> in the URL."), 401);
  }

  // F-A-006: expires_at is the new-format discriminator. Absent = legacy
  // token (pre-F-A-006 deploy), accepted during sunset window. Present
  // but non-integer = malformed URL.
  let expiresAt: number | null = null;
  if (expiresAtRaw != null) {
    const parsed = parseInt(expiresAtRaw, 10);
    if (!Number.isFinite(parsed) || String(parsed) !== expiresAtRaw) {
      return c.json(apiError("invalid_request", "expires_at must be an integer (unix seconds).", { fix: "Send 'expires_at' as the integer Unix timestamp from the signed audit URL." }), 400);
    }
    expiresAt = parsed;
  }

  const result = verifyAuditToken(transactionId, token, expiresAt);
  if (!result.valid) {
    if (result.reason === "expired") {
      return c.json(
        apiError(
          "token_expired",
          "Audit token has expired. Re-issue via POST /v1/transactions/:id/audit-token.",
        ),
        410,
      );
    }
    if (result.reason === "legacy_token_sunset") {
      return c.json(
        apiError(
          "legacy_token_sunset",
          "This audit URL was issued under a pre-F-A-006 format that has been sunset. Re-issue via POST /v1/transactions/:id/audit-token.",
        ),
        410,
      );
    }
    if (result.reason === "malformed") {
      return c.json(apiError("invalid_request", "Malformed audit token.", { fix: "Use the complete 'token' and 'expires_at' query parameters from a freshly issued audit URL." }), 400);
    }
    return c.json(apiError("unauthorized", "Invalid audit token."), 401);
  }

  const db = getDb();
  // CCO #1: select the stored audit_trail, provenance, transparencyMarker,
  // and dataJurisdiction so composeAuditRecord can prefer hash-protected
  // historical values over recomposing from current capability metadata.
  const [txn] = await db
    .select({
      id: transactions.id,
      status: transactions.status,
      latencyMs: transactions.latencyMs,
      input: transactions.input,
      createdAt: transactions.createdAt,
      completedAt: transactions.completedAt,
      capabilityId: transactions.capabilityId,
      solutionSlug: transactions.solutionSlug,
      complianceHashState: transactions.complianceHashState,
      auditTrail: transactions.auditTrail,
      provenance: transactions.provenance,
      transparencyMarker: transactions.transparencyMarker,
      dataJurisdiction: transactions.dataJurisdiction,
      deletedAt: transactions.deletedAt,
      redactedAt: transactions.redactedAt,
      deletionReason: transactions.deletionReason,
    })
    .from(transactions)
    .where(and(eq(transactions.id, transactionId), isNull(transactions.deletedAt)))
    .limit(1);

  if (!txn) {
    return c.json(apiError("not_found", "Transaction not found."), 404);
  }

  // F-0-009 Stage 2: the integrity hash is filled in by a background
  // worker (jobs/integrity-hash-retry.ts). Refuse to compose the audit
  // until the underlying row's hash is committed to the chain — a
  // compliance response without a chained hash is worse than one that
  // asks the caller to retry.
  if (txn.complianceHashState === "pending") {
    c.header("Retry-After", "30");
    return c.json(
      {
        status: "pending",
        message: "Integrity hash is still being computed. Retry in 30 seconds.",
        transaction_id: txn.id,
      },
      202,
    );
  }
  if (txn.complianceHashState === "failed") {
    return c.json(
      apiError(
        "capability_unavailable",
        "Integrity hash generation failed for this transaction. Contact compliance@strale.io.",
        { transaction_id: txn.id },
      ),
      503,
    );
  }
  // CCO P0 #5: rows that predate the cryptographic chain (migration 0047
  // backfilled them as 'complete' without computing a hash). Migration
  // 0052 moved them to 'unhashed_legacy'. Serve them — their 90-day
  // audit URLs still resolve — but stamp the response so customers and
  // regulators see the row is informational, not hash-protected.
  const isUnhashedLegacy = txn.complianceHashState === "unhashed_legacy";
  // WP7: rows deliberately kept out of the chain (internal health probes). Not
  // reachable today — no solution profile resolves for them, so the endpoint
  // 404s first — but the stamp must be honest if that ever changes. Falling
  // through to the default would have served a row with a NULL integrity_hash
  // as `audit_chain_state: "hashed"`.
  const isExcluded = txn.complianceHashState === "excluded";

  // Resolve entity → fetch its compliance profile + personal-data signals.
  let profile: ComplianceProfile | null = null;
  let personalDataProcessed = false;
  let personalDataCategories: string[] = [];
  if (txn.solutionSlug) {
    profile = await getSolutionProfile(txn.solutionSlug);
    // For solutions, set processing-personal-data true if ANY step does.
    // For v1, derive conservatively from capability rows reachable via
    // solution_steps. Cheap query, runs only on audit fetch.
    const stepRows = await db.execute(sql`
      SELECT BOOL_OR(c.processes_personal_data) AS any_pii,
             COALESCE(ARRAY_AGG(DISTINCT cat) FILTER (WHERE cat IS NOT NULL), '{}'::text[]) AS categories
      FROM solutions s
      JOIN solution_steps ss ON ss.solution_id = s.id
      JOIN capabilities c ON c.slug = ss.capability_slug
      LEFT JOIN UNNEST(COALESCE(c.personal_data_categories, '{}'::text[])) AS cat ON TRUE
      WHERE s.slug = ${txn.solutionSlug}
    `);
    const stepData = (Array.isArray(stepRows) ? stepRows : (stepRows as { rows?: unknown[] })?.rows ?? [])[0] as
      | { any_pii: boolean | null; categories: string[] | null }
      | undefined;
    personalDataProcessed = stepData?.any_pii ?? false;
    personalDataCategories = stepData?.categories ?? [];
  } else if (txn.capabilityId) {
    const [cap] = await db
      .select({
        slug: capabilities.slug,
        processesPersonalData: capabilities.processesPersonalData,
        personalDataCategories: capabilities.personalDataCategories,
      })
      .from(capabilities)
      .where(eq(capabilities.id, txn.capabilityId))
      .limit(1);
    if (cap) {
      profile = await getCapabilityProfile(cap.slug);
      const stored = extractStoredPersonalData(txn.auditTrail);
      personalDataProcessed = stored?.processed ?? cap.processesPersonalData;
      personalDataCategories = stored?.categories ?? cap.personalDataCategories ?? [];
    }
  }

  if (!profile) {
    return c.json(
      apiError("not_found", "Unable to build compliance profile for this transaction."),
      404,
    );
  }

  // NOTE: `status` here is the execution status (`completed` / `failed` /
  // `executing`) stored on the transactions row. It is NOT the
  // complianceHashState — those are two separate fields. The pending /
  // failed compliance-hash cases were already handled above; by this
  // point complianceHashState is 'complete'.
  const audit = composeAuditRecord({
    transactionId: txn.id,
    createdAt: txn.createdAt,
    completedAt: txn.completedAt,
    latencyMs: txn.latencyMs,
    input: txn.input,
    profile,
    status: txn.status,
    // CCO #1: hand the stored snapshot to the composer; it prefers these
    // over deriving from current capability metadata.
    auditTrail: txn.auditTrail,
    provenance: txn.provenance,
    storedDataJurisdiction: txn.dataJurisdiction ?? null,
    storedTransparencyMarker: txn.transparencyMarker ?? null,
    personalDataProcessed,
    personalDataCategories,
  });

  return c.json({
    audit,
    transaction_status: txn.status,
    generated_at: new Date().toISOString(),
    note: "This compliance record was generated automatically by Strale. For questions: compliance@strale.io",
    // CCO P0 #5: explicit chain-state stamp. For 'unhashed_legacy' rows,
    // a clear disclaimer that the row predates the cryptographic chain
    // and is not third-party verifiable via /v1/verify.
    audit_chain_state: isUnhashedLegacy
      ? "unhashed_legacy"
      : isExcluded
        ? "excluded"
        : "hashed",
    // The 90-day content redaction empties input, output, provenance and the
    // stored audit trail but leaves the row readable, so a redacted row used to
    // be served here as if its emptied input were what the customer sent.
    // Kept outside `audit` so the frontend AuditRecord shape is unchanged.
    ...contentRedactionFields(txn),
    ...(isExcluded
      ? {
          excluded_disclaimer:
            "This row is an internal platform record (not customer activity) and is " +
            "deliberately not part of the cryptographic audit chain. It is not " +
            "third-party verifiable via /v1/verify.",
        }
      : {}),
    ...(isUnhashedLegacy
      ? {
          unhashed_legacy_disclaimer:
            "This transaction predates Strale's cryptographic audit chain (introduced in migration 0047, finalised by 0052). " +
            "The compliance record above is reconstructed from execution metadata but is NOT hash-protected; " +
            "/v1/verify will return hash_valid: null for this transaction by design. " +
            "Transactions executed after the chain was finalised carry hash_valid: true | false on /v1/verify.",
        }
      : {}),
  });
});
