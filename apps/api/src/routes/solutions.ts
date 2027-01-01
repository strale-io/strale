import { Hono } from "hono";
import { eq, and, asc, inArray } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { solutions, solutionSteps, capabilities } from "../db/schema.js";
import { apiError } from "../lib/errors.js";
import { bundlePlatformResale } from "../lib/platform-resale.js";
import { getRelatedSolutions } from "../lib/related-items.js";
import { worstFreshnessLevel, oldestTestedAt } from "../lib/trust-labels.js";
import type { AppEnv } from "../types.js";

// Solutions are public — no auth required (catalog data, same as capabilities)
export const solutionsRoute = new Hono<AppEnv>();

// GET /v1/solutions — List active solutions
solutionsRoute.get("/", async (c) => {
  const db = getDb();
  const category = c.req.query("category");

  const conditions = [eq(solutions.isActive, true)];
  if (category) {
    conditions.push(eq(solutions.category, category));
  }

  const rows = await db
    .select({
      slug: solutions.slug,
      name: solutions.name,
      description: solutions.description,
      category: solutions.category,
      priceCents: solutions.priceCents,
      geography: solutions.geography,
      transparencyTag: solutions.transparencyTag,
      complianceCoverage: solutions.complianceCoverage,
      searchTags: solutions.searchTags,
      id: solutions.id,
    })
    .from(solutions)
    .where(and(...conditions))
    .orderBy(asc(solutions.displayOrder));

  // Batch-fetch ALL steps for ALL solutions in one query (eliminates N+1)
  const solIds = rows.map((r) => r.id);
  const allSteps = solIds.length > 0
    ? await db
        .select({
          solutionId: solutionSteps.solutionId,
          capabilitySlug: solutionSteps.capabilitySlug,
          freshnessLevel: capabilities.freshnessLevel,
          lastTestedAt: capabilities.lastTestedAt,
          dataSource: capabilities.dataSource,
        })
        .from(solutionSteps)
        // A solution may not describe a step the platform has withdrawn.
        // `solution_steps` names capabilities by slug, so the join was
        // disclosing withdrawn ones through the solution that bundles them —
        // nine active solutions had such a step on 2026-09-03, three of them
        // on the x402 rail. Execution was never at risk: solution-executor.ts
        // re-reads each step through isServableCapability and marks a
        // withdrawn one `platform_withheld` instead of running it. Putting the
        // condition in the join means a withdrawn step also stops counting
        // toward `step_count`, which is the honest number — that step will not
        // run.
        .innerJoin(
          capabilities,
          and(
            eq(solutionSteps.capabilitySlug, capabilities.slug),
            eq(capabilities.visible, true),
          ),
        )
        .where(inArray(solutionSteps.solutionId, solIds))
        .orderBy(solutionSteps.solutionId, asc(solutionSteps.stepOrder))
    : [];

  // Group steps by solution ID
  const stepsBySolution = new Map<string, typeof allSteps>();
  for (const step of allSteps) {
    const list = stepsBySolution.get(step.solutionId) ?? [];
    list.push(step);
    stepsBySolution.set(step.solutionId, list);
  }

  const result = rows.map((row) => {
    const steps = stepsBySolution.get(row.id) ?? [];
    return {
      slug: row.slug,
      name: row.name,
      description: row.description,
      category: row.category,
      price_cents: row.priceCents,
      step_count: steps.length,
      geography: row.geography,
      transparency_tag: row.transparencyTag,
      compliance_coverage: row.complianceCoverage ?? [],
      search_tags: row.searchTags ?? [],
      capabilities: steps.map((s) => s.capabilitySlug),
      platform_resale: bundlePlatformResale(steps.map((s) => s.capabilitySlug)),
      data_sources: [...new Set(steps.map((s) => s.dataSource).filter(Boolean))],
      freshness_level: worstFreshnessLevel(steps.map((s) => s.freshnessLevel ?? "fresh")),
      last_tested_at: oldestTestedAt(steps.map((s) => s.lastTestedAt)),
    };
  });

  return c.json({ solutions: result, total: result.length });
});

