/**
 * Compare a model role's current entry with its candidate on real inputs.
 *
 * Shared by apps/api/scripts/compare-models.ts (a person at a terminal) and
 * jobs/model-updates.ts (production, no person). For every capability that
 * reaches the role and has a manifest, it runs the manifest's known_answer
 * input (or health_check_input) on the current model and on the candidate,
 * through the real executor and the real client wrapper, so the candidate's
 * request settings apply. Per run it records: success, the manifest's
 * enforced known-answer checks, the guaranteed-field sentinel, whether the
 * model under test was actually called, latency and metered cost.
 *
 * Safety, because this can run inside the production process:
 *   - The candidate is applied with withModelOverride (models.ts), an
 *     async-context override. Nothing shared is mutated, so a customer call
 *     running at the same time still sees the real model.
 *   - It calls getDirectExecutor, the raw executor: no transactions row, no
 *     wallet debit, no usage count, no test_results row. It never opens a
 *     database handle itself.
 *   - It spends against a cap (maxCostCents). The check is before each pair
 *     of runs, so one pair can overshoot, not more.
 *   - By default it skips capabilities whose input is a URL or domain and
 *     those whose code calls a paid vendor, so only Anthropic is paid for.
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import yaml from "js-yaml";
import {
  MODELS, MODEL_PRICES, MODEL_CANDIDATES, withModelOverride,
  type ModelCandidate, type ModelEntry, type ModelRole, type TokenPrice,
} from "./models.js";
import { getDirectExecutor } from "../capabilities/index.js";
import { getDeactivatedCapabilities } from "../capabilities/auto-register.js";
import { withCallCost, snapshotCallCost } from "./call-cost.js";
import { EUR_USD_RATE } from "./currency.js";
import { checkGuaranteedFieldsPresent } from "./guaranteed-fields-sentinel.js";
import { expectedFieldsToChecks, isCheckEnforced, runKnownAnswerCheck } from "./known-answer-checks.js";

/** Shared helpers that call the role on a capability's behalf. */
export const ROLE_HELPERS = ["extractJsonWithLlm", "extractCompanyName", "extractCompanyFromText", "resolveName"];
/** Code that spends money with a vendor other than Anthropic. */
export const PAID_VENDOR = /fetchRenderedHtml|browserless|BROWSERLESS|meteredVendorFetch|SERPER_API_KEY|DILISENSE_API_KEY|openapi-resolver|COBALT|SEC_API|EINSEARCH/;

// apps/api/src/lib and apps/api/dist/lib are both two levels below apps/api.
// The image copies apps/api whole and manifests/ beside it.
const apiRoot = resolve(import.meta.dirname, "..", "..");
const capabilitiesDir = join(apiRoot, "src", "capabilities");
const manifestsDir = resolve(apiRoot, "..", "..", "manifests");

interface Manifest {
  output_field_reliability?: Record<string, string>;
  test_fixtures?: {
    known_answer?: KnownAnswer | KnownAnswer[];
    health_check_input?: Record<string, unknown>;
  };
}
interface KnownAnswer { input?: Record<string, unknown>; expected_fields?: Parameters<typeof expectedFieldsToChecks>[0] }
export interface Side { entry: ModelEntry; price: TokenPrice }
export type Verdict = "pass" | "fail" | "api_error" | "not_exercised";
export interface Run {
  model: string;
  verdict: Verdict;
  error?: string;
  checks_failed: string[];
  ms: number;
  cost_cents: number | null;
  /** What was metered even when some part of the cost is unknown (cost_cents is then null). */
  known_cost_cents: number;
  vendors: string[];
  output?: unknown;
}
export interface PlanItem {
  slug: string;
  input: Record<string, unknown>;
  known?: KnownAnswer;
  manifest: Manifest;
  module: Record<string, unknown>;
}
export interface Skipped { slug: string; reason: string }
export interface Pair { current: Run; candidate: Run }

