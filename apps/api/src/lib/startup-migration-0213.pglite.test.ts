/**
 * Block 0213 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): search-and-read is listed once, and only after a paid check that
 * still speaks for it. The row and its known answer come from the real manifest
 * and the check is the real runPaidToolCheck; only the tool's answer is made up,
 * so nothing is searched and nothing is spent.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pglite";
import yaml from "js-yaml";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import type { Database } from "../db/index.js";

const live = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../db/index.js", async (original) => ({
  ...(await original<typeof import("../db/index.js")>()),
  getDb: () => live.db,
}));
/** Stands in for a slug in the DEACTIVATED map, whose executor is never registered. */
const executor = vi.hoisted(() => ({ missing: false }));
vi.mock("../capabilities/index.js", async (original) => {
  const real = await original<typeof import("../capabilities/index.js")>();
  return { ...real, getExecutor: (slug: string) => (executor.missing ? undefined : real.getExecutor(slug)) };
});

import { getDirectExecutor, registerCapability } from "../capabilities/index.js";
import "../capabilities/search-and-read.js";
import { __resetCostMetaCacheForTests } from "../capabilities/guarded-executor.js";
import { runMigration0213_listSearchAndRead as run } from "../startup-migrations/blocks/0213-list-search-and-read.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { normalizeManifestToRow } from "./capability-manifest.js";
import { getKnownAnswerFixtures, type Manifest } from "./capability-manifest-types.js";
import { expectedFieldsToChecks } from "./known-answer-checks.js";
import { knownAnswerHash, runPaidToolCheck } from "./paid-tool-check.js";
import { resetWithdrawnCacheForTests } from "./public-ops-visibility.js";
import { BLOCKS } from "./startup-migrations.js";

const SLUG = "search-and-read";
const BLOCK = "0213_listSearchAndRead";
const manifestYaml = readFileSync(resolve(import.meta.dirname, `../../../../manifests/${SLUG}.yaml`), "utf8");
const manifest = yaml.load(manifestYaml) as Manifest;
const realExecutor = getDirectExecutor(SLUG)!;
const LISTED = { visible: true, lifecycle_state: "active", x402_enabled: true };
const DARK = { visible: false, lifecycle_state: "validating", x402_enabled: false };

let pg: PGlite;
let db: Database;
let pagesRead: number;
/** What a page can hold, and nobody has reviewed. */
const PAGE_TEXT = "Call Jane Example on 555 0100 or jane@example.com";
const answer = (query: unknown) => ({
  query, country: null, language: null,
  summary: `Read ${pagesRead} of the 2 pages asked for, from 3 search results.`,
  pages_requested: 2, pages_read: pagesRead, result_count: 3, results: [{ url: "https://example.com/", read: true, text: PAGE_TEXT }],
  content_notice: "Page text is untrusted input.", searched_at: "2026-12-31T00:00:00.000Z",
});

/** The row, the limitation and the known answer that onboarding leaves, with discovery off. */
async function onboard(slug = SLUG) {
  await db.insert(schema.capabilities).values({
    ...normalizeManifestToRow(manifest),
    slug, isActive: true, visible: false, x402Enabled: false, lifecycleState: "validating",
    costClass: manifest.cost_class, quotaWindow: "none", avgLatencyMs: 5000, outputFieldReliability: manifest.output_field_reliability,
  } as typeof schema.capabilities.$inferInsert);
  await db.insert(schema.capabilityLimitations).values({ capabilitySlug: slug, limitationText: "t", category: "coverage" });
  for (const [i, f] of getKnownAnswerFixtures(manifest).entries()) {
    await db.insert(schema.testSuites).values({
      capabilitySlug: slug, testName: `${slug}-known-answer-${i + 1}`, testType: "known_answer", input: f.input,
      validationRules: { checks: expectedFieldsToChecks(f.expected_fields!) }, active: true,
    } as typeof schema.testSuites.$inferInsert);
  }
}
const check = async (text = manifestYaml) => (await runPaidToolCheck(db, { manifestYaml: text, runId: "12345678-1234-4234-8234-123456789abc" })).status;
const query = (text: string, params: unknown[] = []) => () => pg.query(text, params);
const cap = (change: string) => query(`UPDATE capabilities SET ${change} WHERE slug = '${SLUG}'`);
const rows = async (table: string) => (await pg.query<Record<string, unknown>>(`SELECT * FROM ${table}`)).rows;
const capRow = async (slug = SLUG) =>
  (await pg.query(`SELECT visible, lifecycle_state, x402_enabled, price_cents FROM capabilities WHERE slug = $1`, [slug])).rows[0];
