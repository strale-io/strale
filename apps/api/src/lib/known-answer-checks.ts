/**
 * The one mapping from a manifest's known_answer `expected_fields` to the
 * `validation_rules.checks` a test suite row carries.
 *
 * Two writers build these rows: `scripts/onboard.ts` at insert time and
 * `scripts/sync-known-answer-fixtures.ts` when a reviewed manifest is pushed
 * back to the database. Each carried its own copy of the mapping, the second
 * one commented "same mapping onboard.ts uses" — the duplicated-rule shape
 * behind the 2026-09-10 solution-revival incident. One function now, and the
 * test fails if either writer grows a private copy again.
 *
 * `reliability` is authoring metadata and is deliberately not copied: the
 * runner never reads it from a row.
 */
import type { ManifestExpectedField } from "./capability-manifest-types.js";
import { getNestedValue } from "./nested-value.js";

export interface KnownAnswerCheck {
  field: string;
  operator: string;
  value?: unknown;
  values?: unknown[];
}

export function expectedFieldsToChecks(fields: readonly ManifestExpectedField[]): KnownAnswerCheck[] {
  return fields.map((ef) => {
    const check: KnownAnswerCheck = { field: ef.field, operator: ef.operator };
    if (ef.value !== undefined) check.value = ef.value;
    if (ef.values !== undefined) check.values = ef.values;
    return check;
  });
}

/** One line per check, stable enough to compare two rule sets by string. */
export function describeCheck(c: KnownAnswerCheck): string {
  const v = c.value !== undefined ? ` ${JSON.stringify(c.value)}` : c.values !== undefined ? ` ${JSON.stringify(c.values)}` : "";
  return `${c.field} ${c.operator}${v}`;
}

export interface ChecksDiff {
  /** Fields no longer asserted at all. */
  removed: string[];
  /** Fields newly asserted. */
  added: string[];
  /** Fields still asserted, but differently (e.g. not_null -> type). */
  changed: { field: string; from: string[]; to: string[] }[];
  kept: number;
}

/**
 * What replacing `current` (a row's `validation_rules`, any shape) with `next`
 * would do, grouped by field. Used by the sync script's dry run so an operator
 * sees the assertions a production write drops before making it — and can tell
 * a dropped field from one that is merely checked a different way.
 */
export function diffChecks(current: unknown, next: readonly KnownAnswerCheck[]): ChecksDiff {
  const raw = (current as { checks?: unknown } | null | undefined)?.checks;
  const beforeChecks = (Array.isArray(raw) ? raw : [])
    .filter((c): c is KnownAnswerCheck => typeof c === "object" && c !== null && typeof (c as KnownAnswerCheck).field === "string");
  const byField = (cs: readonly KnownAnswerCheck[]) => {
    const m = new Map<string, string[]>();
    for (const c of cs) m.set(c.field, [...(m.get(c.field) ?? []), describeCheck(c)]);
    return m;
  };
  const before = byField(beforeChecks);
  const after = byField(next);
  const diff: ChecksDiff = { removed: [], added: [], changed: [], kept: 0 };
  for (const [field, from] of before) {
    const to = after.get(field);
    if (!to) diff.removed.push(...from);
    else if (from.length === to.length && from.every((c) => to.includes(c))) diff.kept += to.length;
    else diff.changed.push({ field, from, to });
  }
  for (const [field, to] of after) if (!before.has(field)) diff.added.push(...to);
  return diff;
}

/**
 * Whether a check says what the answer is, not only that a field is there or
 * has a shape. A frozen clock stamp is held to presence, so it does not count.
 */
export function isValueCheck(check: KnownAnswerCheck): boolean {
  if (check.operator === "not_null" || check.operator === "type") return false;
  return !(check.operator === "equals" && isFrozenClockValue(check.field, check.value));
}

/**
 * Whether the runner holds a capability to a check. A `guaranteed` or
 * unannotated field is always enforced, and with no reliability data at all so
 * is every check.
 *
 * On a field whose top-level reliability is `common` or `rare`, a presence or
 * type check may fail without failing the suite: the field can be absent for
 * some inputs. The known-answer input is one fixed input whose answer the
 * manifest states, so there a check by value IS enforced, absence included.
 * Skipping it let entity-resolve pass while naming the wrong company, because
 * `entity` is absent when nothing resolves and so is marked `common`. Other
 * suite types run other inputs and keep the lenient rule.
 */
