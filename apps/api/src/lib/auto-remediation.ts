import { getNestedValue } from "./nested-value.js";
/**
 * Auto-Remediation Engine — Sprint 7C
 *
 * Remediation rules applied to failing test suites:
 *   1. stale_date     (LOW confidence)    → propose only, never rewrites a test input
 *   2. dead_url       (MEDIUM confidence)  → replace dead URLs with known-good fallbacks
 *   3. field_rename   (MEDIUM confidence)  → auto-apply if single match in output schema
 *   4. field_removal  (LOW confidence)     → propose only, logged for manual review
 *   5. schema_drift   (LOW confidence)     → propose only, logged for manual review
 *   6. field_reliability_downgrade (HIGH)  → drops a not_null check, except on meaning or identity fields
 *   7. volatile_value_recalibration (MEDIUM) → relearns an expected value, for volatile fields only
 *
 * Rules 6 and 7 never touch a check on a field that carries meaning (status,
 * state, risk, result, insolvency, a verdict flag). A changed answer there may
 * be a wrong answer, so it becomes a finding: a proposal in
 * auto_remediation_log plus a tier-2 `known_answer_meaning_change` health event,
 * which the weekly digest and GET /v1/internal/health-monitor list. The test
 * stays red until a person fixes the tool or the fixture.
 *
 * Confidence thresholds:
 *   HIGH   → auto-apply immediately
 *   MEDIUM → auto-apply if single unambiguous match
 *   LOW    → propose only (log to auto_remediation_log)
 */

import { eq, desc } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { testSuites, testResults, capabilities } from "../db/schema.js";
import type { FailureClassification } from "./failure-classifier.js";
import { logHealthEvent } from "./health-monitor.js";
import { answerIsNotKept } from "./not-kept-outputs.js";

// ─── Types ──────────────────────────────────────────────────────────────────

export type RemediationRule =
  | "stale_date"
  | "dead_url"
  | "field_rename"
  | "field_removal"
  | "schema_drift"
  | "field_reliability_downgrade"
  | "volatile_value_recalibration";

export type RemediationConfidence = "high" | "medium" | "low";

export interface RemediationAction {
  rule: RemediationRule;
  confidence: RemediationConfidence;
  description: string;
  applied: boolean;
  changes?: Record<string, unknown>;
  /** Set when the change may be a wrong answer: recorded for a person, never applied. */
  finding?: { field: string; expected: unknown; actual: unknown };
}

interface RemediationLogEntry {
  timestamp: string;
  rule: RemediationRule;
  confidence: RemediationConfidence;
  applied: boolean;
  description: string;
  previousInput?: Record<string, unknown>;
  newInput?: Record<string, unknown>;
}

// ─── Date patterns ──────────────────────────────────────────────────────────

const DATE_FIELD_PATTERNS = /year|date|from_date|to_date|check_date|expires|valid_until|expiry/i;

// ─── Known-good fallback URLs per domain ────────────────────────────────────

const FALLBACK_URLS: Record<string, string> = {
  "example.com": "https://example.com",
  "httpbin.org": "https://httpbin.org/get",
  "jsonplaceholder.typicode.com": "https://jsonplaceholder.typicode.com/posts/1",
};

// ─── Field meaning heuristics ──────────────────────────────────────────────

/**
 * `insolvency.isBankrupt[0]` → `insolvency.is_bankrupt.0`. The patterns below
 * match whole words of this form. As plain substrings `state` matched
 * `statement`, `count` matched `country` and `age` matched `language`.
 */
function normaliseFieldPath(field: string): string {
  return field
    .replace(/\[(\w+)\]/g, ".$1")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1_$2")
    .replace(/-/g, "_")
    .toLowerCase();
}

function words(alternatives: string): RegExp {
  return new RegExp(`(?:^|[._])(?:${alternatives})(?=[._]|$)`);
}

function leafOf(path: string): string {
  const named = path.split(".").filter((segment) => !/^\d+$/.test(segment));
  return named[named.length - 1] ?? path;
}

const VOLATILE_WORDS = words(
  "revenues?|incomes?|profits?|sales|turnover|employees?|staff|headcount|" +
    "prices?|rates?|exchanges?|fees?|scores?|trustscore|ratings?|ranks?|ranking|" +
    "last_updated|modified|checked_at|fetched_at|retrieved_at|generated_at|scored_at|last_accounts_date|" +
    "counts?|totals?|subtotals?|averages?|balances?|amounts?|ages?|days_since|bytes|kb|" +
    "market_cap|volumes?|shares|followers|subscribers",
);

