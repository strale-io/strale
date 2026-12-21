import { CLIENT_ID } from "./package-version.js";
import type {
  ApiKey, ApiKeyUsage, ApiKeyCreated, ApiKeyCreateOptions, ApiKeyUpdateOptions,
  StraleOptions,
  DoRequest,
  DoResponse,
  DoResult,
  DoMeta,
  DryRunResponse,
  DoBatchRequest,
  DoBatchResponse,
  DoBatchDryRunResponse,
  Capability,
  BalanceResponse,
  Transaction,
  TransactionDetail,
  AuditTokenReissueResponse,
  ApiErrorResponse,
} from "./types.js";
import { createError, StraleError, TimeoutExceededError } from "./errors.js";

/** Unwrap nested { result, meta } response into flat DoResponse for convenience. */
function unwrapDoResponse(raw: Record<string, unknown>): DoResponse {
  const r = (raw.result ?? raw) as DoResult;
  const m = (raw.meta ?? {}) as DoMeta;
  return {
    // Spread result fields to top level for convenience (response.output, response.transaction_id, etc.)
    ...r,
    _result: r,
    meta: m,
    free_tier: raw.free_tier as boolean | undefined,
    usage: raw.usage as DoResponse["usage"],
    upgrade: raw.upgrade as Record<string, unknown> | undefined,
  };
}

const DEFAULT_BASE_URL = "https://api.strale.io";
const DEFAULT_TIMEOUT = 60_000;
const DEFAULT_POLL_INTERVAL = 2_000;
const DEFAULT_MAX_POLL_WAIT = 120_000;
/** The API gives a batch up to 90s; leave room for the response. */
const MIN_BATCH_TIMEOUT = 120_000;

export class Strale {
  private readonly clientHeader: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeout: number;
  private readonly pollInterval: number;
  private readonly maxPollWait: number;
  private readonly defaultMaxPriceCents?: number;

  constructor(options: StraleOptions) {
    if (!options.apiKey) {
      throw new Error("apiKey is required");
    }
    this.apiKey = options.apiKey;
    this.clientHeader = options.clientHeader ?? CLIENT_ID;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.timeout = options.timeout ?? DEFAULT_TIMEOUT;
    this.pollInterval = options.pollInterval ?? DEFAULT_POLL_INTERVAL;
    this.maxPollWait = options.maxPollWait ?? DEFAULT_MAX_POLL_WAIT;
    this.defaultMaxPriceCents = options.defaultMaxPriceCents;
  }

  // ─── Core: execute a capability ────────────────────────────────────────────

  /**
   * Execute a capability. If the server returns status "executing" (async),
   * auto-polls until completed or failed.
   */
  async do(request: DoRequest): Promise<DoResponse>;
  async do(request: DoRequest & { dry_run: true }): Promise<DryRunResponse>;
  async do(
    request: DoRequest,
  ): Promise<DoResponse | DryRunResponse> {
    const body: Record<string, unknown> = {
      max_price_cents:
        request.max_price_cents ?? this.defaultMaxPriceCents,
    };

    if (request.task !== undefined) body.task = request.task;
    if (request.capability_slug !== undefined)
      body.capability_slug = request.capability_slug;
    if (request.inputs !== undefined) body.inputs = request.inputs;
    if (request.timeout_seconds !== undefined)
      body.timeout_seconds = request.timeout_seconds;
    if (request.dry_run !== undefined) body.dry_run = request.dry_run;

    const headers: Record<string, string> = {};
    if (request.idempotency_key) {
      headers["Idempotency-Key"] = request.idempotency_key;
    }

    const response = await this.request<DoResponse | DryRunResponse>(
      "POST",
      "/v1/do",
      body,
      headers,
    );

    // Dry run returns immediately
    if ("dry_run" in response && response.dry_run) {
      return response;
    }

    // Unwrap nested { result, meta } into flat convenience interface
    const raw = response as unknown as Record<string, unknown>;
    const doResponse = unwrapDoResponse(raw);

    // If async (status: "executing"), auto-poll until terminal state
    if (doResponse.status === "executing") {
      return this.pollTransaction(doResponse);
    }

    return doResponse;
  }

  /**
   * Run one paid capability over many inputs: one quote, the whole quote held
   * once, results in input order, and a charge only for items that succeed.
   * Item failures are reported in `results`, not thrown.
   */
  async doBatch(request: DoBatchRequest & { dry_run: true }): Promise<DoBatchDryRunResponse>;
  async doBatch(request: DoBatchRequest): Promise<DoBatchResponse>;
  async doBatch(request: DoBatchRequest): Promise<DoBatchResponse | DoBatchDryRunResponse> {
    const body: Record<string, unknown> = {
      capability_slug: request.capability_slug,
      inputs: request.inputs,
      max_total_price_cents: request.max_total_price_cents,
    };
    if (request.timeout_seconds !== undefined) body.timeout_seconds = request.timeout_seconds;
    if (request.dry_run !== undefined) body.dry_run = request.dry_run;
    const headers: Record<string, string> = {};
    if (request.idempotency_key) headers["Idempotency-Key"] = request.idempotency_key;
    return this.request<DoBatchResponse | DoBatchDryRunResponse>(
      "POST", "/v1/do/batch", body, headers, Math.max(this.timeout, MIN_BATCH_TIMEOUT),
    );
  }

  // ─── Capabilities ──────────────────────────────────────────────────────────

  /** List all available capabilities */
  async capabilities(): Promise<Capability[]> {
    const response = await this.request<{ capabilities: Capability[] }>(
      "GET",
      "/v1/capabilities",
    );
    return response.capabilities;
  }

