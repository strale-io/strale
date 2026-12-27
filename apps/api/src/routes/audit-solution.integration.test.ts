/**
 * The audit link of a bundle (solution) run must open.
 *
 * The query that reads the personal-data flags of a bundle's steps filtered on
 * `solution_steps.solution_slug`, a column that does not exist, so every bundle
 * audit link answered 500. Only a real database can catch that.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { capabilities, solutions, solutionSteps, transactions } from "../db/schema.js";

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

  async function openAuditLink(solutionSlug: string) {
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
      })
      .returning({ id: transactions.id });
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;
    const token = generateAuditToken(txn.id, expiresAt);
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
      { ...common, slug: cap.plain, name: cap.plain, processesPersonalData: false, personalDataCategories: [] },
      { ...common, slug: cap.email, name: cap.email, processesPersonalData: true, personalDataCategories: ["email"] },
      { ...common, slug: cap.phone, name: cap.phone, processesPersonalData: true, personalDataCategories: ["phone", "email"] },
    ]);
    await seedSolution(withPersonalData, [cap.plain, cap.email, cap.phone]);
    await seedSolution(withoutPersonalData, [cap.plain]);
  }, 120_000);

  afterAll(async () => {
    const slugs = [withPersonalData, withoutPersonalData];
    await db.delete(transactions).where(inArray(transactions.solutionSlug, slugs));
    await db.delete(solutions).where(inArray(solutions.slug, slugs)); // steps cascade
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
});
