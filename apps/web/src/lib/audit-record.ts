// The execution record page (/audit/:transactionId), carried over from strale-frontend's
// AuditRecord.tsx and lib/compliance-types.ts. No DOM and no Node imports: this runs in the browser.
//
// The site is static, so one page (/audit, built as dist/audit.html) serves every record. The
// host rewrites /audit/* to it without changing the address (SWITCH-OVER-READINESS item 8), and
// the browser reads the id from the path. /audit?id=<id>&token=... works without the rewrite.

// GET /v1/audit/:id answers { audit: AuditRecord, ... }. Field names and types match
// `interface AuditRecord` in apps/api/src/routes/audit.ts; test/functional-pages.test.ts fails
// when they diverge.
export interface AuditStep {
  step: number;
  capability: string;
  data_source: string;
  data_source_url?: string;
  classification: string;
  transparency: "algorithmic" | "llm_assisted" | "ai_model";
  transparency_description: string;
  latency_ms?: number;
  status?: "completed" | "failed" | "skipped" | "unavailable";
  schema_valid: boolean;
}

export interface AuditRecord {
  type: "solution" | "capability";
  entity_name: string;
  entity_slug: string;
  transaction_id: string;
  timestamp_start: string;
  timestamp_end: string;
  latency_s: number;
  sources_checked: number | null;
  ai_involvement: string;
  ai_steps_count: number;
  total_steps: number;
  steps_recorded: number | null;
  steps_completed: number | null;
  jurisdiction: string;
  processing_location: string;
  schema_validated: boolean;
  schema_steps_passed: number;
  input_fingerprint: string;
  compliance_refs: string[];
  audit_path: string;
  audit_url: string;
  steps: AuditStep[];
  personal_data_processed: boolean;
  personal_data_categories: string[];
  source: "stored" | "derived" | "hybrid";
  transparency_marker: string | null;
  gdpr: {
    art_22_classification: "data_lookup" | "screening_signal" | "risk_synthesis";
    art_22_disclosure: string;
    dispute_endpoint: string;
    dispute_endpoint_method: "POST";
    controller_obligations: string;
  };
}

/**
 * What this record holds that relates to each regulation. Static, so it must be
 * true of every record the page can show: x402 runs, free-tier calls and
 * algorithmic capabilities included.
 *
 * P-035 narrowed it from the copy carried over from strale-frontend's
 * compliance-types.ts: no "full" or "complete" logging, no per-step timestamps
 * (a solution run stores one request time), no Article 14 (nothing here is a
 * human-oversight measure), and access and deletion only for API-key accounts
 * (free-tier and x402 records have no account to read them through).
 */
export const REGULATORY_CHECKLIST = [
  { regulation: "EU AI Act Article 12", description: "The call is logged with its time, data sources and latency" },
  { regulation: "EU AI Act Article 13", description: "Data sources and AI involvement are shown for this record" },
  { regulation: "EU AI Act Article 50", description: "Each step is labelled as algorithmic or AI-assisted" },
  { regulation: "GDPR Article 30", description: "Data source, classification and processing jurisdiction are recorded" },
  { regulation: "GDPR Article 15/17", description: "For API-key accounts, transaction data can be read and deleted via the API" },
];

/** EU AI Act rows apply only to records where AI ran, as the API's own compliance block does. */
export const isAiActRow = (regulation: string): boolean => regulation.startsWith("EU AI Act");

/** Whether a record had any AI step, so the page may show its EU AI Act rows. */
export const recordUsesAi = (audit: Pick<AuditRecord, "steps">): boolean =>
  audit.steps.some((s) => s.transparency !== "algorithmic");

export interface AuditLocation {
  id: string | null;
  token: string | null;
  /** Unix seconds, as signed into the link. Absent on links issued before F-A-006. */
  expiresAt: string | null;
}

/**
 * The record a page address names: /audit/<id>?token=…&expires_at=… (the links the API issues,
 * apps/api/src/lib/audit-token.ts), or /audit?id=<id>&token=… where the host cannot rewrite.
 */
export function parseAuditLocation(pathname: string, search: string): AuditLocation {
  const q = new URLSearchParams(search);
  const m = pathname.match(/^\/audit(?:\.html)?\/([^/]+)\/?$/);
  let id: string | null = null;
  if (m) {
    try {
      id = decodeURIComponent(m[1]);
    } catch {
      id = null;
    }
  }
  id ||= q.get("id") || null;
  return { id: id?.trim() || null, token: q.get("token") || null, expiresAt: q.get("expires_at") || null };
}

/**
 * GET /v1/audit/:id with the token and, when the link carries one, its expiry. The old page sent
 * only the token, which the API reads as a pre-F-A-006 link and refuses for every link it issues now.
 */
export function auditRequestUrl(apiBase: string, loc: AuditLocation): string {
  const params = new URLSearchParams({ token: loc.token ?? "" });
  if (loc.expiresAt) params.set("expires_at", loc.expiresAt);
  return `${apiBase}/v1/audit/${encodeURIComponent(loc.id ?? "")}?${params.toString()}`;
}