  /** Get details for a specific capability */
  async capability(slug: string): Promise<Capability> {
    return this.request<Capability>("GET", `/v1/capabilities/${slug}`);
  }

  // ─── Wallet ────────────────────────────────────────────────────────────────

  /** Get current wallet balance */
  async balance(): Promise<BalanceResponse> {
    return this.request<BalanceResponse>("GET", "/v1/wallet/balance");
  }

  /** Primary key required. Create an additional key (maximum 25 active). Save api_key securely: it is returned once. */
  async createApiKey(options: ApiKeyCreateOptions): Promise<ApiKeyCreated> {
    return this.request("POST", "/v1/api-keys", { ...options });
  }

  /** Primary key required. List up to 25 active keys and their ledger-derived spending. */
  async apiKeys(): Promise<ApiKeyUsage[]> {
    return (await this.request<{ keys: ApiKeyUsage[] }>("GET", "/v1/api-keys")).keys;
  }

  /** Primary key required. null removes a cap; zero prevents paid calls. */
  async updateApiKey(id: string, options: ApiKeyUpdateOptions): Promise<ApiKey> {
    return this.request("PATCH", `/v1/api-keys/${encodeURIComponent(id)}`, { ...options });
  }

  /** Primary key required. Revoke an additional key. The account's primary key remains available. */
  async revokeApiKey(id: string): Promise<ApiKey> {
    return this.request("DELETE", `/v1/api-keys/${encodeURIComponent(id)}`);
  }

  // ─── Transactions ──────────────────────────────────────────────────────────

  /** List recent transactions */
  async transactions(): Promise<Transaction[]> {
    const response = await this.request<{ transactions: Transaction[] }>(
      "GET",
      "/v1/transactions",
    );
    return response.transactions;
  }

  /** Get details for a specific transaction */
  async transaction(id: string): Promise<TransactionDetail> {
    return this.request<TransactionDetail>("GET", `/v1/transactions/${id}`);
  }

  /**
   * Re-issue a shareable audit URL for a transaction you own.
   *
   * F-A-006: audit tokens expire (default 90 days). When `shareable_url`
   * from the original POST /v1/do response is approaching expiry, call
   * this to get a fresh URL. The previous URL remains valid until its
   * own `expires_at` — re-issuing does not invalidate it.
   *
   * @param id - Transaction UUID (you must own the transaction)
   * @param options.expiresInDays - Override TTL. Integer 1-365. Default 90.
   */
  async reissueAuditToken(
    id: string,
    options?: { expiresInDays?: number },
  ): Promise<AuditTokenReissueResponse> {
    const body =
      options?.expiresInDays != null ? { expires_in_days: options.expiresInDays } : undefined;
    return this.request<AuditTokenReissueResponse>(
      "POST",
      `/v1/transactions/${id}/audit-token`,
      body,
    );
  }

  // ─── Auto-poll for async responses ─────────────────────────────────────────

  private async pollTransaction(initial: DoResponse): Promise<DoResponse> {
    const deadline = Date.now() + this.maxPollWait;
    let lastStatus: string = initial.status;

    while (Date.now() < deadline) {
      await this.sleep(this.pollInterval);

      const detail = await this.transaction(initial.transaction_id);

      if (detail.status === "completed") {
        const r: DoResult = {
          transaction_id: detail.id,
          status: "completed" as const,
          capability_used: detail.capability_slug,
          price_cents: detail.price_cents,
          latency_ms: detail.latency_ms,
          wallet_balance_cents: initial.wallet_balance_cents,
          output: detail.output ?? {},
          provenance: detail.provenance ?? { source: "unknown", fetched_at: new Date().toISOString() },
        };
        return { ...r, _result: r, meta: initial.meta ?? {} };
      }

      if (detail.status === "failed") {
        throw new StraleError(
          "execution_failed",
          detail.error ?? "Capability execution failed",
          500,
          { ...detail.details, transaction_id: detail.id },
        );
      }

      lastStatus = detail.status;
    }

    // Timed out waiting for completion
    throw new StraleError(
      "timeout_exceeded",
      `Timed out waiting for transaction ${initial.transaction_id} (last status: ${lastStatus})`,
      408,
      { transaction_id: initial.transaction_id },
    );
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ─── HTTP layer ────────────────────────────────────────────────────────────

  private async request<T>(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    body?: Record<string, unknown>,
    extraHeaders?: Record<string, string>,
    timeoutMs: number = this.timeout,
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      // Channel attribution: identifies this SDK on the API side.
      "X-Strale-Client": this.clientHeader,
      ...extraHeaders,
    };

    const init: RequestInit = {
      method,
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    };

    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (err) {
      // AbortSignal.timeout() rejects with a "TimeoutError" DOMException;
      // "AbortError" is kept for runtimes and callers that abort plainly.
      // Checking only AbortError reported every timeout as a network
      // failure (execution_failed, status 0).
      const name = (err as { name?: unknown } | null)?.name;
      if (name === "TimeoutError" || name === "AbortError") {
        throw new TimeoutExceededError(`Request timed out after ${timeoutMs}ms`);
      }
      throw new StraleError(
        "execution_failed",
        `Network error: ${err instanceof Error ? err.message : String(err)}`,
        0,
      );
    }

    // Try to parse JSON (API always returns JSON)
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new StraleError(
        "execution_failed",
        `Invalid JSON response (HTTP ${response.status})`,
        response.status,
      );
    }

    // Check for error responses
    if (!response.ok) {
      const errorBody = data as ApiErrorResponse;
      if (errorBody?.error_code) {
        throw createError(errorBody, response.status);
      }
      throw new StraleError(
        "execution_failed",
        `HTTP ${response.status}: ${JSON.stringify(data)}`,
        response.status,
      );
    }

    return data as T;
  }
}
