/**
 * Same-day launch of new tools (DEC-20270102-B): the rule itself, without a
 * database. The job is jobs/same-day-launch.ts.
 *
 *   On sale:   every scheduled test has passes as its latest three results, and
 *              one real call through the customer's path has succeeded, all with
 *              the tool's current version.
 *   Off sale:  the same test fails twice in a row.
 *   Back on:   when it meets the first rule again, on evidence from after the takedown.
 *
 * It covers only the tools in isNewTool(). Every other hidden tool stays with
 * the older job (lib/capability-promotion.ts), which this rule never overrides.
 */

import type { SourceTerms } from "./vendor-terms.js";

export const SAME_DAY_RULE = "DEC-20270102-B";

/** The tools waiting when the rule was decided. Petter was told about these 15. */
export const WAITING_WHEN_DECIDED: readonly string[] = [
  "broken-link-check",
  "eu-business-electricity-price",
  "eu-hotel-occupancy",
  "eu-hourly-labour-cost",
  "eu-regional-unemployment-rate",
  "fda-safety-search",
  "hong-kong-company-data",
  "official-economic-indicators",
  "security-identifier-lookup",
  "uk-planning-constraints-check",
  "uk-tender-search",
  "us-bank-check",
  "us-drug-label-lookup",
  "us-medical-device-check",
  "website-popularity",
];

/** Midnight in Stockholm on the day of the decision. Tools added from then on are new. */
export const NEW_TOOLS_SINCE = new Date("2027-01-01T23:00:00Z");

/**
 * A positive list on purpose. A hidden tool outside it may have been taken off
 * sale by a person or held for its terms, and the record of that can have
 * expired, so "nothing says it was taken off" must never be enough.
 */
export function isNewTool(tool: { slug: string; createdAt: Date }): boolean {
  return WAITING_WHEN_DECIDED.includes(tool.slug) || tool.createdAt >= NEW_TOOLS_SINCE;
}

/** health_monitor_events.action_taken of this rule's own takedown. */
export const TAKEN_OFF = "taken_off_failed_tests";

export const SAME_DAY_CONFIG = {
  passesInARow: 3,
  failuresInARow: 2,
  /**
   * Passes closer together than this count as one: they would prove the same
   * moment. Free tools are tested about once an hour, so three rounds take two
   * to three hours.
   */
  minMinutesBetweenPasses: 30,
  /** A brake against a fault in this job. A batch of 15 fits. */
  maxLaunchesPerDay: 20,
  /** A failed real call is tried again after an hour, at most this often a day. */
  maxCallsPerDay: 4,
  minMinutesBetweenCalls: 60,
  manualReviewClasses: ["scraping-fragile-target"],
} as const;

export interface SuiteResult {
  passed: boolean;
  executedAt: Date;
  failureReason: string | null;
  failureClassification: string | null;
}

export interface ScheduledSuite {
  id: string;
  name: string;
  /** Newest first. */
  results: SuiteResult[];
}

/** A test row that says something about our own test machinery, not the tool. */
const OUR_OWN = [
  /has exhausted its .+ test budget/i,
  /refuses invocation from context kind/i,
  /has no cost_class/i,
  /^No executor registered for /i,
];
export function isOurOwnFailure(r: SuiteResult): boolean {
  if (r.passed) return false;
  return r.failureClassification === "test_infrastructure" || OUR_OWN.some((p) => p.test(r.failureReason ?? ""));
}

/** How many of the latest results are passes, counted at least the minimum spacing apart. */
export function passesInARow(results: SuiteResult[], since: Date): number {
  let count = 0;
  let previous: Date | null = null;
  for (const r of results) {
    if (r.executedAt <= since) break;
    if (isOurOwnFailure(r)) continue;
    if (!r.passed) break;
    if (previous && previous.getTime() - r.executedAt.getTime() < SAME_DAY_CONFIG.minMinutesBetweenPasses * 60_000) continue;
    previous = r.executedAt;
    count++;
  }
  return count;
}

/** The two newest results that say something about the tool are both failures. */
export function failedTwiceInARow(results: SuiteResult[], since: Date): boolean {
  const about = results.filter((r) => r.executedAt > since && !isOurOwnFailure(r));
  return about.length >= SAME_DAY_CONFIG.failuresInARow
    && about.slice(0, SAME_DAY_CONFIG.failuresInARow).every((r) => !r.passed);
}

