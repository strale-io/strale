/**
 * What a client says and sends so that nobody pays twice for one call.
 *
 * Every paid call carries an Idempotency-Key. When no usable answer comes
 * back, the caller gets that key and can collect the result with it: the API
 * returns the recorded result and does not charge again. It keeps the key for
 * 90 days (apps/api/src/lib/data-retention.ts), or until the account closes.
 *
 * The same file is kept in packages/mcp-server/src and
 * packages/sdk-typescript/src, because each package is published on its own.
 * packages/mcp-server/tests/charge-safety.test.mjs compares the copies.
 */

/** Header values these clients accept: printable ASCII. */
const SENDABLE = /^[\x20-\x7e]+$/;

export const API_KEY_REFUSED =
  "The Strale API key contains a line break or another character that cannot be sent. Copy it again.";

export const IDEMPOTENCY_KEY_REFUSED =
  "idempotency_key is blank or has a character that cannot be sent. Nothing was sent. Send the key exactly as the earlier call returned it.";

export const FAILED_BEFORE =
  "The call with this idempotency_key failed and was not charged. To run it again, call without idempotency_key.";

/** The API key without surrounding whitespace. Throws, without quoting it, when it cannot be sent. */
export function cleanApiKey(apiKey: string | undefined): string {
  const key = (apiKey ?? "").trim();
  if (key && !SENDABLE.test(key)) throw new Error(API_KEY_REFUSED);
  return key;
}

/** `text` with any copy of the API key taken out. */
export function withoutApiKey(text: string, apiKey: string): string {
  return apiKey ? text.split(apiKey).join("[API key]") : text;
}

/** The caller's key, or a new one. Throws when the caller's key cannot be sent as it is. */
export function idempotencyKeyFor(given?: string | null): string {
  if (given == null) return newKey();
  if (!SENDABLE.test(given) || !given.trim()) throw new Error(IDEMPOTENCY_KEY_REFUSED);
  return given;
}

function newKey(): string {
  // Node 18 has no global crypto. The key has to be unique, not secret.
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return uuid;
  const part = () => Math.random().toString(36).slice(2, 12).padEnd(10, "0");
  return `${Date.now().toString(36)}-${part()}-${part()}`;
}

/**
 * True when the answer says what happened to the call: an error with one of
 * the API's own codes, or a result with its transaction, output or batch.
 * Anything else (a gateway's error page, a cut-off body) does not say whether
 * the call ran. `internal_error` does not say so either.
 */
export function saysWhatHappened(status: number, data: unknown): boolean {
  if (!isObject(data)) return false;
  if (status >= 400) {
    // A 402 payment challenge has no error_code. It is an offer, not a charge.
    if (status === 402 && Array.isArray(data.accepts)) return true;
    return typeof data.error_code === "string" && data.error_code !== "internal_error";
  }
  if (status < 200 || status >= 300) return false;
  if (data.dry_run === true) return true;
  const result = isObject(data.result) ? data.result : data;
  return isText(result.transaction_id) || "output" in result || isText(data.batch_id);
}

/** True for the recorded answer of an earlier call that failed. */
export function isFailedReplay(data: unknown): boolean {
  if (!isObject(data) || !isObject(data.meta) || data.meta.idempotency_replay !== true) return false;
  const result = isObject(data.result) ? data.result : data;
  return result.status === "failed" && !isText(data.batch_id);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

// ─── Failed requests ────────────────────────────────────────────────────────

const CERTIFICATE_ERROR = /^(ERR_TLS_CERT|CERT_|DEPTH_ZERO_SELF_SIGNED|SELF_SIGNED_CERT|UNABLE_TO_)/;

/** True when fetch failed before the request left: no address, no connection, no trusted certificate. */
export function neverSent(err: unknown): boolean {
  const e = err as { code?: unknown; syscall?: unknown; message?: unknown; errors?: unknown; cause?: unknown } | null | undefined;
  if (typeof e !== "object" || e === null) return false;
  // Node tries each address of a host and reports the failures together.
  if (Array.isArray(e.errors) && e.errors.length > 0) return e.errors.every(neverSent);
  if (e.syscall === "connect" || e.syscall === "getaddrinfo") return true;
  // The two refusals that fetch itself gives without a code.
  if (e.message === "bad port" || e.message === "unknown scheme") return true;
  if (typeof e.code === "string") {
    if (["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT", "ERR_INVALID_URL"].includes(e.code)) return true;
    if (CERTIFICATE_ERROR.test(e.code)) return true;
  }
  return e.cause !== undefined && e.cause !== err && neverSent(e.cause);
}

/** A short name for the error, never its message: a message can quote a header. */
export function errorName(err: unknown): string {
  const e = err as { code?: unknown; name?: unknown; cause?: unknown } | null | undefined;
  const code = (e?.cause as { code?: unknown } | undefined)?.code ?? e?.code;
  if (typeof code === "string" && /^[A-Z0-9_]+$/.test(code)) return code;
  return typeof e?.name === "string" && /^\w+$/.test(e.name) ? e.name : "Error";
}

export function isTimeout(err: unknown): boolean {
  const name = (err as { name?: unknown } | null | undefined)?.name;
  return name === "TimeoutError" || name === "AbortError";
}

// ─── Wording ────────────────────────────────────────────────────────────────

/** First sentence for a request that failed after it may have left. */
export function lostAnswer(err: unknown, timeoutMs?: number): string {
  return isTimeout(err) && timeoutMs !== undefined
    ? `No answer within ${timeoutMs / 1000} seconds.`
    : `The answer from Strale was lost (${errorName(err)}).`;
}

/** First sentence for an answer that does not say what happened. */
export function strangeAnswer(status: number): string {
  return `HTTP ${status} came back without a result from Strale.`;
}

/** The call may have been charged. Give the idempotency key next to this. */
export function mayHaveBeenCharged(what: string, again = "Call again"): string {
  return `${what} The call may still have completed and been charged. ${again} with the same inputs and this idempotency_key to collect the result without a second charge.`;
}

/** For a call that cannot cost anything: no API key, a free tool or a dry run. */
export function notCharged(what: string): string {
  return `${what} Nothing was charged. Try again.`;
}

/** The request never left. `repeated`: the caller brought the key, so an earlier call may have used it. */
export function nothingWasSent(err: unknown, repeated: boolean, again = "Call again"): string {
  const what = `Could not reach Strale (${errorName(err)}).`;
  return repeated
    ? `${what} Nothing was sent this time. An earlier call with this idempotency_key may still have been charged. ${again} with the same inputs and this idempotency_key.`
    : `${what} Nothing was sent, so nothing was charged.`;
}
