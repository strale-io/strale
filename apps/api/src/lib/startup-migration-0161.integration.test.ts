/**
 * Block 0161 on a real Postgres: seeds three of the bundles as production had
 * them on 2026-12-21 (a pep-check step fed the company name, copy naming the
 * PEP check), plus a control bundle whose pep-check screens a person, runs the
 * block and reads the rows back. Audit item 3.
 */

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import { eq, inArray, sql } from "drizzle-orm";
import postgres from "postgres";

import { useTestDatabase } from "../test-support/integration-db.js";
import { capabilities, solutions, solutionSteps } from "../db/schema.js";
import {
  BUNDLE_COPY_UPDATES,
  runMigration0161_dropCompanyNamePepSteps,
} from "../startup-migrations/blocks/0161-drop-company-name-pep-steps.js";

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

const CAPS = ["swedish-company-data", "vat-validate", "sanctions-check", "pep-check", "adverse-media-check", "uk-company-data"];
const SEEDED = ["kyc-sweden", "verify-us-company", "enhanced-due-diligence"] as const;

const copyOf = (slug: string) => BUNDLE_COPY_UPDATES.find((u) => u.slug === slug)!;

describeMaybe("block 0161 removes the company-name PEP step from the older bundles", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  const createdCaps: string[] = [];
  const controlSlug = `pep-control-${randomUUID().slice(0, 8)}`;
  const solutionIds: Record<string, string> = {};

  async function seedSolution(
    slug: string,
    copy: { description: string; longDescription?: string; agentDescription?: string },
    exampleOutput: Record<string, unknown>,
    steps: Array<{ cap: string; order: number; inputMap: Record<string, string> }>,
  ) {
    const id = randomUUID();
    solutionIds[slug] = id;
    await db.insert(solutions).values({
      id, slug, name: slug, ...copy, category: "compliance-verification",
      priceCents: 150, componentSumCents: 145, valueTier: "verification", maintenanceLevel: "very-low",
      geography: "nordic", inputSchema: { type: "object" }, exampleOutput, isActive: true,
    });
    for (const s of steps) {
      await db.insert(solutionSteps).values({
        solutionId: id, capabilitySlug: s.cap, stepOrder: s.order,
        canParallel: s.order > 1, parallelGroup: s.order > 1 ? 1 : null, inputMap: s.inputMap,
      });
    }
  }

  const stepsOf = async (slug: string) =>
    (await db.select({ cap: solutionSteps.capabilitySlug, order: solutionSteps.stepOrder, inputMap: solutionSteps.inputMap })
      .from(solutionSteps).where(eq(solutionSteps.solutionId, solutionIds[slug])).orderBy(solutionSteps.stepOrder));
  const rowOf = async (slug: string) =>
    (await db.select().from(solutions).where(eq(solutions.id, solutionIds[slug])))[0];

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 2 });
    db = drizzle(client);
    // The test database is this lane's own; clear any earlier copy of the real slugs.
    await db.delete(solutions).where(inArray(solutions.slug, [...SEEDED]));
    for (const slug of CAPS) {
      const existing = await db.select({ slug: capabilities.slug }).from(capabilities).where(eq(capabilities.slug, slug));
      if (existing.length) continue;
      await db.insert(capabilities).values({
        slug, name: slug, description: "Seeded by the block 0161 test.", category: "compliance",
        inputSchema: { type: "object" }, outputSchema: { type: "object" }, priceCents: 5,
        isActive: true, transparencyTag: "algorithmic", avgLatencyMs: 50, lifecycleState: "active", visible: true,
      });
      createdCaps.push(slug);
    }

    const company0 = { name: "$steps[0].company_name" };
    await seedSolution("kyc-sweden", { description: copyOf("kyc-sweden").fromDescription },
      { company_name: "Spotify AB", is_sanctioned: false, is_pep: false, pep_match_count: 0, adverse_media_risk: "none" },
      [
        { cap: "swedish-company-data", order: 1, inputMap: { org_number: "$input.org_number" } },
        { cap: "vat-validate", order: 2, inputMap: { vat_number: "$steps[0].vat_number" } },
        { cap: "sanctions-check", order: 3, inputMap: company0 },
        { cap: "pep-check", order: 4, inputMap: company0 },
        { cap: "adverse-media-check", order: 5, inputMap: company0 },
      ]);
    await seedSolution("verify-us-company", { description: copyOf("verify-us-company").fromDescription },
      { company_name: "Apple Inc.", is_pep: false, pep_match_count: 0 },
      [
        { cap: "sanctions-check", order: 2, inputMap: company0 },
        { cap: "pep-check", order: 3, inputMap: company0 },
      ]);
    const edd = copyOf("enhanced-due-diligence");
    await seedSolution("enhanced-due-diligence",
      { description: edd.fromDescription, longDescription: edd.longDescription!.from, agentDescription: edd.agentDescription!.from },
      { company: { name: "TESCO PLC" }, sanctions: { match: false }, pep: { match: false } },
      [
        { cap: "uk-company-data", order: 1, inputMap: { company_number: "$input.company_number" } },
        { cap: "sanctions-check", order: 3, inputMap: { name: "$input.company_name" } },
        { cap: "pep-check", order: 4, inputMap: { name: "$input.company_name" } },
        { cap: "adverse-media-check", order: 5, inputMap: { name: "$input.company_name" } },
      ]);
    // Control: a kyb-complete-style bundle whose pep-check screens a person.
    await seedSolution(controlSlug, { description: copyOf("kyc-sweden").fromDescription },
      { is_pep: false },
      [
        { cap: "sanctions-check", order: 1, inputMap: { name: "$input.company_name" } },
        { cap: "pep-check", order: 2, inputMap: { name: "$input.contact_name" } },
      ]);
  });

  afterAll(async () => {
    if (db) {
      await db.delete(solutions).where(inArray(solutions.id, Object.values(solutionIds)));
      if (createdCaps.length) await db.delete(capabilities).where(inArray(capabilities.slug, createdCaps));
    }
    await client?.end();
  });

  it("removes only the company-name pep-check steps and re-describes the bundles, once", async () => {
    const first = await runMigration0161_dropCompanyNamePepSteps(db);
    expect(first.outcome).toBe("3 company-name pep-check step(s) removed; 3 bundle(s) re-described");

    expect(await stepsOf("kyc-sweden")).toEqual([
      { cap: "swedish-company-data", order: 1, inputMap: { org_number: "$input.org_number" } },
      { cap: "vat-validate", order: 2, inputMap: { vat_number: "$steps[0].vat_number" } },
      { cap: "sanctions-check", order: 3, inputMap: { name: "$steps[0].company_name" } },
      { cap: "adverse-media-check", order: 4, inputMap: { name: "$steps[0].company_name" } },
    ]);
    expect((await stepsOf("verify-us-company")).map((s) => s.cap)).toEqual(["sanctions-check"]);
    expect((await stepsOf("enhanced-due-diligence")).map((s) => [s.cap, s.order]))
      .toEqual([["uk-company-data", 1], ["sanctions-check", 3], ["adverse-media-check", 4]]);

    const sweden = await rowOf("kyc-sweden");
    expect(sweden.description).toBe(copyOf("kyc-sweden").toDescription);
    expect(sweden.description).not.toMatch(/PEP/);
    expect(sweden.exampleOutput).toEqual({ company_name: "Spotify AB", is_sanctioned: false, adverse_media_risk: "none" });
    expect(sweden.componentSumCents).toBe(140);
    expect(sweden.priceCents).toBe(150);

    const eddRow = await rowOf("enhanced-due-diligence");
    for (const text of [eddRow.description, eddRow.longDescription, eddRow.agentDescription]) {
      expect(text).not.toMatch(/PEP|Politically/);
    }
    expect(eddRow.exampleOutput).toEqual({ company: { name: "TESCO PLC" }, sanctions: { match: false } });

    // The person-screening control keeps its pep-check and its copy.
    expect((await stepsOf(controlSlug)).map((s) => s.cap)).toEqual(["sanctions-check", "pep-check"]);
    const control = await rowOf(controlSlug);
    expect(control.description).toBe(copyOf("kyc-sweden").fromDescription);
    expect(control.componentSumCents).toBe(145);

    const second = await runMigration0161_dropCompanyNamePepSteps(db);
    expect(second.rows_affected).toBe(0);
    expect((await rowOf("kyc-sweden")).componentSumCents).toBe(140);
  });

  it("binds no Date or Buffer (DEC-20260504-A)", async () => {
    const seen: unknown[] = [];
    const { PgDialect } = await import("drizzle-orm/pg-core");
    const dialect = new PgDialect();
    await runMigration0161_dropCompanyNamePepSteps({
      execute: async (q: ReturnType<typeof sql>) => {
        seen.push(...dialect.sqlToQuery(q).params);
        return { count: 0 };
      },
    } as never);
    expect(seen.length).toBeGreaterThan(0);
    for (const p of seen) expect(p === null || typeof p === "string").toBe(true);
  });
});
