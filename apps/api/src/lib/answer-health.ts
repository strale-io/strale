/**
 * What a real customer call says about a tool's health, recorded the same way
 * on every rail that sells single calls: the wallet (lib/do/dispatch.ts,
 * lib/do/batch.ts) and the x402 gateway (routes/x402-gateway-v2.ts).
 *
 * Until 2026-12-23 only the wallet rail recorded these signals, so a tool that
 * went bad for x402 buyers alone was noticed late. One module, so the rails
 * cannot drift apart again.
 *
 * Every write here is fire-and-forget: it starts after the caller's current
 * step, and a failure is logged and never reaches the buyer or the payment.
 */
import { peekCircuitBreaker, recordFailure, recordSuccess, type CircuitBreakerCheck } from "./circuit-breaker.js";
import { shouldCountAgainstCapability, type AttributedCall } from "./execution-outcome.js";
import { fireAndForget } from "./fire-and-forget.js";
import { logError } from "./log.js";
import { recordPiggybackResult } from "./piggyback-monitor.js";

/**
 * A call that was served: the breaker records a success, and the answer is
 * checked against the tool's output schema and guaranteed fields. Call it once
 * per served call, never for a replay of a stored answer.
 */
export function recordServedAnswer(call: {
  slug: string;
  output: unknown;
  outputSchema: Record<string, unknown> | null;
  latencyMs: number;
}): void {
  const { slug, output, outputSchema, latencyMs } = call;
  fireAndForget(() => recordSuccess(slug), { label: "circuit-breaker-record-success", context: { slug } });
  if (output) {
    fireAndForget(
      () => recordPiggybackResult(slug, output, outputSchema ?? {}, latencyMs),
      { label: "piggyback-record", context: { slug } },
    );
  }
}

/**
 * A call that failed. Pass the thrown value, not only its message, and the call:
 * a refusal, bad caller input, or inputs outside the tool's declared schema
 * (`shouldCountAgainstCapability`) never count against the tool. Returns whether it counted. The single-call
 * wallet paths in dispatch.ts use the same two functions directly, because they
 * also start a verification test run.
 */
export function recordFailedCall(slug: string, error: unknown, call: AttributedCall): boolean {
  if (!shouldCountAgainstCapability(error, call)) return false;
  const message = error instanceof Error ? error.message : String(error);
  fireAndForget(() => recordFailure(slug, message), { label: "circuit-breaker-record-failure", context: { slug } });
  return true;
}

/**
 * The open breaker that should refuse this call, or null to go ahead. It only
 * reads, so it is safe before the payment is verified. If the
 * breaker cannot be read the call goes ahead: a health-table fault is not a
 * reason to refuse a buyer.
 */
export async function openBreaker(slug: string): Promise<CircuitBreakerCheck | null> {
  try {
    const check = await peekCircuitBreaker(slug);
    return check.allowed ? null : check;
  } catch (err) {
    logError("circuit-breaker-check-failed", err, { slug });
    return null;
  }
}
