import { aggregateSolutionOutcome, outcomeFromOutput } from "./execution-outcome.js";
import { evaluateGates, type SolutionExecutionResult } from "./solution-executor.js";
import { sanitizeFailureReason } from "./sanitize.js";
import { storedBundleOutput } from "./settings-error-text.js";
import { chargedRunNextStep, stepFailureEntries, type StepFailure } from "./solution-step-failure.js";
import { storedBundleProvenance } from "./source-notices.js";

/** The columns of a finished bundle run that its replay is built from. */
export interface RecordedBundle {
  id: string;
  status: string;
  output: unknown;
  error: string | null;
  priceCents: number;
  latencyMs: number | null;
  provenance: unknown;
}

/** The parts of a bundle's first answer that its results alone do not tell. */
interface BundleAnswer {
  status: string;
  /** Why the run was not charged. Null when it was. */
  refund_reason: string | null;
  /** The steps the answer listed as not done, skipped ones included. */
  errors: Array<{ capability_slug: string; error?: unknown; retryable?: unknown }>;
  gated?: { stopped_at?: string; field?: string; observed?: unknown; reason: string; charged: false };
}

/** What the first answer says, stored in the run's audit so that a repeated key can say it again. */
export function bundleAnswer(
  status: string,
  refundReason: string | null,
  failures: readonly StepFailure[],
  gated: SolutionExecutionResult["gated"],
): BundleAnswer {
  return {
    status,
    refund_reason: refundReason,
    errors: stepFailureEntries(failures) as BundleAnswer["errors"],
    ...(gated
      ? { gated: { stopped_at: gated.capabilitySlug, field: gated.field, observed: gated.observed, reason: gated.reason, charged: false as const } }
      : {}),
  };
}

/** A stored "slug: text" line of a failed step, with the text as it may be shown. */
export function redactedStepError(line: string): string {
  const textStart = line.indexOf(": ") + 2;
  return textStart < 2 ? sanitizeFailureReason(line) : line.slice(0, textStart) + sanitizeFailureReason(line.slice(textStart));
}

interface StoredAudit {
  /** Missing on runs from before it was stored, and on runs that broke off without results. */
  answer?: BundleAnswer;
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
 * Whether a retry of the whole bundle could help is left out: this key only
 * returns the record.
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
  const output = storedBundleOutput(prior.output);
  const steps = (output as { steps?: unknown } | null)?.steps ?? output;
  const results = (steps ?? {}) as Record<string, Record<string, unknown> | null>;

  const answer = audit?.answer ?? answerFromResults(prior, audit, results, refunded, gates);
  const { gated, refund_reason: reason, errors } = answer;
  const provenance = storedBundleProvenance(prior.provenance);

  return {
    result: {
      transaction_id: prior.id,
      solution_slug: slug,
      status: answer.status,
      ...(provenance ? { provenance } : {}),
      steps,
      ...(errors.length ? { errors: errors.map((s) => `${s.capability_slug}: ${s.error}`) } : {}),
      ...(errors.length || (refunded && !gated)
        ? {
            details: {
              ...(refunded && !gated ? { charged: false, ...(reason ? { reason } : {}) } : {}),
              next_step: refunded
                ? "This run was refunded, and this Idempotency-Key only returns its record. To run the bundle again, use a new key."
                : chargedRunNextStep(errors.some((e) => e.retryable !== false)),
              errors,
            },
          }
        : {}),
      // A failed run was not charged; showing its list price next to
      // status:"failed" would read as a charge or a success.
      price_cents: refunded ? 0 : prior.priceCents,
      latency_ms: prior.latencyMs,
      ...(gated ? { gated } : {}),
    },
    meta: { idempotency_replay: true, audit },
  };
}

/** The first answer of a run that did not store it, as far as its results and audit still tell. */
function answerFromResults(
  prior: RecordedBundle,
  audit: StoredAudit | null,
  results: Record<string, Record<string, unknown> | null>,
  refunded: boolean,
  gates: Array<{ capabilitySlug: string; gateCondition: unknown }>,
): BundleAnswer {
  const reason = prior.error
    ? sanitizeFailureReason(prior.error)
    : aggregateSolutionOutcome(Object.entries(results).map(([s, output]) => outcomeFromOutput(s, output))).error_message;
  const gated = refunded ? stoppedBy(results, reason ? [] : gates) : undefined;
  return {
    status: prior.status !== "failed" && audit?.stepsFailed ? "partial" : prior.status,
    refund_reason: reason,
    errors: audit?.stepsFailed
      ? (audit.steps ?? [])
          .filter((s) => s.status === "failed" || s.status === "unavailable")
          .map((s) => ({ capability_slug: s.capabilitySlug, error: s.error ?? "This step failed." }))
      : [],
    ...(gated ? { gated } : {}),
  };
}

/**
 * The gate that stopped a run. `gates` is today's definition of the bundle, so
 * it is only given for a run that has no other reason for its refund.
 */
function stoppedBy(
  results: Record<string, Record<string, unknown> | null>,
  gates: Array<{ capabilitySlug: string; gateCondition: unknown }>,
): BundleAnswer["gated"] {
  const gate = evaluateGates(gates.map((g) => ({ ...g, output: results[g.capabilitySlug] ?? null })));
  const stopped = Object.values(results)
    .map((r) => (r?.skipped === true ? String(r.reason) : ""))
    .find((r) => r.startsWith(STOPPED_BY_GATE));
  if (!gate && !stopped) return undefined;
  return {
    ...(gate ? { stopped_at: gate.capabilitySlug, field: gate.field, observed: gate.observed } : {}),
    reason: stopped ? stopped.slice(STOPPED_BY_GATE.length) : gate!.reason,
    charged: false,
  };
}