export function fetchesAPage(input: Record<string, unknown>): boolean {
  return Object.entries(input).some(
    ([key, value]) => /(^|_)(url|domain\d*|website|site|repo)(_|$)/i.test(key)
      || (typeof value === "string" && /^(https?:\/\/|www\.)/i.test(value.trim())),
  );
}

/** A transient API failure says nothing about the model's answers. */
export function isTransientApiError(message: string): boolean {
  return /\b(429|500|502|503|504|529)\b|overloaded|rate.?limit|timed? ?out|ECONNRESET|ETIMEDOUT|fetch failed/i.test(message);
}

/** A short class name for an error, safe to publish: never the message itself. */
export function errorClass(message: string | undefined): string {
  if (!message) return "none";
  if (/\b429\b|rate.?limit/i.test(message)) return "rate_limit";
  if (/overloaded|\b529\b/i.test(message)) return "overloaded";
  if (/timed? ?out|ETIMEDOUT/i.test(message)) return "timeout";
  if (/\b5\d\d\b|ECONNRESET|fetch failed/i.test(message)) return "upstream_error";
  if (/\b400\b|invalid_request|invalid request/i.test(message)) return "bad_request";
  if (/\b40[13]\b|authentication|permission/i.test(message)) return "auth";
  if (/\bnot_found\b|\b404\b/i.test(message)) return "not_found";
  if (/json|parse|unexpected token/i.test(message)) return "parse_error";
  return "other";
}

/** Capability-level caches (ResultCache) would serve the second side the first side's answer. */
function clearCaches(module: Record<string, unknown>): void {
  for (const value of Object.values(module)) {
    if (value && typeof (value as { clear?: unknown }).clear === "function") (value as { clear: () => void }).clear();
  }
}

const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** Which capabilities reach `role`, and what each would be run with. */
export async function buildPlan(
  role: ModelRole,
  opts: { onlySlugs?: string[]; includePaid?: boolean } = {},
): Promise<{ plan: PlanItem[]; skipped: Skipped[] }> {
  const markers = [`MODELS.${role}`, ...(role === "capability_default" ? ROLE_HELPERS : [])];
  const slugs = readdirSync(capabilitiesDir)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.endsWith(".d.ts"))
    .filter((f) => {
      const src = readFileSync(join(capabilitiesDir, f), "utf8");
      return markers.some((marker) => src.includes(marker));
    })
    .map((f) => f.replace(/\.ts$/, ""))
    .filter((slug) => !opts.onlySlugs || opts.onlySlugs.includes(slug))
    .sort();

  const skipped: Skipped[] = [];
  const plan: PlanItem[] = [];
  for (const slug of slugs) {
    if (getDeactivatedCapabilities().has(slug)) { skipped.push({ slug, reason: "deactivated" }); continue; }
    const manifestPath = join(manifestsDir, `${slug}.yaml`);
    if (!existsSync(manifestPath)) { skipped.push({ slug, reason: "no manifest" }); continue; }
    const manifest = yaml.load(readFileSync(manifestPath, "utf8")) as Manifest;
    const ka = manifest.test_fixtures?.known_answer;
    const known = Array.isArray(ka) ? ka[0] : ka;
    const input = known?.input ?? manifest.test_fixtures?.health_check_input;
    if (!input) { skipped.push({ slug, reason: "no test input" }); continue; }
    const src = readFileSync(join(capabilitiesDir, `${slug}.ts`), "utf8");
    if (!opts.includePaid && fetchesAPage(input)) { skipped.push({ slug, reason: "input fetches a page (use includePaid)" }); continue; }
    if (!opts.includePaid && PAID_VENDOR.test(stripComments(src))) { skipped.push({ slug, reason: "calls a paid vendor (use includePaid)" }); continue; }
    // `.js` resolves to the .ts file under tsx and to the build output in production.
    const module = (await import(`../capabilities/${slug}.js`)) as Record<string, unknown>;
    if (!getDirectExecutor(slug)) { skipped.push({ slug, reason: "no executor registered under this slug" }); continue; }
    plan.push({ slug, input, known, manifest, module });
  }
  return { plan, skipped };
}

