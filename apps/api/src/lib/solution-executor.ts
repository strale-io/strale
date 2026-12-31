/**
 * Shared solution orchestration logic.
 *
 * Extracted from x402-gateway-v2.ts to enable reuse across multiple
 * execution surfaces (x402, POST /v1/solutions/:slug/execute, etc.).
 *
 * Handles: step iteration, parallel group execution via Promise.all,
 * cross-step input mapping, partial failure handling, result aggregation.
 *
 * Input mapping syntax (defined in solution_steps.input_map JSONB):
 *   $input.<field>      — resolves to caller's inputs[<field>]
 *   $steps[N].<field>   — resolves to step N's output[<field>] (0-indexed by execution order)
 *   $all_results        — resolves to an object of ALL prior step outputs keyed by slug
 *   anything else       — passed through as a literal value
 */

import { eq, inArray } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { capabilities, solutions, solutionSteps } from "../db/schema.js";
import { getExecutor } from "../capabilities/index.js";
import { isServableCapability } from "./x402-eligibility.js";
import {
  assertGuardedAllow,
  CapabilityInvocationRefusedError,
  CapabilityNotClassifiedError,
  BudgetExhaustedError,
} from "../capabilities/guarded-executor.js";
import { sanitizeFailureReason } from "./sanitize.js";
import { sliceStorable } from "./storable-json.js";
import { stepFailure, type StepFailure } from "./solution-step-failure.js";
import {
  outcomeFromError,
  outcomeFromOutput,
  outcomeFromPlatformFault,
  type StepBasis,
} from "./execution-outcome.js";
import { missingNameGate, registerGap } from "./register-gap.js";
import { NAME_MISMATCH_FIELD, typedNameNote } from "./typed-name-note.js";
import { recordPaidInvocation } from "./invocation-facts.js";
import { enrichCompanyOutput } from "../capabilities/lib/enrich-company-output.js";
import { bundleStepOutput } from "./bundle-step-fields.js";
import { executeWithTransientRetry } from "./retry.js";
import { assertNoFilesOffAsyncPath, FileOutputError } from "./jobs/files.js";
import { logWarn } from "./log.js";
import { bundleProvenance, type BundleProvenance } from "./source-notices.js";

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
  // marker is EXACTLY {error: string} (single key, written in the catch
  // block above); skipped/unavailable carry their boolean flags.
  if (obj.skipped === true || obj.unavailable === true) return false;
  if (Object.keys(obj).length === 1 && typeof obj.error === "string") return false;
  return true;
}

/**
 * True for a resolved step input that carries nothing: null, undefined or an
 * empty list. A step whose every mapped input is absent is skipped, not run.
 */
export function isAbsentStepInput(v: unknown): boolean {
  return v === null || v === undefined || (Array.isArray(v) && v.length === 0);
}

// ─── Input reference resolution ─────────────────────────────────────────────

const INPUT_REF = /^\$input\.(.+)$/;
const STEP_REF = /^\$steps\[(\d+)\]\.(.+)$/;
const ALL_RESULTS_REF = "$all_results";

// Path segment: either a key (object property) or an index (array element)
type PathSegment = { kind: "key"; name: string } | { kind: "index"; index: number };

/**
 * Parse a dotted path like "license.spdx" or "items[0].name" into segments.
 * Supports: dot notation, bracket-integer notation, arbitrary depth, mixed.
 * Rejects: wildcards [*], negative indices [-1], quoted keys ['x'], predicates.
 */
export function parsePath(path: string): PathSegment[] {
  const segments: PathSegment[] = [];
  let i = 0;
  while (i < path.length) {
    if (path[i] === "[") {
      // Bracket notation — must be a non-negative integer
      const close = path.indexOf("]", i);
      if (close === -1) throw new Error(`Malformed path: unclosed bracket in '${path}'`);
      const inner = path.slice(i + 1, close);
      if (/[*?]/.test(inner)) throw new Error(`Unsupported path syntax: wildcards not supported in '${path}'`);
      if (inner.startsWith("-")) throw new Error(`Unsupported path syntax: negative indices not supported in '${path}'`);
      if (inner.startsWith("'") || inner.startsWith('"')) throw new Error(`Unsupported path syntax: quoted keys not supported in '${path}'`);
      const idx = parseInt(inner, 10);
      if (isNaN(idx)) throw new Error(`Malformed path: non-integer bracket index '${inner}' in '${path}'`);
      segments.push({ kind: "index", index: idx });
      i = close + 1;
      if (i < path.length && path[i] === ".") i++; // skip trailing dot
    } else if (path[i] === ".") {
      i++; // skip leading dot
    } else {
      // Key — read until next dot or bracket
      let end = i;
      while (end < path.length && path[end] !== "." && path[end] !== "[") end++;
      segments.push({ kind: "key", name: path.slice(i, end) });
      i = end;
    }
  }
  return segments;
}

/** Left out, or sent as nothing but blanks. */
const isNotSent = (value: unknown) => isAbsentStepInput(value) || (typeof value === "string" && value.trim() === "");

/**
 * The step's input with the bundle's documented default (`default` in its input
 * schema) for each input the caller left out or blank. Only inputs taken
 * straight from the caller; what the caller sent is never replaced.
 */
export function withInputDefaults(
  bundleSchema: unknown,
  inputMap: Record<string, string>,
  stepInput: Record<string, unknown>,
): Record<string, unknown> {
  const properties = (bundleSchema as { properties?: Record<string, { default?: unknown } | undefined> } | null | undefined)?.properties;
  const filled = { ...stepInput };
  for (const [field, sourceExpr] of Object.entries(inputMap)) {
    const fromCaller = INPUT_REF.exec(sourceExpr);
    const fallback = fromCaller ? properties?.[fromCaller[1]]?.default : undefined;
    if (fallback !== undefined && isNotSent(stepInput[field])) filled[field] = fallback;
  }
  return filled;
}

/**
 * The bundle input a step's tool requires and the caller left out or blank,
 * while another input of the step was sent; null otherwise. Only inputs taken
 * straight from the caller: a value an earlier step should have supplied is
 * that step's result, not something the caller left out.
 */
