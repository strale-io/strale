/** The same-day launch rule (DEC-20270102-B), one condition at a time. */
import { describe, expect, it } from "vitest";
import {
  failedTwiceInARow, isCovered, isNewTool, isOurOwnFailure, nextStep, NEW_TOOLS_SINCE, passesInARow, TAKEN_OFF,
  type LaunchEvidence, type SuiteResult, type WaitingTool,
} from "./same-day-launch.js";

const NOW = new Date("2027-01-10T12:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const result = (minutes: number, passed = true, failureReason: string | null = null): SuiteResult =>
  ({ passed, executedAt: ago(minutes), failureReason, failureClassification: null });
const rounds = (...marks: boolean[]) => marks.map((ok, i) => result(10 + i * 60, ok, ok ? null : "wrong answer"));
const LONG_AGO = ago(10_000);

const tool: WaitingTool = {
  slug: "a-new-tool", createdAt: new Date("2027-01-05T00:00:00Z"), isActive: true, visible: false,
  lifecycleState: "validating", deactivationReason: null, marketplaceEligible: true, maintenanceClass: "free-stable-api",
  sourceTerms: "permitted", breakerState: null, lastListingEvent: null, lastListingEventAt: null,
};
const ready: LaunchEvidence = {
  suites: [
    { id: "1", name: "known_answer", results: rounds(true, true, true) },
    { id: "2", name: "negative", results: rounds(true, true, true) },
  ],
  versionSince: LONG_AGO,
  calls: [{ at: ago(5), passed: true }],
};
const step = (t: Partial<WaitingTool> = {}, e: Partial<LaunchEvidence> = {}) => nextStep({ ...tool, ...t }, { ...ready, ...e }, NOW).action;
const suites = (...results: SuiteResult[][]) => results.map((r, i) => ({ id: `${i}`, name: `test ${i}`, results: r }));

describe("going on sale", () => {
  it("launches when every test has three passes and the real call succeeded", () => expect(step()).toBe("launch"));
  it("asks for the real call only when the tests are done", () => {
    expect(step({}, { calls: [] })).toBe("call");
    expect(step({}, { calls: [], suites: suites(rounds(true, true)) })).toBe("hold");
  });
  it.each<[string, SuiteResult[][]]>([
    ["one test has two passes", [rounds(true, true, true), rounds(true, true)]],
    ["one test never ran", [rounds(true, true, true), []]],
    ["the latest result of one test is a failure", [rounds(true, true, true), rounds(false, true, true, true)]],
    ["a failure sits among the latest three", [rounds(true, true, false, true, true)]],
    ["three passes came within a minute", [[result(10), result(10.3), result(10.6)]]],
    ["there are no scheduled tests", []],
  ])("holds when %s", (_why, s) => expect(step({}, { suites: suites(...s) })).toBe("hold"));

  it("does not count passes from before the version changed", () => expect(step({}, { versionSince: ago(100) })).toBe("hold"));
  it("does not count a real call from before the version changed", () => {
    const old = suites([result(1), result(40), result(80)]);
    expect(step({}, { versionSince: ago(90), suites: old, calls: [{ at: ago(95), passed: true }] })).toBe("call");
  });
  it("holds when the version is unknown", () => expect(step({}, { versionSince: null })).toBe("hold"));
  it("holds after a failed call, and tries again after an hour, four times a day", () => {
    const failed = (...m: number[]) => ({ calls: m.map((x) => ({ at: ago(x), passed: false })) });
    expect(step({}, failed(30))).toBe("hold");
    expect(step({}, failed(70))).toBe("call");
    expect(step({}, failed(70, 140, 210, 280))).toBe("hold");
  });
  it.each<[string, Partial<WaitingTool>]>([
    ["switched off", { isActive: false }],
    ["deactivated with a reason", { deactivationReason: "terms" }],
    ["not marketplace eligible", { marketplaceEligible: false }],
    ["terms that forbid resale", { sourceTerms: "not_permitted" }],
    ["no terms record", { sourceTerms: "unrecorded" }],
    ["an open breaker", { breakerState: "open" }],
    ["a class that needs a person", { maintenanceClass: "scraping-fragile-target" }],
  ])("holds a tool with %s", (_why, t) => expect(step(t)).toBe("hold"));
});

describe("which hidden tools it may touch", () => {
  const old = { slug: "german-company-data", createdAt: new Date("2026-05-01") };
  it.each<[string, Partial<WaitingTool>]>([
    ["an older tool, whatever its record says", old],
    ["an older tool that says this rule took it off", { ...old, lifecycleState: "active", lastListingEvent: TAKEN_OFF }],
    ["a new tool a person took off", { lifecycleState: "active", lastListingEvent: "Unpublished by admin" }],
    ["a new tool the quality floor took off", { lifecycleState: "active", lastListingEvent: "quarantined" }],
    ["a new tool hidden while its newest record is a launch", { lifecycleState: "active", lastListingEvent: "promoted" }],
    ["a new tool whose takedown record has expired", { lifecycleState: "active" }],
    ["a tool this rule took off and someone suspended since", { lifecycleState: "suspended", lastListingEvent: TAKEN_OFF }],
    ["a suspended new tool", { lifecycleState: "suspended" }],
    ["a tool on sale", { visible: true }],
  ])("ignores %s", (_why, t) => expect(step(t)).toBe("ignore"));

  it("covers the 15 waiting tools whatever their age, and every tool added from the decision on", () => {
    expect(isNewTool({ slug: "fda-safety-search", createdAt: new Date("2026-09-06") })).toBe(true);
    expect(isNewTool({ slug: "x", createdAt: NEW_TOOLS_SINCE })).toBe(true);
    expect(isNewTool({ slug: "x", createdAt: new Date(NEW_TOOLS_SINCE.getTime() - 1) })).toBe(false);
  });
  it("covers a tool it took off itself, on evidence from after the takedown only", () => {
    const off = { lifecycleState: "active", lastListingEvent: TAKEN_OFF };
    expect(isCovered({ ...tool, ...off })).toBe(true);
    expect(step({ ...off, lastListingEventAt: ago(1000) })).toBe("launch");
    expect(step({ ...off, lastListingEventAt: ago(60) })).toBe("hold");
  });
});

describe("coming off sale", () => {
  const ours = { ...result(5, false, "Capability 'x' has exhausted its daily test budget (free_quota, quota_cap=5). Customer traffic is unaffected.") };
  it("needs the same test to fail twice in a row", () => {
    expect(failedTwiceInARow(rounds(false, true, false), LONG_AGO)).toBe(false);
    expect(failedTwiceInARow(rounds(false), LONG_AGO)).toBe(false);
    expect(failedTwiceInARow(rounds(false, false, true), LONG_AGO)).toBe(true);
  });
  it("does not count failures from before it went on sale", () => expect(failedTwiceInARow(rounds(false, false), ago(30))).toBe(false));
  it("does not count a failure of our own machinery, and does not let one hide a real pair", () => {
    expect(isOurOwnFailure(ours)).toBe(true);
    expect(failedTwiceInARow([ours, ...rounds(false)], LONG_AGO)).toBe(false);
    expect(failedTwiceInARow([ours, ...rounds(false, false)], LONG_AGO)).toBe(true);
    expect(passesInARow([ours, ...rounds(true, true, true)], LONG_AGO)).toBe(3);
  });
});
