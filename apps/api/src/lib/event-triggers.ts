/**
 * Event-driven test triggers.
 *
 * Three triggers close the gap between scheduled test runs:
 * 1. On-failure: verify a capability on its first failure after a clean streak
 * 2. On-dependency-change: re-test affected capabilities when upstream health changes
 * 3. On-deploy: spot-check unstable/recovering capabilities after server restart
 *
 * All triggers are fire-and-forget, rate-limited, and never block the caller.
 * Test runner failures do NOT trigger these (only real /v1/do traffic does),
 * preventing recursive loops.
 */

import { eq, and, inArray } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { sourceHealth, capabilities } from "../db/schema.js";
import { runTests } from "./test-runner.js";
import {
  getCapabilityUpstreams,
  refreshUpstreamMapping,
  isCacheExpired,
  getBrowserlessDependentSlugs,
} from "./upstream-health-gate.js";
import { log, logError } from "./log.js";

// ─── Rate limiter ────────────────────────────────────────────────────────────

const COOLDOWN_MS = 10 * 60 * 1000; // 10 minutes
const triggerTimestamps = new Map<string, number>();

function isRateLimited(slug: string): boolean {
  const now = Date.now();

  // Purge stale entries (older than cooldown)
  for (const [key, ts] of triggerTimestamps) {
    if (now - ts > COOLDOWN_MS) triggerTimestamps.delete(key);
  }

  const lastTriggered = triggerTimestamps.get(slug);
  if (lastTriggered && now - lastTriggered < COOLDOWN_MS) {
    const minutesAgo = Math.round((now - lastTriggered) / 60_000);
    log.info(
      { label: "event-trigger-rate-limited", capability_slug: slug, minutes_ago: minutesAgo },
      "event-trigger-rate-limited",
    );
    return true;
  }

  triggerTimestamps.set(slug, now);
  return false;
}

// ─── Dependency → capability mapping (DB-backed via upstream-health-gate) ────

/**
 * Build inverted index: dependency → [capability slugs] from the upstream gate.
 * Uses the same DB-cached mapping as the test runner.
 */
async function getDependencyCapabilities(dependencyName: string): Promise<string[]> {
  // Ensure cache is fresh
  if (isCacheExpired()) {
    await refreshUpstreamMapping().catch((err) =>
      logError("upstream-mapping-refresh-failed", err),
    );
  }

  // Build inverted index from the gate's capability → upstream mapping
  const db = getDb();
  let slugs: string[];

  if (dependencyName === "browserless") {
    // Shares upstream-health-gate.ts's curated (dependency-manifest.ts-driven)
    // list rather than capability_type='scraping' — see that function's doc
    // comment. This branch used to run its own capability_type query here;
    // it had the same under/over-inclusion gap findUnhealthyUpstream did.
    slugs = await getBrowserlessDependentSlugs();
  } else if (dependencyName === "anthropic") {
    const rows = await db
      .select({ slug: capabilities.slug })
      .from(capabilities)
      .where(and(eq(capabilities.capabilityType, "ai_assisted"), eq(capabilities.isActive, true)));
    slugs = rows.map((r) => r.slug);
  } else {
    // Fixed mappings for specific APIs (small lists, safe to hardcode)
    const FIXED: Record<string, string[]> = {
      vies: ["vat-validate", "eori-validate", "vat-format-validate"],
      dilisense: ["sanctions-check", "pep-check", "officer-pep-screen", "adverse-media-check"],
      gleif: ["lei-lookup"],
      brreg: ["norwegian-company-data"],
    };
    slugs = FIXED[dependencyName] ?? [];
  }

  return slugs;
}

// ─── Helper ──────────────────────────────────────────────────────────────────

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ─── Trigger 1: On-failure ──────────────────────────────────────────────────

/**
 * Called when a capability fails during a real /v1/do execution.
 * Only triggers a test run on the FIRST failure after a clean streak.
 *
 * IMPORTANT: Only call from the /v1/do route, never from the test runner.
 * Test runner uses getExecutor() directly, so this is structurally prevented.
 */
export async function triggerOnFailure(slug: string): Promise<void> {
  if (isRateLimited(slug)) return;

  const db = getDb();
  const [health] = await db
    .select({ consecutiveFailures: sourceHealth.consecutiveFailures })
    .from(sourceHealth)
    .where(eq(sourceHealth.capabilitySlug, slug))
    .limit(1);

  // Only trigger on the first failure (consecutiveFailures was 0 → now 1).
  // recordFailure() in circuit-breaker.ts has already incremented it by the
  // time this runs, so we check for 1 (just became 1 from 0).
  // If no health record exists, this IS the first failure — trigger.
  if (health && health.consecutiveFailures > 1) {
    return; // Already known-broken, skip
  }

  log.info(
    { label: "event-trigger-first-failure", capability_slug: slug },
    "event-trigger-first-failure",
  );

  try {
    const result = await runTests({ capabilitySlug: slug });
    log.info(
      { label: "event-trigger-verification-done", capability_slug: slug, passed: result.passed, total: result.total },
      "event-trigger-verification-done",
    );
  } catch (err) {
    logError("event-trigger-verification-failed", err, { capability_slug: slug });
  }
}

