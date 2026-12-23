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

export function nameProblem(value: unknown): string | null {
  return typeof value === "string" && value.length <= 120 ? null : "'name' must be a string of at most 120 characters.";
}

export async function webhookProblem(value: unknown): Promise<string | null> {
  const problem = await checkCallbackUrl(value);
  return problem ? `'webhook_url': ${problem}` : null;
}