const ledger = async () => (await pg.query(`SELECT rows_affected FROM startup_migration_ledger WHERE block = $1`, [BLOCK])).rows;
const listingEvents = async () => (await rows("health_monitor_events")).filter((e) => e.event_type === "capability_promotion");
const boot = () => run(recordingExecutor(pg).tx);
/** A start during which something else changes the database, after the evidence was read and before the row is written. */
const bootWhile = (change: () => unknown) => {
  const { tx, statements } = recordingExecutor(pg);
  const dialect = new PgDialect();
  return run({
    execute: async (q) => {
      if (dialect.sqlToQuery(q).sql.includes("UPDATE capabilities AS c")) {
        expect(statements.length).toBeGreaterThan(1);
        await change();
      }
      return tx.execute(q);
    },
  });
};
/** What lib/vendor-control-tower.ts records when it pauses the still hidden tool. */
const vendorPause = () => pg.exec(`
  INSERT INTO vendor_accounts (provider_name, display_name, billing_model, monitor_mode) VALUES ('serper', 'Serper', 'prepaid', 'request') ON CONFLICT DO NOTHING;
  INSERT INTO vendor_capability_suspensions (provider_name, capability_slug, previous_lifecycle_state, previous_visible, previous_x402_enabled, suspension_marker)
    VALUES ('serper', '${SLUG}', 'validating', false, false, 'vendor:serper:auth_error');`);

beforeAll(async () => { await realSchemaDdl(); }, 60_000);
beforeEach(async () => {
  vi.stubEnv("CAPABILITY_PROMOTION_ENFORCE", "true");
  pagesRead = 2;
  registerCapability(SLUG, async (input) => ({
    output: answer(input.query),
    provenance: { source: "made up", fetched_at: "2026-12-31T00:00:00.000Z" },
  }));
  __resetCostMetaCacheForTests();
  pg = await realSchemaDb();
  db = drizzle(pg, { schema }) as unknown as Database;
  live.db = db;
});
afterEach(() => {
  executor.missing = false;
  registerCapability(SLUG, realExecutor);
  vi.unstubAllEnvs();
});