export function requiredInputNotSent(
  inputSchema: unknown,
  inputMap: Record<string, string>,
  stepInput: Record<string, unknown>,
): string | null {
  const required = (inputSchema as { required?: unknown } | null | undefined)?.required;
  const isEmpty = (field: string) => isNotSent(stepInput[field]);
  if (!Array.isArray(required) || Object.keys(inputMap).every(isEmpty)) return null;
  for (const field of required) {
    const fromCaller = typeof inputMap[field] === "string" ? INPUT_REF.exec(inputMap[field]) : null;
    if (fromCaller && isEmpty(field)) return fromCaller[1];
  }
  return null;
}

/**
 * Walk a parsed path against a root value, returning the resolved value.
 * Throws descriptive errors identifying which segment failed.
 */
export function walkPath(root: unknown, segments: PathSegment[], fullRef: string): unknown {
  let current = root;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const pathSoFar = segments.slice(0, i + 1).map((s) => s.kind === "key" ? `.${s.name}` : `[${s.index}]`).join("");

    if (current === null || current === undefined) {
      throw new Error(`Input mapping error: ${fullRef} — value is ${current} at ${pathSoFar}`);
    }

    if (seg.kind === "key") {
      if (typeof current !== "object" || Array.isArray(current)) {
        throw new Error(`Input mapping error: ${fullRef} — expected object at ${pathSoFar} but got ${Array.isArray(current) ? "array" : typeof current}`);
      }
      current = (current as Record<string, unknown>)[seg.name];
    } else {
      if (!Array.isArray(current)) {
        throw new Error(`Input mapping error: ${fullRef} — expected array at ${pathSoFar} but got ${typeof current}`);
      }
      if (seg.index < 0 || seg.index >= current.length) {
        throw new Error(`Input mapping error: ${fullRef} — index ${seg.index} out of bounds (array has ${current.length} items) at ${pathSoFar}`);
      }
      current = current[seg.index];
    }
  }
  return current ?? null;
}

/**
 * Resolve a single input_map reference to a concrete value.
 *
 * Patterns:
 *   $input.<path>       → walk path from inputs (supports nested: $input.company.name)
 *   $steps[N].<path>    → walk path from completedSteps[N] (supports nested: $steps[0].license.spdx)
 *   $all_results        → all prior step outputs keyed by slug
 *   anything else       → literal pass-through
 */
export function resolveInputRef(
  sourceExpr: string,
  inputs: Record<string, unknown>,
  // F-B-016: null entries mean "this step index hasn't completed yet".
  // Preallocation to steps.length lets $steps[N] resolve by authoring
  // order (= stepOrder) regardless of parallel-group completion order.
  completedSteps: Array<Record<string, unknown> | null>,
  stepResults: Record<string, unknown>,
): unknown {
  // $input.<path>
  const inputMatch = INPUT_REF.exec(sourceExpr);
  if (inputMatch) {
    const pathStr = inputMatch[1];
    const segments = parsePath(pathStr);
    // If the top-level field isn't in the user's inputs, resolve to null.
    // This handles optional solution fields (e.g. domain, contact_name)
    // that the user didn't provide. The downstream capability decides
    // whether a null input is acceptable.
    if (segments.length > 0 && segments[0].kind === "key" && !(segments[0].name in inputs)) {
      return null;
    }
    return walkPath(inputs, segments, sourceExpr);
  }

  // $steps[N].<path> — with fallback to $input.<field> when step output is empty
  const stepMatch = STEP_REF.exec(sourceExpr);
  if (stepMatch) {
    const idx = parseInt(stepMatch[1], 10);
    const pathStr = stepMatch[2];
    if (idx < 0 || idx >= completedSteps.length) {
      throw new Error(`Input mapping error: ${sourceExpr} — step ${idx} is out of range (solution has ${completedSteps.length} steps)`);
    }
    // F-B-016: null means the step with that sorted index hasn't completed
    // yet — treated the same as "walkPath got null" so the $input fallback
    // below still runs. Gate 4a catches literal forward references at
    // onboarding; this is the runtime-defensive branch.
    const stepOutput = completedSteps[idx];
    const segments = parsePath(pathStr);
    if (stepOutput !== null) {
      try {
        const value = walkPath(stepOutput, segments, sourceExpr);
        // A blank text is no value: a register that answers with an empty name gave none.
        if (value !== null && value !== undefined && !isBlankText(value)) return value;
      } catch {
        // walkPath threw — step output was null/undefined at some segment
      }
    }
    // Fallback: if the field name matches an $input field, use that instead.
    // This handles the cascade where step 0 returns empty output but the
    // user provided the same data via $input (e.g., company_name).
    const topField = segments.length > 0 && segments[0].kind === "key" ? segments[0].name : null;
    if (topField && topField in inputs) {
      logWarn("solution-executor-input-fallback", "input reference resolved to null; falling back", {
        source_expr: sourceExpr,
        fallback_field: topField,
      });
      return walkPath(inputs, segments, sourceExpr);
    }
    return null;
  }

  // $all_results — aggregate all prior step outputs
  if (sourceExpr === ALL_RESULTS_REF) {
    return { ...stepResults };
  }

  // Literal value — pass through unchanged
  return sourceExpr;
}

/** A value that comes from the caller or another step, not one fixed in the definition. */
const isReference = (ref: string) => INPUT_REF.test(ref) || STEP_REF.test(ref) || ref === ALL_RESULTS_REF;

/** Input fields that name something to check. */
export const SUBJECT_INPUTS: ReadonlySet<string> = new Set([
  "abn", "address", "bic", "birth_date", "brand_username", "business_id", "city", "company", "company_name",
  "company_number", "competitor_url", "contact_email", "contact_name", "contract_address", "cvr_number",
  "description", "diff", "domain", "email", "endpoint_description", "enterprise_number", "entity_name", "entity_website", "gemi_number",
  "huisnummer", "iban", "invoice_data", "keyword", "krs_number", "licenses", "lockfile", "name", "oib", "org_number",
  "package_json", "phone_number", "postcode", "project_domain", "protocol", "protocol_domain", "protocol_name", "protocol_url",
  "repo", "requirements_txt", "resume_text", "sender_domain", "sender_email", "sender_url", "siren", "spec", "token_id", "url",
  "vat_number", "wallet_address", "website", "workflow_yaml",
]);

/**
 * Input fields that say how to check, not what to check. An answer that rests on
 * these alone tells the caller nothing about what they sent. An input on neither
 * list counts as something to check. solution-step-basis.test.ts fails until a
 * new input of a seeded bundle is sorted; one of a bundle that exists only in
 * the database is logged when it runs (`warnUnsortedInputs`).
 */
