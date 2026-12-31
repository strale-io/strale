/**
 * The one-off check of a hidden paid tool, against the real schema (PGlite) and
 * with a real paid tool, google-news-search: its own manifest, its registered
 * executor and the paid-call guard are the production ones. Only the search
 * service's answer is made up. "@hono/node-server" is imported because the
 * server replaces the global Response class, and the check runs in the server.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import "@hono/node-server";
import yaml from "js-yaml";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import type { Database } from "../db/index.js";
import { realSchemaDb, realSchemaDdl } from "../test-helpers/real-schema-pglite.js";

const live = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../db/index.js", async (original) => ({
  ...(await original<typeof import("../db/index.js")>()),
  getDb: () => live.db,
}));

import { guardedExecute, __resetCostMetaCacheForTests } from "../capabilities/guarded-executor.js";
import { registerCapability, getDirectExecutor } from "../capabilities/index.js";
import "../capabilities/google-news-search.js";
import { normalizeManifestToRow } from "./capability-manifest.js";
import { getKnownAnswerFixtures, type Manifest } from "./capability-manifest-types.js";
import { expectedFieldsToChecks } from "./known-answer-checks.js";
import { knownAnswerHash, reasonWithoutAnswer, runPaidToolCheck } from "./paid-tool-check.js";
import { runOnboarding } from "./onboarding-pipeline.js";
import { createOnboardingRunRoute } from "../routes/internal-onboarding.js";
// @ts-expect-error plain Node workflow script
import { runWorkflow } from "../../../../.github/scripts/onboard-capability.mjs";

const SLUG = "google-news-search";
const manifestYaml = readFileSync(resolve(import.meta.dirname, `../../../../manifests/${SLUG}.yaml`), "utf8");
const manifest = () => yaml.load(manifestYaml) as Manifest;
const realExecutor = getDirectExecutor(SLUG)!;
const RUN = "12345678-1234-4234-8234-123456789abc";

const article = { title: "A headline", link: "https://news.example.org/a", source: "Example", date: "1 hour ago", snippet: "Text" };
let fetched: ReturnType<typeof vi.fn>;
let pg: PGlite;
let db: Database;

/** The row, the limitation and the suites that onboarding leaves for this manifest. */
async function onboard(m: Manifest = manifest()) {
  await db.insert(schema.capabilities).values({
    ...normalizeManifestToRow(m),
    isActive: true, visible: false, x402Enabled: false, lifecycleState: "validating",
    costClass: m.cost_class, quotaWindow: "none", avgLatencyMs: 1500, outputFieldReliability: m.output_field_reliability,
  } as typeof schema.capabilities.$inferInsert);
  await db.insert(schema.capabilityLimitations).values({ capabilitySlug: SLUG, limitationText: "t", category: "coverage" });
  for (const [i, f] of getKnownAnswerFixtures(m).entries()) {
    await db.insert(schema.testSuites).values({
      capabilitySlug: SLUG, testName: `${SLUG}-known-answer-${i + 1}`, testType: "known_answer", input: f.input,
      validationRules: { checks: expectedFieldsToChecks(f.expected_fields!) }, active: true,
    } as typeof schema.testSuites.$inferInsert);
  }
}
const check = (m: Manifest = manifest(), signal?: AbortSignal) =>
  runPaidToolCheck(db, { manifestYaml: yaml.dump(m), runId: RUN, signal });
const rows = async (table: string) => (await pg.query<Record<string, unknown>>(`SELECT * FROM ${table}`)).rows;
const update = (statement: string) => pg.query(statement);
const withAnswers = (n: number): Manifest => {
  const m = manifest();
  const [first] = getKnownAnswerFixtures(m);
  m.test_fixtures!.known_answer = Array.from({ length: n }, (_, i) => {
    const query = `question ${i + 1}`;
    return {
      ...first, input: { ...first.input, query },
      expected_fields: first.expected_fields!.map((f) => (f.field === "query" ? { ...f, value: query } : f)),
    };
  });
  return m;
};

