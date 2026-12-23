import { sql } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0180 — undo the old stale_date rule's rewrites of dated test inputs
 * (2026-12-23). Block 0179 did this for uk-gazette-notice-search.
 *
 * Until PR #1263 the rule rewrote past dates in a stored test input to
 * current-year dates and logged each rewrite in auto_remediation_log with the
 * whole input before and after. That entry identifies a rewritten row with
 * certainty: a row is touched only when its input is still exactly the
 * `newInput` of its latest logged input change, that change was an applied
 * stale_date rewrite, and it changed date fields only. A row edited since, or
 * with no such entry, is left alone. Rewrites of rewrites are walked back to
 * the input a person wrote.
 *
 * The slugs are the other capabilities whose manifests hold a past-dated
 * fixture. A baseline captured from the rewritten input is cleared, to be
 * captured again.
 */
const SLUGS = [
  "age-verify",
  "business-day-check",
  "country-trade-data",
  "date-parse",
  "forex-history",
  "holiday-calendar",
  "public-holiday-lookup",
];

// The old rule's own field filter.
const DATE_FIELD = /year|date|from_date|to_date|check_date|expires|valid_until|expiry/i;

type Input = Record<string, unknown>;
interface LogEntry {
  rule?: string;
  applied?: boolean;
  previousInput?: Input;
  newInput?: Input;
}

/** The input as it was before the stale_date rewrites, or null when they did not write `input`. */
export function inputBeforeStaleDateRewrites(input: Input, log: unknown): Input | null {
  if (!Array.isArray(log)) return null;
  let current = input;
  for (const entry of [...(log as LogEntry[])].reverse()) {
    if (!entry?.newInput) continue; // did not change the input
    const { previousInput, newInput } = entry;
    if (entry.rule !== "stale_date" || !entry.applied || !previousInput) break;
    if (!isDeepStrictEqual(newInput, current)) break;
    const changed = Object.keys({ ...previousInput, ...newInput }).filter(
      (key) => !isDeepStrictEqual(previousInput[key], newInput[key]),
    );
    if (changed.some((key) => !DATE_FIELD.test(key))) break;
    current = previousInput;
  }
  return isDeepStrictEqual(current, input) ? null : current;
}

export async function runMigration0180_undoStaleDateRewrites(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();
  const slugs = sql.join(SLUGS.map((slug) => sql`${slug}`), sql`, `);

  const rows = (await tx.execute(sql`
    SELECT id, input, auto_remediation_log
      FROM test_suites
     WHERE capability_slug IN (${slugs})
       AND auto_remediation_log IS NOT NULL
  `)) as unknown as Array<{ id: string; input: Input; auto_remediation_log: unknown }>;

  let restored = 0;
  for (const row of rows) {
    const original = inputBeforeStaleDateRewrites(row.input, row.auto_remediation_log);
    if (!original) continue;
    const res = await tx.execute(sql`
      UPDATE test_suites
         SET input = ${JSON.stringify(original)}::jsonb,
             baseline_output = NULL,
             baseline_captured_at = NULL,
             updated_at = now()
       WHERE id = ${row.id}
         AND input = ${JSON.stringify(row.input)}::jsonb
    `);
    restored += (res as { count?: number }).count ?? 0;
  }

  return {
    block: "0180_undoStaleDateRewrites",
    outcome: `restored the original dates on ${restored} stored suite(s)`,
    rows_affected: restored,
    duration_ms: Date.now() - startedAt,
  };
}
