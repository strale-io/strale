/**
 * True iff a step's recorded value is real capability output — not an error,
 * not skipped-for-missing-inputs, not unavailable.
 *
 * Money-integrity 2026-08-12: this predicate is the billing boundary. The
 * wallet path used `step_count - errors.length`, which counted SKIPPED steps
 * as successes — a solution whose step 1 failed (starving every downstream
 * step's inputs) billed full price for zero executed checks. The x402 path
 * already refused settlement on this exact predicate; both rails now share
 * it. DEC-14: no successful step ⇒ no charge.
 */
export function isSuccessfulStepOutput(v: unknown): boolean {
  if (!v || typeof v !== "object") return false;
  const obj = v as Record<string, unknown>;
  // Executor markers ONLY (review H-1): capabilities legitimately return
  // soft verdicts like {valid:false, error:"Invalid IBAN checksum"} — that
  // is the purchased answer, not a failure. The executor's own failure
  // marker is EXACTLY {error: string} (single key, written by
  // lib/solution-executor.ts); skipped/unavailable carry their boolean flags.
  if (obj.skipped === true || obj.unavailable === true) return false;
  if (Object.keys(obj).length === 1 && typeof obj.error === "string") return false;
  return true;
}
