/**
 * Block 0196 through the production driver (postgres.js) on a real Postgres.
 * PGlite covers the behaviour; this covers what only the driver can break: how
 * it encodes the JSON binds and hands back the rows. Everything happens in one
 * transaction that is rolled back.
 */
import { afterAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { asc, eq, inArray } from "drizzle-orm";
import postgres from "postgres";
import { useTestDatabase } from "../test-support/integration-db.js";
import { capabilities, solutions, solutionSteps } from "../db/schema.js";
import { runMigration0196_repairBundleInputs } from "../startup-migrations/blocks/0196-repair-bundle-inputs.js";
import { BUNDLE_REPAIRS_0196, VAT_INPUT_TEXTS_0196 } from "../startup-migrations/data/bundle-repairs-0196.js";

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("block 0196 through postgres.js", () => {
  const client = postgres(DATABASE_URL_TEST ?? "", { max: 1 });
  const db = drizzle(client);
  afterAll(() => client.end());

  it("repairs the five bundles and the input texts, with objects stored as objects", async () => {
    const rolledBack = new Error("rollback");
    await expect(
      db.transaction(async (tx) => {
        const slugs = [...BUNDLE_REPAIRS_0196, ...VAT_INPUT_TEXTS_0196].map((x) => x.slug);
        await tx.delete(solutions).where(inArray(solutions.slug, slugs));
        const row = (slug: string) => ({
          slug, name: slug, description: "d", category: "security", priceCents: 50, componentSumCents: 10,
          valueTier: "data-lookup", maintenanceLevel: "low", geography: "global", inputSchema: {} as unknown,
        });
        for (const r of BUNDLE_REPAIRS_0196) {
          const from = r.from as Record<string, never>;
          const [{ id }] = await tx
            .insert(solutions)
            .values({
              ...row(r.slug),
              description: from.description ?? "d",
              longDescription: from.long_description,
              agentDescription: from.agent_description,
              inputSchema: from.input_schema ?? {},
              exampleInput: from.example_input,
              exampleOutput: from.example_output,
            })
            .returning({ id: solutions.id });
          await tx
            .insert(capabilities)
            .values(
              r.stepsFrom.map((s) => ({
                slug: s.capability_slug, name: s.capability_slug, description: "d", category: "security",
                inputSchema: {}, outputSchema: {}, priceCents: 5,
              })),
            )
            .onConflictDoNothing();
          await tx.insert(solutionSteps).values(
            r.stepsFrom.map((s) => ({
              solutionId: id, capabilitySlug: s.capability_slug, stepOrder: s.step_order,
              canParallel: s.can_parallel, parallelGroup: s.parallel_group, inputMap: s.input_map,
            })),
          );
        }
        for (const t of VAT_INPUT_TEXTS_0196) {
          await tx.insert(solutions).values({
            ...row(t.slug),
            inputSchema: { type: "object", properties: { vat_number: { type: "string", description: t.from } } },
          });
        }

        const result = await runMigration0196_repairBundleInputs(tx);
        expect(result.outcome).toContain(`${BUNDLE_REPAIRS_0196.length} bundle(s) repaired`);
        expect(result.outcome).not.toContain("left alone");

        for (const r of BUNDLE_REPAIRS_0196) {
          const [s] = await tx.select().from(solutions).where(eq(solutions.slug, r.slug));
          if (r.to.input_schema) expect(s.inputSchema, r.slug).toEqual(r.to.input_schema);
          if (r.to.example_output) expect(s.exampleOutput, r.slug).toEqual(r.to.example_output);
          const steps = await tx.select().from(solutionSteps).where(eq(solutionSteps.solutionId, s.id)).orderBy(asc(solutionSteps.stepOrder));
          expect(steps.map((x) => x.inputMap), r.slug).toEqual(r.stepsTo.map((x) => x.input_map));
        }
        for (const t of VAT_INPUT_TEXTS_0196) {
          const [s] = await tx.select().from(solutions).where(eq(solutions.slug, t.slug));
          expect(s.inputSchema, t.slug).toEqual({ type: "object", properties: { vat_number: { type: "string", description: t.to } } });
        }
        expect((await runMigration0196_repairBundleInputs(tx)).rows_affected).toBe(0);
        throw rolledBack;
      }),
    ).rejects.toBe(rolledBack);
  });
});
