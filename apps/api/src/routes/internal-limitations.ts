/**
 * PUBLIC ENDPOINTS — intentional, no auth required.
 *
 * Known limitations are public by design to support Strale's
 * transparency positioning. If this changes, add authMiddleware.
 */

import { Hono } from "hono";
import { eq, and, asc, inArray } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  capabilityLimitations,
  solutions,
  solutionSteps,
} from "../db/schema.js";
import { apiError } from "../lib/errors.js";
import type { AppEnv } from "../types.js";

export const internalLimitationsRoute = new Hono<AppEnv>();

// GET /v1/internal/limitations/capabilities/:slug
internalLimitationsRoute.get("/capabilities/:slug", async (c) => {
  const slug = c.req.param("slug");
  const db = getDb();

  const rows = await db
    .select({
      title: capabilityLimitations.title,
      text: capabilityLimitations.limitationText,
      category: capabilityLimitations.category,
      severity: capabilityLimitations.severity,
      affectedPercentage: capabilityLimitations.affectedPercentage,
      workaround: capabilityLimitations.workaround,
    })
    .from(capabilityLimitations)
    .where(
      and(
        eq(capabilityLimitations.capabilitySlug, slug),
        eq(capabilityLimitations.active, true),
      ),
    )
    .orderBy(asc(capabilityLimitations.sortOrder));

  return c.json({
    capability_slug: slug,
    limitations: rows.map((r) => ({
      title: r.title,
      text: r.text,
      category: r.category,
      severity: r.severity,
      affected_percentage: r.affectedPercentage
        ? parseFloat(r.affectedPercentage)
        : null,
      workaround: r.workaround,
    })),
  });
});

// GET /v1/internal/limitations/solutions/:slug
internalLimitationsRoute.get("/solutions/:slug", async (c) => {
  const slug = c.req.param("slug");
  const db = getDb();

  const steps = await db
    .select({ capabilitySlug: solutionSteps.capabilitySlug })
    .from(solutionSteps)
    .innerJoin(solutions, eq(solutionSteps.solutionId, solutions.id))
    .where(eq(solutions.slug, slug))
    .orderBy(asc(solutionSteps.stepOrder));

  if (steps.length === 0) {
    return c.json(
      apiError("not_found", `Solution '${slug}' not found.`),
      404,
    );
  }

  const stepLimitations = await Promise.all(
    steps.map(async (step) => {
      const rows = await db
        .select({
          text: capabilityLimitations.limitationText,
          category: capabilityLimitations.category,
          severity: capabilityLimitations.severity,
          affectedPercentage: capabilityLimitations.affectedPercentage,
          workaround: capabilityLimitations.workaround,
        })
        .from(capabilityLimitations)
        .where(
          and(
            eq(capabilityLimitations.capabilitySlug, step.capabilitySlug),
            eq(capabilityLimitations.active, true),
          ),
        )
        .orderBy(asc(capabilityLimitations.sortOrder));

      return {
        capability_slug: step.capabilitySlug,
        limitations: rows.map((r) => ({
          text: r.text,
          category: r.category,
          severity: r.severity,
          affected_percentage: r.affectedPercentage
            ? parseFloat(r.affectedPercentage)
            : null,
          workaround: r.workaround,
        })),
      };
    }),
  );

  return c.json({
    solution_slug: slug,
    steps: stepLimitations,
  });
});

// Batch reads for the website build, which shows the limitations of every tool
// and bundle. Both paths are new to an API without them: it answers 404, never
// an empty list under the slug "batch", so a caller can fall back safely.
const MAX_SLUGS = 100;

/** The requested slugs, or null when there are none or too many to answer in full. */
function batchSlugs(raw: string | undefined): string[] | null {
  const slugs = [...new Set((raw ?? "").split(",").map((s) => s.trim()).filter(Boolean))];
  return slugs.length > 0 && slugs.length <= MAX_SLUGS ? slugs : null;
}

const badBatch = () =>
  apiError("invalid_request", `slugs query parameter needs 1 to ${MAX_SLUGS} slugs`);

/** The active limitations of each of these capabilities, in one query. */
async function activeLimitations(slugs: string[]) {
  if (slugs.length === 0) return [];
  const rows = await getDb()
    .select({
      capabilitySlug: capabilityLimitations.capabilitySlug,
      title: capabilityLimitations.title,
      text: capabilityLimitations.limitationText,
      category: capabilityLimitations.category,
      severity: capabilityLimitations.severity,
      affectedPercentage: capabilityLimitations.affectedPercentage,
      workaround: capabilityLimitations.workaround,
    })
    .from(capabilityLimitations)
    .where(
      and(
        inArray(capabilityLimitations.capabilitySlug, slugs),
        eq(capabilityLimitations.active, true),
      ),
    )
    .orderBy(asc(capabilityLimitations.sortOrder));

  return rows.map((r) => ({
    capabilitySlug: r.capabilitySlug,
    title: r.title,
    limitation: {
      text: r.text,
      category: r.category,
      severity: r.severity,
      affected_percentage: r.affectedPercentage
        ? parseFloat(r.affectedPercentage)
        : null,
      workaround: r.workaround,
    },
  }));
}

// GET /v1/internal/limitations/batch?slugs=a,b — one entry per requested capability.
// Entries carry `capability_slug`, so the public mount's withdrawal guard drops them.
internalLimitationsRoute.get("/batch", async (c) => {
  const slugs = batchSlugs(c.req.query("slugs"));
  if (!slugs) return c.json(badBatch(), 400);
  const rows = await activeLimitations(slugs);

  return c.json({
    capabilities: slugs.map((slug) => ({
      capability_slug: slug,
      limitations: rows
        .filter((r) => r.capabilitySlug === slug)
        .map((r) => ({ title: r.title, ...r.limitation })),
    })),
  });
});

// GET /v1/internal/limitations/batch/solutions?slugs=a,b — one entry per requested
// solution that exists. "/solutions" in the path keeps the guard's solution exemption.
internalLimitationsRoute.get("/batch/solutions", async (c) => {
  const slugs = batchSlugs(c.req.query("slugs"));
  if (!slugs) return c.json(badBatch(), 400);

  // A left join, so a solution with no steps still gets its (empty) entry.
  const steps = await getDb()
    .select({ solutionSlug: solutions.slug, capabilitySlug: solutionSteps.capabilitySlug })
    .from(solutions)
    .leftJoin(solutionSteps, eq(solutionSteps.solutionId, solutions.id))
    .where(inArray(solutions.slug, slugs))
    .orderBy(asc(solutionSteps.stepOrder));
  const rows = await activeLimitations([
    ...new Set(steps.flatMap((s) => (s.capabilitySlug ? [s.capabilitySlug] : []))),
  ]);

  return c.json({
    solutions: slugs
      .filter((slug) => steps.some((s) => s.solutionSlug === slug))
      .map((slug) => ({
        solution_slug: slug,
        steps: steps
          .filter((s) => s.solutionSlug === slug && s.capabilitySlug)
          .map((s) => ({
            capability_slug: s.capabilitySlug,
            limitations: rows
              .filter((r) => r.capabilitySlug === s.capabilitySlug)
              .map((r) => r.limitation),
          })),
      })),
  });
});
