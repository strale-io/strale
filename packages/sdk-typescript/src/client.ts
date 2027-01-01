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
  ErrorCode,
} from "./types.js";
import { createError, ExecutionFailedError, InvalidRequestError, StraleError, TimeoutExceededError } from "./errors.js";
import {
  cleanApiKey,
  errorOnRetry,
  FAILED_BEFORE,
  idempotencyKeyFor,
  isAlreadyRunning,
  isFailedReplay,
  isTimeout,
  lostAnswer,
  mayHaveBeenCharged,
  neverSent,
  notCharged,
  nothingWasSent,
  saysWhatHappened,
  strangeAnswer,
  withoutApiKey,
} from "./charge-safety.js";

/** A call that can cost money: its idempotency key, and whether the caller brought it. */
interface Charge {
  /** Left out when the API picks the tool from a task. */
  slug?: string;
  key: string;
  repeated: boolean;
  dryRun: boolean;
}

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
    this.apiKey = cleanApiKey(options.apiKey);
    if (!this.apiKey) {
      throw new Error("apiKey is required");
    }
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
   *
   * Every call carries an idempotency key. If no clear answer comes back, the
   * error's `details.idempotency_key` collects the result without a second
   * charge: pass it as `idempotency_key` with the same inputs.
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

    const charge = this.chargeFor(request);
    const response = await this.requestCharged<DoResponse | DryRunResponse>("/v1/do", body, charge);

    // Dry run returns immediately
    if ("dry_run" in response && response.dry_run) {
      return response;
    }

    // Unwrap nested { result, meta } into flat convenience interface
    const raw = response as unknown as Record<string, unknown>;
    const doResponse = unwrapDoResponse(raw);

    // If async (status: "executing"), auto-poll until terminal state
    if (doResponse.status === "executing") {
      return this.pollTransaction(doResponse, charge);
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
    return this.requestCharged<DoBatchResponse | DoBatchDryRunResponse>(
      "/v1/do/batch", body, this.chargeFor(request), Math.max(this.timeout, MIN_BATCH_TIMEOUT),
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

  private async pollTransaction(initial: DoResponse, charge: Charge): Promise<DoResponse> {
    const deadline = Date.now() + this.maxPollWait;
    let lastStatus: string = initial.status;

    while (Date.now() < deadline) {
      await this.sleep(this.pollInterval);

      let detail: TransactionDetail;
      try {
        detail = await this.transaction(initial.transaction_id);
        if (typeof detail?.status !== "string") {
          throw new StraleError("execution_failed", "The transaction look-up came back without a status.", 0);
        }
      } catch (err) {
        // The call was accepted and only the look-up failed.
        const failed = err as StraleError;
        throw this.unclear(failed.message, charge, failed.errorCode, failed.statusCode, initial.transaction_id);
      }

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
    throw this.unclear(
      `Timed out waiting for transaction ${initial.transaction_id} (last status: ${lastStatus}).`,
      charge,
      "timeout_exceeded",
      408,
      initial.transaction_id,
    );
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ─── Calls that can cost money ─────────────────────────────────────────────

  private chargeFor(request: { capability_slug?: string; idempotency_key?: string; dry_run?: boolean }): Charge {
    let key: string;
    try {
      key = idempotencyKeyFor(request.idempotency_key);
    } catch (err) {
      throw new InvalidRequestError((err as Error).message);
    }
    return { slug: request.capability_slug, key, repeated: request.idempotency_key != null, dryRun: request.dry_run === true };
  }

  private async requestCharged<T>(
    path: string,
    body: Record<string, unknown>,
    charge: Charge,
    timeoutMs?: number,
  ): Promise<T> {
    const data = await this.request<T>("POST", path, body, { "Idempotency-Key": charge.key }, timeoutMs, charge);
    if (isFailedReplay(data)) {
      const { transaction_id } = data as Record<string, unknown>;
      throw new ExecutionFailedError(FAILED_BEFORE, { transaction_id });
    }
    return data;
  }

  /** The call may have been charged: the error carries the key that collects its result. */
  private unclear(
    what: string,
    { slug, key }: Charge,
    errorCode: ErrorCode,
    statusCode: number,
    transactionId?: string,
  ): StraleError {
    const message = `${mayHaveBeenCharged(what, undefined, slug)} idempotency_key: ${key}`;
    const details = {
      idempotency_key: key,
      retryable: true,
      ...(transactionId ? { transaction_id: transactionId } : {}),
    };
    return errorCode === "timeout_exceeded"
      ? new TimeoutExceededError(message, details)
      : new StraleError(errorCode, message, statusCode, details);
  }

  // ─── HTTP layer ────────────────────────────────────────────────────────────

  private async request<T>(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    body?: Record<string, unknown>,
    extraHeaders?: Record<string, string>,
    timeoutMs: number = this.timeout,
    charge?: Charge,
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

    // A redirect that is followed can fail after the call ran (see neverSent).
    if (charge) init.redirect = "manual";

    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      try {
        init.body = JSON.stringify(body);
      } catch {
        throw new InvalidRequestError(
          "The inputs hold a value that JSON cannot carry. Nothing was sent, so nothing was charged.",
        );
      }
    }

    // For a call that can cost money, an answer that does not say what happened
    // is reported with the key to retry with.
    const noClearAnswer = (what: string, errorCode: ErrorCode, statusCode: number): StraleError =>
      charge!.dryRun
        ? errorCode === "timeout_exceeded"
          ? new TimeoutExceededError(notCharged(what))
          : new StraleError(errorCode, notCharged(what), statusCode)
        : this.unclear(what, charge!, errorCode, statusCode);

    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (err) {
      if (charge) {
        if (!neverSent(err)) {
          throw noClearAnswer(lostAnswer(err, timeoutMs), isTimeout(err) ? "timeout_exceeded" : "execution_failed", 0);
        }
        const repeated = charge.repeated && !charge.dryRun;
        throw new StraleError(
          "execution_failed",
          nothingWasSent(err, repeated) + (repeated ? ` idempotency_key: ${charge.key}` : ""),
          0,
          { retryable: true, ...(repeated ? { idempotency_key: charge.key } : {}) },
        );
      }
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
      if (!response.ok) {
        // An error can repeat what was sent, so the key is taken out of each of its texts.
        data = JSON.parse(JSON.stringify(data), (_name, value) =>
          typeof value === "string" ? withoutApiKey(value, this.apiKey) : value);
      }
    } catch (err) {
      if (charge && isTimeout(err)) throw noClearAnswer(lostAnswer(err, timeoutMs), "timeout_exceeded", 408);
      if (charge) throw noClearAnswer(strangeAnswer(response.status), "execution_failed", response.status);
      throw new StraleError(
        "execution_failed",
        `Invalid JSON response (HTTP ${response.status})`,
        response.status,
      );
    }

    if (charge && !saysWhatHappened(response.status, data)) {
      const code = (data as { error_code?: unknown } | null)?.error_code;
      throw noClearAnswer(
        strangeAnswer(response.status),
        typeof code === "string" ? (code as ErrorCode) : "execution_failed",
        response.status,
      );
    }

    // Check for error responses
    if (!response.ok) {
      const errorBody = data as ApiErrorResponse;
      const keepsKey = charge && !charge.dryRun && (charge.repeated || isAlreadyRunning(errorBody?.error_code));
      const retry = keepsKey && errorBody?.error_code ? errorOnRetry(errorBody.error_code, errorBody.details, undefined, charge.slug) : null;
      if (retry) {
        // A retry met another error: the key of the earlier call must not get lost.
        const { fix, ...details } = errorBody.details ?? {};
        throw createError({
          error_code: errorBody.error_code,
          message: `${retry.replaces ? "" : `${errorBody.message} `}${retry.note} idempotency_key: ${charge!.key}`,
          details: { ...details, ...(retry.replaces ? {} : { fix }), idempotency_key: charge!.key },
        }, response.status);
      }
      if (errorBody?.error_code) {
        throw createError(errorBody, response.status);
      }
      throw new StraleError(
        "execution_failed",
        `HTTP ${response.status}: ${withoutApiKey(JSON.stringify(data), this.apiKey)}`,
        response.status,
      );
    }

    return data as T;
  }
}
