/**
 * The rules a monitor's settings must meet, shared by create and PATCH so a
 * change can never set what create would refuse. Each returns the problem as
 * a sentence, or null.
 */
import { checkCallbackUrl } from "../jobs/callbacks.js";
import {
  MAX_INTERVAL_SECONDS,
  MAX_MONTHLY_CAP_CENTS,
  MIN_INTERVAL_SECONDS,
  type MonitorableTool,
} from "./config.js";

function isInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v);
}

export function intervalProblem(value: unknown, tool: MonitorableTool | null): string | null {
  const min = Math.max(MIN_INTERVAL_SECONDS, tool?.minIntervalSeconds ?? 0);
  return isInt(value) && value >= min && value <= MAX_INTERVAL_SECONDS
    ? null
    : `'interval_seconds' must be a whole number from ${min} to ${MAX_INTERVAL_SECONDS}.`;
}

export function capProblem(value: unknown): string | null {
  return isInt(value) && value >= 1 && value <= MAX_MONTHLY_CAP_CENTS
    ? null
    : `'monthly_cap_cents' must be a whole number from 1 to ${MAX_MONTHLY_CAP_CENTS}.`;
}

/** A cap below one run's price could never run. */
export function capBelowPriceProblem(cap: number, priceCents: number): string | null {
  return cap < priceCents ? `'monthly_cap_cents' is below the price of one run (${priceCents}).` : null;
}

const CONTROL_CHARACTER = /\p{Cc}/u;

export function nameProblem(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 120) return "'name' must be a string of at most 120 characters.";
  return CONTROL_CHARACTER.test(value) ? "'name' must not contain control characters." : null;
}

/**
 * Text Postgres refuses to store as jsonb: a NUL, or half of a surrogate pair.
 * JSON.stringify writes both as escapes; an even number of backslashes before
 * the escape means the caller typed a backslash, which is fine.
 */
const UNSTORABLE_ESCAPE = /(?<!\\)(?:\\\\)*\\u(?:0000|d[89a-f])/;

export function inputsProblem(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "'inputs' must be an object.";
  const text = JSON.stringify(value);
  if (text.length > 4_000) return "'inputs' is too large for a monitor.";
  return UNSTORABLE_ESCAPE.test(text) ? "'inputs' contains a character that cannot be stored." : null;
}

export async function webhookProblem(value: unknown): Promise<string | null> {
  if (typeof value === "string" && CONTROL_CHARACTER.test(value)) return "'webhook_url' must not contain control characters.";
  const problem = await checkCallbackUrl(value);
  return problem ? `'webhook_url': ${problem}` : null;
}
