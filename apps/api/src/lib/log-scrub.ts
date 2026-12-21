/**
 * Log scrubbing shared by log.ts (stdout) and log-sink.ts (Better Stack).
 * Lives in its own module because log.ts imports the sink, so the sink could
 * not import it from log.ts without a cycle.
 */

/**
 * Values, not keys: a secret or an address inside a message or an error string.
 * Keys catch the structured case; these catch `Error("bad key sk_live_...")`.
 */
// Every repeat is bounded: these run synchronously in each log call, and an
// unbounded `[...]+@` retried from every position is quadratic on a long
// caller-supplied string (100k chars took ~12 s before the bounds).
const sensitiveValues: Array<[RegExp, string]> = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{1,4096}/gi, "Bearer [Redacted]"],
  // drizzle's DrizzleQueryError message is `Failed query: <sql>\nparams: <bind values>`:
  // the bind values are customer inputs and outputs. Cut from `params:` to the
  // next stack frame (or the end), so the stack of such an error is scrubbed too.
  [/(^|\n)params:[\s\S]{0,65536}?(?=\n\s+at |$)/g, "$1params: [omitted]"],
  [/\bsk-ant-[A-Za-z0-9_-]{1,256}/g, "[Redacted key]"],
  [/\bre_(?=[A-Za-z_]{0,64}\d)[A-Za-z0-9_]{16,256}/g, "[Redacted key]"],
  [/\b(?:sk|rk|whsec)_(?:live|test)_[A-Za-z0-9]{1,256}/g, "[Redacted key]"],
  [/\bwhsec_[A-Za-z0-9+/=]{8,256}/g, "[Redacted key]"],
  [/\beyJ[A-Za-z0-9_-]{1,4096}\.[A-Za-z0-9_-]{1,8192}\.[A-Za-z0-9_-]{1,4096}/g, "[Redacted jwt]"],
  [/([?&](?:api_key|apikey|key|token|access_token|password|secret|signature|email)=)[^&\s#"']{1,4096}/gi, "$1[Redacted]"],
  [/[A-Za-z0-9._%+-]{1,64}(?:@|%40)[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}/gi, "[Redacted email]"],
];
/** Longer strings are cut before scrubbing so one log call stays cheap. */
const MAX_LOGGED_STRING = 16_384;
export function scrubString(text: string): string {
  const bounded = text.length > MAX_LOGGED_STRING
    ? `${text.slice(0, MAX_LOGGED_STRING)}…[truncated ${text.length - MAX_LOGGED_STRING} chars]`
    : text;
  return sensitiveValues.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), bounded);
}

/** Scrub every string inside a parsed log row. Used by the sink on its way out. */
export function scrubDeep(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return scrubString(value);
  if (!value || typeof value !== "object" || depth > 12) return value;
  if (Array.isArray(value)) return value.map(item => scrubDeep(item, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubDeep(v, depth + 1)]));
}