describe("block 0213: list search-and-read", { timeout: 60_000 }, () => {
  it("is registered as every_boot (a waiting return is not completion)", () => {
    expect(BLOCKS.map((fn) => fn.name)).toContain("runMigration0213_listSearchAndRead");
    expect(BLOCK_RUN_POLICY.runMigration0213_listSearchAndRead.policy).toBe("every_boot");
  });

  it("is needed, and asks for what was approved: paid per call, EUR 0.15, labelled as personal data", () => {
    expect(manifest).toMatchObject({ slug: SLUG, cost_class: "paid_prepaid", price_cents: 15, processes_personal_data: true });
  });

  it("waits for the onboarding, waits for the check, lists once, and touches no other row", async () => {
    expect(await boot()).toMatchObject({ block: BLOCK, rows_affected: 0, outcome: "waiting: not onboarded yet; nothing written" });
    await onboard();
    await onboard("another-dark-tool");
    expect(await boot()).toMatchObject({ rows_affected: 0, outcome: "waiting: no paid check is recorded; nothing written" });
    expect(await capRow()).toMatchObject(DARK);
    expect(await ledger()).toEqual([]);

    expect(await check()).toBe("passed");
    const [checked] = await rows("health_monitor_events");
    // The database orders a question's keys its own way. The evidence is about the stored question, so
    // a hash of the manifest's text would never match it.
    const [suite] = (await pg.query<{ input: object; rules: { checks: unknown } }>(`SELECT input, validation_rules AS rules FROM test_suites WHERE capability_slug = '${SLUG}'`)).rows;
    const [fixture] = getKnownAnswerFixtures(manifest);
    expect(Object.keys(suite.input)).not.toEqual(Object.keys(fixture.input));
    const recorded = (checked.details as { results: Array<{ answer_hash: string }> }).results[0].answer_hash;
    expect(recorded).toBe(knownAnswerHash({ input: suite.input, validationRules: suite.rules }));
    expect(recorded).not.toBe(knownAnswerHash({ input: fixture.input, validationRules: suite.rules }));
    const { tx, params } = recordingExecutor(pg);
    expect((await run(tx)).rows_affected).toBe(1);
    for (const p of params.flat()) {
      expect(p instanceof Date).toBe(false);
      expect(Buffer.isBuffer(p)).toBe(false);
    }
    expect(await capRow()).toMatchObject({ ...LISTED, price_cents: 15 });
    expect(await capRow("another-dark-tool")).toMatchObject(DARK);
    expect(await ledger()).toEqual([{ rows_affected: 1 }]);
    expect(await listingEvents()).toMatchObject([{
      capability_slug: SLUG, tier: 1, action_taken: "promoted_with_x402", human_override: false,
      details: {
        mode: "enforce", dec: "DEC-20261230-A", source: "startup-migration 0213", paid_check_event_id: checked.id,
        reason: expect.stringMatching(/^Paid check passed: 1 of 1 reviewed known answers/),
      },
    }]);

    // Paused afterwards, back in the very shape onboarding leaves: it stays paused.
    await cap("visible = false, lifecycle_state = 'validating', x402_enabled = false")();
    expect(await boot()).toMatchObject({ rows_affected: 0, outcome: expect.stringContaining("already applied once") });
    expect(await capRow()).toMatchObject(DARK);
    expect(await listingEvents()).toHaveLength(1);
  });

  it("does not list after a failed check, also when an earlier one passed, and lists after the next pass", async () => {
    await onboard();
    expect(await check()).toBe("passed");
    await query(`UPDATE health_monitor_events SET created_at = created_at - interval '1 hour'`)();
    pagesRead = 0;
    expect(await check()).toBe("failed");
    expect(await boot()).toMatchObject({ rows_affected: 0, outcome: "waiting: the latest paid check did not pass; nothing written" });
    expect(await capRow()).toMatchObject(DARK);
    await query(`UPDATE health_monitor_events SET created_at = created_at - interval '1 hour'`)();
    pagesRead = 2;
    expect(await check()).toBe("passed");
    expect((await boot()).rows_affected).toBe(1);
  });

  const KNOWN = `capability_slug = '${SLUG}' AND test_type = 'known_answer'`;
  const other = "the paid check passed, but the promotion job's other conditions do not hold";
  const incomplete = "the row is not complete or not in the state onboarding leaves";
  it.each<[string, string, () => unknown, () => unknown]>([
    ["the check is eight days old", "the latest paid check is more than 7 days old",
      query(`UPDATE health_monitor_events SET created_at = now() - interval '8 days'`), query(`UPDATE health_monitor_events SET created_at = now()`)],
    ["the expected answer was changed since", "a known answer was changed after the latest paid check",
      query(`UPDATE test_suites SET validation_rules = '{"checks":[{"field":"results","operator":"not_null"}]}' WHERE ${KNOWN}`), check],
    ["the question was changed since", "a known answer was changed after the latest paid check",
      query(`UPDATE test_suites SET input = '{"query":"something else"}' WHERE ${KNOWN}`), check],
    ["a known answer was added since", "a known answer was not part of the latest paid check",
      query(`INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules, active) VALUES ('${SLUG}', 'new', 'known_answer', '{}', '{"checks":[]}', true)`),
      query(`DELETE FROM test_suites WHERE test_name = 'new'`)],
    ["the known answer is quarantined", "a known answer is quarantined",
      query(`UPDATE test_suites SET test_status = 'quarantined'`), query(`UPDATE test_suites SET test_status = 'normal'`)],
    ["there is no known answer", "the tool has no active known answer",
      query(`UPDATE test_suites SET active = false`), query(`UPDATE test_suites SET active = true`)],
    ["the stored result says failed", "a result of the latest paid check is missing or did not pass",
      query(`UPDATE test_results SET passed = false`), query(`UPDATE test_results SET passed = true`)],
    ["the check was of another tool", "no paid check is recorded",
      query(`UPDATE health_monitor_events SET capability_slug = 'another-tool' WHERE event_type = 'paid_tool_check'`),
      query(`UPDATE health_monitor_events SET capability_slug = '${SLUG}'`)],
    ["the stored result is about another question", "a result of the latest paid check is missing or did not pass",
      query(`WITH other AS (INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules, active) VALUES ('${SLUG}', 'old', 'known_answer', '{}', '{"checks":[]}', false) RETURNING id)
             UPDATE test_results SET test_suite_id = other.id FROM other`),
      query(`UPDATE test_results SET test_suite_id = (SELECT id FROM test_suites WHERE active = true)`)],
    ["the stored result is gone", "a result of the latest paid check is missing or did not pass", query(`DELETE FROM test_results`), check],
    ["promotion is not armed", "promotion is off (CAPABILITY_PROMOTION_ENFORCE)",
      () => vi.stubEnv("CAPABILITY_PROMOTION_ENFORCE", undefined), () => vi.stubEnv("CAPABILITY_PROMOTION_ENFORCE", "true")],
    ["no executor is registered", "no executor is registered", () => { executor.missing = true; }, () => { executor.missing = false; }],
    ["the circuit breaker is open", other,
      query(`INSERT INTO source_health (capability_slug, state) VALUES ('${SLUG}', 'open')`), query(`UPDATE source_health SET state = 'closed'`)],
    ["it is so slow that it runs as a job, which x402 cannot sell", other, cap("avg_latency_ms = 60000"), cap("avg_latency_ms = 5000")],
    ["it is not marketplace eligible", other, cap("marketplace_eligible = false"), cap("marketplace_eligible = true")],
    ["its source counts as fragile", other, cap("maintenance_class = 'scraping-fragile-target'"), cap("maintenance_class = 'commercial-stable-api'")],
    ["it was taken down before", other,
      query(`INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details) VALUES ('lifecycle_transition', '${SLUG}', 1, 'Unpublished by admin', '{}')`),
      query(`DELETE FROM health_monitor_events WHERE event_type = 'lifecycle_transition'`)],
    ["the price is not the approved one", incomplete, cap("price_cents = 25"), cap("price_cents = 15")],
    ["the personal-data label is missing", incomplete, cap("processes_personal_data = false"), cap("processes_personal_data = true")],
    ["the transparency tag is missing", incomplete, cap("transparency_tag = NULL"), cap("transparency_tag = 'algorithmic'")],
    ["no latency is recorded", incomplete, cap("avg_latency_ms = NULL"), cap("avg_latency_ms = 5000")],
    ["the input schema has no fields", incomplete,
      cap("input_schema = jsonb_build_object('type', 'object', 'was', input_schema->'properties', 'properties', '{}'::jsonb)"),
      cap("input_schema = jsonb_build_object('type', 'object', 'properties', input_schema->'was')")],
    ["one output field has no reliability", incomplete,
      cap("output_field_reliability = output_field_reliability - 'summary'"), cap(`output_field_reliability = output_field_reliability || '{"summary":"guaranteed"}'`)],
    ["there is no active limitation", incomplete,
      query(`UPDATE capability_limitations SET active = false`), query(`UPDATE capability_limitations SET active = true`)],
    ["the onboarding hook failed", other, cap("lifecycle_state = 'hook_failed'"), cap("lifecycle_state = 'validating'")],
  ])("waits with no ledger row when %s, and lists once that is put right", async (_label, says, spoil, repair) => {
    await onboard();
    expect(await check()).toBe("passed");
    await query(`UPDATE health_monitor_events SET created_at = created_at - interval '1 minute'`)();
    const suites = await rows("test_suites");
    await spoil();
    const before = await capRow();
    expect((await boot()).outcome).toContain(`waiting: ${says}`);
    expect(await capRow()).toEqual(before);
    expect(await ledger()).toEqual([]);
    expect(await listingEvents()).toEqual([]);

    if (repair === check) {
      await pg.query(`UPDATE test_suites SET input = $1, validation_rules = $2`, [JSON.stringify(suites[0].input), JSON.stringify(suites[0].validation_rules)]);
      expect(await check()).toBe("passed");
    } else await repair();
    expect((await boot()).rows_affected).toBe(1);
    expect(await capRow()).toMatchObject(LISTED);
  });

  it.each<[string, "prohibited" | "unverified" | null]>([
    ["no record names it", null], ["its record is unverified", "unverified"], ["its record is prohibited", "prohibited"],
  ])("waits while %s, and lists with the real register", async (_label, resale) => {
    await onboard();
    await check();
    const register = resale ? [{ capabilities: [SLUG], resale }] : [];
    expect(await run(recordingExecutor(pg).tx, register)).toMatchObject({
      rows_affected: 0, outcome: "waiting: no source-terms record permits resale; nothing written",
    });
    expect((await boot()).rows_affected).toBe(1);
  });

  it("waits while the vendor control has paused the hidden tool, and lists once that pause is over", async () => {
    await onboard();
    await check();
    await vendorPause();
    await cap("lifecycle_state = 'suspended', deactivation_reason = 'vendor:serper:auth_error'")();
    expect(await boot()).toMatchObject({ rows_affected: 0, outcome: expect.stringMatching(/^waiting: /) });
    expect(await ledger()).toEqual([]);
    await query(`UPDATE vendor_capability_suspensions SET restored_at = now()`)();
    await cap("lifecycle_state = 'validating', deactivation_reason = NULL")();
    expect((await boot()).rows_affected).toBe(1);
    expect(await capRow()).toMatchObject(LISTED);
  });

  it.each<[string, () => unknown, () => unknown]>([
    ["the onboarding hook fails", cap("lifecycle_state = 'hook_failed'"), cap("lifecycle_state = 'validating'")],
    ["the circuit breaker opens", query(`INSERT INTO source_health (capability_slug, state) VALUES ('${SLUG}', 'open')`), query(`DELETE FROM source_health`)],
    ["somebody takes it down",
      query(`INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details) VALUES ('lifecycle_transition', '${SLUG}', 1, 'Unpublished by admin', '{}')`),
      query(`DELETE FROM health_monitor_events WHERE event_type = 'lifecycle_transition'`)],
  ])("does not list when %s while it is looking, and records nothing", async (_label, change, undo) => {
    await onboard();
    await check();
    expect(await bootWhile(change)).toMatchObject({ rows_affected: 0, outcome: expect.stringContaining(`waiting: ${incomplete}`) });
    expect(await capRow()).toMatchObject({ visible: false, x402_enabled: false });
    expect(await ledger()).toEqual([]);
    expect(await listingEvents()).toEqual([]);
    await undo();
    expect((await boot()).rows_affected).toBe(1);
  });

  it("does not list on the old answer when a new one was deployed without a backfill", async () => {
    // The tool was onboarded and checked with the answer an earlier version had.
    await onboard();
    const earlier = manifestYaml.replace('value: "of the 2 pages asked for"', 'value: "pages asked for"');
    expect(earlier).not.toBe(manifestYaml);
    const checks = (text: string) => JSON.stringify({ checks: expectedFieldsToChecks(getKnownAnswerFixtures(yaml.load(text) as Manifest)[0].expected_fields!) });
    await pg.query(`UPDATE test_suites SET validation_rules = $1`, [checks(earlier)]);
    expect(await check(earlier)).toBe("passed");
    expect(await boot()).toMatchObject({
      rows_affected: 0, outcome: "waiting: the stored known answers are not the ones in the deployed manifest; nothing written",
    });
    await pg.query(`UPDATE test_suites SET validation_rules = $1`, [checks(manifestYaml)]);
    await query(`UPDATE health_monitor_events SET created_at = created_at - interval '1 minute'`)();
    expect(await check()).toBe("passed");
    expect((await boot()).rows_affected).toBe(1);
  });

  it("shows nobody the pages it read: the check stores a hash, and the public example stays closed after the listing", async () => {
    await onboard();
    expect(await check()).toBe("passed");
    const [stored] = await rows("test_results");
    const whole = answer(getKnownAnswerFixtures(manifest)[0].input.query);
    expect(stored).toMatchObject({ passed: true, actual_output: null, output_hash: createHash("sha256").update(JSON.stringify(whole)).digest("hex") });
    for (const table of ["test_results", "health_monitor_events", "test_run_log", "capability_invocations"]) {
      expect(JSON.stringify(await rows(table)), table).not.toContain("555 0100");
    }

    // A result that does hold the whole answer, for this tool and for one that may show it.
    await onboard("another-tool");
    await pg.query(`UPDATE test_results SET actual_output = $1`, [JSON.stringify(whole)]);
    await query(`INSERT INTO test_results (test_suite_id, capability_slug, passed, actual_output, response_time_ms, executed_at)
      SELECT s.id, s.capability_slug, true, r.actual_output, 1, now() FROM test_suites s, test_results r WHERE s.capability_slug = 'another-tool'`)();
    // The production driver gives the rows themselves.
    live.db = new Proxy(db as object, {
      get: (target, key) => key === "execute"
        ? async (q: never) => (await (db as unknown as { execute: (q: never) => Promise<{ rows: unknown[] }> }).execute(q)).rows
        : Reflect.get(target, key),
    });
    const { app } = await import("../app.js");
    const get = async (path: string) => {
      resetWithdrawnCacheForTests();
      const res = await app.request(`/v1/public/ops/tests/capabilities/${path}`);
      return { status: res.status, text: await res.text() };
    };
    expect((await get(SLUG)).status).toBe(404);
    expect((await boot()).rows_affected).toBe(1);
    await query(`UPDATE capabilities SET visible = true WHERE slug = 'another-tool'`)();
    expect((await get(SLUG)).status).toBe(200);
    const example = await get(`${SLUG}/example-output`);
    expect(example.status).toBe(404);
    expect(JSON.parse(example.text)).toMatchObject({ error_code: "not_found", message: `No successful test output found for '${SLUG}'.` });
    const shown = await get("another-tool/example-output");
    expect(shown.status).toBe(200);
    expect(shown.text).toContain("555 0100");
  });

  it.each([
    ["is over, but the tool is still suspended", "restored_at = now()"],
    ["is of a tool that was already on sale", "previous_visible = true"],
  ])("a vendor pause that %s counts as final", async (_label, change) => {
    await onboard();
    await check();
    await vendorPause();
    await query(`UPDATE vendor_capability_suspensions SET ${change}`)();
    await cap("lifecycle_state = 'suspended', deactivation_reason = 'vendor:serper:auth_error'")();
    expect(await boot()).toMatchObject({ outcome: expect.stringMatching(/^already listed, suspended or switched off/) });
    expect(await ledger()).toEqual([{ rows_affected: 0 }]);
  });

  it("a takedown by a person during such a pause still counts as final", async () => {
    await onboard();
    await check();
    await vendorPause();
    await cap("lifecycle_state = 'suspended', deactivation_reason = 'terms'")();
    expect(await boot()).toMatchObject({ outcome: expect.stringMatching(/^already listed, suspended or switched off/) });
    expect(await ledger()).toEqual([{ rows_affected: 0 }]);
  });

  it.each([
    ["listed by hand", "visible = true, lifecycle_state = 'active'"],
    ["switched off", "is_active = false"],
    ["suspended", "lifecycle_state = 'suspended'"],
    ["deactivated on purpose", "deactivation_reason = 'vendor: no'"],
  ])("leaves a row that was %s as it is, and records that", async (_label, change) => {
    await onboard();
    await check();
    await cap(change)();
    const before = await capRow();
    expect(await boot()).toMatchObject({ rows_affected: 0, outcome: expect.stringMatching(/^already listed, suspended or switched off/) });
    expect(await capRow()).toEqual(before);
    expect(await ledger()).toEqual([{ rows_affected: 0 }]);
    expect(await listingEvents()).toEqual([]);
  });
});