export interface WaitingTool {
  slug: string;
  createdAt: Date;
  isActive: boolean;
  visible: boolean;
  lifecycleState: string;
  deactivationReason: string | null;
  marketplaceEligible: boolean;
  maintenanceClass: string | null;
  sourceTerms: SourceTerms;
  breakerState: string | null;
  /** action_taken of the newest event that changed whether the tool was listed. */
  lastListingEvent: string | null;
  lastListingEventAt: Date | null;
}

/**
 * Whether this rule decides about a hidden tool at all: a new tool still in the
 * state onboarding leaves it in, or one this rule took off itself. Once a tool
 * has been on sale its state is "active", so a takedown by anyone else keeps it
 * out even after the record of that takedown is gone.
 */
export function isCovered(t: Pick<WaitingTool, "slug" | "createdAt" | "visible" | "lifecycleState" | "lastListingEvent">): boolean {
  if (t.visible || !isNewTool(t)) return false;
  if (t.lastListingEvent === null) return t.lifecycleState === "validating" || t.lifecycleState === "probation";
  return t.lastListingEvent === TAKEN_OFF && t.lifecycleState === "active";
}

export type LaunchStep =
  | { action: "ignore" }
  | { action: "hold"; reason: string }
  | { action: "call"; reason: string }
  | { action: "launch"; reason: string };

export interface LaunchEvidence {
  suites: ScheduledSuite[];
  /** When the version now running was first seen; null when it cannot be told. */
  versionSince: Date | null;
  /** When real calls were tried with this version, newest first. */
  calls: Array<{ at: Date; passed: boolean }>;
}

/** What to do with one hidden tool now. Every condition stands on its own. */
export function nextStep(t: WaitingTool, e: LaunchEvidence, now: Date): LaunchStep {
  if (!isCovered(t)) return { action: "ignore" };
  const hold = (reason: string): LaunchStep => ({ action: "hold", reason });
  if (!t.isActive) return hold("switched off");
  if (t.deactivationReason !== null) return hold("has a deactivation reason");
  if (!t.marketplaceEligible) return hold("not eligible for the marketplace");
  if (t.sourceTerms === "not_permitted") return hold("its terms record does not permit resale");
  if (t.sourceTerms === "unrecorded") return hold("no terms record permits selling its source");
  if (t.breakerState !== null && t.breakerState !== "closed") return hold("its circuit breaker is open");
  if (t.maintenanceClass !== null && (SAME_DAY_CONFIG.manualReviewClasses as readonly string[]).includes(t.maintenanceClass)) {
    return hold(`maintenance class '${t.maintenanceClass}' needs a person's decision`);
  }
  if (e.versionSince === null) return hold("cannot tell which version is running");
  if (e.suites.length === 0) return hold("has no scheduled tests");

  const since = new Date(Math.max(e.versionSince.getTime(), t.lastListingEventAt?.getTime() ?? 0));
  const short = e.suites
    .map((s) => ({ name: s.name, n: passesInARow(s.results, since) }))
    .filter((s) => s.n < SAME_DAY_CONFIG.passesInARow);
  if (short.length > 0) {
    return hold(`${short.length} of ${e.suites.length} tests lack ${SAME_DAY_CONFIG.passesInARow} passes in a row: ${short.map((s) => `${s.name} (${s.n})`).join(", ")}`);
  }

  const calls = e.calls.filter((c) => c.at > since);
  if (calls[0]?.passed) return { action: "launch", reason: `every test (${e.suites.length}) passed ${SAME_DAY_CONFIG.passesInARow} times in a row and one real call succeeded` };
  const minutesAgo = (d: Date) => (now.getTime() - d.getTime()) / 60_000;
  if (calls.length > 0 && minutesAgo(calls[0].at) < SAME_DAY_CONFIG.minMinutesBetweenCalls) return hold("the last real call failed; the next try is an hour after it");
  // Counted over every version, so a tool that changes often cannot call more.
  if (e.calls.filter((c) => minutesAgo(c.at) < 24 * 60).length >= SAME_DAY_CONFIG.maxCallsPerDay) return hold("today's real calls are used up");
  return { action: "call", reason: "every test has passed three times in a row; one real call is left" };
}