/** One executor run on one model, measured. Writes nothing: only the in-memory call-cost context. */
export async function runOnce(item: PlanItem, model: string): Promise<Run> {
  const { slug, input, known, manifest } = item;
  const executor = getDirectExecutor(slug)!;
  const started = Date.now();
  return withCallCost(async () => {
    const finish = (run: Omit<Run, "ms" | "cost_cents" | "known_cost_cents" | "vendors">): Run => {
      const snapshot = snapshotCallCost();
      const breakdown = snapshot.cost_breakdown as { llm?: Array<{ model: string }>; vendors?: Array<{ provider: string }> };
      const calledModel = (breakdown.llm ?? []).some((entry) => entry.model === model);
      const verdict: Verdict = run.verdict === "api_error" ? "api_error" : calledModel ? run.verdict : "not_exercised";
      return {
        ...run,
        verdict,
        ms: Date.now() - started,
        cost_cents: snapshot.cost_cents === null ? null : Number(snapshot.cost_cents),
        known_cost_cents: Number((snapshot.cost_breakdown as { known_cost_cents?: number | string }).known_cost_cents ?? 0) || 0,
        vendors: (breakdown.vendors ?? []).map((v) => v.provider),
      };
    };
    try {
      const result = await executor(structuredClone(input));
      const output = result.output as Record<string, unknown>;
      const failed: string[] = [];
      const sentinel = checkGuaranteedFieldsPresent(output, manifest.output_field_reliability);
      if (!sentinel.passed) failed.push(sentinel.failureReason ?? "guaranteed_field_missing");
      for (const check of expectedFieldsToChecks(known?.expected_fields ?? [])) {
        if (!isCheckEnforced(check, manifest.output_field_reliability, "known_answer")) continue;
        const r = runKnownAnswerCheck(check, output);
        if (!r.passed) failed.push(r.reason);
      }
      return finish({ model, verdict: failed.length === 0 ? "pass" : "fail", checks_failed: failed, output });
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 300) : String(error);
      return finish({ model, verdict: isTransientApiError(message) ? "api_error" : "fail", error: message, checks_failed: [] });
    }
  }, EUR_USD_RATE);
}

export interface CompareOptions {
  role: ModelRole;
  /** Defaults to MODEL_CANDIDATES[role]. */
  candidate?: ModelCandidate;
  onlySlugs?: string[];
  includePaid?: boolean;
  repeat?: number;
  /** Stop before the next pair of runs once this much has been metered (EUR cents, both sides together). */
  maxCostCents?: number;
  /** Stop before the next pair of runs after this many milliseconds. */
  maxMs?: number;
  /** Keep each run's output in the report. Off for the job: outputs are not published. */
  keepOutput?: boolean;
  /** Called after each pair, for a terminal progress line. */
  onPair?: (slug: string, pair: Pair) => void;
}
export interface CompareDeps {
  plan?: { plan: PlanItem[]; skipped: Skipped[] };
  /** Replaces the real executor run; tests use it. */
  run?: (item: PlanItem, model: string) => Promise<Run>;
}

export interface CompareReport {
  ok: boolean;
  role: ModelRole;
  current_model: string;
  candidate_model: string;
  capabilities: number;
  runs: number;
  exercised_runs: number;
  current_passes: number;
  candidate_passes: number;
  candidate_regressions: number;
  cost_compared_runs: number;
  current_cost_cents: number;
  candidate_cost_cents: number;
  total_cost_cents: number;
  max_cost_cents: number | null;
  stopped_by_cost_cap: boolean;
  stopped_by_deadline: boolean;
  not_run: number;
  current_avg_ms: number | null;
  candidate_avg_ms: number | null;
  failures: string[];
  warnings: string[];
  skipped: Skipped[];
  results: Array<{ slug: string; runs: Pair[] }>;
}