/** Answers a customer acts on. A change is a finding even inside a score or a count. */
const VERDICT_WORDS = words(
  "risks?|insolvency|insolvent|bankrupt|bankruptcy|liquidation|dissolved|dissolution|struck_off|" +
    "sanctions?|sanctioned|pep|match|matched|matches|verdict|decision|compliance|compliant|" +
    "credit_rating|disqualified|disqualification|valid|validity|verified|eligible|approved|blocked|revoked|suspended|inactive|" +
    "malicious|suspicious|safe|secure|severity|grade|flags?|flagged",
);
/** Words that name an answer unless the field only measures something (`result_count`, `state_tax_rate`). */
const STATE_WORDS = words("status|statuses|state|states|results?|outcome|active|situation");
const VERDICT_FLAG = /^(?:is|has)_/;
/**
 * Answers only as the whole field name: `found` is a verdict, `articles_found`
 * a count; `exchange` is where a share is listed, `exchange_rate` a price.
 */
const ANSWER_LEAF = /^(?:(?:approval_)?recommendation|found|exists|strength|registered_address|exchange)$/;

/**
 * True for a field whose value is the answer itself: status, state, risk,
 * result, insolvency, a yes/no flag. No rule may rewrite its expectation.
 */
function isMeaningField(fieldName: string): boolean {
  const path = normaliseFieldPath(fieldName);
  const leaf = leafOf(path);
  // "risk_checked_at" is when the check ran, not what it found.
  if (/(?:^|_)(?:last_updated|modified|(?:checked|fetched|retrieved|updated|modified|verified)_at)$/.test(leaf)) return false;
  if (VERDICT_WORDS.test(path) || VERDICT_FLAG.test(leaf) || ANSWER_LEAF.test(leaf)) return true;
  return STATE_WORDS.test(leaf) && !VOLATILE_WORDS.test(leaf);
}

const STABLE_LEAF_PATTERNS = [
  /(^|_)name$/, /^country/, /^iban$/, /^bic$/, /^swift/,
  /^valid$/, /^format/, /^type$/, /^slug$/,
  /(^|_)id$/, /^code$/, /^number$/, /^org_number/,
  /^legal_form/, /^industry/, /^sector/,
  /^address$/, /^city$/, /^postal/, /^zip/,
  /^currency/,
  /^vat_number/, /^lei$/, /^isin$/,
];

/** True for a field that identifies the subject and should not move at all. */
function isStableField(fieldName: string): boolean {
  const leaf = leafOf(normaliseFieldPath(fieldName));
  return STABLE_LEAF_PATTERNS.some((p) => p.test(leaf));
}

export function isVolatileField(fieldName: string): boolean {
  if (isStableField(fieldName) || isMeaningField(fieldName)) return false;
  return VOLATILE_WORDS.test(normaliseFieldPath(fieldName)); // default: stable (conservative)
}

/** A short label for a finding. Only words and booleans: a number would log a new finding on every change. */
function describeValue(value: unknown): string {
  if (value === null || value === undefined) return "empty";
  if (typeof value === "boolean") return String(value);
  if (typeof value === "string") return `'${value.length > 60 ? `${value.slice(0, 60)}…` : value}'`;
  return "a different value";
}

// ─── Rule implementations ───────────────────────────────────────────────────

/**
 * Rule 1: Stale Date — propose only.
 * Names the past-dated fields in a test input. It never rewrites them: a past
 * date is not an expired one. It is usually the point of the fixture (a
 * historical search window, a date of birth, a date to be parsed). Rewriting
 * them emptied uk-gazette-notice-search's 2018 window, so its known_answer
 * returned 0 notices and failed on every run (2026-12).
 * Exported for use by self-heal.ts (inline remediation).
 */
export function checkStaleDate(
  input: Record<string, unknown>,
): RemediationAction | null {
  const currentYear = new Date().getFullYear();
  const today = new Date().toISOString().split("T")[0];
  const past: string[] = [];

  for (const [key, value] of Object.entries(input)) {
    if (!DATE_FIELD_PATTERNS.test(key)) continue;

    if (typeof value === "number" && value >= 2000 && value < currentYear) {
      past.push(key);
    } else if (typeof value === "string") {
      const pastYear = /^\d{4}$/.test(value) && parseInt(value, 10) < currentYear;
      const pastDate = /^\d{4}-\d{2}-\d{2}$/.test(value) && value < today;
      if (pastYear || pastDate) past.push(key);
    }
  }

  if (past.length === 0) return null;

  return {
    rule: "stale_date",
    confidence: "low",
    description: `Past date(s) in test input, left unchanged for review: ${past.join(", ")}`,
    applied: false,
  };
}

