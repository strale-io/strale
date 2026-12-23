import { aggregateSolutionOutcome, outcomeFromOutput } from "./execution-outcome.js";
import { evaluateGates } from "./solution-executor.js";
import { sanitizeFailureReason } from "./sanitize.js";

/** The columns of a finished bundle run that its replay is built from. */
export interface RecordedBundle {
  id: string;
  status: string;
  output: unknown;
  error: string | null;
  priceCents: number;
  latencyMs: number | null;
}

interface StoredAudit {
  steps?: Array<{ capabilitySlug: string; status: string; error: string | null }>;
  stepsFailed?: number;
  refunded?: boolean;
}

/** How `markSkippedByGate` starts the reason of a step that a gate stopped. */
const STOPPED_BY_GATE = "Not run — ";

/**
 * The answer to a repeated key: the recorded run, with what the first answer
 * said about failures, a stop and the charge. Without that, a bundle that was
 * stopped and refunded reads as a success.
 *
 * The row does not hold the first answer itself, so three things can differ.
 * Whether a retry could help is not stored and is left out. Failed steps come
 * from the audit trail. The gate's field comes from `gates`, today's
 * definition of the bundle, and is left out when that no longer stops the run.
 */
export function replayedBundle(
  prior: RecordedBundle,
  /** The run's stored audit, already through `redactAuditTrail`. */
  storedAudit: unknown,
  slug: string,
  gates: Array<{ capabilitySlug: string; gateCondition: unknown }>,
) {
  const audit = storedAudit as StoredAudit | null;
  const failed = prior.status === "failed";
  const refunded = failed || audit?.refunded === true;
  const steps = (prior.output as { steps?: unknown } | null)?.steps ?? prior.output;
  const results = (steps ?? {}) as Record<string, Record<string, unknown> | null>;

  const failures = audit?.stepsFailed
    ? (audit.steps ?? [])
        .filter((s) => s.status === "failed" || s.status === "unavailable")
        .map((s) => ({ capability_slug: s.capabilitySlug, error: s.error ?? "This step failed." }))
    : [];
  const gated = refunded ? stoppedBy(results, gates) : undefined;
  // The rule that refunded the run, read from its results. Null when it needs
  // something that was not stored.
  const reason = prior.error
    ? sanitizeFailureReason(prior.error)
    : aggregateSolutionOutcome(Object.entries(results).map(([s, output]) => outcomeFromOutput(s, output))).error_message;

  return {
    result: {
      transaction_id: prior.id,
      solution_slug: slug,
      status: !failed && audit?.stepsFailed ? "partial" : prior.status,
      steps,
      ...(failures.length ? { errors: failures.map((s) => `${s.capability_slug}: ${s.error}`) } : {}),
      ...(failures.length || (refunded && !gated)
        ? {
            details: {
              ...(refunded && !gated ? { charged: false, ...(reason ? { reason } : {}) } : {}),
              next_step: refunded
                ? "This run was refunded, and this Idempotency-Key only returns its record. To run the bundle again, use a new key."
                : "Inspect the failed steps before retrying; a rerun charges the solution price again.",
              errors: failures,
            },
          }
        : {}),
      // A failed run was not charged; showing its list price next to
      // status:"failed" would read as a charge or a success.
      price_cents: refunded ? 0 : prior.priceCents,
      latency_ms: prior.latencyMs,
      ...(gated ? { gated: { ...gated, charged: false } } : {}),
    },
    meta: { idempotency_replay: true, audit },
  };
}

function stoppedBy(
  results: Record<string, Record<string, unknown> | null>,
  gates: Array<{ capabilitySlug: string; gateCondition: unknown }>,
) {
  const gate = evaluateGates(gates.map((g) => ({ ...g, output: results[g.capabilitySlug] ?? null })));
  const stopped = Object.values(results)
    .map((r) => (r?.skipped === true ? String(r.reason) : ""))
    .find((r) => r.startsWith(STOPPED_BY_GATE));
  if (!gate && !stopped) return undefined;
  return {
    ...(gate ? { stopped_at: gate.capabilitySlug, field: gate.field, observed: gate.observed } : {}),
    reason: stopped ? stopped.slice(STOPPED_BY_GATE.length) : gate!.reason,
  };
}