// MODELS and MODEL_PRICES entries are proxies (models.ts), which structuredClone refuses; both are plain JSON.
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

// What counts against the cap: the metered part always, and one cent extra when
// the cost is unknown (failed or timed-out calls), so unknowns cannot run free.
const sumCost = (run: Run) => (run.cost_cents ?? run.known_cost_cents + 1);

/** The comparison itself. Safe to call inside the production process; see the file comment. */
export async function compareRole(opts: CompareOptions, deps: CompareDeps = {}): Promise<CompareReport> {
  const { role } = opts;
  const candidate = opts.candidate ?? MODEL_CANDIDATES[role];
  if (!candidate) throw new Error(`No candidate for role ${role} in MODEL_CANDIDATES (models.ts).`);
  const current: Side = { entry: plain(MODELS[role]) as ModelEntry, price: plain(MODEL_PRICES[role]) };
  const proposed: Side = { entry: candidate.entry, price: candidate.price };
  const { plan, skipped } = deps.plan ?? await buildPlan(role, { onlySlugs: opts.onlySlugs, includePaid: opts.includePaid });
  const execute = deps.run ?? runOnce;
  const repeat = Math.max(1, opts.repeat ?? 1);
  const cap = opts.maxCostCents ?? null;

  const results: Array<{ slug: string; runs: Pair[] }> = [];
  let spent = 0;
  let stopped = false;
  let timedOut = false;
  const startedAt = Date.now();
  let notRun = 0;
  for (const item of plan) {
    const runs: Pair[] = [];
    for (let i = 0; i < repeat; i++) {
      if (cap !== null && spent >= cap) { stopped = true; notRun++; continue; }
      if (opts.maxMs !== undefined && Date.now() - startedAt >= opts.maxMs) { timedOut = true; notRun++; continue; }
      clearCaches(item.module);
      const a = await execute(item, current.entry.id);
      clearCaches(item.module);
      const b = await withModelOverride(role, candidate, () => execute(item, proposed.entry.id));
      spent += sumCost(a) + sumCost(b);
      if (!opts.keepOutput) { delete a.output; delete b.output; }
      const pair = { current: a, candidate: b };
      runs.push(pair);
      opts.onPair?.(item.slug, pair);
    }
    if (runs.length) results.push({ slug: item.slug, runs });
  }

  const all = results.flatMap((r) => r.runs.map((run) => ({ slug: r.slug, ...run })));
  const exercised = all.filter((r) => r.current.verdict !== "not_exercised" && r.candidate.verdict !== "not_exercised");
  const failures = exercised
    .filter((r) => r.current.verdict === "pass" && r.candidate.verdict === "fail")
    .map((r) => `${r.slug}: candidate fails where current passes (${r.candidate.error ? errorClass(r.candidate.error) : `${r.candidate.checks_failed.length} check(s) failed`})`);
  const warnings = [
    ...exercised.filter((r) => r.current.verdict === "fail" && r.candidate.verdict === "fail")
      .map((r) => `${r.slug}: both models fail`),
    ...all.filter((r) => r.current.verdict === "api_error" || r.candidate.verdict === "api_error")
      .map((r) => `${r.slug}: transient API error, inconclusive (${errorClass(r.candidate.error ?? r.current.error)})`),
    ...all.filter((r) => r.current.verdict === "not_exercised" || r.candidate.verdict === "not_exercised")
      .map((r) => `${r.slug}: the model under test was not called on ${r.current.verdict === "not_exercised" ? "current" : "candidate"}; not counted`),
    ...all.filter((r) => r.current.vendors.length || r.candidate.vendors.length)
      .map((r) => `${r.slug}: also paid ${[...new Set([...r.current.vendors, ...r.candidate.vendors])].join(", ")}`),
  ];
  const passes = (side: "current" | "candidate") => exercised.filter((r) => r[side].verdict === "pass").length;
  // Only runs whose cost is known on both sides, so a failing side cannot look cheaper.
  const costed = all.filter((r) => r.current.cost_cents !== null && r.candidate.cost_cents !== null);
  const cost = (side: "current" | "candidate") => Number(costed.reduce((sum, r) => sum + (r[side].cost_cents as number), 0).toFixed(4));
  const avgMs = (side: "current" | "candidate") => (exercised.length ? Math.round(exercised.reduce((s, r) => s + r[side].ms, 0) / exercised.length) : null);
  return {
    // A run cut short by the cost cap proves nothing about the rest, so ok needs the full plan.
    ok: exercised.length > 0 && failures.length === 0 && passes("candidate") >= passes("current") && !stopped && !timedOut,
    role,
    current_model: current.entry.id,
    candidate_model: proposed.entry.id,
    capabilities: results.length,
    runs: all.length,
    exercised_runs: exercised.length,
    current_passes: passes("current"),
    candidate_passes: passes("candidate"),
    candidate_regressions: failures.length,
    cost_compared_runs: costed.length,
    current_cost_cents: cost("current"),
    candidate_cost_cents: cost("candidate"),
    total_cost_cents: Number(spent.toFixed(4)),
    max_cost_cents: cap,
    stopped_by_cost_cap: stopped,
    stopped_by_deadline: timedOut,
    not_run: notRun,
    current_avg_ms: avgMs("current"),
    candidate_avg_ms: avgMs("candidate"),
    failures,
    warnings,
    skipped,
    results,
  };
}