beforeAll(async () => { await realSchemaDdl(); }, 60_000);
beforeEach(async () => {
  vi.stubEnv("SERPER_API_KEY", "not-a-real-key");
  fetched = vi.fn(async () => new Response(JSON.stringify({ news: [article] }), { headers: { "Content-Type": "application/json" } }));
  vi.stubGlobal("fetch", fetched);
  __resetCostMetaCacheForTests();
  pg = await realSchemaDb();
  db = drizzle(pg, { schema }) as unknown as Database;
  live.db = db;
});
afterEach(() => {
  registerCapability(SLUG, realExecutor);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("one-off check of a hidden paid tool", { timeout: 60_000 }, () => {
  it("runs the reviewed answer for real, marks the result, counts it and charges nobody", async () => {
    await onboard();
    const suitesBefore = await rows("test_suites");
    const capBefore = await rows("capabilities");

    const result = await check();
    expect(result).toMatchObject({ slug: SLUG, status: "passed", errors: [], recorded_cost_cents_per_call: 1 });
    expect(result.answers).toMatchObject([{ passed: true, reason: null }]);
    expect(fetched).toHaveBeenCalledTimes(1);

    const [stored] = await rows("test_results");
    expect(stored).toMatchObject({ capability_slug: SLUG, passed: true, test_suite_id: suitesBefore[0].id });
    const [event] = await rows("health_monitor_events");
    expect(event).toMatchObject({
      event_type: "paid_tool_check", capability_slug: SLUG, action_taken: "passed",
      details: { run_id: RUN, errors: [], results: [{ test_suite_id: suitesBefore[0].id, test_result_id: stored.id, passed: true, answer_hash: expect.stringMatching(/^[0-9a-f]{64}$/) }] },
    });
    expect(await rows("test_run_log")).toMatchObject([{ tier: "paid_check", total_tests: 1, passed: 1, failed: 0, actual_cost_cents: 1 }]);
    expect(await rows("capability_budget_counters")).toMatchObject([{ capability_slug: SLUG, window_kind: "daily", test_count: 1, budget_cap: 5 }]);
    // An invocation fact that the quality floor does not read (it reads customer_paid), on no account.
    expect(await rows("capability_invocations")).toMatchObject([{ context_kind: "paid_check", user_id: null, transaction_id: null }]);
    expect(await rows("transactions")).toEqual([]);
    expect(await rows("wallet_transactions")).toEqual([]);
    // Neither the question, the expected answer, the baseline nor the listing moved.
    expect(await rows("test_suites")).toEqual(suitesBefore);
    expect(await rows("capabilities")).toEqual(capBefore);
  });

  it("goes from the workflow's own script through the route to the check, and back into the summary", async () => {
    await onboard();
    const secret = "s".repeat(40);
    const route = createOnboardingRunRoute({ secret: () => secret, database: () => db });
    const request = async (method: string, path: string, body?: unknown) => {
      const response = await route.request(path.replace("/v1/internal/onboarding", ""), {
        method,
        headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { http: response.status, body: await response.json() };
    };
    const cwd = process.cwd();
    const directory = mkdtempSync(resolve(tmpdir(), "paid-check-"));
    const start = async (name: string) => {
      const GITHUB_STEP_SUMMARY = resolve(directory, name);
      const exitCode = await runWorkflow(
        { INPUT_SLUGS: SLUG, INPUT_MODE: "check", INPUT_DISCOVER: "true", INPUT_FIX: "true", ONBOARDING_RUN_SECRET: secret, GITHUB_STEP_SUMMARY },
        request,
        () => new Promise((done) => setTimeout(done, 50)),
      );
      return { exitCode, summary: readFileSync(GITHUB_STEP_SUMMARY, "utf8") };
    };
    process.chdir(directory);
    try {
      const good = await start("good.md");
      expect(good.summary).toContain("Known answers run for real: 1.");
      expect(good.summary).toContain(": passed");
      expect(good.summary).toContain(`${SLUG}: Completed`);
      expect(good.exitCode).toBe(0);

      await update("UPDATE capabilities SET visible = true");
      const onSale = await start("on-sale.md");
      expect(onSale.summary).toContain("Nothing was run.");
      expect(onSale.summary).toContain("The tool is on sale already.");
      expect(onSale.exitCode).toBe(1);
    } finally {
      process.chdir(cwd);
      rmSync(directory, { recursive: true, force: true });
    }
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(await rows("test_results")).toHaveLength(1);
  });

  it("refuses the checks that discovery leaves, until backfill has put the reviewed answer back", async () => {
    await onboard();
    const present = JSON.stringify({ checks: [{ field: "results", operator: "not_null" }] });
    await update(`UPDATE test_suites SET validation_rules = '${present}'`);
    const refused = await check();
    expect(refused).toMatchObject({ status: "refused", errors: [{ code: "answers_differ", message: expect.stringContaining("backfill with discover off and fix on") }] });

    const backfill = await runOnboarding(db, { manifestYaml, mode: "backfill", discover: false, fix: true, force: true });
    expect(backfill).toMatchObject({ status: "success", errors: [] });
    // Backfill itself bought nothing: the paid-call guard refuses its own run of the tool.
    expect(fetched).not.toHaveBeenCalled();
    expect((await check()).status).toBe("passed");
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("reports a wrong answer as failed, with the reason, and keeps the expected answer", async () => {
    await onboard();
    const suitesBefore = await rows("test_suites");
    registerCapability(SLUG, async () => ({
      output: { query: "Jane Example", time_range: null, country: null, result_count: 1, results: [{ position: 1, title: "t" }], unresolved_url_count: 0, link_resolution_attempted: false },
      provenance: { source: "x", fetched_at: "" },
    }));
    const result = await check();
    expect(result.status).toBe("failed");
    expect(result.answers).toMatchObject([{ passed: false, reason: expect.stringContaining("query: expected 'artificial intelligence'") }]);
    // The workflow log is public: what came back is kept in the database only.
    expect(JSON.stringify(result)).not.toContain("Jane Example");
    expect((await rows("test_results"))[0]).toMatchObject({ passed: false, failure_reason: expect.stringContaining("Jane Example") });
    expect((await rows("health_monitor_events"))[0]).toMatchObject({ action_taken: "failed" });
    expect(await rows("test_suites")).toEqual(suitesBefore);
  });

  it("counts an executor error as a failed answer, once, without a retry", async () => {
    await onboard();
    fetched.mockImplementation(async () => new Response("nope", { status: 500 }));
    const result = await check();
    expect(result.status).toBe("failed");
    expect(result.answers).toMatchObject([{ passed: false, reason: expect.stringContaining("Execution error") }]);
    expect((await rows("capability_budget_counters"))[0]).toMatchObject({ test_count: 1 });
  });

  it("runs each of three answers, then stops at the day's five cents", async () => {
    const m = withAnswers(3);
    await onboard(m);
    expect((await check(m)).status).toBe("passed");
    expect(fetched).toHaveBeenCalledTimes(3);
    const second = await check(m);
    expect(second).toMatchObject({ status: "refused", answers: [], errors: [{ code: "over_budget" }] });
    expect(fetched).toHaveBeenCalledTimes(3);
    expect(await rows("test_results")).toHaveLength(3);
    expect((await rows("capability_budget_counters"))[0]).toMatchObject({ test_count: 3 });
  });

  it("the gate itself refuses the sixth call of a day, whoever asks", async () => {
    await onboard();
    const call = () => guardedExecute(SLUG, { query: "a question" }, { kind: "paid_check", runId: RUN, costCents: 1 }, "onboarding");
    for (let i = 0; i < 5; i++) await call();
    await expect(call()).rejects.toThrow("may cost 5 cents a day");
    expect(fetched).toHaveBeenCalledTimes(5);
    expect((await rows("capability_budget_counters"))[0]).toMatchObject({ test_count: 5 });
  });

  it("stops when a call cost more than the manifest records", async () => {
    const m = withAnswers(2);
    await onboard(m);
    const { recordVendorCost } = await import("./call-cost.js");
    registerCapability(SLUG, async (input) => {
      recordVendorCost("serper", 50, "success");
      return { output: { query: input.query, time_range: null, country: null, result_count: 1, results: [{ position: 1, title: "t" }], unresolved_url_count: 0, link_resolution_attempted: false }, provenance: { source: "x", fetched_at: "" } };
    });
    const result = await check(m);
    expect(result.status).toBe("failed");
    expect(result.answers).toHaveLength(1);
    expect(result.errors.map((e) => e.code)).toEqual(["cost_above_record", "not_all_run"]);
  });

  const refusals: Array<[string, string, (() => Promise<unknown>) | null, Manifest | null]> = [
    ["a tool on sale", "not_hidden", () => update("UPDATE capabilities SET visible = true"), null],
    ["a tool sold over x402", "not_hidden", () => update("UPDATE capabilities SET x402_enabled = true"), null],
    ["a tool switched off", "not_waiting", () => update("UPDATE capabilities SET is_active = false"), null],
    ["a tool taken down", "not_waiting", () => update("UPDATE capabilities SET deactivation_reason = 'terms'"), null],
    ["a suspended tool", "not_waiting", () => update("UPDATE capabilities SET lifecycle_state = 'suspended'"), null],
    ["a tool with a free source", "not_paid_per_call", () => update("UPDATE capabilities SET cost_class = 'free_quota'"), null],
    ["an incomplete tool", "not_ready", () => update("DELETE FROM capability_limitations"), null],
    ["a changed expected answer", "answers_differ", () => update(`UPDATE test_suites SET validation_rules = '{"checks":[]}'`), null],
    ["a changed question", "answers_differ", () => update(`UPDATE test_suites SET input = '{"query":"other"}'`), null],
    ["an answer that is not in the manifest", "answers_differ", () => update(`INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules) SELECT capability_slug, 'extra', test_type, '{"query":"extra"}', validation_rules FROM test_suites`), null],
    ["a quarantined answer", "answer_quarantined", () => update("UPDATE test_suites SET test_status = 'quarantined'"), null],
    ["no recorded cost", "over_budget", null, { ...manifest(), external_cost_cents: undefined }],
    ["a recorded cost of zero", "over_budget", null, { ...manifest(), external_cost_cents: 0 }],
    ["one call above the day's cap", "over_run_cap", null, { ...manifest(), external_cost_cents: 6 }],
    ["more than three answers", "over_run_cap", null, withAnswers(4)],
  ];
  it.each(refusals)("refuses %s (%s) before anything runs", async (_name, code, change, m) => {
    await onboard(m ?? undefined);
    await change?.();
    const result = await check(m ?? undefined);
    expect(result).toMatchObject({ status: "refused", answers: [], errors: [{ code }] });
    expect(fetched).not.toHaveBeenCalled();
    for (const table of ["test_results", "health_monitor_events", "test_run_log", "capability_budget_counters", "capability_invocations"])
      expect(await rows(table), table).toEqual([]);
  });

  it("refuses a tool with no row", async () => {
    expect(await check()).toMatchObject({ status: "refused", errors: [{ code: "not_onboarded" }] });
    expect(fetched).not.toHaveBeenCalled();
  });

  it("writes no result once the run's time is up", async () => {
    await onboard();
    const stop = new AbortController();
    fetched.mockImplementation(async () => { stop.abort(); return new Response("{}"); });
    await expect(check(manifest(), stop.signal)).rejects.toThrow();
    expect(await rows("test_results")).toEqual([]);
    expect((await rows("capability_budget_counters"))[0]).toMatchObject({ test_count: 1 }); // The call is still counted.
  });
});

describe("knownAnswerHash", () => {
  const suite = { input: { query: "a" }, validationRules: { checks: [{ field: "query", operator: "equals", value: "a" }] } };
  it("changes with the question and with the expected answer, and with nothing else", () => {
    const hash = knownAnswerHash(suite);
    expect(knownAnswerHash({ ...suite, input: { query: "b" } })).not.toBe(hash);
    expect(knownAnswerHash({ ...suite, validationRules: { checks: [{ field: "query", operator: "not_null" }] } })).not.toBe(hash);
    expect(knownAnswerHash({ ...suite, testName: "renamed", updatedAt: new Date() } as typeof suite)).toBe(hash);
  });
});

describe("reasonWithoutAnswer", () => {
  it.each([
    [null, null],
    ["n: expected > 0, got 0", "n: expected > 0, got 0"],
    ["f: expected true, got undefined", "f: expected true, got undefined"],
    ["name: expected 'A', got 'Jane Example'", "name: expected 'A', got something else (see the stored test result)"],
    ["Execution error: The source did not answer", "Execution error: The source did not answer"],
  ])("%s", (reason, kept) => expect(reasonWithoutAnswer(reason)).toBe(kept));
});
