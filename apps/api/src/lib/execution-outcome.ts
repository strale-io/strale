/**
 * The canonical answer to "what happened, and may we charge for it" (WP4, CR-02).
 *
 * Before this module, five rails each decided that question their own way:
 *
 *   /v1/do sync      — `executeWithRetry` not throwing IS success
 *   /v1/do async     — promise resolution IS success
 *   wallet solutions — `refundRequired = allFailed || gated !== undefined`
 *   x402 capability  — the executor resolving IS success
 *   x402 solutions   — `anyStepSucceeded` → settle FULL price
 *
 * The sharpest consequence, confirmed by grep rather than inference: the token
 * `gated` appears twelve times in routes/solution-execute.ts and zero times in
 * routes/x402-gateway-v2.ts. So one solution run with a gate tripped refunds
 * the wallet customer in full while charging the x402 customer in full — same
 * execution, opposite billing, decided by which rail the caller happened to
 * use. Nobody chose that. It is what happens when a business fact has five
 * authorities.
 *
 * So: billability is decided here, once, and payment consumes `billable`.
 * A rail may still decide *how* to collect (refund a wallet, decline to settle
 * USDC) — that is genuinely rail-specific. It may not decide *whether*.
 *
 * ── Two rules that look like bugs and are not ────────────────────────────────
 *
 * A soft verdict is billable. `{valid:false, error:"Invalid IBAN checksum"}` is
 * the answer the customer paid for; the check ran and returned a true negative.
 * Treating it as a failure would refund correct work, and — because the same
 * signal feeds the breaker and the quality floor — would eventually delist a
 * capability for being right.
 *
 * A refusal is not a fault. When the guarded executor refuses an invocation it
 * has protected budget or upheld a classification rule; it has not broken. Such
 * an outcome is not billable, not retryable, and attributed to the caller, and
 * it must not count against the capability. This is the failure-taxonomy gap
 * that let the armed quality floor delist capabilities for refusing bad input.
 */

import {
  BudgetExhaustedError,
  CapabilityInvocationRefusedError,
  CapabilityNotClassifiedError,
} from "../capabilities/guarded-executor.js";
import { CAPABILITY_OUTPUT_CONTRACTS } from "./capability-output-contracts.js";
import { isCapabilityRefusal } from "./capability-refusal.js";
import { inputsMatchSchema } from "./input-validation.js";
import { AnswerTooDeepError } from "./storable-json.js";
import { UpstreamUnavailableError } from "./upstream-result.js";
import {
  CALLER_ATTRIBUTABLE,
  classifyTransactionFailure,
  OWN_AI_ACCOUNT_RE,
} from "./transaction-failure-taxonomy.js";

/**
 * Why an execution did not produce a billable answer.
 *
 * The distinctions that earn a member are the ones some consumer acts on
 * differently: payment, retry, the breaker, the quality floor, or the audit
 * trail. Anything finer belongs in the error message.
 */
export type FailureClass =
  /** Upstream unreachable, timed out, or returned 5xx. Provider's fault, worth retrying. */
  | "provider_unavailable"
  /** Upstream reachable and rejected our request — 4xx, malformed response, quota. */
  | "provider_rejected"
  /** The caller's input could not address a real question. */
  | "caller_input_invalid"
  /** The guarded executor declined. Correct behaviour, not a fault. */
  | "capability_refused"
  /** Cost guard hit its ceiling. Strale's own limit, not a capability defect. */
  | "budget_exhausted"
  /** Capability is not cost-classified — a Strale configuration gap. */
  | "not_classified"
  /** A gate step reported the bundle cannot do what it was sold for. */
  | "gate_tripped"
  /** The executor resolved, but with something that is not the purchased answer. */
  | "output_unusable"
  /** Strale's own code broke. */
  | "internal_error"
  /**
   * Nothing in the evidence says whose fault this was.
   *
   * Distinct from every class above, all of which are verdicts. This one is an
   * admission: the failure taxonomy recognised none of the error text, so the
   * honest record is "unattributed" rather than a guess. It does not count
   * against the capability (LESSONS.md F1 step 4) and it is not billable.
   * Consumers that aggregate failures must show it as a shortfall — a large
   * unattributed count means the taxonomy needs a rule, and hiding it would
   * trade a false accusation for a blind spot.
   */
  | "unattributed";