/** One line on what the comparison says. */
export function verdictLine(report: CompareReport): string {
  if (report.exercised_runs === 0) return "Inconclusive: no run exercised both models.";
  if (report.candidate_regressions > 0) {
    return `Do not promote yet: ${report.candidate_regressions} regression${report.candidate_regressions === 1 ? "" : "s"} where the current model passes.`;
  }
  if (report.stopped_by_cost_cap || report.stopped_by_deadline) return `Inconclusive: stopped at the ${report.stopped_by_cost_cap ? "cost cap" : "time limit"} with ${report.not_run} run${report.not_run === 1 ? "" : "s"} left; no regression so far.`;
  if (report.candidate_passes < report.current_passes) return "Do not promote yet: the candidate passes fewer runs than the current model.";
  return "Clean: no regression, the candidate passes at least as often as the current model.";
}

/**
 * The aggregate that goes to the agent bus: counts, per-tool pass/fail on both
 * models, latency, cost, regressions and a verdict. Never an input or an
 * output, and errors only as short class names.
 */
export function summarizeForBus(report: CompareReport): string {
  const lines = [
    `Role ${report.role}: ${report.current_model} (current) vs ${report.candidate_model} (candidate).`,
    verdictLine(report),
    `Tools compared: ${report.capabilities}; runs where both models were called: ${report.exercised_runs} of ${report.runs}; skipped: ${report.skipped.length}.`,
    `Passes: current ${report.current_passes}, candidate ${report.candidate_passes}. Regressions: ${report.candidate_regressions}.`,
    `Average latency: current ${report.current_avg_ms ?? "n/a"} ms, candidate ${report.candidate_avg_ms ?? "n/a"} ms.`,
    `Cost over ${report.cost_compared_runs} runs (EUR cents): current ${report.current_cost_cents}, candidate ${report.candidate_cost_cents}. Spent in total: ${report.total_cost_cents}${report.max_cost_cents === null ? "" : ` of a ${report.max_cost_cents} cap`}.`,
  ];
  if (report.failures.length) lines.push("Regressions:", ...report.failures.map((f) => `- ${f}`));
  lines.push("", "Per tool (current / candidate):");
  for (const r of report.results) {
    lines.push(r.runs.map((p) => `${r.slug}: ${p.current.verdict} ${p.current.ms}ms / ${p.candidate.verdict} ${p.candidate.ms}ms${p.candidate.error ? ` (${errorClass(p.candidate.error)})` : ""}`).join("; "));
  }
  return lines.join("\n");
}
