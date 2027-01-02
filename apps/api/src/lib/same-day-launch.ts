/**
 * Same-day launch of new tools (DEC-20270102-B): the rule itself, without a
 * database. The job is jobs/same-day-launch.ts.
 *
 *   On sale:   every scheduled test has passes as its latest three results, and
 *              one real call through the customer's path has succeeded, all with
 *              the tool's current version, whose tests are the reviewed ones.
 *   Off sale:  the same test fails twice in a row. While most of the tools get no
 *              answer together, only wrong answers count: the fault is most
 *              likely ours.
 *   Back on:   when it meets the first rule again, on evidence from after the takedown.
 *
 * It covers only the tools in isNewTool(). Every other hidden tool stays with
 * the older job (lib/capability-promotion.ts), which this rule never overrides.
 */

import { ANSWERED } from "./failure-classifier.js";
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

/**
 * How long a missing record still means "nobody took it off". A takedown by a
 * person is deleted after 180 days (lib/data-retention.ts), this rule's own
 * events after three years. So this rule reads "no later event" as true only
 * while everything that happened since would still be on record. After that the
 * tool stays hidden until a person lists it.
 */
export const RECORD_COMPLETE_DAYS = 170;

/**
 * New tools on an old row: the day the row became the new tool. Its record is
 * read from then, not from created_at. Block 0206 gave this one's row, from
 * February 2026, to the rebuilt tool.
 *
 * A takedown from before that day still holds the tool while it is on record.
 * It can expire inside the window only if it is older than the founder's yes to
 * this tool by name (30 December 2026), and then the yes is the later word.
 */
export const REBUILT_ON: Record<string, Date> = {
  "hong-kong-company-data": new Date("2026-12-31T04:48:52Z"),
};
const madeOn = (t: { slug: string; createdAt: Date }): Date =>
  new Date(Math.max(t.createdAt.getTime(), REBUILT_ON[t.slug]?.getTime() ?? 0));

export const SAME_DAY_CONFIG = {
  passesInARow: 3,
  failuresInARow: 2,
  /**
   * Passes closer together than this count as one, and so do failures: they
   * would prove the same moment. Free tools are tested about once an hour, so
   * three rounds take two to three hours.
   */
  minMinutesBetweenResults: 30,
  /** Fewer failing tools than this are never read as an outage of our own. */
  minToolsInOutage: 3,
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
  /** It failed without an answer from the tool (gotNoAnswer in jobs/known-answer-streak.ts). */
  noAnswer?: boolean;
}

export interface ScheduledSuite {
  id: string;
  name: string;
  type: string;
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
  // A wrong answer is the tool's, also when its class was read from a word in it.
  if (r.passed || ANSWERED.test(r.failureReason ?? "")) return false;
  return r.failureClassification === "test_infrastructure" || OUR_OWN.some((p) => p.test(r.failureReason ?? ""));
}

/**
 * The latest results that all passed (or all failed), newest first, leaving out
 * any that came within the minimum spacing of the one before.
 */
function streak(results: SuiteResult[], passed: boolean, since: Date): SuiteResult[] {
  const counted: SuiteResult[] = [];
  for (const r of results) {
    if (r.executedAt <= since) break;
    if (isOurOwnFailure(r)) continue;
    if (r.passed !== passed) break;
    const newer = counted.at(-1);
    if (newer && newer.executedAt.getTime() - r.executedAt.getTime() < SAME_DAY_CONFIG.minMinutesBetweenResults * 60_000) continue;
    counted.push(r);
  }
  return counted;
}

export const passesInARow = (results: SuiteResult[], since: Date): number => streak(results, true, since).length;

export const failedTwiceInARow = (results: SuiteResult[], since: Date): boolean =>
  streak(results, false, since).length >= SAME_DAY_CONFIG.failuresInARow;

export interface ToolOnSale {
  suites: ScheduledSuite[];
  /** Older results do not count: when it went on sale. */
  since: Date;
}

/** The results without the failures that an outage up to this moment explains. */
export const outsideOutage = (results: SuiteResult[], until: Date): SuiteResult[] =>
  results.filter((r) => r.passed || !r.noAnswer || r.executedAt > until);

