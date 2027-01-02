"use strict";
/**
 * What a client says and sends so that nobody pays twice for one call.
 *
 * Every paid call carries an Idempotency-Key. When no usable answer comes
 * back, the caller gets that key and can collect the result with it: the API
 * returns the recorded result and does not charge again. It keeps the key for
 * 90 days (apps/api/src/lib/data-retention.ts), or until the transaction is
 * deleted or the account closes.
 *
 * The same file is kept in packages/mcp-server/src and
 * packages/{sdk-typescript,cli,ai-sdk-strale}/src, because each package is published on its own.
 * packages/n8n-nodes-strale/nodes/Strale/chargeSafety.ts and
 * packages/zapier-strale/lib/charge-safety.js are made from it.
 * packages/mcp-server/tests/charge-safety.test.mjs compares the copies.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.FAILED_BEFORE = exports.IDEMPOTENCY_KEY_REFUSED = exports.API_KEY_REFUSED = void 0;
exports.cleanApiKey = cleanApiKey;
exports.withoutApiKey = withoutApiKey;
exports.idempotencyKeyFor = idempotencyKeyFor;
exports.saysWhatHappened = saysWhatHappened;
exports.isFailedReplay = isFailedReplay;
exports.neverSent = neverSent;
exports.errorName = errorName;
exports.isTimeout = isTimeout;
exports.lostAnswer = lostAnswer;
exports.strangeAnswer = strangeAnswer;
exports.mayHaveBeenCharged = mayHaveBeenCharged;
exports.stillRunning = stillRunning;
exports.isAlreadyRunning = isAlreadyRunning;
exports.errorOnRetry = errorOnRetry;
exports.notCharged = notCharged;
exports.nothingWasSent = nothingWasSent;
/**
 * With a transaction, these say that the call with this key ran, failed and
 * was not charged. Without one, the API did not get as far as the earlier call.
 */
const RAN_AND_NOT_CHARGED = ["execution_failed", "timeout_exceeded", "transaction_finalization_failed"];
/** Header values these clients accept: printable ASCII. */
const SENDABLE = /^[\x20-\x7e]+$/;
exports.API_KEY_REFUSED = "The Strale API key contains a line break or another character that cannot be sent. Copy it again.";
exports.IDEMPOTENCY_KEY_REFUSED = "idempotency_key is blank or has a character that cannot be sent. Nothing was sent. For a new call, leave idempotency_key out. For a retry, send the key exactly as the earlier call returned it.";
exports.FAILED_BEFORE = "The call with this idempotency_key failed and was not charged. To run it again, call without idempotency_key.";
/** The API key without surrounding whitespace. Throws, without quoting it, when it cannot be sent. */
function cleanApiKey(apiKey) {
    const key = (apiKey ?? "").trim();
    if (key && !SENDABLE.test(key))
        throw new Error(exports.API_KEY_REFUSED);
    return key;
}
/** `text` with any copy of the API key taken out. */
function withoutApiKey(text, apiKey) {
    return apiKey ? text.split(apiKey).join("[API key]") : text;
}
/** The caller's key, or a new one. Throws when the caller's key cannot be sent as it is. */
function idempotencyKeyFor(given) {
    if (given == null)
        return newKey();
    if (!SENDABLE.test(given) || !given.trim())
        throw new Error(exports.IDEMPOTENCY_KEY_REFUSED);
    return given;
}
function newKey() {
    // Node 18 has no global crypto. The key has to be unique, not secret.
    const uuid = globalThis.crypto?.randomUUID?.();
    if (uuid)
        return uuid;
    const part = () => Math.random().toString(36).slice(2, 12).padEnd(10, "0");
    return `${Date.now().toString(36)}-${part()}-${part()}`;
}
/**
 * True when the answer says what happened to the call: an error with one of
 * the API's own codes, or a result with its transaction, output or batch.
 * Anything else (a gateway's error page, a cut-off body) does not say whether
 * the call ran. `internal_error` does not say so either.
 */
function saysWhatHappened(status, data) {
    if (!isObject(data))
        return false;
    if (status >= 400) {
        // A 402 payment challenge has no error_code. It is an offer, not a charge.
        if (status === 402 && Array.isArray(data.accepts))
            return true;
        return typeof data.error_code === "string" && data.error_code !== "internal_error";
    }
    if (status < 200 || status >= 300)
        return false;
    if (data.dry_run === true)
        return true;
    const result = isObject(data.result) ? data.result : data;
    return isText(result.transaction_id) || "output" in result || isText(data.batch_id);
}
/** True for the recorded answer of an earlier call that failed. */
function isFailedReplay(data) {
    if (!isObject(data) || !isObject(data.meta) || data.meta.idempotency_replay !== true)
        return false;
    const result = isObject(data.result) ? data.result : data;
    return result.status === "failed" && !isText(data.batch_id);
}
function isObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isText(value) {
    return typeof value === "string" && value !== "";
}
// ─── Failed requests ────────────────────────────────────────────────────────
const CERTIFICATE_ERROR = /^(ERR_TLS_CERT|CERT_|DEPTH_ZERO_SELF_SIGNED|SELF_SIGNED_CERT|UNABLE_TO_)/;
/**
 * True when fetch failed before the request left: no address, no connection,
 * no trusted certificate. Only for a request sent with `redirect: "manual"`:
 * a redirect that is followed can fail in the same ways after the call ran.
 */
