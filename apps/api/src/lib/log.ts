/**
 * Structured logger (F-0-014, supports F-0-009's fireAndForget).
 *
 * Pino writes one JSON object per line to stdout, which Railway captures. When
 * BETTERSTACK_SOURCE_TOKEN and BETTERSTACK_INGEST_HOST are both set (Railway
 * prod, DEC-20261029-A: Better Stack, EU region), the same redacted lines are
 * also shipped by log-sink.ts. Unset, shipping is a no-op announced once at boot.
 *
 * This module is the single swap point: every `logError`/`logWarn` call site
 * in the codebase routes through here, so future changes (different sink,
 * sampling, redaction) live in one file. `console.*` does not pass through
 * here and never reaches the sink.
 */

import pino from "pino";
import { scrubString } from "./log-scrub.js";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { unwrapDbError } from "./db-error.js";
import { createBetterStackSink, resolveSinkConfig, type LogSink } from "./log-sink.js";

export { scrubString };

/** Shared by stdout and the optional sink: redact before either receives data. */
const sensitiveFields = ["authorization", "Authorization", "api_key", "apiKey", "token", "tokens", "api_token", "accessToken", "refreshToken", "idToken", "access_token", "refresh_token", "id_token", "password", "x-payment", "X-Payment", "payment-signature", "PAYMENT-SIGNATURE", "paymentSignature", "payment_signature", "signature", "email", "to", "user_email", "recipient", "email_to",
  // H8 additions: more auth-header and secret shapes, customer inputs and bodies, payment payloads.
  "cookie", "set-cookie", "x-api-key", "proxy-authorization", "secret", "client_secret", "private_key",
  "input", "inputs", "user_input", "capability_input", "body", "request_body", "payload", "payment_payload", "paymentPayload",
  "card", "card_number"];
/**
 * drizzle wraps a failed query in DrizzleQueryError, whose message is
 * `Failed query: <sql>\nparams: <bind values>` — customer inputs and outputs.
 * Replace the wrapper with the driver error underneath (code, constraint and
 * message, no params) before anything is serialised. Other errors pass through.
 */
export function safeError<T>(err: T): T | Error {
  if (!(err instanceof Error)) return err;
  const cause = unwrapDbError(err);
  // A DrizzleQueryError always becomes a params-free error, cause or not:
  // pino would otherwise serialise its enumerable `params`.
  if (cause === err && !(err instanceof DrizzleQueryError)) return err;
  const inner = cause instanceof Error && cause !== err ? cause : new Error("query failed");
  const safe = new Error(`db query failed: ${inner.message}`);
  safe.name = inner.name;
  safe.stack = inner.stack;
  const code = (inner as { code?: unknown }).code;
  if (typeof code === "string") (safe as Error & { code?: string }).code = code;
  return safe;
}

/** Name, message and stack of any thrown value, DB-wrapper-safe. Scrubbing happens at the log boundary. */
export function describeError(err: unknown): { name: string; message: string; stack?: string } {
  const e = safeError(err);
  return e instanceof Error
    ? { name: e.name, message: e.message, stack: e.stack }
    : { name: "NonError", message: String(e) };
}

const secretKeys = new Set(sensitiveFields.map(key => key.toLowerCase()));
function redactNested(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === "string") return scrubString(value);
  if (!value || typeof value !== "object") return value;
  // Preserve native serialization (Buffer.toJSON is pino's responsibility).
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer || value instanceof Date || value instanceof URL) return value;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  const serializable = value as { toJSON?: () => unknown };
  if (typeof serializable.toJSON === "function") {
    const serialized = serializable.toJSON();
    if (serialized !== value) {
      const result = redactNested(serialized, seen);
      seen.delete(value);
      return result;
    }
  }
  const record = value instanceof Error ? pino.stdSerializers.err(safeError(value) as Error) : value;
  const result = Array.isArray(record)
    ? record.map(item => redactNested(item, seen))
    : Object.fromEntries(Object.entries(record).map(([key, item]) => [key,
        secretKeys.has(key.toLowerCase()) ? "[Redacted]" : redactNested(item, seen)]));
  seen.delete(value);
  return result;
}
export const logOptions: pino.LoggerOptions = {
  level: process.env.LOG_LEVEL ?? "info",
  base: { env: process.env.NODE_ENV ?? "development" },
  redact: {
    paths: sensitiveFields.map(key => `["${key}"]`),
    censor: "[Redacted]",
  },
  // Recursion covers nesting and casing. Avoid wildcard traversal of native
  // objects: cloning a URL prototype in pino redaction breaks its private slots.
  formatters: { log: object => redactNested(object) as Record<string, unknown> },
  // The message and printf arguments never reach `formatters.log`. An Error
  // passed alone becomes the message after this hook, so give it a scrubbed one.
  hooks: {
    logMethod(args, method) {
      const scrubbed = args.map(arg => (typeof arg === "string" ? scrubString(arg) : arg));
      if (scrubbed[0] instanceof Error && typeof scrubbed[1] !== "string") scrubbed.splice(1, 0, scrubString((safeError(scrubbed[0]) as Error).message));
      method.apply(this, scrubbed as Parameters<typeof method>);
    },
  },
};

const sinkConfig = resolveSinkConfig();
let sink: LogSink | null = null;
if (sinkConfig.state === "enabled") sink = createBetterStackSink({ token: sinkConfig.token, host: sinkConfig.host });

export const log = sink
  ? pino(logOptions, pino.multistream([
      { level: logOptions.level as pino.Level, stream: pino.destination(1) },
      { level: logOptions.level as pino.Level, stream: sink },
    ]))
  : pino(logOptions);

/** Send what the sink still holds. Registered with shutdown in index.ts; a no-op when unset. */
export function closeLogSink(): Promise<void> {
  return sink ? sink.close() : Promise.resolve();
}

// Once at boot, never an error: an unset sink is a supported state.
if (sinkConfig.state === "enabled") {
  log.info({ label: "log-sink.enabled", host: sinkConfig.host, eu_region: /(^|[.-])eu-/.test(sinkConfig.host) }, "log-sink.enabled");
} else if (sinkConfig.state === "misconfigured") {
  log.warn({ label: "log-sink.misconfigured", reason: sinkConfig.reason }, "log-sink.misconfigured");
} else if (sinkConfig.reason !== "test runner") {
  log.info({ label: "log-sink.disabled", reason: sinkConfig.reason }, "log-sink.disabled");
}

export type LogContext = Record<string, unknown>;

/**
 * Emit a structured error. `label` is a kebab-case slug used for grouping
 * in the sink; `err` is the underlying Error or unknown; `ctx` is any
 * additional structured fields. The message that appears at the log line's
 * surface is the label itself — searchability wins over prose.
 */
export function logError(label: string, err: unknown, ctx?: LogContext): void {
  log.error(
    {
      label,
      err: err instanceof Error ? describeError(err) : err,
      ...(ctx ?? {}),
    },
    label,
  );
}

/**
 * Emit a structured warning. Used for expected-but-worth-tracking events
 * (SSRF blocks, rate-limit denials, free-tier cap hits).
 */
export function logWarn(label: string, message: string, ctx?: LogContext): void {
  log.warn({ label, ...(ctx ?? {}) }, message);
}
