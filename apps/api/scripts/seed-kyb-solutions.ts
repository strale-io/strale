/**
 * Seed 60 new solutions (KYB Essentials, KYB Complete, Invoice Verify)
 * across 20 countries, and deprecate 5 old solutions.
 *
 * Usage: npx tsx scripts/seed-kyb-solutions.ts
 */

import { openOperatorWriteDrizzle } from "../src/lib/operator-db.js";
import { requireFounderGrant } from "../src/lib/production-authority.js";
import { config } from "dotenv";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";

config({ path: resolve(import.meta.dirname, "../../../.env") });

// UTF-16 fallback for .env
if (!process.env.DATABASE_URL) {
  const buf = readFileSync(resolve(import.meta.dirname, "../../../.env"));
  const text = buf.toString("utf16le");
  const clean = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
  for (const line of clean.split(/\r?\n/)) {
    if (line.startsWith("DATABASE_URL=")) {
      process.env.DATABASE_URL = line.substring("DATABASE_URL=".length);
      break;
    }
  }
}

import { capabilities, solutions, solutionSteps } from "../src/db/schema.js";
import { eq, inArray } from "drizzle-orm";
import { validateSolution, enforceGates } from "../src/lib/onboarding-gates.js";
import { wasDeactivatedDeliberately } from "../src/lib/solution-activation.js";

import { buildAllKybSolutions } from "../src/db/kyb-solution-builders.js";

const ALL_SOLUTIONS = buildAllKybSolutions();

// ─── Deprecation targets ───────────────────────────────────────────────────

const DEPRECATE_SLUGS = [
  "kyc-sweden",
  "kyc-norway",
  "kyc-denmark",
  "kyc-finland",
  "verify-us-company",
];

// ─── Seed logic ────────────────────────────────────────────────────────────

async function seed() {
  const db = openOperatorWriteDrizzle(requireFounderGrant("seed_sellable_solutions"));

  // 1. Deprecate old solutions
  console.log("=== Deprecating old solutions ===");
  for (const slug of DEPRECATE_SLUGS) {
    const result = await db
      .update(solutions)
      .set({ isActive: false, updatedAt: new Date() })
      .where(eq(solutions.slug, slug))
      .returning({ slug: solutions.slug });
    if (result.length > 0) {
      console.log(`  Deprecated: ${slug}`);
    } else {
      console.log(`  Not found (skipping): ${slug}`);
    }
  }

  // 2. Verify all capability slugs exist
  const allCapSlugs = [
    ...new Set(ALL_SOLUTIONS.flatMap((s) => s.steps.map((st) => st.capabilitySlug))),
  ];
  const capRows = await db
    .select({ slug: capabilities.slug })
    .from(capabilities)
    .where(inArray(capabilities.slug, allCapSlugs));
  const existingSlugs = new Set(capRows.map((r) => r.slug));
  const missing = allCapSlugs.filter((s) => !existingSlugs.has(s));
  if (missing.length) {
    console.warn(`\nWARNING: Missing capabilities: ${missing.join(", ")}`);
  }

  // 3. Get current max displayOrder
  const [maxOrder] = await db
    .select({ max: solutions.displayOrder })
    .from(solutions);
  let displayOrder = (maxOrder?.max ?? 0) + 1;

  // 4. Seed solutions
  console.log("\n=== Seeding 60 solutions ===");
  let seeded = 0;
  let skipped = 0;

  for (const sol of ALL_SOLUTIONS) {
    // Check for missing capabilities
    const missingSlugs = sol.steps.filter(
      (st) => !existingSlugs.has(st.capabilitySlug),
    );
    if (missingSlugs.length) {
      console.warn(
        `  SKIP ${sol.slug} — missing: ${missingSlugs.map((s) => s.capabilitySlug).join(", ")}`,
      );
      skipped++;
      continue;
    }

    // Gate checks: validate solution before writing
    const gateViolations = await validateSolution(
      sol.slug,
      sol.inputSchema,
      sol.steps.map((s) => ({ capabilitySlug: s.capabilitySlug, stepOrder: s.stepOrder, parallelGroup: s.parallelGroup, inputMap: s.inputMap })),
    );
    enforceGates(gateViolations);

    await db.transaction(async (tx) => {
      // Upsert solution
      const [existing] = await tx
        .select({
          id: solutions.id,
          isActive: solutions.isActive,
          deactivationReason: solutions.deactivationReason,
        })
        .from(solutions)
        .where(eq(solutions.slug, sol.slug))
        .limit(1);
      // Re-seeding refreshes a solution's content; it must not switch back on
      // a solution that was turned off on purpose. See lib/solution-activation.ts.
      const keepOff = existing != null && wasDeactivatedDeliberately(existing.deactivationReason);

      let solutionId: string;

      if (existing) {
        await tx
          .update(solutions)
          .set({
            name: sol.name,
            description: sol.description,
            longDescription: sol.longDescription,
            agentDescription: sol.agentDescription,
            category: sol.category,
            priceCents: sol.priceCents,
            componentSumCents: sol.componentSumCents,
            valueTier: sol.valueTier,
            maintenanceLevel: sol.maintenanceLevel,
            geography: sol.geography,
            inputSchema: sol.inputSchema,
            exampleInput: sol.exampleInput,
            exampleOutput: sol.exampleOutput,
            targetAudience: sol.targetAudience,
            marketingName: sol.marketingName,
            transparencyTag: sol.transparencyTag,
            extendsWith: sol.extendsWith,
            isActive: keepOff ? existing.isActive : true,
            displayOrder: displayOrder,
            updatedAt: new Date(),
          })
          .where(eq(solutions.id, existing.id));
        solutionId = existing.id;

        await tx
          .delete(solutionSteps)
          .where(eq(solutionSteps.solutionId, solutionId));
      } else {
        const [inserted] = await tx
          .insert(solutions)
          .values({
            slug: sol.slug,
            name: sol.name,
            description: sol.description,
            longDescription: sol.longDescription,
            agentDescription: sol.agentDescription,
            category: sol.category,
            priceCents: sol.priceCents,
            componentSumCents: sol.componentSumCents,
            valueTier: sol.valueTier,
            maintenanceLevel: sol.maintenanceLevel,
            geography: sol.geography,
            inputSchema: sol.inputSchema,
            exampleInput: sol.exampleInput,
            exampleOutput: sol.exampleOutput,
            targetAudience: sol.targetAudience,
            marketingName: sol.marketingName,
            transparencyTag: sol.transparencyTag,
            extendsWith: sol.extendsWith,
            displayOrder: displayOrder,
          })
          .returning({ id: solutions.id });
        solutionId = inserted.id;
      }

      // Insert steps
      await tx.insert(solutionSteps).values(
        sol.steps.map((step) => ({
          solutionId,
          capabilitySlug: step.capabilitySlug,
          stepOrder: step.stepOrder,
          canParallel: step.canParallel,
          parallelGroup: step.parallelGroup,
          inputMap: step.inputMap,
          gateCondition: step.gateCondition ?? null,
        })),
      );

      console.log(
        `  ${existing ? "UPDATED" : "INSERTED"} ${sol.slug} (${sol.steps.length} steps)`,
      );
    });

    seeded++;
    displayOrder++;
  }

  console.log(`\nDone: ${seeded} solutions seeded, ${skipped} skipped.`);
  process.exit(0);
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
