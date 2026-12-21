import { AsyncLocalStorage } from "node:async_hooks";

const context = new AsyncLocalStorage<{ failed: boolean }>();
/** A caught failure must not turn a resolved handler into a success heartbeat. */
export function noteJobFailure(): void {
  const current = context.getStore();
  if (current) current.failed = true;
}
/** Outcomes a handler returns when the run went wrong, as opposed to a skip. */
const FAILED_OUTCOMES = new Set(["error", "errored", "failed"]);

/**
 * `successful`: the run proves the job works (it may refresh the heartbeat).
 * `failed`: the run went wrong (a noted failure, failed > 0, or an error
 * outcome). A skip such as `not_due` or `skipped-lock-busy` is neither: it
 * proves nothing and must not be recorded as an error (audit batch 0.6 review).
 */
export async function observeJobOutcome<T>(handler: () => Promise<T>): Promise<{ value: T; successful: boolean; failed: boolean }> {
  return context.run({ failed: false }, async () => {
    const value = await handler();
    const result = value as { outcome?: string; failed?: number } | undefined;
    const outcome = result?.outcome;
    const failed = context.getStore()!.failed ||
      Boolean(result?.failed && result.failed > 0) ||
      (outcome !== undefined && FAILED_OUTCOMES.has(outcome));
    return { value, failed, successful: !failed &&
      (!outcome || ["ok", "completed", "ingested", "skipped-unchanged", "unchanged"].includes(outcome)) };
  });
}

/** Failed findings still prove a check ran; a caught execution error does not. */
export function checksCompleted(results: readonly { details: string }[]): boolean {
  return results.length > 0 && !results.some((r) => /^Check (?:error|failed):/.test(r.details));
}