export function isCheckEnforced(
  check: KnownAnswerCheck,
  fieldReliability: Record<string, string> | null | undefined,
  testType: string,
): boolean {
  if (!fieldReliability || !check.field) return true;
  const level = fieldReliability[check.field.split(".")[0]];
  if (level !== "rare" && level !== "common") return true;
  return testType === "known_answer" && isValueCheck(check);
}

/**
 * Whether a stored `equals` expectation froze a value the vendor or the clock
 * changes: a clock-stamp field (`as_of`, `accessed_at`, `updated`, ...) or a vendor
 * release stamp such as `2026-10-21.0`. A timestamp-shaped value on any other
 * field is NOT matched: fixed certificate dates are legitimate assertions. Early
 * discovery runs stored such values as `equals`, and they failed the day the
 * value moved (places-search `overture_release`, eurostat-data and
 * entity-resolve `as_of`). The runner holds these to presence instead. A bare
 * `date` field or a plain date value is NOT matched: a deterministic date parser
 * legitimately asserts those.
 */
export function isFrozenClockValue(field: string, expected: unknown): boolean {
  const leaf = field.split(".").pop() ?? field;
  if (/^(as_of|accessed_at|fetched_at|retrieved_at|checked_at|generated_at|captured_at|updated|updated_at|timestamp|overture_release)$/.test(leaf)) {
    return true;
  }
  if (typeof expected !== "string") return false;
  return /^\d{4}-\d{2}-\d{2}\.\d+$/.test(expected);
}

/** The runner's evaluation of one known-answer check against an output. */
export function runKnownAnswerCheck(
  check: KnownAnswerCheck,
  output: Record<string, unknown>,
): { passed: boolean; reason: string } {
  const value = getNestedValue(output, check.field);

  switch (check.operator) {
    case "equals":
      if (isFrozenClockValue(check.field, check.value)) {
        if (value == null) {
          return { passed: false, reason: `${check.field}: expected non-null` };
        }
        return { passed: true, reason: "" };
      }
      if (value !== check.value) {
        return {
          passed: false,
          reason: `${check.field}: expected '${check.value}', got '${value}'`,
        };
      }
      return { passed: true, reason: "" };

    case "not_null":
      if (value == null) {
        return { passed: false, reason: `${check.field}: expected non-null` };
      }
      return { passed: true, reason: "" };

    case "is_true":
      if (value !== true) {
        return {
          passed: false,
          reason: `${check.field}: expected true, got ${value}`,
        };
      }
      return { passed: true, reason: "" };

    case "is_false":
      if (value !== false) {
        return {
          passed: false,
          reason: `${check.field}: expected false, got ${value}`,
        };
      }
      return { passed: true, reason: "" };

    case "contains":
      if (
        typeof value !== "string" ||
        !value.toLowerCase().includes(String(check.value).toLowerCase())
      ) {
        return {
          passed: false,
          reason: `${check.field}: expected to contain '${check.value}', got '${value}'`,
        };
      }
      return { passed: true, reason: "" };

    case "in":
      if (!check.values || !check.values.includes(value)) {
        return {
          passed: false,
          reason: `${check.field}: expected one of [${check.values?.join(", ")}], got '${value}'`,
        };
      }
      return { passed: true, reason: "" };

    case "type": {
      const actualType = Array.isArray(value) ? "array" : typeof value;
      if (actualType !== check.value) {
        return {
          passed: false,
          reason: `${check.field}: expected type '${check.value}', got '${actualType}'`,
        };
      }
      return { passed: true, reason: "" };
    }

    case "gt": {
      if (typeof value !== "number" || value <= Number(check.value)) {
        return {
          passed: false,
          reason: `${check.field}: expected > ${check.value}, got ${value}`,
        };
      }
      return { passed: true, reason: "" };
    }

    case "lt": {
      if (typeof value !== "number" || value >= Number(check.value)) {
        return {
          passed: false,
          reason: `${check.field}: expected < ${check.value}, got ${value}`,
        };
      }
      return { passed: true, reason: "" };
    }

    case "gte": {
      if (typeof value !== "number" || value < Number(check.value)) {
        return {
          passed: false,
          reason: `${check.field}: expected >= ${check.value}, got ${value}`,
        };
      }
      return { passed: true, reason: "" };
    }

    default:
      return {
        passed: false,
        reason: `Unknown operator: ${check.operator}`,
      };
  }
}