// GET /v1/solutions/:slug — Full solution detail
solutionsRoute.get("/:slug", async (c) => {
  const slug = c.req.param("slug");
  const db = getDb();

  const [sol] = await db
    .select({
      id: solutions.id,
      slug: solutions.slug,
      name: solutions.name,
      marketingName: solutions.marketingName,
      description: solutions.description,
      longDescription: solutions.longDescription,
      agentDescription: solutions.agentDescription,
      category: solutions.category,
      priceCents: solutions.priceCents,
      componentSumCents: solutions.componentSumCents,
      valueTier: solutions.valueTier,
      geography: solutions.geography,
      transparencyTag: solutions.transparencyTag,
      targetAudience: solutions.targetAudience,
      inputSchema: solutions.inputSchema,
      exampleInput: solutions.exampleInput,
      exampleOutput: solutions.exampleOutput,
      complianceCoverage: solutions.complianceCoverage,
      extendsWith: solutions.extendsWith,
    })
    .from(solutions)
    .where(and(eq(solutions.slug, slug), eq(solutions.isActive, true)))
    .limit(1);

  if (!sol) {
    return c.json(
      apiError("not_found", `Solution '${slug}' not found.`),
      404,
    );
  }

  // Get steps with capability details
  const steps = await db
    .select({
      stepOrder: solutionSteps.stepOrder,
      capabilitySlug: solutionSteps.capabilitySlug,
      canParallel: solutionSteps.canParallel,
      parallelGroup: solutionSteps.parallelGroup,
      inputMap: solutionSteps.inputMap,
      capabilityName: capabilities.name,
      capabilityPriceCents: capabilities.priceCents,
      dataSource: capabilities.dataSource,
    })
    .from(solutionSteps)
        // A solution may not describe a step the platform has withdrawn.
        // `solution_steps` names capabilities by slug, so the join was
        // disclosing withdrawn ones through the solution that bundles them —
        // nine active solutions had such a step on 2026-09-03, three of them
        // on the x402 rail. Execution was never at risk: solution-executor.ts
        // re-reads each step through isServableCapability and marks a
        // withdrawn one `platform_withheld` instead of running it. Putting the
        // condition in the join means a withdrawn step also stops counting
        // toward `step_count`, which is the honest number — that step will not
        // run.
    .innerJoin(
      capabilities,
      and(
        eq(solutionSteps.capabilitySlug, capabilities.slug),
        eq(capabilities.visible, true),
      ),
    )
    .where(eq(solutionSteps.solutionId, sol.id))
    .orderBy(asc(solutionSteps.stepOrder));

  // Fetch extends_with capabilities
  const extendsSlugs = (sol.extendsWith as string[] | null) ?? [];
  const extendsCaps = extendsSlugs.length > 0
    ? await db
        .select({
          slug: capabilities.slug,
          name: capabilities.name,
          description: capabilities.description,
          priceCents: capabilities.priceCents,
          category: capabilities.category,
        })
        .from(capabilities)
        // This lookup had no filter whatsoever — not even is_active — and
        // returned slug, name, description, price and category for whatever
        // the column named. Around twenty active solutions pointed at a
        // withdrawn capability here on 2026-09-03.
        .where(
          and(
            inArray(capabilities.slug, extendsSlugs),
            eq(capabilities.isActive, true),
            eq(capabilities.visible, true),
          ),
        )
    : [];

  // Related solutions: smart matching (shared capabilities > same geo > same category)
  const related = await getRelatedSolutions(sol.slug, 4);

  return c.json({
    slug: sol.slug,
    name: sol.name,
    marketing_name: sol.marketingName,
    description: sol.description,
    long_description: sol.longDescription ?? null,
    agent_description: sol.agentDescription ?? null,
    category: sol.category,
    price_cents: sol.priceCents,
    component_sum_cents: sol.componentSumCents,
    value_tier: sol.valueTier,
    geography: sol.geography,
    transparency_tag: sol.transparencyTag,
    target_audience: sol.targetAudience,
    input_schema: sol.inputSchema,
    example_input: sol.exampleInput,
    example_output: sol.exampleOutput,
    compliance_coverage: sol.complianceCoverage ?? [],
    platform_resale: bundlePlatformResale(steps.map((s) => s.capabilitySlug)),
    steps: steps.map((s) => ({
      step_order: s.stepOrder,
      capability_slug: s.capabilitySlug,
      capability_name: s.capabilityName,
      capability_price_cents: s.capabilityPriceCents,
      can_parallel: s.canParallel,
      parallel_group: s.parallelGroup,
      input_map: s.inputMap,
      data_source: s.dataSource,
    })),
    extends_with: extendsCaps.map((cap) => ({
      slug: cap.slug,
      name: cap.name,
      description: cap.description,
      price_cents: cap.priceCents,
      category: cap.category,
    })),
    related_solutions: related.map((r) => ({
      slug: r.slug,
      name: r.name,
      price_cents: r.price_cents,
      category: r.category,
      geography: r.geography,
      reason: r.reason,
      step_count: r.step_count,
    })),
  });
});
