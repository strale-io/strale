/**
 * Is a hidden tool tested with what was reviewed? With a real tool, its own
 * manifest and its registered executor, against the real schema in PGlite.
 */
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import "../capabilities/us-drug-label-lookup.js";
import type { Database } from "../db/index.js";
import * as schema from "../db/schema.js";
import { realSchemaDb, realSchemaDdl } from "../test-helpers/real-schema-pglite.js";
import { normalizeManifestToRow } from "./capability-manifest.js";
import { getKnownAnswerFixtures } from "./capability-manifest-types.js";
import { expectedFieldsToChecks } from "./known-answer-checks.js";
import { reviewForLaunch } from "./launch-review.js";
import { deployedManifest } from "./paid-check-evidence.js";

const SLUG = "us-drug-label-lookup";
const manifest = deployedManifest(SLUG)!;
const reviewed = getKnownAnswerFixtures(manifest).map((f) => ({ input: f.input, rules: { checks: expectedFieldsToChecks(f.expected_fields!) } }));
let pg: PGlite;
let db: Database;
const review = () => reviewForLaunch(db, SLUG);

beforeAll(async () => { await realSchemaDdl(); }, 60_000);
/** What onboarding leaves for this manifest. */
beforeEach(async () => {
  pg = await realSchemaDb();
  db = drizzle(pg, { schema }) as unknown as Database;
  await db.insert(schema.capabilities).values({
    ...normalizeManifestToRow(manifest),
    isActive: true, visible: false, lifecycleState: "validating", costClass: manifest.cost_class, avgLatencyMs: 1500,
    outputFieldReliability: manifest.output_field_reliability,
    processesPersonalData: manifest.processes_personal_data, personalDataCategories: manifest.personal_data_categories,
  } as typeof schema.capabilities.$inferInsert);
  await db.insert(schema.capabilityLimitations).values({ capabilitySlug: SLUG, limitationText: "t", category: "coverage" });
  for (const [i, { input, rules }] of reviewed.entries()) {
    await db.insert(schema.testSuites).values({
      capabilitySlug: SLUG, testName: `known-answer-${i + 1}`, testType: "known_answer", input, validationRules: rules, active: true,
    } as typeof schema.testSuites.$inferInsert);
  }
}, 30_000);

describe("the review before a launch", () => {
  it("accepts a tool tested with the manifest's known answers", async () => {
    expect((await review()).problem).toBeNull();
  });

  it("holds a tool whose known answer only asks whether fields are there, and counts again after the repair", async () => {
    const before = await review();
    await pg.query(`UPDATE test_suites SET validation_rules = '{"checks":[{"field":"query","operator":"not_null"}]}'`);
    const presence = await review();
    expect(presence.problem).toContain("not the reviewed ones");
    expect(presence.tests).not.toBe(before.tests);
  });

  it("holds a tool that asks an old question", async () => {
    await pg.query(`UPDATE test_suites SET input = '{"query":"an old question"}'`);
    expect((await review()).problem).toContain("not the reviewed ones");
  });

  it("holds a tool with an extra known answer, and one without any", async () => {
    await pg.query(`INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules, active)
                    VALUES ('${SLUG}', 'extra', 'known_answer', '{"query":"x"}', '{"checks":[]}', true)`);
    expect((await review()).problem).toContain("not the reviewed ones");
    await pg.query(`UPDATE test_suites SET active = false`);
    expect((await review()).problem).toContain("not the reviewed ones");
  });

  it.each([
    ["the label is missing", "processes_personal_data = false"],
    ["the categories differ", "personal_data_categories = '{}'"],
  ])("holds a tool when %s", async (_why, change) => {
    await pg.query(`UPDATE capabilities SET ${change}`);
    expect((await review()).problem).toContain("personal-data label");
  });

  it("holds a tool without a limitation", async () => {
    await pg.query(`UPDATE capability_limitations SET active = false`);
    expect((await review()).problem).toContain("not ready");
  });

  it("holds a tool without a manifest", async () => {
    expect((await reviewForLaunch(db, "no-such-tool")).problem).toBe("its manifest cannot be read");
  });
});