/**
 * Who is answerable. Drives the breaker and the quality floor, not billing.
 * "target" is the site or host the caller chose (cookie-scan, page-exists,
 * port-check, og-image-check, domain-contact-extract): neither a source
 * Strale depends on nor the caller's malformed input, so it never counts
 * against the capability. pricing-page-extract is deliberately not one: its
 * unreadable-page errors count against it (see `unreadablePage` there).
 */
export type Fault = "provider" | "strale" | "caller" | "target";

/**
 * What we can say about the value an executor handed back.
 *
 * Deliberately three independent axes rather than one boolean. They disagree in
 * practice, and the disagreements are the interesting cases: a soft verdict is
 * structurally valid, semantically usable, and may be contract-invalid; an
 * `{error, status}` object is structurally valid and NOT semantically usable.
 * Collapsing them is how a convention ends up doing a contract's job.
 */
export interface OutputAssessment {
  /** An object at all — not null, not a primitive, not an array. */
  structurally_valid: boolean;
  /** Real capability output: not an error marker, not skipped, not unavailable. */
  semantically_usable: boolean;
  /**
   * Checked against the capability's declared output contract.
   * `null` means no contract is declared for this slug — most of them — and
   * must never be read as failure. Absence of a contract is not a violation.
   */
  contract_valid: boolean | null;
  /**
   * Non-fatal observations, for audit and quality. A single call's charge never
   * reads them. `aggregateSolutionOutcome` reads `platform_withheld`, the flags
   * of `NOT_BILLABLE_ALONE_IN_A_BUNDLE` and those of `BASIS_FLAG`.
   */
  quality_flags: string[];
}

export interface ExecutionOutcome {
  success: boolean;
  failure_class: FailureClass | null;
  /** The one field payment reads. Nothing else may decide this. */
  billable: boolean;
  retryable: boolean;
  fault: Fault | null;
  output_assessment: OutputAssessment | null;
  /** Whether this outcome should count against the capability's health. */
  counts_against_capability: boolean;
  error_message: string | null;
}

/**
 * The executor's own failure marker is EXACTLY `{error: string}` — a single
 * key, written in the executor catch block. Anything richer is capability
 * output that happens to carry an `error` field, which is a legitimate shape.
 *
 * WP4 widens this by exactly one case: an object whose ONLY other content is a
 * NUMERIC transport status is also a failure marker. That was the second defect
 * in the package brief — an executor resolving `{error, status: 500}` converted
 * a failure into a billable success purely by having two keys instead of one.
 *
 * The numeric test is load-bearing, not fussiness. `{status: "down", error:
 * "timeout"}` is an uptime check reporting a site down — the deliverable, and
 * billable. Keying on the NAME `status` would unbill a correct answer, which is
 * the precise failure this module's header warns against. An HTTP status code
 * is a number; a verdict is a word.
 */
const TRANSPORT_STATUS_KEYS = new Set(["status", "statusCode", "code", "http_status"]);

function isExecutorFailureMarker(obj: Record<string, unknown>): boolean {
  if (typeof obj.error !== "string") return false;
  return Object.keys(obj).every(
    (k) =>
      k === "error" ||
      (TRANSPORT_STATUS_KEYS.has(k) && typeof obj[k] === "number"),
  );
}

/**
 * Answers that are worth their own price but cannot carry a bundle's.
 *
 * A dns-lookup that found only mail or name servers is a billed answer
 * (DEC-20261223-B: Petter approved the lookup's price for it, not a bundle's).
 * When it is all that came back, the bundle is not charged: before that
 * decision nothing succeeded in such a run and it was free.
 */
const isEmptyList = (value: unknown) => Array.isArray(value) && value.length === 0;
const NOT_BILLABLE_ALONE_IN_A_BUNDLE: Record<string, { flag: string; when: (output: Record<string, unknown>) => boolean }> = {
  "dns-lookup": { flag: "no_address", when: (o) => isEmptyList(o.a_records) && isEmptyList(o.aaaa_records) },
};
const BUNDLE_FLAGS = Object.values(NOT_BILLABLE_ALONE_IN_A_BUNDLE).map((rule) => rule.flag);

/**
 * What a bundle step's answer rests on. The executor reads it from the step's
 * definition and the values the step really got (`stepBasis`):
 *
 * - `subject`: something the caller sent to be checked, or a result derived
 *   from it. In a bundle that takes nothing to check, every answer.
 * - `general`: fixed values and settings only, so the answer is the same for
 *   every caller (a national index, the authority of a country).
 * - `summary`: the other steps' results (`$all_results`).
 *
 * Inside a bundle only a `subject` answer counts towards the charge. Sold on
 * its own, the same tool is billed as usual.
 */
