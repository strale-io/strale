/**
 * Does a tool's latest paid check (lib/paid-tool-check.ts) still speak for it?
 *
 * Strale's own tests never spend money, so a tool that costs us money per call
 * has no week of test results to show before it is listed. What it can have is
 * a check that a person started. This reads the outcome that check stored, and
 * says no as soon as anything is missing:
 *   - the latest check passed, and is no older than PAID_CHECK_VALID_DAYS;
 *   - it covers every active known answer the tool has today, and none of them
 *     is quarantined;
 *   - each question and expected answer is the one that was checked, and they
 *     are still the ones in the deployed manifest;
 *   - each stored test result is there and says passed.
 * It writes nothing and calls nobody.
 */
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import * as yaml from "js-yaml";
import type { MigrationExecutor } from "../startup-migrations/types.js";
import type { Manifest } from "./capability-manifest-types.js";
import { knownAnswerHash, matchReviewedAnswers, PAID_TOOL_CHECK_EVENT } from "./paid-tool-check.js";

/** Test results and events are deleted after 30 days, and a tool should be listed on fresh evidence. */
export const PAID_CHECK_VALID_DAYS = 7;

export type PaidCheckEvidence =
  | { ok: true; answers: number; checkEventId: string }
  /** Completes the sentence "waiting: ...". */
  | { ok: false; reason: string };

const rowsOf = <T>(res: unknown): T[] => (Array.isArray(res) ? (res as T[]) : []);

/** The manifest this version was deployed with, or null. The same path in src/ and dist/; the Dockerfile copies manifests/. */
export function deployedManifest(slug: string): Manifest | null {
  try {
    return yaml.load(readFileSync(new URL(`../../../../manifests/${slug}.yaml`, import.meta.url), "utf8")) as Manifest;
  } catch {
    return null;
  }
}

export async function paidCheckEvidence(tx: MigrationExecutor, slug: string): Promise<PaidCheckEvidence> {
  const [event] = rowsOf<{ id: string; action_taken: string; details: unknown; fresh: boolean }>(
    await tx.execute(sql`
      SELECT id::text AS id, action_taken, details,
             created_at > now() - make_interval(days => ${String(PAID_CHECK_VALID_DAYS)}::int) AS fresh
        FROM health_monitor_events
       WHERE capability_slug = ${slug} AND event_type = ${PAID_TOOL_CHECK_EVENT}
       ORDER BY created_at DESC
       LIMIT 1`),
  );
  if (!event) return { ok: false, reason: "no paid check is recorded" };
  if (event.action_taken !== "passed") return { ok: false, reason: "the latest paid check did not pass" };
  if (!event.fresh) return { ok: false, reason: `the latest paid check is more than ${PAID_CHECK_VALID_DAYS} days old` };

  const recorded = (event.details as { results?: unknown } | null)?.results;
  const checked = (Array.isArray(recorded) ? recorded : []) as Array<{ test_suite_id?: string; test_result_id?: string; answer_hash?: string }>;
  const suites = rowsOf<{ id: string; input: unknown; validation_rules: unknown; test_status: string | null }>(
    await tx.execute(sql`
      SELECT id::text AS id, input, validation_rules, test_status
        FROM test_suites
       WHERE capability_slug = ${slug} AND test_type = 'known_answer' AND active = true`),
  );
  if (suites.length === 0) return { ok: false, reason: "the tool has no active known answer" };
  const results = rowsOf<{ id: string; test_suite_id: string; passed: boolean }>(
    await tx.execute(sql`
      SELECT id::text AS id, test_suite_id::text AS test_suite_id, passed
        FROM test_results
       WHERE capability_slug = ${slug}
         AND id::text IN (SELECT jsonb_array_elements_text(${JSON.stringify(checked.map((c) => String(c.test_result_id)))}::jsonb))`),
  );
  for (const suite of suites) {
    if (suite.test_status === "quarantined") return { ok: false, reason: "a known answer is quarantined" };
    const entry = checked.find((c) => c.test_suite_id === suite.id);
    if (!entry) return { ok: false, reason: "a known answer was not part of the latest paid check" };
    if (entry.answer_hash !== knownAnswerHash({ input: suite.input, validationRules: suite.validation_rules })) {
      return { ok: false, reason: "a known answer was changed after the latest paid check" };
    }
    const stored = results.find((r) => r.id === entry.test_result_id && r.test_suite_id === suite.id);
    if (!stored?.passed) return { ok: false, reason: "a result of the latest paid check is missing or did not pass" };
  }
  const manifest = deployedManifest(slug);
  if (!manifest) return { ok: false, reason: "the deployed manifest cannot be read" };
  if (!matchReviewedAnswers(manifest, suites.map((s) => ({ input: s.input, validationRules: s.validation_rules })))) {
    return { ok: false, reason: "the stored known answers are not the ones in the deployed manifest" };
  }
  return { ok: true, answers: suites.length, checkEventId: event.id };
}