/**
 * Rule 2: Dead URL — MEDIUM confidence, auto-apply with fallback.
 * Replaces URLs in test input that point to unreachable hosts.
 * Exported for use by self-heal.ts (inline remediation).
 */
export function checkDeadUrl(
  input: Record<string, unknown>,
  failureReason: string,
): RemediationAction | null {
  // Only trigger on connection/DNS errors
  if (
    !/ECONNREFUSED|ENOTFOUND|fetch failed|ETIMEDOUT/i.test(failureReason)
  ) {
    return null;
  }

  const changes: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(input)) {
    if (typeof value !== "string" || !value.startsWith("http")) continue;

    try {
      const url = new URL(value);
      const fallback = FALLBACK_URLS[url.hostname];
      if (fallback && fallback !== value) {
        changes[key] = fallback;
      }
    } catch {
      // Not a valid URL — skip
    }
  }

  if (Object.keys(changes).length === 0) return null;

  return {
    rule: "dead_url",
    confidence: "medium",
    description: `Replaced dead URL(s): ${Object.keys(changes).join(", ")}`,
    applied: true,
    changes,
  };
}

/**
 * Rule 3: Field Rename — MEDIUM confidence, auto-apply if single match.
 * Detects when a validation check references a field that no longer exists
 * but a similarly-named field is present in the actual output.
 */
function checkFieldRename(
  validationRules: { checks: Array<{ field: string }> },
  actualOutput: Record<string, unknown> | null,
): RemediationAction | null {
  if (!actualOutput || !validationRules?.checks) return null;

  const outputKeys = flattenKeys(actualOutput);
  const changes: Record<string, string> = {};

  for (const check of validationRules.checks) {
    const field = check.field;
    // Field exists — no rename needed
    if (getNestedValue(actualOutput, field) !== undefined) continue;

    // Find similar field names (case-insensitive match, underscore/camelCase variants)
    const candidates = outputKeys.filter((k) => {
      const a = field.toLowerCase().replace(/[_-]/g, "");
      const b = k.toLowerCase().replace(/[_-]/g, "");
      return a === b && field !== k;
    });

    if (candidates.length === 1) {
      changes[field] = candidates[0];
    }
  }

  if (Object.keys(changes).length === 0) return null;

  return {
    rule: "field_rename",
    confidence: "medium",
    description: `Detected field rename(s): ${Object.entries(changes).map(([o, n]) => `${o} → ${n}`).join(", ")}`,
    applied: true,
    changes,
  };
}

/**
 * Rule 4: Field Removal — LOW confidence, propose only.
 * Detects when validation checks reference fields that are completely absent
 * from actual output (no similar match found).
 */
function checkFieldRemoval(
  validationRules: { checks: Array<{ field: string }> },
  actualOutput: Record<string, unknown> | null,
): RemediationAction | null {
  if (!actualOutput || !validationRules?.checks) return null;

  const removedFields: string[] = [];

  for (const check of validationRules.checks) {
    if (getNestedValue(actualOutput, check.field) === undefined) {
      removedFields.push(check.field);
    }
  }

  if (removedFields.length === 0) return null;

  return {
    rule: "field_removal",
    confidence: "low",
    description: `Fields no longer in output: ${removedFields.join(", ")}`,
    applied: false,
    changes: { removed_fields: removedFields },
  };
}

/**
 * Rule 5: Schema Drift — LOW confidence, propose only.
 * Detects when actual output has new fields not in the capability's output_schema.
 */
function checkSchemaDrift(
  actualOutput: Record<string, unknown> | null,
  outputSchema: Record<string, unknown> | null,
): RemediationAction | null {
  if (!actualOutput || !outputSchema) return null;

  const schemaProperties = (outputSchema as { properties?: Record<string, unknown> }).properties;
  if (!schemaProperties) return null;

  const schemaKeys = new Set(Object.keys(schemaProperties));
  const newFields = Object.keys(actualOutput).filter((k) => !schemaKeys.has(k));

  if (newFields.length === 0) return null;

  return {
    rule: "schema_drift",
    confidence: "low",
    description: `New fields in output not in schema: ${newFields.join(", ")}`,
    applied: false,
    changes: { new_fields: newFields },
  };
}