export type StepBasis = "subject" | "general" | "summary";
const BASIS_FLAG = { general: "not_about_the_subject", summary: "summary_of_other_steps" } as const;
const hasFlag = (o: ExecutionOutcome, flag: string) => o.output_assessment?.quality_flags.includes(flag) ?? false;

/**
 * Assess a capability's output value.
 *
 * Pure and total: it never throws and never reaches the network or the
 * database, so a rail can call it inside a wallet transaction without widening
 * the window that WP3 exists to bound.
 */
export function assessOutput(
  slug: string,
  output: unknown,
  basis: StepBasis = "subject",
): OutputAssessment {
  const quality_flags: string[] = [];

  if (output === null || output === undefined) {
    return {
      structurally_valid: false,
      semantically_usable: false,
      contract_valid: null,
      quality_flags: ["output_absent"],
    };
  }

  if (typeof output !== "object" || Array.isArray(output)) {
    // Not the executor contract's shape. Recorded rather than thrown: the
    // caller may still have received something, and the audit trail should say
    // what it was.
    return {
      structurally_valid: false,
      semantically_usable: false,
      contract_valid: null,
      quality_flags: [Array.isArray(output) ? "output_is_array" : "output_not_object"],
    };
  }

  const obj = output as Record<string, unknown>;

  if (obj.skipped === true) quality_flags.push("step_skipped");
  if (obj.unavailable === true) quality_flags.push("step_unavailable");
  // WP8: the platform WITHHELD this component (quarantined or deactivated).
  // Distinct from "not deployed" because it changes the economics: a component
  // we removed is our decision, not partial delivery the customer chose.
  if (obj.platform_withheld === true) quality_flags.push("platform_withheld");

  const isFailureMarker = isExecutorFailureMarker(obj);
  if (isFailureMarker) quality_flags.push("executor_error_marker");

  const semantically_usable =
    !isFailureMarker && obj.skipped !== true && obj.unavailable !== true;

  if (Object.keys(obj).length === 0) {
    quality_flags.push("output_empty_object");
  }

  const bundleRule = NOT_BILLABLE_ALONE_IN_A_BUNDLE[slug];
  if (semantically_usable && bundleRule?.when(obj)) quality_flags.push(bundleRule.flag);
  if (semantically_usable && basis !== "subject") quality_flags.push(BASIS_FLAG[basis]);

  const contract = CAPABILITY_OUTPUT_CONTRACTS[slug];
  let contract_valid: boolean | null = null;
  if (contract && semantically_usable) {
    const missing = Object.entries(contract.reliability)
      .filter(([, reliability]) => reliability === "guaranteed")
      .map(([field]) => field)
      .filter((field) => !hasPath(obj, field));
    contract_valid = missing.length === 0;
    if (missing.length > 0) {
      quality_flags.push(`contract_missing:${missing.join(",")}`);
    }
  }

  return {
    structurally_valid: true,
    semantically_usable,
    contract_valid,
    quality_flags,
  };
}