/** "3 years from execution", or "45 days from execution" (AuditRecord.tsx RetentionPeriodLabel). */
export function formatPeriod(days: number): string {
  if (days >= 365 && days % 365 === 0) {
    const years = days / 365;
    return `${years} year${years === 1 ? "" : "s"}`;
  }
  return `${days} days`;
}

/** Where the record's tool or bundled check lives on this site (/capabilities/:slug became /tools/:slug). */
export function entityPath(a: Pick<AuditRecord, "type" | "entity_slug">): string {
  return a.type === "capability" ? `/tools/${a.entity_slug}` : `/solutions/${a.entity_slug}`;
}

/** Why a record's content was removed, as the API's deletion_reason names it (null when unrecorded). */
export interface ContentRemoval {
  reason: string | null;
}

/**
 * The page's own words for a record whose content was removed. Only the retention rule's reason
 * gets the "after N days" wording; an erasure or account closure can come on day one.
 */
export function removalNotice(removal: ContentRemoval, piiDays: number): { title: string; body: string } {
  const what =
    "The input, output, data provenance and step details are gone, so the input fingerprint and latencies below describe what remains, not what was sent. The record itself and its place in the audit chain are intact.";
  if (removal.reason === "content_retention_purge") {
    return { title: `Content cleared after ${piiDays} days`, body: `Strale keeps the content of a call for ${piiDays} days, then removes it. ${what}` };
  }
  if (removal.reason === "user_request" || removal.reason === "account_closure_erasure") {
    return { title: "Content removed at the customer's request", body: `The customer asked for this call's content to be erased, or closed their account. ${what}` };
  }
  return { title: "Content removed", body: `This call's content has been removed. ${what}` };
}

export type AuditOutcome =
  | { kind: "record"; audit: AuditRecord; removal: ContentRemoval | null; transactionStatus: string | null }
  | { kind: "pending" }
  | { kind: "expired" }
  | { kind: "rate_limited" }
  | { kind: "not_found" }
  | { kind: "unavailable" };

/**
 * How the page reads an answer from GET /v1/audit/:id. The page shows its own words for each
 * state, never the API's message (those name internal finding codes). Only a 404, or a success
 * that holds no drawable record, is "not found"; a refused or malformed link (400, 401), a hash
 * failure (503) or any other error is "could not be loaded", which makes no claim about deletion.
 */
export function auditOutcome(status: number, body: unknown): AuditOutcome {
  const b = (body ?? {}) as { audit?: AuditRecord; status?: string; transaction_status?: unknown; content_redacted?: unknown; deletion_reason?: unknown };
  if (status === 202 || (status >= 200 && status < 300 && b.status === "pending")) return { kind: "pending" };
  if (status === 410) return { kind: "expired" };
  if (status === 404) return { kind: "not_found" };
  if (status === 429) return { kind: "rate_limited" };
  if (status >= 200 && status < 300) {
    // content_redacted: the row's content was removed (the retention rule, an erasure request or an
    // account closure). The record is still drawn, with the page's own notice saying which.
    const removal =
      b.content_redacted === true
        ? { reason: typeof b.deletion_reason === "string" ? b.deletion_reason : null }
        : null;
    return b.audit && Array.isArray(b.audit.steps) && b.audit.steps.length > 0
      ? { kind: "record", audit: b.audit, removal, transactionStatus: typeof b.transaction_status === "string" ? b.transaction_status : null }
      : { kind: "not_found" };
  }
  return { kind: "unavailable" };
}

/**
 * The result line of § 1, from the execution status GET /v1/audit/:id returns beside the record
 * (`completed`, `failed`, `executing`). Only a completed run reads "Completed"; a failed one says
 * so, and an answer without a status claims nothing. A bundled check's row says `completed` when
 * any step worked, so its line comes from the step counts, and claims nothing when they are missing.
 */
export function resultLabel(
  isCapability: boolean,
  transactionStatus: string | null,
  steps: Partial<Pick<AuditRecord, "steps_recorded" | "steps_completed">> = {},
): { text: string; ok: boolean } {
  if (transactionStatus === "completed") {
    if (isCapability) return { text: "Completed", ok: true };
    const { steps_recorded: recorded, steps_completed: done } = steps;
    if (recorded == null || done == null) return { text: "Step results not available", ok: false };
    return done === recorded
      ? { text: "All steps completed", ok: true }
      : { text: `Partly completed: ${done} of ${recorded} steps`, ok: false };
  }
  if (transactionStatus === "failed") return { text: "Failed", ok: false };
  if (transactionStatus === "executing") return { text: "Still running", ok: false };
  return { text: "Status not recorded", ok: false };
}

/** The tag beside a bundled check's step that did not complete; null when it did or when nothing is stored. */
export function stepStatusLabel(status: AuditStep["status"]): string | null {
  if (status === "failed") return "Failed";
  if (status === "skipped") return "Not run";
  if (status === "unavailable") return "Unavailable";
  return null;
}

/** A data-source link only when it is http(s); anything else (javascript:, data:) renders as text. */
export function safeHttpUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}
