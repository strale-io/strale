/**
 * The limitation batch reads against a real database: each answers what the
 * one-slug route answers, and the public mount drops withdrawn tools from both.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { useTestDatabase } from "../test-support/integration-db.js";
import { capabilities, capabilityLimitations, solutions, solutionSteps } from "../db/schema.js";

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("limitation batch reads", () => {
  const run = randomUUID().slice(0, 8);
  const [shown, bare, withdrawn] = ["shown", "bare", "withdrawn"].map((n) => `lim-${n}-${run}`);
  const [bundle, stepless] = ["bundle", "stepless"].map((n) => `lim-${n}-${run}`);
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: typeof import("../app.js").app;

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 2 });
    db = drizzle(client);
    await db.insert(capabilities).values(
      [shown, bare, withdrawn].map((slug) => ({
        slug, name: slug, description: slug, category: "validation",
        inputSchema: {}, outputSchema: {}, priceCents: 5,
        visible: slug !== withdrawn, x402Enabled: false,
      })),
    );
    const limitation = (capabilitySlug: string, text: string, sortOrder: number, active = true) => ({
      capabilitySlug, title: `Title ${text}`, limitationText: text, category: "coverage",
      affectedPercentage: "12.5", sortOrder, active,
    });
    await db.insert(capabilityLimitations).values([
      limitation(shown, "second", 2),
      limitation(shown, "first", 1),
      limitation(shown, "retired", 0, false),
      limitation(withdrawn, "hidden", 1),
    ]);
    const rows = await db.insert(solutions).values(
      [bundle, stepless].map((slug) => ({
        slug, name: slug, description: slug, category: "compliance-verification",
        priceCents: 10, componentSumCents: 10, valueTier: "verification",
        maintenanceLevel: "low", geography: "global", inputSchema: {},
      })),
    ).returning({ id: solutions.id });
    await db.insert(solutionSteps).values(
      [withdrawn, shown, bare].map((capabilitySlug, i) => ({
        solutionId: rows[0]!.id, capabilitySlug, stepOrder: i + 1, inputMap: {},
      })),
    );
    const { resetWithdrawnCacheForTests } = await import("../lib/public-ops-visibility.js");
    resetWithdrawnCacheForTests();
    ({ app } = await import("../app.js")); // slow the first time
  }, 60_000);

  afterAll(async () => {
    await db.delete(solutions).where(inArray(solutions.slug, [bundle, stepless]));
    await db.delete(capabilityLimitations).where(inArray(capabilityLimitations.capabilitySlug, [shown, bare, withdrawn]));
    for (const slug of [shown, bare, withdrawn]) await db.delete(capabilities).where(eq(capabilities.slug, slug));
    await client.end();
  });

  async function get(path: string) {
    const res = await app.request(`/v1/public/ops/limitations${path}`);
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  }

  it("answers each visible tool as the one-slug route does, and leaves the withdrawn one out", async () => {
    const { status, body } = await get(`/batch?slugs=${shown},${withdrawn},${bare}`);
    expect(status).toBe(200);
    expect(body.capabilities.map((c: any) => c.capability_slug)).toEqual([shown, bare]);
    for (const entry of body.capabilities) {
      expect(entry).toEqual((await get(`/capabilities/${entry.capability_slug}`)).body);
    }
    expect(body.capabilities[0].limitations.map((l: any) => l.text)).toEqual(["first", "second"]);
  });

  it("answers each bundle as the one-bundle route does, without its withdrawn step", async () => {
    const { status, body } = await get(`/batch/solutions?slugs=${bundle},${stepless},lim-unknown-${run}`);
    expect(status).toBe(200);
    expect(body.solutions.map((s: any) => s.solution_slug)).toEqual([bundle, stepless]);
    expect(body.solutions[0]).toEqual((await get(`/solutions/${bundle}`)).body);
    expect(body.solutions[0].steps.map((s: any) => s.capability_slug)).toEqual([shown, bare]);
    // The one-bundle route answers 404 here; the batch says "no steps" instead of leaving it out.
    expect(body.solutions[1].steps).toEqual([]);
    expect(JSON.stringify(body)).not.toContain(withdrawn);
  });

  it("refuses a batch it would not answer in full", async () => {
    const many = Array.from({ length: 101 }, (_, i) => `s${i}`).join(",");
    for (const path of ["/batch", "/batch/solutions"]) {
      expect((await get(path)).status).toBe(400);
      expect((await get(`${path}?slugs=${many}`)).status).toBe(400);
    }
  });
});