// ─── Trigger 2: On-dependency-change ────────────────────────────────────────

const lastKnownDependencyState = new Map<string, boolean>();

/**
 * Called after each dependency health check.
 * Triggers targeted test runs when a dependency changes state.
 */
export async function triggerOnDependencyChange(
  dependencyName: string,
  newHealthy: boolean,
): Promise<void> {
  const previousState = lastKnownDependencyState.get(dependencyName);
  lastKnownDependencyState.set(dependencyName, newHealthy);

  // Skip if no previous state (first check after startup) or no change
  if (previousState === undefined || previousState === newHealthy) return;

  const affectedSlugs = await getDependencyCapabilities(dependencyName);
  if (affectedSlugs.length === 0) return;

  // Cap the number of capabilities tested per dependency change
  const MAX_PER_CHANGE = 10;
  const slugsToTest = affectedSlugs.filter((s) => !isRateLimited(s));

  if (slugsToTest.length === 0) {
    log.info(
      {
        label: "event-trigger-dep-all-rate-limited",
        dependency: dependencyName,
        new_healthy: newHealthy,
        affected: affectedSlugs.length,
      },
      "event-trigger-dep-all-rate-limited",
    );
    return;
  }

  const limited = slugsToTest.slice(0, MAX_PER_CHANGE);
  log.info(
    {
      label: "event-trigger-dep-change",
      dependency: dependencyName,
      new_healthy: newHealthy,
      testing_count: limited.length,
    },
    "event-trigger-dep-change",
  );

  for (const slug of limited) {
    try {
      const result = await runTests({ capabilitySlug: slug });
      log.info(
        { label: "event-trigger-dep-test-done", capability_slug: slug, passed: result.passed, total: result.total },
        "event-trigger-dep-test-done",
      );
    } catch (err) {
      logError("event-trigger-dep-test-failed", err, { capability_slug: slug });
    }
    // Stagger to avoid test storms
    if (limited.indexOf(slug) < limited.length - 1) {
      await delay(2000);
    }
  }
}

// ─── Trigger 3: On-deploy ───────────────────────────────────────────────────

let _deployTriggered = false;

/**
 * Called once at server startup. Waits 30s then tests capabilities that are
 * in unstable/recovering health state, or a random sample if all are healthy.
 */
export async function triggerOnDeploy(): Promise<void> {
  if (_deployTriggered) return;
  _deployTriggered = true;

  // Wait for server to fully initialize
  await delay(30_000);

  try {
    const db = getDb();

    // Find capabilities in unstable or recovering lifecycle state
    const unstable = await db
      .select({ slug: capabilities.slug })
      .from(capabilities)
      .where(
        inArray(capabilities.lifecycleState, ["degraded", "suspended"]),
      );

    let slugsToTest: string[];

    if (unstable.length > 0) {
      slugsToTest = unstable.map((r) => r.slug);
      log.info(
        { label: "event-trigger-deploy-verify", mode: "degraded-or-suspended", count: slugsToTest.length },
        "event-trigger-deploy-verify",
      );
    } else {
      // All healthy — pick a random sample of 10 active capabilities
      const allActive = await db
        .select({ slug: capabilities.slug })
        .from(capabilities)
        .where(eq(capabilities.isActive, true));

      // Fisher-Yates shuffle and take first 10
      const shuffled = allActive.map((r) => r.slug);
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      slugsToTest = shuffled.slice(0, 10);
      log.info(
        { label: "event-trigger-deploy-verify", mode: "random-sample", count: slugsToTest.length },
        "event-trigger-deploy-verify",
      );
    }

    for (const slug of slugsToTest) {
      try {
        const result = await runTests({ capabilitySlug: slug });
        log.info(
          { label: "event-trigger-deploy-test-done", capability_slug: slug, passed: result.passed, total: result.total },
          "event-trigger-deploy-test-done",
        );
      } catch (err) {
        logError("event-trigger-deploy-test-failed", err, { capability_slug: slug });
      }
      // Stagger between capabilities
      await delay(2000);
    }

    log.info({ label: "event-trigger-deploy-verify-complete" }, "event-trigger-deploy-verify-complete");
  } catch (err) {
    logError("event-trigger-deploy-verify-failed", err);
  }
}