function neverSent(err) {
    const e = err;
    if (typeof e !== "object" || e === null)
        return false;
    // Node tries each address of a host and reports the failures together.
    if (Array.isArray(e.errors) && e.errors.length > 0)
        return e.errors.every(neverSent);
    if (e.syscall === "connect" || e.syscall === "getaddrinfo")
        return true;
    // The two refusals that fetch itself gives without a code.
    if (e.message === "bad port" || e.message === "unknown scheme")
        return true;
    if (typeof e.code === "string") {
        if (["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT", "ERR_INVALID_URL"].includes(e.code))
            return true;
        if (CERTIFICATE_ERROR.test(e.code))
            return true;
    }
    return e.cause !== undefined && e.cause !== err && neverSent(e.cause);
}
/** A short name for the error, never its message: a message can quote a header. */
function errorName(err) {
    const e = err;
    const code = e?.cause?.code ?? e?.code;
    if (typeof code === "string" && /^[A-Z0-9_]+$/.test(code))
        return code;
    return typeof e?.name === "string" && /^\w+$/.test(e.name) ? e.name : "Error";
}
function isTimeout(err) {
    const name = err?.name;
    return name === "TimeoutError" || name === "AbortError";
}
// ─── Wording ────────────────────────────────────────────────────────────────
/** First sentence for a request that failed after it may have left. */
function lostAnswer(err, timeoutMs) {
    return isTimeout(err) && timeoutMs !== undefined
        ? `No answer within ${timeoutMs / 1000} seconds.`
        : `The answer from Strale was lost (${errorName(err)}).`;
}
/** First sentence for an answer that does not say what happened. */
function strangeAnswer(status) {
    return `HTTP ${status} came back without a result from Strale.`;
}
/**
 * Tools whose answer holds posts written by other people. Strale keeps none, so
 * a retry cannot return them. The same slugs as in
 * apps/api/src/lib/not-kept-outputs.ts, whose test compares the lists.
 */
const ANSWERS_NOT_KEPT = ["hacker-news-search", "public-posts-search"];
/** Follows a promise of the result, for a tool that cannot keep it. Empty for every other tool, and when the tool is not known. */
function notKept(slug) {
    return slug !== undefined && ANSWERS_NOT_KEPT.includes(slug)
        ? " Exception: the posts this tool returns are sent once and not kept, so a retry returns only a record of the call."
        : "";
}
/** The call may have been charged. Give the idempotency key next to this. `slug`: the tool that was called. */
function mayHaveBeenCharged(what, again = "Call again", slug) {
    return `${what} The call may still have completed and been charged. ${again} with the same inputs and this idempotency_key to collect the result without a second charge.${notKept(slug)}`;
}
/**
 * The call was accepted and has no result yet. The API charges a slow tool up
 * front and answers before it is done; only the same key collects the result
 * without paying again.
 */
function stillRunning(what = "The call is still running and is already paid for.", again = "Call again", slug) {
    return `${what} ${again} with the same inputs and this idempotency_key in a few seconds to collect the result without a second charge.${notKept(slug)}`;
}
/**
 * True when Strale says that this call is running already. That can happen to
 * a new call too: something on the way can send it twice.
 */
function isAlreadyRunning(code) {
    return code === "request_in_progress";
}
/**
 * What to add when a retry meets one of the API's own errors, so that the key
 * of the earlier call does not get lost. `replaces` marks the errors whose own
 * text is not to be shown: it would advise a new key, which pays again.
 * Null when the error settles the call.
 */
function errorOnRetry(code, details, again = "Call again", slug) {
    const transactionId = details?.transaction_id;
    if (RAN_AND_NOT_CHARGED.includes(code) && transactionId)
        return null;
    if (isAlreadyRunning(code)) {
        return { note: stillRunning("The call with this idempotency_key is still running.", again, slug), replaces: true };
    }
    if (code === "idempotency_key_reused") {
        return {
            note: `This idempotency_key belongs to an earlier call with other inputs, which may already have been charged. ${again} with the original inputs and this idempotency_key to collect its result.${notKept(slug)} A call with a new key is a new paid call.`,
            replaces: true,
        };
    }
    return {
        note: `The earlier call may still have been charged. Once this is solved, ${again.charAt(0).toLowerCase()}${again.slice(1)} with the same inputs and this idempotency_key.`,
        replaces: false,
    };
}
/** For a call that cannot cost anything: no API key, or a dry run. */
function notCharged(what) {
    return `${what} Nothing was charged. Try again.`;
}
/** The request never left. `repeated`: the caller brought the key, so an earlier call may have used it. */
function nothingWasSent(err, repeated, again = "Call again") {
    const what = `Could not reach Strale (${errorName(err)}).`;
    return repeated
        ? `${what} Nothing was sent this time. An earlier call with this idempotency_key may still have been charged. ${again} with the same inputs and this idempotency_key.`
        : `${what} Nothing was sent, so nothing was charged.`;
}
