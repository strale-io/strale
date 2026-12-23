// ─── Client options ────────────────────────────────────────────────────────────

export interface StraleOptions {
  /** API key (starts with sk_) */
  apiKey: string;
  /** Identify a framework wrapper instead of the underlying SDK. */
  clientHeader?: string;
  /** Base URL of the Strale API. Defaults to https://api.strale.io */
  baseUrl?: string;
  /** Default max_price_cents for do() calls */
  defaultMaxPriceCents?: number;
  /** Timeout for HTTP requests in milliseconds. Defaults to 60000 */
  timeout?: number;
  /** Poll interval in ms when auto-polling async responses. Defaults to 2000 */
  pollInterval?: number;
  /** Max wait in ms for auto-polling async responses. Defaults to 120000 */
  maxPollWait?: number;
}

// ─── POST /v1/do ───────────────────────────────────────────────────────────────

export interface DoRequest {
  /** Natural language description of what you need done */
  task?: string;
  /** Direct capability slug override (bypasses matching) */
  capability_slug?: string;
  /** Structured input for the capability */
  inputs?: Record<string, unknown>;
  /** Maximum price in EUR cents you're willing to pay */
  max_price_cents: number;
  /** Execution timeout in seconds (max 60) */
  timeout_seconds?: number;
  /** If true, returns what would execute without charging */
  dry_run?: boolean;
  /**
   * Idempotency key for safe retries. Leave it out for a new call: the client
   * makes one, and an error that leaves the charge unclear returns it in
   * `details.idempotency_key`.
   */
  idempotency_key?: string;
}

export interface DoResult {
  transaction_id: string;
  status: "completed" | "executing" | "failed";
  capability_used: string;
  price_cents: number;
  latency_ms: number;
  wallet_balance_cents?: number;
  output: Record<string, unknown>;
  provenance: Provenance;
}

export interface DoMeta {
  quality?: Record<string, unknown>;
  execution_guidance?: Record<string, unknown>;
  audit?: Record<string, unknown>;
  quality_warning?: string;
}

/** Response from POST /v1/do. Access result fields directly (e.g., response.output). */
export interface DoResponse extends DoResult {
  /** Full result block as returned by the API. */
  _result: DoResult;
  /** Execution metadata (execution guidance and audit context). */
  meta: DoMeta;
  free_tier?: boolean;
  usage?: { calls_this_month: number; monthly_limit: number; resets_at: string };
  upgrade?: Record<string, unknown>;
}

export interface DryRunResponse {
  dry_run: true;
  would_execute: string;
  price_cents: number;
  wallet_balance_cents: number;
  wallet_sufficient: boolean;
}

// ─── POST /v1/do/batch ─────────────────────────────────────────────────────────

export interface DoBatchRequest {
  /** The tool to run over every input (batches do not match on a task) */
  capability_slug: string;
  /** One object of the tool's parameters per item; 1 to 100 items */
  inputs: Record<string, unknown>[];
  /** The most the whole batch may cost, in EUR cents (price × items must fit) */
  max_total_price_cents: number;
  /** Time budget per item in seconds (5 to 60) */
  timeout_seconds?: number;
  /** If true, validates and quotes without reserving or running anything */
  dry_run?: boolean;
  /** One key for the whole batch; a retry returns the recorded results. Made by the client when left out. */
  idempotency_key?: string;
}

export interface DoBatchItemResult {
  index: number;
  status: "completed" | "failed" | "not_run";
  transaction_id: string | null;
  /** Charged for this item: the unit price if completed, else 0 */
  price_cents: number;
  latency_ms: number | null;
  output: Record<string, unknown> | null;
  provenance: Provenance | null;
  error?: { error_code: string; message: string; retryable: boolean; detail?: string };
}

export interface DoBatchResponse {
  batch_id: string;
  status: "completed" | "partial" | "failed";
  capability_used: string;
  item_count: number;
  succeeded: number;
  failed: number;
  not_run: number;
  unit_price_cents: number;
  quoted_total_cents: number;
  charged_cents: number;
  released_cents: number;
  wallet_balance_cents: number;
  /** In input order */
  results: DoBatchItemResult[];
  meta: { idempotency_replay?: boolean };
}

