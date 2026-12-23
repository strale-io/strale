/**
 * Three wrong known answers in a row raise one finding and change no listing.
 * Runs the real query against PGlite with the production schema.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import { realSchemaDb } from "../test-helpers/real-schema-pglite.js";

let pg: Awaited<ReturnType<typeof realSchemaDb>>;
vi.mock("../db/index.js", () => ({ getDb: () => drizzle(pg) }));

import { countWrongAnswers, MAX_FINDINGS_PER_RUN, raiseKnownAnswerStreaks } from "./known-answer-streak.js";

const WRONG = "status: expected 'active', got 'normal'";
const OUTAGE = "Execution error: registry returned HTTP 503";

beforeEach(async () => {
  pg = await realSchemaDb();
}, 30_000);
afterEach(async () => {
  await pg.close();
});

async function tool(slug: string, runs: Array<string | null>, opts: { active?: boolean; soldTo?: string } = {}) {
  const cap = await pg.query<{ id: string }>(
    `INSERT INTO capabilities (slug, name, description, category, price_cents, input_schema, output_schema, is_active, visible, x402_enabled)
     VALUES ($1, $1, 'd', 'data-extraction', 5, '{}', '{}', true, true, true) RETURNING id`, [slug]);
  const suite = await pg.query<{ id: string }>(
    `INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules, active)
     VALUES ($1, 'known answer', 'known_answer', '{}', '{"checks":[]}', $2) RETURNING id`, [slug, opts.active ?? true]);
  // runs[0] is the newest.
  for (const [i, reason] of runs.entries()) {
    await pg.query(
      `INSERT INTO test_results (test_suite_id, capability_slug, passed, failure_reason, response_time_ms, executed_at)
       VALUES ($1, $2, $3, $4, 1, NOW() - $5 * INTERVAL '1 hour')`, [suite.rows[0].id, slug, reason === null, reason, i + 1]);
  }
  if (opts.soldTo) {
    const user = await pg.query<{ id: string }>(
      `INSERT INTO users (email, api_key_hash, key_prefix) VALUES ($1, $1, 'sk_x') RETURNING id`, [opts.soldTo]);
    await pg.query(
      `INSERT INTO transactions (user_id, capability_id, status, input, price_cents) VALUES ($1, $2, 'completed', '{}', 5)`,
      [user.rows[0].id, cap.rows[0].id]);
  }
}
const findings = async () =>
  (await pg.query<{ capability_slug: string; tier: number; details: Record<string, unknown> }>(
    `SELECT capability_slug, tier, details FROM health_monitor_events WHERE event_type = 'known_answer_streak' ORDER BY capability_slug`)).rows;

describe("raiseKnownAnswerStreaks", () => {
  it("raises a finding for three wrong answers in a row, and for nothing less", async () => {
    await tool("wrong", [WRONG, WRONG, WRONG]);
    await tool("twice", [WRONG, WRONG, null, WRONG]);
    await tool("recovered", [null, WRONG, WRONG, WRONG]);
    await tool("retired-suite", [WRONG, WRONG, WRONG], { active: false });
    await tool("register-down", [OUTAGE, OUTAGE, OUTAGE]);

    expect(await raiseKnownAnswerStreaks()).toEqual(["wrong"]);
    expect(await findings()).toEqual([
      { capability_slug: "wrong", tier: 2, details: expect.objectContaining({ wrong_answers_in_a_row: 3, latest_reason: WRONG, earns_revenue: false }) },
    ]);
  });

  it("does not delist a tool, whether or not it earns, and marks the one that does", async () => {
    await tool("earning", [WRONG, WRONG, WRONG], { soldTo: "buyer@customer.test" });
    await tool("own-traffic", [WRONG, WRONG, WRONG], { soldTo: "someone@strale.internal" });
    expect(await raiseKnownAnswerStreaks()).toEqual(["earning", "own-traffic"]);
    expect((await findings()).map((f) => f.details.earns_revenue)).toEqual([true, false]);
    const listed = await pg.query(`SELECT 1 FROM capabilities WHERE is_active AND visible AND x402_enabled`);
    expect(listed.rows).toHaveLength(2);
  });

  it("repeats a lasting streak weekly, not daily", async () => {
    await tool("wrong", [WRONG, WRONG, WRONG]);
    await raiseKnownAnswerStreaks();
    expect(await raiseKnownAnswerStreaks()).toEqual([]);
    await pg.query(`UPDATE health_monitor_events SET created_at = NOW() - INTERVAL '8 days'`);
    expect(await raiseKnownAnswerStreaks()).toEqual(["wrong"]);
  });

  it("caps new findings per run and leaves the rest for the next one", async () => {
    for (let i = 0; i < MAX_FINDINGS_PER_RUN + 2; i++) await tool(`wrong-${i}`, [WRONG, WRONG, WRONG]);
    expect(await raiseKnownAnswerStreaks()).toHaveLength(MAX_FINDINGS_PER_RUN);
    expect(await raiseKnownAnswerStreaks()).toHaveLength(2);
  });
});

it("an outage in the middle neither extends nor ends a streak", () => {
  const run = (reason: string | null) => ({ passed: reason === null, failure_reason: reason });
  expect(countWrongAnswers([WRONG, OUTAGE, WRONG].map(run)).count).toBe(2);
  expect(countWrongAnswers([WRONG, OUTAGE, WRONG, WRONG, null].map(run)).count).toBe(3);
});