// ─── Rule 6: Field Reliability Downgrade ──────────────────────────────────

/**
 * Rule 6: Field Reliability Downgrade — HIGH confidence, auto-apply, except on
 * a field that carries meaning or identifies the subject: an empty status or
 * company name is a wrong answer, so that check stays and a finding is recorded.
 * When a `guaranteed` field returns null in actual output, downgrade
 * the field's reliability to `common` and update the validation rule
 * from `not_null` to a type check (or remove it).
 *
 * This is the single most common failure pattern in production:
 * "field: expected non-null" when the field is actually optional.
 */
function checkFieldReliabilityDowngrade(
  validationRules: { checks: Array<{ field: string; operator: string; value?: unknown }> },
  actualOutput: Record<string, unknown> | null,
  failureReason: string,
): RemediationAction | null {
  if (!actualOutput || !validationRules?.checks) return null;

  // Only trigger on "expected non-null" failures
  const nonNullMatch = failureReason.match(/^(\S+): expected non-null/i)
    ?? failureReason.match(/not_null.*failed.*(\S+)/i);
  if (!nonNullMatch) return null;

  const failedField = nonNullMatch[1];
  const value = getNestedValue(actualOutput, failedField);

  // Confirm the field IS null in the output (not a false positive)
  if (value !== null && value !== undefined) return null;

  // Find and downgrade the matching check
  const checkIdx = validationRules.checks.findIndex(
    (c) => c.field === failedField && c.operator === "not_null",
  );
  if (checkIdx === -1) return null;

  if (isMeaningField(failedField) || isStableField(failedField)) {
    return {
      rule: "field_reliability_downgrade",
      confidence: "low",
      description: `'${failedField}' came back empty; the check was kept because an empty value here may be a wrong answer`,
      applied: false,
      finding: { field: failedField, expected: "not empty", actual: value ?? null },
    };
  }

  return {
    rule: "field_reliability_downgrade",
    confidence: "high",
    description: `Downgraded '${failedField}' from guaranteed to common (field was null in actual output)`,
    applied: true,
    changes: { field: failedField, from_reliability: "guaranteed", to_reliability: "common", check_index: checkIdx },
  };
}

// ─── Rule 7: Volatile Value Recalibration ──────────────────────────────────

/**
 * Rule 7: Volatile Value Recalibration — MEDIUM confidence, auto-apply.
 * When a known_answer test fails because a volatile field's value changed
 * (but the output structure is correct), auto-update the expected value.
 *
 * Only recalibrates fields classified as volatile (revenue, employee_count,
 * price, score, etc.). Stable fields (name, country, id) are never touched, and
 * a changed meaning field (status, risk, result, …) becomes a finding: if a
 * register changes its word for "active", customers get the new word too.
 */
function checkVolatileValueRecalibration(
  validationRules: { checks: Array<{ field: string; operator: string; value?: unknown; values?: unknown[] }> },
  actualOutput: Record<string, unknown> | null,
  failureReason: string,
  testType: string,
): RemediationAction | null {
  if (testType !== "known_answer") return null;
  if (!actualOutput || !validationRules?.checks) return null;

  // Parse "field: expected X, got Y" pattern
  const valueMatch = failureReason.match(/^(\S+): expected (.+), got (.+)$/i)
    ?? failureReason.match(/^(\S+): expected (true|false), got (true|false)$/i);
  if (!valueMatch) return null;

  const [, failedField] = valueMatch;

  if (isMeaningField(failedField)) {
    const check = validationRules.checks.find((c) => c.field === failedField);
    if (!check) return null;
    const actual = getNestedValue(actualOutput, failedField);
    return {
      rule: "volatile_value_recalibration",
      confidence: "low",
      description: `'${failedField}' no longer matches its known answer (now ${describeValue(actual)}); the expectation was kept for review`,
      applied: false,
      finding: { field: failedField, expected: check.value ?? check.values ?? check.operator, actual: actual ?? null },
    };
  }

  // Only recalibrate volatile fields
  if (!isVolatileField(failedField)) return null;

  const actualValue = getNestedValue(actualOutput, failedField);
  if (actualValue === undefined) return null;

  // Find the matching check
  const checkIdx = validationRules.checks.findIndex(
    (c) => c.field === failedField && (c.operator === "equals" || c.operator === "is_true" || c.operator === "is_false"),
  );
  if (checkIdx === -1) return null;

  return {
    rule: "volatile_value_recalibration",
    confidence: "medium",
    description: `Recalibrated volatile field '${failedField}': value changed in upstream data`,
    applied: true,
    changes: { field: failedField, check_index: checkIdx, new_value: actualValue },
  };
}