/** Dotted-path presence check, so nested contract fields resolve. */
function hasPath(root: Record<string, unknown>, path: string): boolean {
  let cursor: unknown = root;
  for (const segment of path.split(".")) {
    if (cursor === null || typeof cursor !== "object") return false;
    if (!(segment in (cursor as Record<string, unknown>))) return false;
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return cursor !== null && cursor !== undefined;
}

/** The call behind an outcome: what the tool declares it takes, and what it was sent. */
export interface AttributedCall {
  inputSchema: unknown;
  inputs: unknown;
}

/**
 * A failure says nothing about a tool that was sent inputs outside its declared
 * schema, so it does not count against it. Attribution only: the call was not
 * refused for it, and `billable` is false on every outcome this touches. An
 * identified upstream failure keeps its class; one we could only file as a
 * rejection is the caller's input. No usable schema means no opinion.
 */
function attributedToCall(outcome: ExecutionOutcome, call: AttributedCall | undefined): ExecutionOutcome {
  if (!call || !outcome.counts_against_capability) return outcome;
  if (inputsMatchSchema(call.inputSchema, call.inputs) !== false) return outcome;
  return {
    ...outcome,
    ...(outcome.failure_class === "provider_rejected"
      ? { failure_class: "caller_input_invalid" as const, fault: "caller" as const, retryable: false }
      : {}),
    counts_against_capability: false,
  };
}

/**
 * The outcome for an executor that resolved.
 *
 * Resolving is necessary and not sufficient. A contract violation is recorded
 * but does NOT block the charge: the contract table covers a handful of slugs
 * and exists to correct harness false-alarms, so treating a violation as
 * unbillable would refund correct work on the strength of a declaration we
 * already know drifts. It feeds quality, which is where a drifting declaration
 * should surface.
 */
export function outcomeFromOutput(
  slug: string,
  output: unknown,
  call?: AttributedCall,
  /** For a bundle step: what the executor says its answer rests on. */
  basis?: StepBasis,
): ExecutionOutcome {
  return attributedToCall(assessedOutcome(slug, output, basis), call);
}

function assessedOutcome(slug: string, output: unknown, basis?: StepBasis): ExecutionOutcome {
  const assessment = assessOutput(slug, output, basis);

  if (!assessment.semantically_usable) {
    const skipped = assessment.quality_flags.includes("step_skipped");
    const unavailable = assessment.quality_flags.includes("step_unavailable");
    return {
      success: false,
      failure_class: "output_unusable",
      billable: false,
      // A skipped step was starved of inputs by an earlier failure; retrying
      // the step alone changes nothing.
      retryable: !skipped,
      fault: unavailable ? "strale" : "provider",
      output_assessment: assessment,
      counts_against_capability: !skipped && !unavailable,
      error_message:
        typeof (output as Record<string, unknown> | null)?.error === "string"
          ? ((output as Record<string, unknown>).error as string)
          : null,
    };
  }

  return {
    success: true,
    failure_class: null,
    billable: true,
    retryable: false,
    fault: null,
    output_assessment: assessment,
    counts_against_capability: false,
    error_message: null,
  };
}

/**
 * Classify a thrown error into the canonical vocabulary. Pass the call where it
 * is known, so inputs outside the tool's schema do not count against the tool.
 */
export function outcomeFromError(error: unknown, call?: AttributedCall): ExecutionOutcome {
  return attributedToCall(classifiedError(error), call);
}

function classifiedError(error: unknown): ExecutionOutcome {
  // The tool answered, and Strale could not keep the answer.
  if (error instanceof AnswerTooDeepError) return outcomeFromPlatformFault(error);

  const base = {
    success: false as const,
    output_assessment: null,
    error_message: error instanceof Error ? error.message : String(error),
  };

  // A refusal is the guarded executor working. Not billable, not retryable,
  // and explicitly NOT counted against the capability — see the header note.
  if (error instanceof CapabilityInvocationRefusedError) {
    return {
      ...base,
      failure_class: "capability_refused",
      billable: false,
      retryable: false,
      fault: "caller",
      counts_against_capability: false,
    };
  }

  if (error instanceof BudgetExhaustedError) {
    return {
      ...base,
      failure_class: "budget_exhausted",
      billable: false,
      retryable: false,
      fault: "strale",
      counts_against_capability: false,
    };
  }

  if (error instanceof CapabilityNotClassifiedError) {
    return {
      ...base,
      failure_class: "not_classified",
      billable: false,
      retryable: false,
      fault: "strale",
      counts_against_capability: false,
    };
  }

  // Strale's own outbound budget for the upstream was spent (or unreadable),
  // so the call was never sent. Ours, not the capability's or the provider's.
  if (error instanceof UpstreamUnavailableError && error.ownBudget) {
    return {
      ...base,
      failure_class: "provider_unavailable",
      billable: false,
      retryable: error.retryable,
      fault: "strale",
      counts_against_capability: false,
    };
  }

  // The executor positively identified an upstream that could not answer
  // (lib/upstream-result.ts). Claimed by type before the string taxonomy: the
  // taxonomy would file it `upstream` (or `timeout`) and the transient test
  // below would miss resolver codes such as ESERVFAIL, landing it in
  // provider_rejected and suppressing the retry the executor asked for.
  //
  // The caller's own target site failing (`targetFault`, set by
  // targetUnavailable) is still provider_unavailable and unbilled, but it is
  // not this capability's fault: a caller who points cookie-scan at a dead
  // host must not push the capability under its quality floor (PR #1018
  // review, S1).
  if (error instanceof UpstreamUnavailableError && error.targetFault) {
    return {
      ...base,
      failure_class: "provider_unavailable",
      billable: false,
      retryable: error.retryable,
      fault: "target",
      counts_against_capability: false,
    };
  }
  if (error instanceof UpstreamUnavailableError) {
    return {
      ...base,
      failure_class: "provider_unavailable",
      billable: false,
      retryable: error.retryable,
      fault: "provider",
      counts_against_capability: true,
    };
  }

  // A refusal is not a fault, and neither is a caller's bad input.
  //
  // This module used to excuse only the three cost-gate errors above, which was
  // survivable while the quality floor read `transactions` and classified the
  // error STRING through the curated taxonomy. WP9 makes this function the sole
  // authority on whether a failure counts against a capability, so an
  // incomplete implementation stops being a gap and becomes the rule.
  //
  // Measured against production before this was added: three live capabilities
  // would have crossed the floor within thirty days of the fact epoch —
  // `product-reviews-extract` to 9.3% completion on 39 excused failures (20
  // upstream 403s, 5 target 404s, and 14 Trustpilot ToS refusals, which are
  // answers the platform is REQUIRED to give under DEC-20260428-A, now
  // DEC-20261023-A),
  // `us-company-data` to 33% on "'cik' or 'company_name' is required" and "no
  // confident SEC EDGAR match", and `url-to-markdown` to 53% on target 404s and
  // 403s — the free-tier front door whose quarantine was reversed on 2026-08-22
  // by adding those very strings to the caller-input patterns. WP9 would have
  // made that fix inert.
  //
  // The taxonomy is consulted rather than duplicated: one authority for
  // "whose fault was this", used by both the fact writer and the pre-epoch
  // transaction branch, so the two cannot drift.
  if (isCapabilityRefusal(error)) {
    return {
      ...base,
      failure_class: "capability_refused",
      billable: false,
      retryable: false,
      fault: "caller",
      counts_against_capability: false,
    };
  }

  // Our own Anthropic account state (empty credit balance, refused key). The
  // caller and the capability did nothing wrong; counting it would let an empty
  // balance quarantine every Claude-backed tool. Ours, so fault "strale".
  if (OWN_AI_ACCOUNT_RE.test(base.error_message)) {
    return {
      ...base,
      failure_class: "provider_unavailable",
      billable: false,
      retryable: false,
      fault: "strale",
      counts_against_capability: false,
    };
  }

  // The two vocabularies are deliberately different sizes — the taxonomy splits
  // failures by WHOSE FAULT, this module splits them by WHAT A CONSUMER DOES —
  // so the crossing is written out rather than cast. Only the caller-attributable
  // members need a mapping; everything else falls through to the provider branch
  // below, which is where the taxonomy's config/timeout/upstream/internal all
  // correctly belong for billability purposes.
  const taxonomyClass = classifyTransactionFailure(base.error_message);

  // Unrecognised error text. Before LESSONS.md F1 step 4 the taxonomy's
  // fallback was `internal`, so this string fell through to the provider branch
  // below and was written `counts_against_capability: true` — a durable fact
  // asserting a defect, on the strength of no rule having matched. 82% of that
  // bucket was measured to be something else.
  //
  // `fault: null` is the point: not "provider", not "strale", not "caller".
  // `billable` is unchanged at false, so this reclassification moves no money.
  if (taxonomyClass === "unclassified") {
    return {
      ...base,
      failure_class: "unattributed",
      billable: false,
      // Nothing here says the failure was transient, and claiming it was would
      // make the retry decision on the same absent evidence.
      retryable: false,
      fault: null,
      counts_against_capability: false,
    };
  }

  if (CALLER_ATTRIBUTABLE.has(taxonomyClass)) {
    return {
      ...base,
      failure_class:
        taxonomyClass === "target_blocked" || taxonomyClass === "policy_blocked"
          ? "capability_refused"
          : "caller_input_invalid",
      billable: false,
      retryable: false,
      fault: "caller",
      counts_against_capability: false,
    };
  }

  const message = base.error_message.toLowerCase();
  const transient =
    message.includes("timeout") ||
    message.includes("timed out") ||
    message.includes("aborted") ||
    message.includes("econnreset") ||
    message.includes("econnrefused") ||
    message.includes("enotfound") ||
    message.includes("socket hang up") ||
    /(?:^|\s)5\d\d\b/.test(message) ||
    // Google round-2 report 04: an upstream 429 is the textbook "try again
    // later", yet it was written retryable:false, so callers and the retry
    // layer gave up on a call that would have worked a moment later. Still
    // not billable. "quota" is deliberately absent: an exhausted allowance
    // does not come back on a retry.
    /\b429\b/.test(message) ||
    /rate[\s_-]?limit/.test(message) ||
    message.includes("too many requests");

  return {
    ...base,
    failure_class: transient ? "provider_unavailable" : "provider_rejected",
    billable: false,
    retryable: transient,
    fault: "provider",
    counts_against_capability: true,
  };
}

/**
 * Strale's own code threw, not the capability's.
 *
 * The solution executor's try block spans more than the executor call: it also
 * covers input mapping and output enrichment, both of which are ours. Before
 * WP9 that did not matter, because a solution step produced no per-capability
 * row at all -- nothing reached the floor either way. WP9 makes those rows
 * real, so a bug in our own step plumbing would arrive as fault "provider" and
 * count toward delisting a capability that did nothing wrong, on a floor that
 * is armed.
 *
 * counts_against_capability is false for the same reason a refusal does not
 * count: the capability is not the thing that broke.
 */
export function outcomeFromPlatformFault(error: unknown): ExecutionOutcome {
  return {
    success: false,
    failure_class: "internal_error",
    billable: false,
    retryable: false,
    fault: "strale",
    output_assessment: null,
    counts_against_capability: false,
    error_message: error instanceof Error ? error.message : String(error),
  };
}

/**
 * A gate step reported the bundle cannot do what it was sold for, or failed
 * (`failed` says why), so nobody knows whether it can. Neither is charged.
 */
export function outcomeFromGate(
  gate: { capabilitySlug: string; field: string; failed?: string },
): ExecutionOutcome {
  return {
    success: false,
    failure_class: "gate_tripped",
    // The single most important line in this module. The wallet rail already
    // refunded here; the x402 rail settled in full. Both now read this.
    billable: false,
    // A gate that answered gives the same answer again. One that failed may
    // not; both rails also ask whether the step's own failure can be retried.
    retryable: gate.failed !== undefined,
    // The gate step's own failure is recorded on the step, never on the bundle.
    fault: "provider",
    output_assessment: null,
    counts_against_capability: false,
    error_message: gate.failed === undefined
      ? `gate tripped: ${gate.capabilitySlug}.${gate.field}`
      : `${gate.capabilitySlug} gave no result (${gate.failed}), so the remaining checks were not run`,
  };
}

export interface SolutionOutcome extends ExecutionOutcome {
  steps_total: number;
  steps_succeeded: number;
}

/**
 * Fold per-step outcomes into one answer for the bundle.
 *
 * Precedence is deliberate: a tripped gate loses the charge even when steps
 * behind it succeeded, because the bundle could not perform the work it was
 * sold for. Otherwise at least one usable step is billable — a bundle is priced
 * as a bundle, and partial delivery is disclosed in the audit trail rather than
 * priced by the step. The exception is a run whose every usable step is one of
 * `NOT_BILLABLE_ALONE_IN_A_BUNDLE`, or has a `StepBasis` other than `subject`.
 */
export function aggregateSolutionOutcome(
  stepOutcomes: ExecutionOutcome[],
  gate?: { capabilitySlug: string; field: string; failed?: string },
): SolutionOutcome {
  const steps_total = stepOutcomes.length;
  const steps_succeeded = stepOutcomes.filter((o) => o.success).length;

  // WP8 remediation. This rule first shipped inside routes/solution-execute.ts,
  // so the WALLET rail applied it and the x402 rail did not — a partially
  // successful x402 run with a withheld component would still have settled full
  // price. That is CR-02 exactly: one economic fact, two rails, two answers.
  // Putting it here is the whole point of this module; putting it in a rail was
  // a violation of the principle the module exists to enforce.
  //
  // Precedence over the gate check below is deliberate. Both make a run
  // unbillable, but a withheld component is the more specific explanation and
  // the one an operator needs to see: the gate tripped because WE removed the
  // thing behind it.
  const withheld = stepOutcomes.filter((o) =>
    o.output_assessment?.quality_flags.includes("platform_withheld"),
  );
  if (withheld.length > 0) {
    return {
      success: false,
      failure_class: "output_unusable",
      billable: false,
      retryable: false,
      // Not the capability's fault and not the customer's — ours.
      fault: "strale",
      output_assessment: null,
      counts_against_capability: false,
      error_message:
        `${withheld.length} component(s) were withheld by Strale (quarantined, ` +
        "deactivated, not deployed, or not deliverable in a bundle); the bundle could not be delivered in full and was not charged",
      steps_total,
      steps_succeeded,
    };
  }

  if (gate) {
    return { ...outcomeFromGate(gate), steps_total, steps_succeeded };
  }

  const answers = stepOutcomes.filter((o) => o.success && !hasFlag(o, BASIS_FLAG.general) && !hasFlag(o, BASIS_FLAG.summary));
  if (answers.length === 0) {
    const anyRetryable = stepOutcomes.some((o) => o.retryable);
    return {
      success: false,
      failure_class: "output_unusable",
      billable: false,
      retryable: anyRetryable,
      fault: "provider",
      output_assessment: null,
      counts_against_capability: false,
      error_message: steps_succeeded === 0
        ? "no step produced usable output"
        : stepOutcomes.some((o) => hasFlag(o, BASIS_FLAG.summary))
          ? "no check returned a result, so there was nothing to summarise"
          : "only general information came back; no check returned a result about what was sent",
      steps_total,
      steps_succeeded,
    };
  }

  const carriesTheCharge = (o: ExecutionOutcome) =>
    !o.output_assessment?.quality_flags.some((f) => BUNDLE_FLAGS.includes(f));
  if (!answers.some(carriesTheCharge)) {
    return {
      success: false,
      failure_class: "output_unusable",
      billable: false,
      retryable: stepOutcomes.some((o) => o.retryable),
      fault: "target",
      output_assessment: null,
      counts_against_capability: false,
      // What happened, not why: another check can fail for a reason of its own.
      error_message: `the domain has no A or AAAA address${steps_total > steps_succeeded ? ", and no other check returned a result" : ""}`,
      steps_total,
      steps_succeeded,
    };
  }

  return {
    success: true,
    failure_class: null,
    billable: true,
    retryable: false,
    fault: null,
    output_assessment: null,
    counts_against_capability: false,
    error_message: null,
    steps_total,
    steps_succeeded,
  };
}

/**
 * Bundles sold on particular checks, by slug. When none of those checks
 * answered, the run is not charged, whatever else came back: an HR screening
 * with a valid email address but no sanctions or PEP result screened nobody.
 * One of them answering is partial delivery, charged as in any other bundle.
 */
export const BUNDLE_SOLD_ON: Readonly<Record<string, { steps: readonly string[]; unmet: string }>> = {
  "hr-candidate-screen": {
    steps: ["sanctions-check", "pep-check"],
    unmet: "neither the sanctions check nor the PEP check returned a result, so the candidate was not screened",
  },
};

/** One bundle run's outcome. Both rails charge on this, so neither can apply a rule the other lacks. */
export function outcomeOfBundleRun(
  solutionSlug: string,
  run: {
    steps: Record<string, unknown>;
    basis: Record<string, StepBasis>;
    gated?: { capabilitySlug: string; field: string; failed?: string };
  },
): SolutionOutcome {
  const bySlug = new Map(
    Object.entries(run.steps).map(([slug, output]) => [slug, outcomeFromOutput(slug, output, undefined, run.basis[slug])]),
  );
  const outcome = aggregateSolutionOutcome([...bySlug.values()], run.gated);
  const soldOn = Object.hasOwn(BUNDLE_SOLD_ON, solutionSlug) ? BUNDLE_SOLD_ON[solutionSlug] : undefined;
  if (!outcome.billable || !soldOn) return outcome;

  // A bundle whose steps were changed so that it holds none of them is charged by the general rule.
  const checks = soldOn.steps.flatMap((slug) => bySlug.get(slug) ?? []);
  if (checks.length === 0 || checks.some((o) => o.success)) return outcome;
  return {
    ...outcome,
    success: false,
    failure_class: "output_unusable",
    billable: false,
    retryable: checks.some((o) => o.retryable),
    fault: "provider",
    error_message: soldOn.unmet,
  };
}

/** The transaction-row vocabulary `/v1/do` and solutions already share. */
export function transactionStatusFor(outcome: ExecutionOutcome): "completed" | "failed" {
  return outcome.success ? "completed" : "failed";
}

/**
 * Thrown when an executor resolved with something that is not the purchased
 * answer.
 *
 * The capability rails are written around "resolved means succeeded", with the
 * charge and the audit write immediately after resolution and every failure
 * path already living in the surrounding catch block. Rather than restructure
 * four call sites around a new return value — which is where a money bug would
 * hide — the unusable case is raised as an error, so it takes the failure path
 * that is already proven: no debit on the sync rail, reservation released on
 * the async rail, transaction marked failed on both.
 */
export class UnbillableOutputError extends Error {
  constructor(
    public readonly slug: string,
    public readonly assessment: OutputAssessment,
    /**
     * The executor's own error text, when it had one.
     *
     * Carried through rather than replaced by a generic string. Review finding:
     * the first version discarded it, so an output of
     * `{error: "Bolagsverket returned HTTP 503", status: 503}` reached
     * `transactions.error` as "Capability returned an error marker rather than
     * output" — which classifyTransactionFailure now files as `unclassified`
     * (it filed as `internal` until LESSONS.md F1 step 4), when the original
     * text would have matched UPSTREAM_RE and filed correctly as `upstream`.
     * Still worth carrying: the taxonomy's new default stops the misfiling
     * being scored as a defect, but it cannot recover the *cause*, and
     * "unattributed" is a worse operational answer than "upstream" even when
     * it is a safer one.
     */
    public readonly upstreamMessage?: string | null,
  ) {
    super(
      upstreamMessage
        ? `Capability returned an error rather than output: ${upstreamMessage}`
        : assessment.quality_flags.includes("executor_error_marker")
          ? "Capability returned an error marker rather than output"
          // Name the actual shape. A handful of executors pass upstream JSON
          // straight through (`output: raw`), so if a registry ever answers
          // with an array this is what an operator will see in
          // transactions.error — "no usable output" would send them hunting
          // through the executor for a bug that is in the upstream response.
          : assessment.quality_flags.includes("output_is_array")
            ? "Capability returned a JSON array; the output contract is an object"
            : assessment.quality_flags.includes("output_not_object")
              ? "Capability returned a non-object; the output contract is an object"
              : assessment.quality_flags.includes("output_absent")
                ? "Capability returned no output at all"
                : "Capability returned no usable output",
    );
    this.name = "UnbillableOutputError";
  }
}

/**
 * Gate the capability rails on the same assessment the solution rails use.
 *
 * Note what this does NOT reject: a soft verdict, an uptime check reporting a
 * site down, or an output that violates its declared contract. Those are all
 * billable — see the header, and `outcomeFromOutput`.
 */
export function assertBillableOutput(slug: string, output: unknown): void {
  const outcome = outcomeFromOutput(slug, output);
  if (!outcome.billable) {
    throw new UnbillableOutputError(
      slug,
      outcome.output_assessment!,
      outcome.error_message,
    );
  }
}

/**
 * Should this failure count against the capability's health?
 *
 * The consumer `counts_against_capability` was missing. Without it the field
 * was documentation rather than behaviour: a refusal still called
 * `recordFailure` + `triggerOnFailure`, so the guarded executor protecting
 * vendor budget looked identical to a capability that was broken. The quality
 * floor is armed in production — quarantine below 70% over 30 days — so that is
 * not a reporting nicety. It is how a capability gets delisted for behaving
 * correctly.
 *
 * Accepts a thrown value or a bare message string, because one call site has
 * only the latter. Pass the call too: a failure on inputs outside the tool's
 * declared schema never counts, whatever INPUT_VALIDATION_MODE is.
 */
export function shouldCountAgainstCapability(error: unknown, call?: AttributedCall): boolean {
  // WP5: a settlement-intent write failure is Strale's database, not the
  // capability. Matched by name rather than by import to keep the billing
  // authority from depending on the x402 rail.
  // The same for a result that came after the call was closed (do/late-call.ts).
  if (["SettlementIntentUnavailableError", "CallAlreadyClosedError", "ReservationNotOpenError"].includes((error as Error | null)?.name ?? "")) {
    return false;
  }
  if (error instanceof UnbillableOutputError) {
    // The capability resolved with something unusable. That IS its fault —
    // unless the marker says the step never ran.
    return !error.assessment.quality_flags.some(
      (f) => f === "step_skipped" || f === "step_unavailable",
    ) && !(call && inputsMatchSchema(call.inputSchema, call.inputs) === false);
  }
  return outcomeFromError(error, call).counts_against_capability;
}
