/**
 * Compare a model role's current entry with its candidate on real inputs,
 * before the candidate is promoted (models.ts MODEL_CANDIDATES).
 *
 * For every capability that reaches the role and has a manifest, it runs the
 * manifest's known_answer input (or health_check_input) on the current model
 * and on the candidate, through the real executor and the real client
 * wrapper, so the candidate's request settings apply. Per run it records:
 * success, the manifest's enforced known-answer checks, the guaranteed-field
 * sentinel, whether the model under test was actually called, latency and
 * metered cost.
 *
 * Spends real money on the Anthropic API (about EUR 0.01 per Haiku 4.5 call)
 * and needs ANTHROPIC_API_KEY. By default it skips capabilities whose input is
 * a URL or domain, or whose code calls a paid vendor (Browserless, Serper,
 * Dilisense and the other metered vendors), so only Anthropic is paid for;
 * --include-paid adds them. Some executors read the database the repo-root
 * .env names (SELECT only); use a .env that points at a local or read-only
 * database. "Active" means not on the DEACTIVATED list in auto-register.ts,
 * not the database's is_active flag.
 *
 * Usage (from apps/api):
 *   npx tsx scripts/compare-models.ts --role capability_default --list --out /tmp/plan.json   (no calls, no key)
 *   npx tsx scripts/compare-models.ts --role capability_default --repeat 2 --out /tmp/compare.json
 *   npx tsx scripts/compare-models.ts --role capability_default --slugs summarize,translate
 *   --max-cost-cents 50   stops before the next pair once EUR 0.50 is metered
 * The comparison itself lives in src/lib/model-compare.ts, which the production
 * model-updates job also calls.
 * Then record the result:
 *   npm run receipt -- --kind audit --topic model-compare-capability-default --from /tmp/compare.json
 *
 * Output: {ok, failures[], warnings[], ...counts, results[]} (the repo's
 * check --json shape). A run counts only when the model under test was
 * called on both sides. `failures` are regressions: the candidate fails where
 * the current model passes, other than on a transient API error (429, 5xx,
 * overload, timeout), which is inconclusive. `ok` needs at least one
 * exercised comparison, no regression, and the candidate passing at least as
 * often as the current model.
 */
import { config } from "dotenv";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
config({ path: resolve(import.meta.dirname, "../../../.env") });

import { MODELS, MODEL_CANDIDATES, type ModelRole } from "../src/lib/models.js";
import { buildPlan, compareRole } from "../src/lib/model-compare.js";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const role = (arg("role") ?? "capability_default") as ModelRole;
const out = arg("out");
const onlySlugs = arg("slugs")?.split(",").map((s) => s.trim()).filter(Boolean);
const includePaid = process.argv.includes("--include-paid");
const listOnly = process.argv.includes("--list");
const repeat = Math.max(1, Number(arg("repeat") ?? 1) || 1);
const maxCost = arg("max-cost-cents");

async function main() {
  const candidate = MODEL_CANDIDATES[role];
  if (!candidate) throw new Error(`No candidate for role ${role} in MODEL_CANDIDATES (models.ts).`);
  if (listOnly) {
    const { plan, skipped } = await buildPlan(role, { onlySlugs, includePaid });
    const listing = JSON.stringify({ role, current_model: MODELS[role].id, candidate_model: candidate.entry.id, would_compare: plan.map((p) => p.slug), skipped }, null, 2);
    if (out) writeFileSync(out, listing);
    else console.log(listing);
    return;
  }
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set.");

  const report = await compareRole({
    role, onlySlugs, includePaid, repeat,
    maxCostCents: maxCost === undefined ? undefined : Number(maxCost),
    keepOutput: true,
    onPair: (slug, { current: a, candidate: b }) =>
      console.error(`${slug.padEnd(34)} current ${a.verdict.padEnd(13)} ${String(a.ms).padStart(6)}ms | candidate ${b.verdict.padEnd(13)} ${String(b.ms).padStart(6)}ms${b.verdict === "pass" ? "" : `  ${b.error ?? b.checks_failed.join("; ")}`}`),
  });
  const json = JSON.stringify(report, null, 2);
  if (out) writeFileSync(out, json);
  else console.log(json);
  console.error(`\n${report.capabilities} capabilities, ${report.exercised_runs}/${report.runs} runs exercised both models, ${report.skipped.length} skipped; passes: current ${report.current_passes}, candidate ${report.candidate_passes}; regressions ${report.candidate_regressions}; cost over ${report.cost_compared_runs} runs (EUR cents): current ${report.current_cost_cents}, candidate ${report.candidate_cost_cents}`);
  process.exit(report.ok ? 0 : 1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(2);
});