export const SETTING_INPUTS: ReadonlySet<string> = new Set([
  "chain_id", "context", "country_code", "deployment_country", "ecosystem",
  "source_currency", "target_currency", "use_case", "version",
]);

/** The first field of a path such as `license.spdx_list` or `items[0].name`. */
const topField = (path: string) => /^[^.[]*/.exec(path)![0];

const isSubjectInput = (path: string | undefined) => path !== undefined && !SETTING_INPUTS.has(topField(path));

/**
 * Does the bundle take something to check? One that does not (a market
 * snapshot, the rules of a country) is sold for its general information, and
 * its answers count as what the caller asked about.
 */
export const takesSubject = (inputMaps: Array<Record<string, string>>) =>
  inputMaps.some((inputMap) => Object.values(inputMap).some((ref) => isSubjectInput(INPUT_REF.exec(ref)?.[1])));

const warnedInputs = new Set<string>();

/** Log each input of a bundle that is on neither list, once per bundle and name. */
export function warnUnsortedInputs(solutionId: string, inputMaps: Array<Record<string, string>>): void {
  for (const ref of inputMaps.flatMap((inputMap) => Object.values(inputMap))) {
    const path = INPUT_REF.exec(ref)?.[1];
    if (path === undefined) continue;
    const name = topField(path);
    const key = `${solutionId}:${name}`;
    if (SUBJECT_INPUTS.has(name) || SETTING_INPUTS.has(name) || warnedInputs.has(key)) continue;
    warnedInputs.add(key);
    logWarn(
      "solution-executor-unsorted-input",
      "a bundle input is on neither SUBJECT_INPUTS nor SETTING_INPUTS, so an answer about it is charged",
      { solution_id: solutionId, field: name },
    );
  }
}

/** What a step's answer rests on, given its definition and the values it got, in a bundle that takes a subject. */
export function stepBasis(
  inputMap: Record<string, string>,
  stepInput: Record<string, unknown>,
  completedSteps: Array<Record<string, unknown> | null>,
  basisOfSteps: ReadonlyArray<StepBasis | undefined>,
): StepBasis {
  if (Object.values(inputMap).includes(ALL_RESULTS_REF)) return "summary";
  const aboutSubject = Object.entries(inputMap).some(([field, ref]) => {
    if (isAbsentStepInput(stepInput[field])) return false;
    const fromStep = STEP_REF.exec(ref);
    // Resolved without the caller's inputs, so a value here is the step's own
    // and not the `$input` fallback.
    if (fromStep && !isAbsentStepInput(resolveInputRef(ref, {}, completedSteps, {}))) {
      return basisOfSteps[Number(fromStep[1])] === "subject";
    }
    return isSubjectInput(fromStep?.[2] ?? INPUT_REF.exec(ref)?.[1]);
  });
  return aboutSubject ? "subject" : "general";
}

/**
 * Does this reference name something to check: the caller's own input, or a
 * field of an earlier result such as `$steps[0].company_name`? A result field
 * that is on no list (an amount, a currency) does not count.
 */
const namesSubject = (ref: string) =>
  isSubjectInput(INPUT_REF.exec(ref)?.[1]) || SUBJECT_INPUTS.has(topField(STEP_REF.exec(ref)?.[2] ?? ""));

const isBlankText = (v: unknown) => typeof v === "string" && v.trim() === "";

/** Every mapped value is missing. There must be one: a step that maps nothing runs as it is. */
const hasNoValue = (stepInput: Record<string, unknown>) =>
  Object.keys(stepInput).length > 0 && Object.values(stepInput).every(isAbsentStepInput);

const noValueFor = (fields: string[]) => `An earlier step returned no value for ${fields.map((f) => `'${f}'`).join(", ")}`;

/**
 * Why a step must not run, or null when it can.
 *
 * Its inputs are optional one by one, so a missing one is left out. Two gaps
 * would make the tool answer from its own defaults instead of the caller's
 * values: every referenced input is missing, or the ones that name what to check
 * are, and only settings such as a country are left. A sanctions check with a
 * name but no birth date from the register still runs. An empty list counts as
 * missing: a registry that lists no officers returns [] where another omits the
 * field, and the officer screen in KYB Complete must skip on both rather than
 * fail the bundle.
 */
export function missingInputReason(inputMap: Record<string, string>, stepInput: Record<string, unknown>): string | null {
  const nothing = "All required inputs were not provided";
  if (hasNoValue(stepInput)) return nothing;
  const referenced = Object.entries(inputMap).filter(([, ref]) => isReference(ref));
  const missing = referenced.filter(([field]) => isAbsentStepInput(stepInput[field]));
  const fromSteps = missing.filter(([, ref]) => STEP_REF.test(ref)).map(([field]) => field);
  const subjects = referenced.filter(([, ref]) => namesSubject(ref));
  const subjectLeft = subjects.some(([field]) => !isAbsentStepInput(stepInput[field]));
  if (fromSteps.length > 0 && !subjectLeft) return noValueFor(fromSteps);
  // A country without the company number it goes with leaves nothing to look up.
  const settingsOnly = subjects.length > 0 && !subjectLeft;
  return settingsOnly || (referenced.length > 0 && missing.length === referenced.length) ? nothing : null;
}

/**
 * The earlier steps (by index) that gave no value for an input of a step that
 * has other values. Run without it, the tool would answer from its own defaults or
 * fail, so skipping the step must not hide the gap. A step with no value at all
 * (the VAT check when neither the register nor the caller gives a number) is
 * skipped without being reported, unless only the register could have given it
 * (`registerGap`) or the earlier step answered with a blank text (`blankInputs`).
 */
export function stepsWithoutValue(inputMap: Record<string, string>, stepInput: Record<string, unknown>): number[] {
  if (hasNoValue(stepInput)) return [];
  return Object.entries(inputMap).flatMap(([field, ref]) => {
    const fromStep = STEP_REF.exec(ref);
    return fromStep && isAbsentStepInput(stepInput[field]) ? [Number(fromStep[1])] : [];
  });
}

/**
 * For a step with no value at all: its inputs for which an earlier step answered
 * with a blank text, by field, with that step's index. A web page read as ""
 * leaves the redaction undone, so that is listed. A field the earlier step left
 * out or set to null (a repository without a README) is not.
 */
export function blankInputs(
  inputMap: Record<string, string>,
  stepInput: Record<string, unknown>,
  completedSteps: Array<Record<string, unknown> | null>,
): Array<{ field: string; step: number }> {
  if (!hasNoValue(stepInput)) return [];
  return Object.entries(inputMap).flatMap(([field, ref]) => {
    const [, index, path] = STEP_REF.exec(ref) ?? [];
    if (index === undefined) return [];
    try {
      return isBlankText(walkPath(completedSteps[Number(index)], parsePath(path), ref)) ? [{ field, step: Number(index) }] : [];
    } catch {
      return []; // The earlier step has no such field.
    }
  });
}

export interface StepTiming {
  capabilitySlug: string;
  latencyMs: number;
}

export interface SolutionExecutionResult {
  steps: Record<string, unknown>;
  /** The source notices the steps owe (lib/source-notices.ts). Absent when none does. */
  provenance?: BundleProvenance;
  errors: string[];
  /**
   * One entry per entry of `errors`, in the same order: the step's own
   * recovery advice, read from the error object when it was caught
   * (promise-audit T1 follow-up 42).
   */
  failures: StepFailure[];
  latency_ms: number;
  step_count: number;
  stepTimings: StepTiming[];
  /**
   * What each answer rests on, by slug: `outcomeOfBundleRun` reads it with
   * the step's output. Without it an answer about nothing the caller sent is charged.
   */
  basis: Record<string, StepBasis>;
  /**
   * Set when a gate step's precondition tripped. The remaining steps were not
   * executed and the caller must not be charged: the bundle could not do the
   * work it was sold for. The answer it CAN give is still in `steps`.
   */
  gated?: {
    capabilitySlug: string; field: string; observed: unknown; reason: string;
    /** Set when the gate step itself failed, which stops the run the same way: why it gave no result. */
    failed?: string;
  };
}

/** A step's optional precondition. Deliberately a literal comparison and not
 *  an expression language — the value comes from a seeded definition, and a
 *  bundle definition is not a place to accept arbitrary code. */
export interface GateCondition {
  field: string;
  /**
   * A JSON SCALAR. Objects and arrays are rejected at parse time rather than
   * supported: the persisted value and the step's output are deserialized
   * separately, so `===` between two structurally-equal objects is always
   * false. Such a gate would be accepted, stored, and then silently never
   * trip — protecting nothing while looking like protection.
   */
  equals: string | number | boolean | null;
  /** Caller-facing sentence explaining why the rest was skipped. */
  reason?: string;
  /**
   * Set when the caller may leave out what this step runs on. The gate then
   * applies only when the step had an input to run on; without one the run goes
   * on, and the step's result carries this sentence, which says what the answer
   * lacks. A gate that does not set this trips on a step with nothing to run on.
   */
  without_input?: string;
}

/** JSON scalars are the only values `===` can compare meaningfully here. */
export function isGateScalar(v: unknown): v is string | number | boolean | null {
  return v === null || ["string", "number", "boolean"].includes(typeof v);
}

/** Parse a persisted gate_condition. Anything malformed is treated as absent —
 *  a broken gate must not silently start blocking a working bundle. */
export function parseGateCondition(raw: unknown): GateCondition | null {
  const obj = typeof raw === "string" ? safeJson(raw) : raw;
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const g = obj as Record<string, unknown>;
  if (typeof g.field !== "string" || !g.field) return null;
  if (!("equals" in g)) return null;
  if (!isGateScalar(g.equals)) return null;
  return {
    field: g.field,
    equals: g.equals,
    reason: typeof g.reason === "string" ? g.reason : undefined,
    without_input: typeof g.without_input === "string" && g.without_input ? g.without_input : undefined,
  };
}

function safeJson(s: string): unknown {
  try { return JSON.parse(s); } catch { return null; }
}

/** A step as the gate evaluator needs to see it. */
export interface GateEvaluable {
  capabilitySlug: string;
  gateCondition: unknown;
  /** The step's result, its error or skip marker included. Null when it never ran. */
  output: Record<string, unknown> | null;
  /** The step was skipped because it had no input to run on. */
  hadNoInput?: boolean;
}

/**
 * Pure gate evaluation over one settled group. Extracted from the execution
 * loop so enforcement — not just parsing and comparison — is testable without
 * a database. Cross-provider review pointed out that the first version of
 * these tests would still pass if the whole enforcement block were deleted.
 *
 * Returns the first tripped gate in group order, or null.
 *
 * A gate step that failed, was skipped or was withheld stops the run too: the
 * question every later step depends on has no answer. Continuing ran those
 * steps against a target nobody had cleared, and one that still answered was
 * enough to charge the full bundle price (website-launch-check on a site that
 * redirects to a private address, review of #1321).
 */
export function evaluateGates(
  group: GateEvaluable[],
): SolutionExecutionResult["gated"] | null {
  for (const step of group) {
    const gate = parseGateCondition(step.gateCondition);
    if (!gate || (step.hadNoInput && gate.without_input)) continue;
    if (step.output != null && !outcomeFromOutput(step.capabilitySlug, step.output).success) {
      const { error, reason } = step.output;
      const failed = sanitizeFailureReason(
        [error, reason].find((v): v is string => typeof v === "string" && v !== "") ?? "it returned no result",
      ).replace(/\.$/, "");
      return {
        capabilitySlug: step.capabilitySlug,
        field: gate.field,
        observed: null,
        failed,
        reason: `${step.capabilitySlug} gave no result (${failed}), so the remaining checks were not run. You were not charged.`,
      };
    }
    if (!gateTrips(step.output, gate)) continue;
    return {
      capabilitySlug: step.capabilitySlug,
      field: gate.field,
      observed: gateField(step.output, gate),
      reason: gate.reason
        ?? `${step.capabilitySlug} reported ${gate.field}=${JSON.stringify(gate.equals)}; the remaining checks could not be performed.`,
    };
  }
  return null;
}

/**
 * The steps that actually executed, out of a step-result map.
 *
 * `stepResults` is keyed by EVERY declared step, not only the ones that ran.
 * Four branches put a placeholder in for a step that never executed:
 * `markSkippedByGate` below, the executor-unavailable branch, the
 * platform-withheld branch, and the all-inputs-null branch. Three of them are
 * there deliberately, because a solution advertising 14 steps that audits 13
 * with no gap marker was itself a money-integrity finding.
 *
 * So `Object.keys(stepResults)` is the RECIPE, not the run. Receipt callers
 * used it as the run, which marked gate-skipped steps `ran` and gave them a
 * manifest digest - the exact under-specification PHASE-2-SPEC section 5
 * exists to prevent, and it made `disposition` a constant on every production
 * solution path. Reviewer-found.
 *
 * The rule lives here, next to the code that authors the shape, so a fifth
 * placeholder branch cannot be added without this being in view.
 */
export function stepsThatRan(stepResults: Record<string, unknown>): string[] {
  return Object.entries(stepResults)
    .filter(([, v]) => {
      if (!v || typeof v !== "object") return true;
      const o = v as Record<string, unknown>;
      return o.skipped !== true && o.unavailable !== true;
    })
    .map(([slug]) => slug);
}

/**
 * Fill in the steps a tripped gate prevented. Never overwrites a step that
 * already ran — a gate stops what is left, it does not rewrite history.
 */
export function markSkippedByGate(
  allSlugs: string[],
  stepResults: Record<string, unknown>,
  reason: string,
): void {
  for (const slug of allSlugs) {
    if (slug in stepResults) continue;
    stepResults[slug] = { skipped: true, reason: `Not run — ${reason}` };
  }
}

/** What a gate reads. An output that is not a record, such as null or a list, has no fields. */
function gateField(output: unknown, gate: GateCondition): unknown {
  return output && typeof output === "object" && !Array.isArray(output) ? (output as Record<string, unknown>)[gate.field] : undefined;
}

/** Does this step's output trip its gate? A gate on null asks for a value: missing, null and blank text all trip it. */
export function gateTrips(output: unknown, gate: GateCondition): boolean {
  const value = gateField(output, gate);
  if (gate.equals === null) return value == null || (typeof value === "string" && value.trim() === "");
  return value === gate.equals;
}

/**
 * Execute a solution's steps with parallel group support and partial failure handling.
 *
 * @param solutionId - UUID of the solution (used to query solution_steps)
 * @param inputs - Caller-provided inputs matching the solution's input_schema
 * @returns Aggregated step results, errors, and timing — or null if no steps configured
 */
export async function executeSolution(
  solutionId: string,
  inputs: Record<string, unknown>,
  /**
   * Who the per-step invocation facts belong to (WP9). Required, not optional:
   * a defaulted actor would silently attribute every step to nobody, and "the
   * parameter was threaded in and then never written" is a mistake this
   * codebase has already shipped once. The x402 rail genuinely has no account,
   * which is why `userId` is nullable rather than the parameter being absent.
   */
  actor: { userId: string | null },
): Promise<SolutionExecutionResult | null> {
  const db = getDb();
  // WP8: eligibility is deliberately NOT read here. It is re-read per group at
  // execution time (see the loop below), because a snapshot taken at solution
  // start goes stale while later groups run — a capability quarantined mid-run
  // would still execute. Joining it here as well would leave a tempting stale
  // copy in scope, which is how the first version of this gate went wrong.
  const steps = await db
    .select({
      capabilitySlug: solutionSteps.capabilitySlug,
      stepOrder: solutionSteps.stepOrder,
      inputMap: solutionSteps.inputMap,
      canParallel: solutionSteps.canParallel,
      parallelGroup: solutionSteps.parallelGroup,
      gateCondition: solutionSteps.gateCondition,
    })
    .from(solutionSteps)
    .where(eq(solutionSteps.solutionId, solutionId))
    .orderBy(solutionSteps.stepOrder);

  if (steps.length === 0) {
    return null;
  }

  const [bundle] = await db.select({ inputSchema: solutions.inputSchema }).from(solutions).where(eq(solutions.id, solutionId));

  const startMs = Date.now();
  const stepResults: Record<string, unknown> = {};
  // Kept by output: a tool that runs twice shows one result, and only that one's notice is owed.
  const provenanceOf = new Map<unknown, unknown>();
  const stepErrors: string[] = [];
  const stepFailures: StepFailure[] = [];
  let gated: SolutionExecutionResult["gated"] = undefined;
  // F-B-016: Preallocate by sorted-steps length and assign by each step's
  // index in the sorted array (stepOrder-sorted, see `orderBy` above).
  // Previously this was `.push(output)` inside a Promise.all map callback,
  // so parallel-group completion order — not authoring order — determined
  // which output $steps[N] resolved to. Preallocation + indexed assignment
  // makes $steps[N] deterministic: always the N-th step in stepOrder.
  const completedSteps: Array<Record<string, unknown> | null> = new Array(steps.length).fill(null);
  const stepIndex = new Map<typeof steps[number], number>();
  for (let i = 0; i < steps.length; i++) stepIndex.set(steps[i], i);
  const stepTimings: StepTiming[] = [];
  const basisOfSteps: Array<StepBasis | undefined> = new Array(steps.length).fill(undefined);
  const basis: Record<string, StepBasis> = {};
  const inputMaps = steps.map((step) => (step.inputMap ?? {}) as Record<string, string>);
  const shape = steps.map((step, i) => ({ capabilitySlug: step.capabilitySlug, inputMap: inputMaps[i]! }));
  const hasSubject = takesSubject(inputMaps);
  warnUnsortedInputs(solutionId, inputMaps);
  /** What a step answered; null when it failed or did not run. */
  const answered = (n: number, results: typeof completedSteps) =>
    basisOfSteps[n] !== undefined && isSuccessfulStepOutput(results[n]) ? results[n]! : null;
  /** By step index: why a step was skipped, and the earlier steps that gave it no value. */
  const starved: Array<{ reason: string; by: number[] } | undefined> = new Array(steps.length).fill(undefined);

  // Group steps for execution ordering:
  // - Steps with parallelGroup != null share a group and run concurrently
  // - Steps with parallelGroup == null are sequential (each in its own group)
  // Groups execute in order of their earliest member's stepOrder.
  type StepGroup = { minStepOrder: number; steps: typeof steps };
  const groupMap = new Map<string, StepGroup>();
  for (const step of steps) {
    // Use a unique key: "parallel:<N>" for parallel groups, "seq:<stepOrder>" for sequential
    const key = step.parallelGroup != null
      ? `parallel:${step.parallelGroup}`
      : `seq:${step.stepOrder}`;
    const existing = groupMap.get(key);
    if (existing) {
      existing.steps.push(step);
      existing.minStepOrder = Math.min(existing.minStepOrder, step.stepOrder);
    } else {
      groupMap.set(key, { minStepOrder: step.stepOrder, steps: [step] });
    }
  }

  // Sort groups by the earliest stepOrder in each group
  const sortedGroups = [...groupMap.values()].sort((a, b) => a.minStepOrder - b.minStepOrder);

  // Context propagation: after first group, extract registration_number + jurisdiction
  // from step 0 and inject into inputs as optional context for downstream steps.
  // This enables downstream capabilities to use the entity's code without explicit
  // $steps[0].registration_number mappings in every solution definition.
  let entityContext: Record<string, unknown> = {};

  for (const { steps: groupSteps } of sortedGroups) {
    // WP8 remediation — eligibility is re-read PER GROUP, not once per run.
    //
    // The first version loaded visible/is_active/lifecycle_state for every step
    // in one query before execution began. A solution runs its groups in
    // sequence and can take seconds to minutes, so a capability quarantined
    // after the run started would still execute in a later group from a stale
    // snapshot. WP8 closed exactly this shape on the x402 catalogue cache and
    // called it a delisting race; leaving it open here would be the same defect
    // with a shorter window and no justification for the inconsistency.
    //
    // The invariant, stated so it is testable: a quarantine stops all step
    // execution that has not already begun. Steps already in flight when the
    // quarantine lands are allowed to finish — stopping those would mean
    // killing work the customer is about to receive, which is the same
    // reasoning WP3 used for reservation TTLs.
    //
    // One indexed read per group. Groups are few (typically one to four), and
    // this is the path where a wrong answer runs a capability we withdrew.
    const groupSlugs = groupSteps.map((s) => s.capabilitySlug);
    const freshRows = await db
      .select({
        slug: capabilities.slug,
        capabilityType: capabilities.capabilityType,
        isActive: capabilities.isActive,
        lifecycleState: capabilities.lifecycleState,
        visible: capabilities.visible,
        inputSchema: capabilities.inputSchema,
      })
      .from(capabilities)
      .where(inArray(capabilities.slug, groupSlugs));
    const freshBySlug = new Map(freshRows.map((r) => [r.slug, r]));

    // What a step of this group may read: the results of earlier groups. Its
    // siblings run beside it, and each waits for a database check before it reads
    // its inputs, so reading the live results let chance decide whether a
    // sibling's answer was there yet.
    const earlierSteps = [...completedSteps];
    // In step order, not in the order in which the steps finished.
    const earlierResults = Object.fromEntries(steps
      .filter((step) => step.capabilitySlug in stepResults)
      .map((step) => [step.capabilitySlug, stepResults[step.capabilitySlug]]));

    const executions = groupSteps.map(async (step) => {
      // WP8: is this capability fit to run at all? Checked BEFORE the executor
      // lookup, because a registered executor for a quarantined capability is
      // exactly the case that used to slip through — the code was present, so
      // the step ran, even though the platform had decided to stop serving it.
      //
      // Solution steps consulted no eligibility rule of any kind before this.
      // Not yet a live incident (every offending step in production sits in an
      // already-inactive solution), but 103 live solutions depend on 99
      // capabilities and 19 moved to a non-servable state in the last 90 days,
      // with the quality floor quarantining automatically. The gap was one
      // quarantine away from putting a delisted capability inside a paid bundle.
      // The FRESH row, not the one loaded with the step list. A capability
      // absent from the fresh read was deleted mid-run and is not servable.
      const fresh = freshBySlug.get(step.capabilitySlug);
      const servable =
        fresh != null &&
        isServableCapability({
          isActive: fresh.isActive,
          lifecycleState: fresh.lifecycleState,
          visible: fresh.visible,
        });

      const executor = servable ? getExecutor(step.capabilitySlug) : undefined;
      if (!executor) {
        const unavailable = servable ? "executor unavailable" : "capability is not currently servable";
        stepErrors.push(`${step.capabilitySlug}: ${unavailable}`);
        stepFailures.push(stepFailure(step.capabilitySlug, unavailable, { final: true }));
        // Money-integrity 2026-08-12: the step must still APPEAR — a bare
        // return made deactivated steps vanish from the audit trail entirely
        // (a solution advertising 14 steps audited 13 with no gap marker).
        stepResults[step.capabilitySlug] = {
          unavailable: true,
          // Withheld either way, for BILLING: a step we cannot run is our
          // gap, not partial delivery. Google round-2 report 07: a servable
          // step with no deployed executor used to omit this flag, so the
          // bundle billed with that component missing; a step we did not
          // deploy is as much Strale's decision as one we quarantined.
          platform_withheld: true,
          reason: servable
            ? "capability unavailable (not deployed) — this step did not run"
            : "capability was withheld by Strale (quarantined or deactivated) — this step did not run",
        };
        completedSteps[stepIndex.get(step)!] = {};
        stepTimings.push({ capabilitySlug: step.capabilitySlug, latencyMs: 0 });
        return;
      }

      // Phase A0b dispatcher gate. Solution executions are customer-initiated
      // (the outer route already authenticated the customer), so each step
      // runs under customer_paid context. ALLOW_MATRIX permits all classes.
      try {
        await assertGuardedAllow(step.capabilitySlug, {
          kind: "customer_paid",
          userId: null,
          transactionId: null,
        });
      } catch (err) {
        if (
          err instanceof CapabilityInvocationRefusedError ||
          err instanceof CapabilityNotClassifiedError ||
          err instanceof BudgetExhaustedError
        ) {
          stepErrors.push(`${step.capabilitySlug}: ${err.message}`);
          stepFailures.push(stepFailure(step.capabilitySlug, err, { final: true }));
          // Same audit-visibility rule as the executor-unavailable branch.
          stepResults[step.capabilitySlug] = {
            unavailable: true,
            // Withheld, for BILLING (the follow-up PR #1237 left open, Google
            // round-2 report 07 finding 1): the gate refused the step before
            // it executed, so the bundle could not deliver it, and the refusal
            // is our cost policy, not the provider's partial delivery. A step
            // that ran and failed still bills by the partial-delivery rule in
            // aggregateSolutionOutcome; only a step that never ran is withheld.
            platform_withheld: true,
            reason: sanitizeFailureReason(err.message),
          };
          completedSteps[stepIndex.get(step)!] = {};
          stepTimings.push({ capabilitySlug: step.capabilitySlug, latencyMs: 0 });
          return;
        }
        throw err;
      }

      const stepStartMs = Date.now();
      // Which phase threw. This try covers OUR input mapping and OUR output
      // enrichment as well as the capability's executor, and WP9 turns what
      // used to be an unrecorded step failure into a row an armed floor reads.
      // Without this, a bug in our own plumbing counts toward delisting a
      // capability that did nothing wrong.
      let phase: "input" | "executor" | "deliver" | "enrich" = "input";
      try {
        // Map solution inputs to step inputs using seed-data syntax
        let stepInput: Record<string, unknown> = {};
        const inputMap = step.inputMap as Record<string, string>;
        for (const [stepField, sourceExpr] of Object.entries(inputMap)) {
          stepInput[stepField] = resolveInputRef(sourceExpr, inputs, earlierSteps, earlierResults);
        }

        const missingInput = missingInputReason(inputMap, stepInput);
        if (missingInput) {
          // Name the input when the tool requires one: "all required inputs" would
          // be wrong for a step that did get its use case, but no licenses.
          const notSent = requiredInputNotSent(fresh?.inputSchema, inputMap, stepInput);
          const gap = registerGap({
            slug: step.capabilitySlug, inputMap, stepInput, bundleSchema: bundle?.inputSchema, steps: steps.map((s) => s.capabilitySlug),
            answerOf: (n) => answered(n, earlierSteps),
          });
          const blank = blankInputs(inputMap, stepInput, earlierSteps);
          const reason = notSent ? `The input '${notSent}' was not provided`
            : gap?.reason ?? (blank.length > 0 ? noValueFor(blank.map(({ field }) => field)) : missingInput);
          stepResults[step.capabilitySlug] = { skipped: true, reason };
          starved[stepIndex.get(step)!] = { reason, by: gap ? [gap.step] : [...stepsWithoutValue(inputMap, stepInput), ...blank.map((b) => b.step)] };
          // F-B-016: index by step position, not append order.
          completedSteps[stepIndex.get(step)!] = {};
          stepTimings.push({ capabilitySlug: step.capabilitySlug, latencyMs: 0 });
          return;
        }

        const restsOn = stepBasis(inputMap, stepInput, earlierSteps, basisOfSteps);
        const ownBasis = restsOn === "general" && !hasSubject ? "subject" : restsOn;

        // A step that only summarises the others has nothing to work on when
        // none of them returned a result about what was sent. Running it would pay a model to
        // describe a list of failures that the caller is not charged for.
        if (
          ownBasis === "summary" &&
          !Object.entries(earlierResults).some(([slug, output]) => basis[slug] === "subject" && outcomeFromOutput(slug, output).success)
        ) {
          stepResults[step.capabilitySlug] = { skipped: true, reason: "No other step returned a result to summarise" };
          completedSteps[stepIndex.get(step)!] = {};
          stepTimings.push({ capabilitySlug: step.capabilitySlug, latencyMs: 0 });
          return;
        }

        // After the all-null check: a default alone is nothing to work on. An
        // invoice that could not be read must not become a currency conversion.
        stepInput = withInputDefaults(bundle?.inputSchema, inputMap, stepInput);

        // Inject entity context from step 0 as low-priority defaults.
        // Only adds fields that aren't already in the step input and
        // that the capability could use (e.g., jurisdiction, registration_number).
        if (Object.keys(entityContext).length > 0) {
          for (const [ctxKey, ctxVal] of Object.entries(entityContext)) {
            if (!(ctxKey in stepInput) && ctxVal != null) {
              stepInput[ctxKey] = ctxVal;
            }
          }
        }

        // The caller left out an input this tool cannot run without, although
        // another of its inputs was sent (a use case, but no licenses). The
        // tool would only refuse, and the bundle would read as partly failed.
        const missing = requiredInputNotSent(fresh?.inputSchema, inputMap, stepInput);
        if (missing) {
          stepResults[step.capabilitySlug] = { skipped: true, reason: `The input '${missing}' was not provided` };
          completedSteps[stepIndex.get(step)!] = {};
          stepTimings.push({ capabilitySlug: step.capabilitySlug, latencyMs: 0 });
          return;
        }

        // Remove null entries so capabilities only see fields the user
        // actually provided (avoids "field X is required" errors from
        // capabilities that validate their own inputs).
        for (const [k, v] of Object.entries(stepInput)) {
          if (v === null || v === undefined) delete stepInput[k];
        }

        phase = "executor";
        const answer = await executeWithTransientRetry(executor, stepInput, {
          slug: step.capabilitySlug, capabilityType: fresh?.capabilityType,
        });
        const result = { ...answer, output: bundleStepOutput(step.capabilitySlug, answer.output as Record<string, unknown>) };
        // Google round-2 report 07: a step that returns files cannot deliver
        // them inside a bundle (sync path, no job to attach them to). Same
        // guard /v1/do and x402 apply. Thrown into the catch below, which
        // marks the step withheld rather than failed: the gap is the rail's,
        // so the bundle is not charged for a component it dropped.
        phase = "deliver";
        assertNoFilesOffAsyncPath(step.capabilitySlug, result.files);
        phase = "enrich";
        // Enrich company data outputs with derived fields (e.g., vat_number)
        const output = enrichCompanyOutput(
          step.capabilitySlug,
          result.output as Record<string, unknown>,
        );
        // WP9 — the defect this package exists to close. A bundle writes ONE
        // transaction with `capability_id = NULL`, so before this line a
        // capability invoked only inside solutions produced no per-capability
        // record anywhere and the quality floor could not see it at all: it
        // could fail every bundle call it served and never become
        // quarantinable, because as far as the floor's query was concerned it
        // had no traffic.
        //
        // Assessed on the ENRICHED output, which is what the customer receives
        // and what the solution's own aggregate outcome is computed from —
        // assessing the raw result here would let the step's quality record and
        // its billing verdict disagree about the same call.
        await recordPaidInvocation({
          capabilitySlug: step.capabilitySlug,
          rail: "solution_step",
          solutionId,
          userId: actor.userId,
          latencyMs: Date.now() - stepStartMs,
          outcome: outcomeFromOutput(step.capabilitySlug, output),
        });
        stepResults[step.capabilitySlug] = output;
        basisOfSteps[stepIndex.get(step)!] = ownBasis;
        basis[step.capabilitySlug] = ownBasis;
        // F-B-016: index by step position, not completion order.
        completedSteps[stepIndex.get(step)!] = output;
        stepTimings.push({ capabilitySlug: step.capabilitySlug, latencyMs: Date.now() - stepStartMs });
        provenanceOf.set(output, result.provenance);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await recordPaidInvocation({
          capabilitySlug: step.capabilitySlug,
          rail: "solution_step",
          solutionId,
          userId: actor.userId,
          latencyMs: Date.now() - stepStartMs,
          outcome:
            phase === "executor" ? outcomeFromError(err) : outcomeFromPlatformFault(err),
        });
        stepErrors.push(`${step.capabilitySlug}: ${sliceStorable(msg, 200)}`);
        if (err instanceof FileOutputError) {
          stepFailures.push(stepFailure(step.capabilitySlug, err, { final: true }));
          stepResults[step.capabilitySlug] = {
            unavailable: true,
            platform_withheld: true,
            reason: "capability returned files, which a solution cannot deliver — this step's output was withheld",
          };
          completedSteps[stepIndex.get(step)!] = {};
          stepTimings.push({ capabilitySlug: step.capabilitySlug, latencyMs: Date.now() - stepStartMs });
          return;
        }
        stepFailures.push(stepFailure(step.capabilitySlug, err));
        stepResults[step.capabilitySlug] = { error: sanitizeFailureReason(msg) };
        // F-B-016: on error, still mark the slot with an error marker so
        // downstream $steps[N] references see "completed with error" (the
        // walkPath fallback then falls through to $input). Previously the
        // array wasn't advanced on error, shifting later step indices.
        completedSteps[stepIndex.get(step)!] = { error: sanitizeFailureReason(msg) };
        stepTimings.push({ capabilitySlug: step.capabilitySlug, latencyMs: Date.now() - stepStartMs });
      }
    });

    await Promise.all(executions);

    // Gate evaluation, after the group settles. It reads stepResults, where a
    // failed, skipped or withheld step is marked as such; completedSteps holds
    // only {} for the last two. A tripped gate stops the run:
    // the remaining steps are recorded as skipped-by-gate rather than executed,
    // and the caller is refunded upstream (routes/solution-execute.ts). Without
    // this, a bundle whose first step legitimately reports "there is nothing
    // here" ran and billed for every step behind it.
    gated = evaluateGates(groupSteps.map((step) => ({
      capabilitySlug: step.capabilitySlug,
      gateCondition: step.gateCondition,
      output: (stepResults[step.capabilitySlug] ?? null) as Record<string, unknown> | null,
      hadNoInput: starved[stepIndex.get(step)!] !== undefined,
    }))) ?? missingNameGate({
      steps: shape,
      settled: groupSteps.map((step) => stepIndex.get(step)!),
      answerOf: (n) => answered(n, completedSteps),
      notAsked: (n) => starved[n] !== undefined,
      valueOf: (ref) => resolveInputRef(ref, inputs, completedSteps, stepResults),
    }) ?? undefined;
    if (gated) {
      logWarn("solution-executor-gated", "gate condition tripped; skipping remaining steps", {
        capability_slug: gated.capabilitySlug, field: gated.field,
      });
      markSkippedByGate(steps.map((s) => s.capabilitySlug), stepResults, gated.reason);
      break;
    }
    for (const step of groupSteps) {
      const index = stepIndex.get(step)!;
      // A step that ran on nothing says so where its gate allows that. Not in a
      // run that stopped: the text says what the other checks went on with.
      const reason = starved[index] && parseGateCondition(step.gateCondition)?.without_input;
      if (reason) stepResults[step.capabilitySlug] = { skipped: true, reason };
      // The register's name is not the one the caller typed: the record says so.
      const answer = answered(index, completedSteps);
      const mismatch = answer && typedNameNote({ steps: shape, step: index, answer, typed: inputs.company_name });
      if (mismatch) {
        const shown = { ...answer, [NAME_MISMATCH_FIELD]: mismatch };
        provenanceOf.set(shown, provenanceOf.get(answer));
        stepResults[step.capabilitySlug] = completedSteps[index] = shown;
      }
    }

    // After first group completes, extract entity context for downstream propagation
    if (entityContext && Object.keys(entityContext).length === 0 && completedSteps[0] != null) {
      const step0 = completedSteps[0];
      if (step0 && typeof step0 === "object") {
        const regNum = (step0 as Record<string, unknown>).registration_number;
        const jurisdiction = (step0 as Record<string, unknown>).jurisdiction;
        const companyName = (step0 as Record<string, unknown>).company_name;
        if (regNum) entityContext.registration_number = regNum;
        if (jurisdiction) entityContext.jurisdiction = jurisdiction;
        if (companyName) entityContext.entity_name = companyName;
      }
    }
  }

  // A step that was skipped because an earlier one gave no value, while it had
  // values of its own, could get this one from the register only, or was given a
  // blank text, is a gap in what was bought, so it is listed and the run reads
  // as partial. Not when every such earlier step is listed itself: its own entry
  // says why. Read here and not at the skip: the steps of one parallel group
  // have not all answered by then.
  starved.forEach((gap, index) => {
    if (!gap || gap.by.every((n) => stepFailures.some((f) => f.capability_slug === steps[n]?.capabilitySlug))) return;
    const { capabilitySlug } = steps[index]!;
    stepErrors.push(`${capabilitySlug}: ${gap.reason}`);
    stepFailures.push(stepFailure(capabilitySlug, gap.reason, { final: true }));
  });

  const latencyMs = Date.now() - startMs;
  const provenance = bundleProvenance(
    steps.map((s) => s.capabilitySlug),
    Object.fromEntries(Object.entries(stepResults).map(([slug, shown]) => [slug, provenanceOf.get(shown)])),
  );

  return {
    steps: stepResults,
    ...(provenance ? { provenance } : {}),
    errors: stepErrors,
    failures: stepFailures,
    latency_ms: latencyMs,
    step_count: steps.length,
    stepTimings,
    basis,
    ...(gated ? { gated } : {}),
  };
}
