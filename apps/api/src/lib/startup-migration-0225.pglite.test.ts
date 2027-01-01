/** Block 0225 against the real schema (PGlite): posts leave the test records of one tool, and nothing else changes. */
import { beforeAll, expect, it } from "vitest";
import { runMigration0225_clearNotKeptAnswers as run } from "../startup-migrations/blocks/0225-clear-not-kept-answers.js";
import { realSchemaDb, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

// The first database of the process is the slow one (see startup-migration-0217.pglite.test.ts).
beforeAll(async () => { await (await realSchemaDb()).close(); }, 60_000);

it("clears stored answers of hacker-news-search, keeps records in the new form, other tools and customers' calls, and is done after one run", async () => {
  const db = await realSchemaDb();
  const answer = JSON.stringify({ results: [{ text: "words", author: "writer" }] });
  const record = JSON.stringify({ answer_not_kept: true, items_returned: 1 });
  for (const slug of ["hacker-news-search", "another-tool"]) {
    const { rows: [cap] } = await db.query<{ id: string }>(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents) VALUES ($1, $1, 'd', 'web', '{}', '{}', 2) RETURNING id`, [slug]);
    const { rows: [suite] } = await db.query<{ id: string }>(
      `INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules, baseline_output, baseline_captured_at) VALUES ($1, 't', 'known_answer', '{}', '{}', $2, now()) RETURNING id`, [slug, answer]);
    for (const output of [answer, record, null]) {
      await db.query(`INSERT INTO test_results (test_suite_id, capability_slug, passed, actual_output, response_time_ms) VALUES ($1, $2, true, $3, 1)`, [suite.id, slug, output]);
    }
    await db.query(`INSERT INTO transactions (capability_id, status, input, output, price_cents) VALUES ($1, 'completed', '{}', $2, 2)`, [cap.id, answer]);
  }
  const all = async () => ({
    suites: (await db.query(`SELECT * FROM test_suites ORDER BY capability_slug`)).rows as Array<Record<string, unknown>>,
    results: (await db.query(`SELECT * FROM test_results ORDER BY capability_slug, actual_output::text`)).rows as Array<Record<string, unknown>>,
    transactions: (await db.query(`SELECT * FROM transactions ORDER BY id`)).rows,
  });
  const before = await all();
  const { tx, params } = recordingExecutor(db);
  expect((await run(tx)).rows_affected).toBe(2);
  const hn = (r: Record<string, unknown>) => r.capability_slug === "hacker-news-search";
  const after = await all();
  expect(after.suites).toEqual(before.suites.map((r) => hn(r) ? { ...r, baseline_output: null, baseline_captured_at: null } : r));
  const byId = (rows: Array<Record<string, unknown>>) => Object.fromEntries(rows.map((r) => [r.id, r]));
  expect(byId(after.results)).toEqual(byId(before.results.map((r) => hn(r) && JSON.stringify(r.actual_output)?.includes("writer") ? { ...r, actual_output: null } : r)));
  expect(after.transactions).toEqual(before.transactions);
  expect((await run(tx)).rows_affected).toBe(0);
  // DEC-20260504-A: a Date or Buffer bound to a sql template fails on postgres-js.
  expect(params.every((p) => typeof p === "string")).toBe(true);
}, 60_000);