// ─── Main remediation function ──────────────────────────────────────────────

/**
 * Analyze a failing test suite and apply/propose remediations.
 * Called by the health sweep AND inline from the test runner after failures.
 */
export async function analyzeAndRemediate(
  suite: typeof testSuites.$inferSelect,
): Promise<RemediationAction[]> {
  const db = getDb();
  const input = suite.input as Record<string, unknown>;
  const validationRules = suite.validationRules as { checks: Array<{ field: string; operator: string; value?: unknown }> };
  const lastCls = suite.lastClassification as { verdict: FailureClassification; reason: string } | null;

  if (!lastCls) return [];

  // Get the most recent actual output for field analysis
  const [latestResult] = await db
    .select({
      actualOutput: testResults.actualOutput,
      failureReason: testResults.failureReason,
    })
    .from(testResults)
    .where(eq(testResults.testSuiteId, suite.id))
    .orderBy(desc(testResults.executedAt))
    .limit(1);

  // The stored record of a tool whose answers are not kept has other fields than
  // its answer. Read as an answer it would look like renamed and new fields.
  const actualOutput = answerIsNotKept(suite.capabilitySlug)
    ? null
    : (latestResult?.actualOutput ?? null) as Record<string, unknown> | null;
  const failureReason = latestResult?.failureReason ?? lastCls.reason ?? "";

  // Get capability output_schema for drift detection
  const [cap] = await db
    .select({ outputSchema: capabilities.outputSchema })
    .from(capabilities)
    .where(eq(capabilities.slug, suite.capabilitySlug))
    .limit(1);

  const outputSchema = (cap?.outputSchema ?? null) as Record<string, unknown> | null;

  const actions: RemediationAction[] = [];

  // Rule 1: Stale date (LOW — propose only)
  if (lastCls.verdict === "stale_input") {
    const action = checkStaleDate(input);
    if (action) actions.push(action);
  }

  // Rule 2: Dead URL (MEDIUM — auto-apply with fallback)
  if (lastCls.verdict === "upstream_transient" || lastCls.verdict === "test_infrastructure") {
    const action = checkDeadUrl(input, failureReason);
    if (action) actions.push(action);
  }

  // Rule 3: Field rename (MEDIUM — auto-apply if single match)
  if (lastCls.verdict === "upstream_changed" || lastCls.verdict === "test_design") {
    const action = checkFieldRename(validationRules, actualOutput);
    if (action) actions.push(action);
  }

  // Rule 4: Field removal (LOW — propose only)
  if (lastCls.verdict === "upstream_changed" || lastCls.verdict === "test_design") {
    const action = checkFieldRemoval(validationRules, actualOutput);
    if (action) actions.push(action);
  }

  // Rule 5: Schema drift (LOW — propose only)
  if (actualOutput) {
    const action = checkSchemaDrift(actualOutput, outputSchema);
    if (action) actions.push(action);
  }

  // Rule 6: Field reliability downgrade (HIGH — auto-apply; finding on meaning/identity fields)
  // "expected non-null" on optional fields — the dominant failure pattern
  if (lastCls.verdict === "upstream_changed" || lastCls.verdict === "test_design") {
    const action = checkFieldReliabilityDowngrade(validationRules, actualOutput, failureReason);
    if (action) actions.push(action);
  }

  // Rule 7: Volatile value recalibration (MEDIUM — auto-apply; finding on meaning fields)
  // known_answer test value changed on a volatile field (revenue, score, etc.)
  if (lastCls.verdict === "upstream_changed") {
    const action = checkVolatileValueRecalibration(
      validationRules, actualOutput, failureReason, suite.testType,
    );
    if (action) actions.push(action);
  }

  return actions;
}

/**
 * Apply approved remediation actions to a test suite.
 * Only applies actions with applied=true. Logs all actions.
 */
