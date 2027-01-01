/**
 * The audit link of a bundle (solution) run must open.
 *
 * The query that reads the personal-data flags of a bundle's steps filtered on
 * `solution_steps.solution_slug`, a column that does not exist, so every bundle
 * audit link answered 500. Only a real database can catch that.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { capabilities, solutions, solutionSteps, testResults, testSuites, transactions } from "../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "audit-solution-secret-at-least-32-chars-00";
  process.env.ADMIN_SECRET ??= "audit-solution-admin-secret-at-least-32-ch";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_audit_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_audit_placeholder";
}

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("GET /v1/audit/:id for a bundle run", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let generateAuditToken: typeof import("../lib/audit-token.js")["generateAuditToken"];

  const tag = randomUUID().slice(0, 8);
  const cap = {
    plain: `audit-sol-plain-${tag}`,
    email: `audit-sol-email-${tag}`,
    phone: `audit-sol-phone-${tag}`,
  };
  const withPersonalData = `audit-sol-pii-${tag}`;
  const withoutPersonalData = `audit-sol-clean-${tag}`;

  async function seedSolution(slug: string, steps: string[]) {
    const [solution] = await db
      .insert(solutions)
      .values({
        slug,
        name: slug,
        description: "Seeded by the bundle audit link test.",
        category: "compliance-verification",
        priceCents: 50,
        componentSumCents: 40,
        valueTier: "verification",
        maintenanceLevel: "low",
        geography: "global",
        inputSchema: { type: "object", properties: {} },
      })
      .returning({ id: solutions.id });
    await db.insert(solutionSteps).values(
      steps.map((capabilitySlug, i) => ({
        solutionId: solution.id,
        capabilitySlug,
        stepOrder: i + 1,
        inputMap: {},
      })),
    );
  }

  async function openAuditLink(solutionSlug: string, stepStatuses?: Record<string, string>) {
    const [txn] = await db
      .insert(transactions)
      .values({
        solutionSlug,
        status: "completed",
        input: {},
        priceCents: 50,
        latencyMs: 12,
        completedAt: new Date(),
        transparencyMarker: "algorithmic",
        complianceHashState: "complete",
        dataJurisdiction: "EU",
        // The shape solution-execute.ts stores.
        auditTrail: stepStatuses && {
          steps: Object.entries(stepStatuses).map(([capabilitySlug, status], index) => ({
            index, capabilitySlug, status, error: null,
            latencyMs: status === "completed" || status === "failed" ? 10 + index : 0,
          })),
        },
      })
      .returning({ id: transactions.id });
    const { token, expiresAt } = generateAuditToken(txn.id);
    const res = await app.request(`/v1/audit/${txn.id}?token=${token}&expires_at=${expiresAt}`);
    return { status: res.status, body: await res.json() };
  }

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    ({ app } = await import("../app.js"));
    ({ generateAuditToken } = await import("../lib/audit-token.js"));

    const common = {
      description: "Seeded by the bundle audit link test.",
      category: "validation",
      inputSchema: { type: "object", properties: {} },
      outputSchema: { type: "object", properties: {} },
      priceCents: 10,
      transparencyTag: "algorithmic",
    };
    await db.insert(capabilities).values([
      { ...common, slug: cap.plain, name: cap.plain, dataSource: "Plain source", processesPersonalData: false, personalDataCategories: [] },
      { ...common, slug: cap.email, name: cap.email, processesPersonalData: true, personalDataCategories: ["email"] },
      { ...common, slug: cap.phone, name: cap.phone, processesPersonalData: true, personalDataCategories: ["phone", "email"] },
    ]);
    // A passing latest test result per tool, which is what schema_valid reads.
    const suites = await db
      .insert(testSuites)
      .values(Object.values(cap).map((slug) => ({
        capabilitySlug: slug, testName: slug, testType: "schema_check", input: {}, validationRules: {}, active: false,
      })))
      .returning({ id: testSuites.id, slug: testSuites.capabilitySlug });
    await db.insert(testResults).values(suites.map((suite) => ({
      testSuiteId: suite.id, capabilitySlug: suite.slug, passed: true, responseTimeMs: 1,
    })));
    await seedSolution(withPersonalData, [cap.plain, cap.email, cap.phone]);
    await seedSolution(withoutPersonalData, [cap.plain]);
  }, 120_000);

  afterAll(async () => {
    const slugs = [withPersonalData, withoutPersonalData];
    await db.delete(transactions).where(inArray(transactions.solutionSlug, slugs));
    await db.delete(solutions).where(inArray(solutions.slug, slugs)); // steps cascade
    await db.delete(testResults).where(inArray(testResults.capabilitySlug, Object.values(cap)));
    await db.delete(testSuites).where(inArray(testSuites.capabilitySlug, Object.values(cap)));
    await db.delete(capabilities).where(inArray(capabilities.slug, Object.values(cap)));
    await client.end();
  });

  it("opens, and reports the personal data its steps process", async () => {
    const { status, body } = await openAuditLink(withPersonalData);
    expect(status).toBe(200);
    expect(body.audit.personal_data_processed).toBe(true);
    expect([...body.audit.personal_data_categories].sort()).toEqual(["email", "phone"]);
  });

  it("does not borrow personal data from another bundle's steps", async () => {
    const { status, body } = await openAuditLink(withoutPersonalData);
    expect(status).toBe(200);
    expect(body.audit.personal_data_processed).toBe(false);
    expect(body.audit.personal_data_categories).toEqual([]);
  });

  it("says which steps completed when only part of the run did", async () => {
    const { body } = await openAuditLink(withPersonalData, {
      [cap.plain]: "completed",
      [cap.email]: "failed",
      [cap.phone]: "skipped",
    });
    // The row itself says completed: one step worked.
    expect(body.transaction_status).toBe("completed");
    expect(body.audit).toMatchObject({ steps_recorded: 3, steps_completed: 1, sources_checked: 1, schema_validated: false, source: "stored" });
    expect(body.audit.steps.map((s: { status?: string }) => s.status)).toEqual(["completed", "failed", "skipped"]);
    expect(body.audit.steps.map((s: { latency_ms?: number }) => s.latency_ms)).toEqual([10, 11, undefined]);
    // Every tool's own schema check is green, so only the step's result can hold these back.
    expect(body.audit.steps.map((s: { schema_valid: boolean }) => s.schema_valid)).toEqual([true, false, false]);
    expect(body.audit.schema_steps_passed).toBe(1);
  });

  it("counts a failed step that has since left the bundle, and shows no time for one that never ran", async () => {
    const left = await openAuditLink(withoutPersonalData, { [cap.plain]: "completed", "left-the-bundle": "failed" });
    expect(left.body.audit).toMatchObject({ steps_recorded: 2, steps_completed: 1, schema_steps_passed: 1, schema_validated: false });
    const whole = await openAuditLink(withoutPersonalData, { [cap.plain]: "completed" });
    expect(whole.body.audit).toMatchObject({ steps_recorded: 1, steps_completed: 1, schema_validated: true });
    const { body } = await openAuditLink(withoutPersonalData, { [cap.plain]: "unavailable" });
    expect(body.audit.steps[0]).toMatchObject({ status: "unavailable", schema_valid: false });
    expect(body.audit.steps[0]).not.toHaveProperty("latency_ms");
  });

  it("claims nothing about steps when their results are not stored", async () => {
    const { body } = await openAuditLink(withPersonalData);
    expect(body.audit).toMatchObject({ steps_recorded: null, steps_completed: null, sources_checked: null, schema_steps_passed: 0, schema_validated: false, source: "hybrid" });
    expect(body.audit.steps.every((s: { status?: string }) => s.status === undefined)).toBe(true);
  });

  it("keeps the personal-data label a tool call stored, and reads the tool's label when none is stored", async () => {
    // The tool is labelled today; the call ran before it was.
    const open = async (auditTrail: unknown) => {
      const [{ id: capabilityId }] = await db.select({ id: capabilities.id }).from(capabilities).where(eq(capabilities.slug, cap.email));
      const [txn] = await db.insert(transactions).values({
        capabilityId, status: "completed", input: {}, priceCents: 10, latencyMs: 12, completedAt: new Date(),
        transparencyMarker: "algorithmic", complianceHashState: "complete", dataJurisdiction: "EU", auditTrail,
      }).returning({ id: transactions.id });
      try {
        const { token, expiresAt } = generateAuditToken(txn.id);
        const res = await app.request(`/v1/audit/${txn.id}?token=${token}&expires_at=${expiresAt}`);
        expect(res.status).toBe(200);
        return (await res.json()).audit;
      } finally {
        await db.delete(transactions).where(eq(transactions.id, txn.id));
      }
    };
    expect(await open({ latency_ms: 12, compliance: { personal_data_processed: false, personal_data_categories: [] } }))
      .toMatchObject({ personal_data_processed: false, personal_data_categories: [] });
    expect(await open({ latency_ms: 12, compliance: { personal_data_processed: true, personal_data_categories: ["name"] } }))
      .toMatchObject({ personal_data_processed: true, personal_data_categories: ["name"] });
    expect(await open(null)).toMatchObject({ personal_data_processed: true, personal_data_categories: ["email"] });
  });
});
