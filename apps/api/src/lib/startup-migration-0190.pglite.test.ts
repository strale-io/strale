/**
 * Block 0190 against the real schema (PGlite): seven free company registers
 * leave `paid_prepaid`, their suites become eligible, the missing known-answer
 * suites are added, and what the block writes is what the manifests declare.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import * as yaml from "js-yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FREE_REGISTRIES,
  REGISTRY_SUITES,
  runMigration0190_freeRegistryScheduledTests,
} from "../startup-migrations/blocks/0190-free-registry-scheduled-tests.js";
import { runMigration0067_costClassTaxonomy } from "../startup-migrations/blocks/0067-cost-class-taxonomy.js";
import { runMigration0069_reconcileEligibilityFromCostClass } from "../startup-migrations/blocks/0069-reconcile-eligibility-from-cost-class.js";
import { realSchemaDb, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { getKnownAnswerFixtures, type Manifest } from "./capability-manifest-types.js";
import { expectedFieldsToChecks } from "./known-answer-checks.js";
import { BLOCKS } from "./startup-migrations.js";

const manifestOf = (slug: string) =>
  yaml.load(readFileSync(resolve(import.meta.dirname, `../../../../manifests/${slug}.yaml`), "utf8")) as Manifest & {
    cost_class: string; quota_window: string; quota_cap?: number;
  };

let db: PGlite;
let rec: ReturnType<typeof recordingExecutor>;
const EDITED = "2026-01-01T00:00:00Z";

async function capability(slug: string, costClass: string, window = "none", cap: number | null = null) {
  await db.query(
    `INSERT INTO capabilities (slug, name, description, category, price_cents, input_schema, output_schema, cost_class, quota_window, quota_cap)
     VALUES ($1, $1, 'd', 'data-extraction', 5, '{}', '{}', $2, $3, $4)`,
    [slug, costClass, window, cap],
  );
}
async function suite(slug: string, name: string, input: object, type = "known_answer") {
  await db.query(
    `INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, '{"checks":[]}', $5)`,
    [slug, name, type, JSON.stringify(input), EDITED],
  );
}
const run = () => runMigration0190_freeRegistryScheduledTests(rec.tx);

describe("block 0190", () => {
  it("is registered", () => {
    expect(BLOCKS).toContain(runMigration0190_freeRegistryScheduledTests);
  });

  it("writes exactly the class, quota and fixtures the manifests declare", () => {
    for (const { slug, quotaCap } of FREE_REGISTRIES) {
      const m = manifestOf(slug);
      expect({ slug, cls: m.cost_class, window: m.quota_window, cap: m.quota_cap ?? null }).toEqual({
        slug,
        cls: quotaCap === null ? "free_unlimited" : "free_quota",
        window: quotaCap === null ? "none" : "daily",
        cap: quotaCap,
      });
      const declared = getKnownAnswerFixtures(m)
        .map((f, i) => ({
          slug,
          testName: `${slug}-known-answer${i === 0 ? "" : `-${i + 1}`}`,
          input: f.input,
          checks: expectedFieldsToChecks(f.expected_fields),
        }))
        // The two name-path fixtures were onboarded long ago; the block adds none.
        .filter((f) => !("company_name" in f.input));
      expect(REGISTRY_SUITES.filter((s) => s.slug === slug)).toEqual(declared);
    }
  });
});

describe("block 0190 against a database", () => {
  beforeEach(async () => {
    db = await realSchemaDb();
    rec = recordingExecutor(db);
    await runMigration0067_costClassTaxonomy(rec.tx);
    for (const { slug } of FREE_REGISTRIES) await capability(slug, "paid_prepaid");
    rec.params.length = 0;
  }, 60_000);
  afterEach(async () => { await db.close(); });

  it("reclassifies, makes the suites eligible without marking them edited, and adds the missing ones", async () => {
    await suite("uk-company-data", "UK Company Data known answer", { company_number: "00445790" });
    await suite("norwegian-company-data", "norwegian-company-data-schema-check", { org_number: "923609016" }, "schema_check");
    await run();

    const caps = (await db.query<{ slug: string; cost_class: string; quota_cap: number | null }>(
      "SELECT slug, cost_class, quota_cap FROM capabilities",
    )).rows;
    expect(caps).toHaveLength(7);
    for (const { slug, quotaCap } of FREE_REGISTRIES) {
      expect(caps).toContainEqual({ slug, cost_class: quotaCap === null ? "free_unlimited" : "free_quota", quota_cap: quotaCap });
    }

    const old = (await db.query<{ scheduled_testing_eligible: boolean; updated_at: Date }>(
      "SELECT scheduled_testing_eligible, updated_at FROM test_suites WHERE updated_at = $1", [EDITED],
    )).rows;
    expect(old.map((s) => s.scheduled_testing_eligible)).toEqual([true, true]);

    // The UK number already had a suite, under another name: no second one.
    const uk = (await db.query("SELECT 1 FROM test_suites WHERE capability_slug = 'uk-company-data'")).rows;
    expect(uk).toHaveLength(1);
    const added = (await db.query<Record<string, unknown>>(
      `SELECT capability_slug AS slug, test_name AS "testName", input, validation_rules AS rules,
              active, test_mode, test_status, scheduled_testing_eligible AS eligible, external_cost_cents AS cost
         FROM test_suites WHERE updated_at <> $1`, [EDITED],
    )).rows;
    expect(added).toHaveLength(REGISTRY_SUITES.length - 1);
    for (const s of REGISTRY_SUITES.filter((x) => x.slug !== "uk-company-data")) {
      expect(added).toContainEqual({
        slug: s.slug, testName: s.testName, input: s.input, rules: { checks: s.checks },
        active: true, test_mode: "live", test_status: "normal", eligible: true, cost: 0,
      });
    }

    // Block 0069 runs on every later boot: it must agree, not fight.
    expect((await runMigration0069_reconcileEligibilityFromCostClass(rec.tx)).rows_affected).toBe(0);
    expect((await run()).rows_affected).toBe(0);
    expect(rec.params.every((p) => typeof p === "string")).toBe(true);
  });

  it("leaves a tool somebody classed otherwise, and every other tool, alone", async () => {
    await db.query("UPDATE capabilities SET cost_class = 'paid_subscription' WHERE slug = 'us-company-data'");
    await capability("invoice-extract", "paid_prepaid");
    await suite("invoice-extract", "invoice-extract-known-answer", { url: "https://example.com" });
    await suite("us-company-data", "us-schema", { company: "320193" }, "schema_check");
    await run();
    const { rows } = await db.query(
      `SELECT c.slug, c.cost_class, ts.scheduled_testing_eligible AS eligible
         FROM capabilities c JOIN test_suites ts ON ts.capability_slug = c.slug
        WHERE c.slug IN ('us-company-data', 'invoice-extract') ORDER BY c.slug`,
    );
    expect(rows).toEqual([
      { slug: "invoice-extract", cost_class: "paid_prepaid", eligible: false },
      { slug: "us-company-data", cost_class: "paid_subscription", eligible: false },
    ]);
  });

  it("does nothing on a database that has none of the tools", async () => {
    await db.query("DELETE FROM capabilities");
    expect((await run()).rows_affected).toBe(0);
  });
});