export async function applyRemediation(
  suiteId: string,
  actions: RemediationAction[],
): Promise<void> {
  if (actions.length === 0) return;

  const db = getDb();

  // Get current suite
  const [suite] = await db
    .select()
    .from(testSuites)
    .where(eq(testSuites.id, suiteId))
    .limit(1);

  if (!suite) return;

  const input = { ...(suite.input as Record<string, unknown>) };
  const validationRules = suite.validationRules as { checks: Array<{ field: string; operator: string; value?: unknown; values?: unknown[] }> };
  let inputModified = false;
  let rulesModified = false;

  const existingLog = (suite.autoRemediationLog ?? []) as RemediationLogEntry[];
  const logEntries: RemediationLogEntry[] = [];
  const newFindings: RemediationAction[] = [];
  const previousInput = { ...input };

  for (const action of actions) {
    if (!action.applied || !action.changes) {
      // Log propose-only actions, each distinct proposal once: a suite that
      // keeps failing repeats the same proposal on every run.
      const alreadyLogged = [...existingLog, ...logEntries].some(
        (e) => !e.applied && e.rule === action.rule && e.description === action.description,
      );
      if (alreadyLogged) continue;
      logEntries.push({
        timestamp: new Date().toISOString(),
        rule: action.rule,
        confidence: action.confidence,
        applied: false,
        description: action.description,
      });
      if (action.finding) newFindings.push(action);
      continue;
    }

    switch (action.rule) {
      case "dead_url": {
        // Replace URLs in input
        for (const [key, value] of Object.entries(action.changes)) {
          input[key] = value;
        }
        inputModified = true;
        break;
      }

      case "field_rename": {
        // Update field references in validation rules
        const renames = action.changes as Record<string, string>;
        if (validationRules?.checks) {
          for (const check of validationRules.checks) {
            if (check.field in renames) {
              check.field = renames[check.field];
              rulesModified = true;
            }
          }
        }
        break;
      }

      case "field_reliability_downgrade": {
        // Remove the not_null check for the downgraded field
        const idx = action.changes?.check_index as number;
        if (typeof idx === "number" && validationRules?.checks?.[idx]) {
          // Replace not_null with a softer check: just remove it
          // (the field is now "common" — not asserted)
          validationRules.checks.splice(idx, 1);
          rulesModified = true;
        }
        break;
      }

      case "volatile_value_recalibration": {
        // Update the expected value in the validation rule
        const idx = action.changes?.check_index as number;
        const newValue = action.changes?.new_value;
        if (typeof idx === "number" && validationRules?.checks?.[idx] && newValue !== undefined) {
          const check = validationRules.checks[idx];
          if (check.operator === "equals") {
            check.value = newValue;
          } else if (check.operator === "is_true" || check.operator === "is_false") {
            // Switch the operator to match the new boolean value
            check.operator = newValue ? "is_true" : "is_false";
          }
          rulesModified = true;
        }
        break;
      }
    }

    logEntries.push({
      timestamp: new Date().toISOString(),
      rule: action.rule,
      confidence: action.confidence,
      applied: true,
      description: action.description,
      previousInput: inputModified ? previousInput : undefined,
      newInput: inputModified ? { ...input } : undefined,
    });
  }

  if (logEntries.length === 0) return;

  const updates: Record<string, unknown> = {
    autoRemediationLog: [...existingLog, ...logEntries],
  };

  // `updated_at` means the test itself changed: a later value than the fixture
  // baseline or the last result marks that good data as out of date
  // (checkBaselineStaleness, routes/internal-tests.ts). Logging changes nothing.
  if (inputModified || rulesModified) {
    updates.updatedAt = new Date();
  }

  if (inputModified) {
    updates.input = input;
  }

  if (rulesModified) {
    updates.validationRules = validationRules;
  }

  await db
    .update(testSuites)
    .set(updates)
    .where(eq(testSuites.id, suiteId));

  // After the log is stored, so a failed write does not raise the event again
  // on every run.
  for (const action of newFindings) {
    await logHealthEvent({
      eventType: "known_answer_meaning_change",
      capabilitySlug: suite.capabilitySlug,
      tier: 2,
      actionTaken: `Needs review: ${action.description}`,
      details: { suite_id: suiteId, test_name: suite.testName, test_type: suite.testType, rule: action.rule, ...action.finding },
    });
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function flattenKeys(obj: unknown, prefix = ""): string[] {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
  const keys: string[] = [];
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    keys.push(fullKey);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      keys.push(...flattenKeys(value, fullKey));
    }
  }
  return keys;
}