export interface DoBatchDryRunResponse {
  dry_run: true;
  would_execute: string;
  item_count: number;
  unit_price_cents: number;
  quoted_total_cents: number;
  wallet_balance_cents: number;
  wallet_sufficient: boolean;
}

export interface Provenance {
  source: string;
  fetched_at: string;
}

// ─── GET /v1/capabilities ──────────────────────────────────────────────────────

export interface Capability {
  slug: string;
  name: string;
  description: string;
  category: string;
  price_cents: number;
  input_schema: unknown;
  output_schema: unknown;
}

// ─── GET /v1/wallet/balance ────────────────────────────────────────────────────

export interface BalanceResponse {
  balance_cents: number;
  currency: string;
}

// ─── GET /v1/transactions ──────────────────────────────────────────────────────

export interface Transaction {
  id: string;
  status: string;
  capability_slug: string;
  price_cents: number;
  latency_ms: number;
  created_at: string;
  completed_at: string | null;
}

/**
 * Response from POST /v1/transactions/:id/audit-token.
 *
 * F-A-006: audit tokens expire (default 90 days). Re-issue via this
 * endpoint when the old URL is expiring. Re-issuing does NOT invalidate
 * the previous token — each is independently valid until its own
 * `expires_at`. If you want the previous URL to stop working sooner,
 * shorter initial TTLs or secret rotation are the mechanisms.
 */
export interface AuditTokenReissueResponse {
  transaction_id: string;
  token: string;
  /** Unix seconds. */
  expires_at: number;
  /** ISO-8601 of expires_at for display convenience. */
  expires_at_iso: string;
  /** Fully-constructed shareable URL with token + expires_at embedded. */
  audit_url: string;
}

export interface TransactionDetail {
  id: string;
  status: string;
  capability_slug: string;
  // F-A-005: `input` is null on unauthenticated free-tier lookups (redacted
  // envelope). Authenticated callers always receive a populated object.
  input: Record<string, unknown> | null;
  output: Record<string, unknown> | null;
  error: string | null;
  details?: Record<string, unknown>;
  price_cents: number;
  latency_ms: number;
  provenance: Provenance | null;
  created_at: string;
  completed_at: string | null;
  // F-A-005: present and true only on unauthenticated free-tier lookups.
  // When true, body fields (input/output/error/provenance/audit_trail) are
  // absent or null. Authenticate with an API key for the full body.
  body_redacted?: boolean;
  body_redacted_reason?: string;
}

// ─── Error response shape ──────────────────────────────────────────────────────

/** Additional key metadata; plaintext is returned only by createApiKey. */
export interface ApiKey {
  id: string;
  key_prefix: string;
  label: string;
  max_spend_per_hour_cents: number | null;
  max_spend_total_cents: number | null;
  created_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
}
export interface ApiKeyUsage extends ApiKey {
  spent_hour_cents: number;
  spent_total_cents: number;
}
export interface ApiKeyCreateOptions {
  label: string;
  max_spend_per_hour_cents?: number | null;
  max_spend_total_cents?: number | null;
}
export type ApiKeyUpdateOptions = Partial<ApiKeyCreateOptions>;
export interface ApiKeyCreated extends ApiKey { api_key: string }

export type ErrorCode =
  | "insufficient_balance"
  | "no_matching_capability"
  | "capability_unavailable"
  | "execution_failed"
  | "timeout_exceeded"
  | "invalid_request"
  | "rate_limited"
  | "spend_cap_exceeded"
  | "key_hourly_cap_exceeded"
  | "key_total_cap_exceeded"
  | "primary_key_required"
  | "active_key_limit_exceeded"
  | "unauthorized"
  | "not_found";

export interface ApiErrorResponse {
  error_code: ErrorCode;
  message: string;
  details?: Record<string, unknown>;
}