/**
 * Whether most of the tools on sale get no answer at the same time. When our own
 * network or name lookup is down, every test fails as if its supplier were down,
 * and nothing in a single result tells the two apart. A wrong answer is an
 * answer, so it never counts as part of an outage.
 *
 * It looks at the time since the failures that would take a tool off began, and
 * only at the types of test that fail: a test that needs no network still passes
 * in an outage and would hide it.
 */
export function failingTogether(tools: ToolOnSale[]): boolean {
  const failed = tools.flatMap((t) => t.suites
    .filter((s) => failedTwiceInARow(s.results, t.since))
    .map((s) => ({ type: s.type, first: streak(s.results, false, t.since).filter((r) => r.noAnswer).at(-1) }))
    .flatMap(({ type, first }) => first ? [{ type, from: first.executedAt.getTime() }] : []));
  const from = Math.min(...failed.map((f) => f.from));
  const latest = tools
    .map((t) => t.suites
      .filter((s) => failed.some((f) => f.type === s.type))
      .map((s) => s.results.find((r) => !isOurOwnFailure(r)))
      .filter((r) => r !== undefined && r.executedAt > t.since && r.executedAt.getTime() >= from))
    .filter((results) => results.length > 0);
  const failing = latest.filter((results) => results.some((r) => r!.noAnswer)).length;
  return failing >= SAME_DAY_CONFIG.minToolsInOutage && failing * 2 > latest.length;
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

type ListingRecord = Pick<WaitingTool, "slug" | "createdAt" | "visible" | "lifecycleState" | "lastListingEvent" | "lastListingEventAt">;

/**
 * Whether this rule decides about a hidden tool at all: a new tool still in the
 * state onboarding leaves it in, or one this rule took off itself.
 *
 * The state does not say that a person took a tool off: an unpublish writes only
 * an event, and a restored tool is "validating" again. Only the events say it,
 * so this asks for a complete record (RECORD_COMPLETE_DAYS) of the time since
 * the tool was made, or since this rule's own takedown.
 */
export function isCovered(t: ListingRecord, now: Date): boolean {
  return !t.visible && isNewTool(t) && whyNotCovered(t, now) === null;
}

/** Why this rule does not decide about a hidden new tool; null when it does. */
export function whyNotCovered(t: ListingRecord, now: Date): string | null {
  const last = t.lastListingEvent;
  if (last !== null && last !== TAKEN_OFF) return `not this rule's to list: the last listing event is "${last}"`;
  if (!(last === null ? ["validating", "probation"] : ["active"]).includes(t.lifecycleState)) {
    return `not this rule's to list: its state is "${t.lifecycleState}"`;
  }
  const from = t.lastListingEventAt ?? madeOn(t);
  if (now.getTime() - from.getTime() < RECORD_COMPLETE_DAYS * 24 * 60 * 60_000) return null;
  return `hidden for ${RECORD_COMPLETE_DAYS} days or more, so a takedown by a person may have expired: a person must list it`;
}

/**
 * A hidden new tool the older job must leave alone: this rule decides about it,
 * or no takedown is on record although it is hidden. The older job would read
 * the second as "never listed" and sell it after a green week, without the real
 * call and even if a person had taken it off.
 */
export function olderJobMustSkip(t: ListingRecord, now: Date): boolean {
  return isNewTool(t) && (t.lastListingEvent === null || t.lastListingEvent.startsWith("promoted") || isCovered(t, now));
}

export type LaunchStep =
  | { action: "ignore" }
  | { action: "hold"; reason: string }
  | { action: "call"; reason: string }
  | { action: "launch"; reason: string };

export interface LaunchEvidence {
  suites: ScheduledSuite[];
  /** Why the tool is not tested with what was reviewed (lib/launch-review.ts); null when it is. */
  reviewProblem: string | null;
  /** When the version now running was first seen; null when it cannot be told. */
  versionSince: Date | null;
  /** When real calls were tried with this version, newest first. */
  calls: Array<{ at: Date; passed: boolean }>;
}

/** What to do with one hidden tool now. Every condition stands on its own. */
export function nextStep(t: WaitingTool, e: LaunchEvidence, now: Date): LaunchStep {
  if (!isCovered(t, now)) return { action: "ignore" };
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
  if (e.reviewProblem !== null) return hold(e.reviewProblem);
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
