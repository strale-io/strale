/**
 * A bundle whose receipt is written by the retry gets the same steps as one
 * written on the first try. The retry passes only the transaction id, so the
 * steps have to be read back from the stored answer.
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { realSchemaDb, recordingExecutor } from "../../test-helpers/real-schema-pglite.js";
import { stepsThatRan } from "../solution-executor.js";
import { readManifestSnapshot } from "./manifest-snapshot.js";
import { settleExecutionReceipt, type SettleParams } from "./settle.js";
import { sweepPendingReceipts } from "./sweeper.js";

const SLUG = "company-check";
const STEPS = ["company-data", "sanctions-check", "vat-validate", "pep-check"];
// Every shape a stored answer holds: a result, a failed step (it ran), a step
// skipped for missing inputs and a step whose tool was not available.
const ANSWER = {
  "company-data": { name: "Example AB" },
  "sanctions-check": { error: "vendor refused" },
  "vat-validate": { skipped: true, reason: "All required inputs were not provided" },
  "pep-check": { unavailable: true, reason: "capability unavailable" },
};
const RAN_RAN_SKIPPED_SKIPPED = ["ran", "ran", "skipped", "skipped"];

let pg: PGlite;
let db: Parameters<typeof sweepPendingReceipts>[0];
let params: unknown[];

beforeEach(async () => {
  pg = await realSchemaDb();
  const recorder = recordingExecutor(pg);
  db = recorder.tx as unknown as typeof db;
  params = recorder.params;

  const { rows } = await pg.query<{ id: string }>(
    `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents,
                            value_tier, maintenance_level, geography, input_schema)
     VALUES ($1, 'Company Check', 'd', 'compliance-verification', 100, 80,
             'compliance', 'low', 'eu', '{}') RETURNING id`,
    [SLUG],
  );
  for (const [i, slug] of STEPS.entries()) {
    await pg.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema,
                                 price_cents, dataset_last_updated)
       VALUES ($1, $1, 'd', 'compliance', '{}', '{}', 5, '2026-01-01T00:00:00Z')`,
      [slug],
    );
    await pg.query(
      `INSERT INTO solution_steps (solution_id, capability_slug, step_order, input_map)
       VALUES ($1, $2, $3, '{}')`,
      [rows[0].id, slug, i + 1],
    );
  }
}, 60_000);

/** A settled bundle row, old enough for the retry to pick it up. */
async function bundleRow(rail: "v1_do" | "x402", status: "completed" | "failed", output: unknown) {
  const { rows } = await pg.query<{ id: string }>(
    `INSERT INTO transactions (solution_slug, status, input, output, error, price_cents, data_jurisdiction,
                               transparency_marker, receipt_rail, receipt_deploy_commit, created_at)
     VALUES ($1, $2, '{}', $3::jsonb, $4, 100, 'US', 'mixed', $5, $6, now() - interval '2 minutes')
     RETURNING id`,
    [
      SLUG,
      status,
      output === null ? null : JSON.stringify(output),
      status === "failed" ? "Execution did not complete" : null,
      rail,
      "c".repeat(40),
    ],
  );
  return rows[0].id;
}

/** What the receipt of this row says about the bundle. */
async function receiptOf(id: string) {
  const { rows } = await pg.query<{ receipt_status: string; receipt_manifest_digest: string }>(
    `SELECT receipt_status, receipt_manifest_digest FROM transactions WHERE id = $1`,
    [id],
  );
  const snapshot = (await readManifestSnapshot(db, rows[0].receipt_manifest_digest)) as {
    steps: Array<{ slug: string; disposition: string }>;
  };
  const bySlug = new Map(snapshot.steps.map((s) => [s.slug, s.disposition]));
  return {
    status: rows[0].receipt_status,
    manifest: rows[0].receipt_manifest_digest,
    dispositions: STEPS.map((slug) => bySlug.get(slug)),
  };
}

/** Settle one row the way the request path does and its twin through the retry. */
async function bothTries(
  rail: "v1_do" | "x402",
  status: "completed" | "failed",
  output: unknown,
  firstTry: Pick<SettleParams, "ranStepSlugs" | "stepsUnknown">,
) {
  const first = await bundleRow(rail, status, output);
  await settleExecutionReceipt(db, { transactionId: first, rail, solutionSlug: SLUG, ...firstTry });
  const late = await bundleRow(rail, status, output);
  await sweepPendingReceipts(db);
  return { first: await receiptOf(first), retried: await receiptOf(late) };
}

describe("the receipt retry records the steps that ran", { timeout: 60_000 }, () => {
  it.each([
    ["a wallet bundle", "v1_do", "completed", ANSWER],
    ["an x402 bundle", "x402", "completed", { steps: ANSWER, errors: ["sanctions-check: vendor refused"] }],
    ["a failed wallet bundle with an answer", "v1_do", "failed", ANSWER],
  ] as const)("%s, as the first try does", async (_label, rail, status, output) => {
    const { first, retried } = await bothTries(rail, status, output, { ranStepSlugs: stepsThatRan(ANSWER) });
    expect(retried.status).toBe("complete");
    expect(retried.dispositions).toEqual(RAN_RAN_SKIPPED_SKIPPED);
    expect(retried.manifest).toBe(first.manifest);
    // The retry now stores step declarations too: no value the driver cannot encode.
    expect(params.filter((p) => p instanceof Date || Buffer.isBuffer(p))).toEqual([]);
  });

  it.each(["v1_do", "x402"] as const)(
    "a %s bundle with no stored answer is unresolved, not skipped",
    async (rail) => {
      const { first, retried } = await bothTries(rail, "failed", null, { stepsUnknown: true });
      expect(retried.status).toBe("complete");
      expect(retried.dispositions).toEqual(["unresolved", "unresolved", "unresolved", "unresolved"]);
      expect(retried.manifest).toBe(first.manifest);
    },
  );
});
