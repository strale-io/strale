/**
 * Is a hidden tool tested with what was reviewed (DEC-20270102-B)?
 *
 * Passed tests say nothing when the tests are not the reviewed ones. Onboarding
 * with discover on stores checks that only ask whether a field is there, and
 * those pass on a wrong answer too. So before a tool goes on sale its stored
 * known answers must be the manifest's, its personal-data label must be the
 * manifest's, and it must meet the readiness checks of onboarding.
 */
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Database } from "../db/index.js";
import { capabilities, testSuites } from "../db/schema.js";
import { getKnownAnswerFixtures } from "./capability-manifest-types.js";
import { checkReadiness } from "./capability-readiness.js";
import { deployedManifest } from "./paid-check-evidence.js";
import { matchReviewedAnswers } from "./paid-tool-check.js";

export interface LaunchReview {
  /** Why the tool must wait; null when it is tested with what was reviewed. */
  problem: string | null;
  /** Changes when a question or an expected answer does, so that older passes stop counting. */
  tests: string;
}

const sorted = (categories: string[] | null | undefined) => JSON.stringify([...(categories ?? [])].sort());

export async function reviewForLaunch(db: Database, slug: string): Promise<LaunchReview> {
  const suites = await db
    .select({ id: testSuites.id, testType: testSuites.testType, input: testSuites.input, validationRules: testSuites.validationRules })
    .from(testSuites)
    .where(and(eq(testSuites.capabilitySlug, slug), eq(testSuites.active, true)))
    .orderBy(testSuites.id);
  const tests = createHash("sha256")
    .update(JSON.stringify(suites.map((s) => [s.id, s.input, s.validationRules])))
    .digest("hex")
    .slice(0, 32);
  const wait = (problem: string): LaunchReview => ({ problem, tests });

  const manifest = deployedManifest(slug);
  if (!manifest) return wait("its manifest cannot be read");
  if (!getKnownAnswerFixtures(manifest).some((f) => f.expected_fields?.length)) return wait("its manifest has no known answer");
  if (!matchReviewedAnswers(manifest, suites.filter((s) => s.testType === "known_answer"))) {
    return wait(`its stored known answers are not the reviewed ones: ${
      getKnownAnswerFixtures(manifest).length > 1
        ? "backfill leaves a tool with several known answers alone, so correct its rows in a startup block (docs/operations/run-onboarding.md)"
        : "run onboarding in backfill mode with discover off and fix on"
    }`);
  }

  const [row] = await db
    .select({ personal: capabilities.processesPersonalData, categories: capabilities.personalDataCategories })
    .from(capabilities)
    .where(eq(capabilities.slug, slug))
    .limit(1);
  if (row?.personal !== manifest.processes_personal_data || sorted(row?.categories) !== sorted(manifest.personal_data_categories)) {
    return wait("its personal-data label is not the one in the manifest");
  }

  const readiness = await checkReadiness(slug, db);
  return readiness.ready ? { problem: null, tests } : wait(`not ready: ${readiness.issues.join("; ")}`);
}
