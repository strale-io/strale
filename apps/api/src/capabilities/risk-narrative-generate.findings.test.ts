/**
 * What the fixed rules make of a check that ran and found something, when no
 * model wrote the summary. Before this, adverse media rated low or medium was
 * listed as passed, serious adverse media or a PEP match left the overall level
 * at "none" with "No risk indicators found", and a completed officer screen read
 * "could not be completed" because its `skipped` list was taken for a mark.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./risk-narrative-generate.js";
import "./officer-pep-screen.js";
import "./adverse-media-check.js";

const others = { "vat-validate": { valid: true }, "sanctions-check": { is_sanctioned: false } };

async function assess(checks: Record<string, unknown>) {
  const { output } = await getDirectExecutor("risk-narrative-generate")!({ check_results: { ...others, ...checks }, context: "kyb" });
  return output as {
    risk_level: string; risk_score: number; summary: string; passed_checks: string[];
    flags: Array<{ severity: string; finding: string; source_check: string }>;
  };
}

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("DILISENSE_API_KEY", "synthetic-test-key");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

/** The real executor's output, with the vendor's answer replaced. */
async function officerScreen(officers: string[], records: unknown[] = []) {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ timestamp: "2026-12-28T00:00:00Z", total_hits: records.length, found_records: records })));
  return (await getDirectExecutor("officer-pep-screen")!({ officers })).output;
}
async function adverseMedia(category: string, hits: number) {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    timestamp: "2026-12-28T00:00:00Z", total_hits: hits, news_exposures: { [category]: { category, hits, articles: [] } },
  })));
  return (await getDirectExecutor("adverse-media-check")!({ name: "Synthetic Company AB" })).output;
}

describe("adverse media in the assessment without a model", () => {
  it.each([
    ["political", 2, "low", 25],
    ["financial_crime", 1, "medium", 50],
    ["financial_crime", 12, "high", 75],
  ])("%s with %i hits is a %s finding, not a pass", async (category, hits, level, score) => {
    const media = await adverseMedia(category, hits);
    expect(media.risk_level).toBe(level);
    const out = await assess({ "adverse-media-check": media });
    expect(out).toMatchObject({ risk_level: level, risk_score: score, passed_checks: ["vat validate", "sanctions check"] });
    expect(out.flags).toEqual([expect.objectContaining({ source_check: "adverse-media-check", severity: level })]);
    expect(out.summary).toContain("1 of 3 checks flagged issues");
    expect(out.summary).not.toContain("No risk indicators");
  });

  it.each([
    ["HIGH", "high", 75],
    [" Critical ", "critical", 90],
    ["Medium", "medium", 50],
    ["LOW", "low", 25],
  ])("a level written as '%s' is the same finding", async (sent, level, score) => {
    const out = await assess({ "adverse-media-check": { risk_level: sent, total_hits: 3 } });
    expect(out).toMatchObject({ risk_level: level, risk_score: score, passed_checks: ["vat validate", "sanctions check"] });
    expect(out.flags).toEqual([expect.objectContaining({ source_check: "adverse-media-check", severity: level })]);
  });

  it.each([
    ["unacceptable", "critical", 90], ["extreme", "critical", 90], ["Severe", "critical", 90], ["very_high", "critical", 90],
    ["High Risk", "high", 75], ["risk level: high", "high", 75], ["elevated", "high", 75], ["medium-high", "high", 75],
    ["moderate", "medium", 50], ["Medium risk", "medium", 50],
  ])("'%s' from any check is a %s finding", async (sent, level, score) => {
    const out = await assess({ "eu-ai-act-classify": { risk_level: sent, system_type: "synthetic" } });
    expect(out).toMatchObject({ risk_level: level, risk_score: score, passed_checks: ["vat validate", "sanctions check"] });
    expect(out.flags).toEqual([expect.objectContaining({ source_check: "eu-ai-act-classify", severity: level })]);
  });

  // "unknown" is what the token and wallet checks answer when they could not tell.
  it.each(["unknown", "amber", "not low", "highest", 4, true, { score: 9 }])("%j as a level is for a person to read, not a pass", async (sent) => {
    const out = await assess({ "token-security-check": { risk_level: sent, token: "synthetic" } });
    expect(out).toMatchObject({ risk_level: "medium", risk_score: 50, passed_checks: ["vat validate", "sanctions check"] });
    expect(out.flags).toEqual([expect.objectContaining({
      source_check: "token-security-check", severity: "medium", recommendation: expect.stringContaining("Have a person read"),
    })]);
    expect(out.summary).not.toContain("No risk indicators");
  });

  it.each(["none", "minimal", "limited", "low", "Low Risk", "very low", "", null])("%j from a check that is not about news stays a pass", async (sent) => {
    const out = await assess({ "eu-ai-act-classify": { risk_level: sent, system_type: "synthetic" } });
    expect(out).toMatchObject({ risk_level: "none", risk_score: 0, flags: [] });
    expect(out.passed_checks).toContain("eu ai act classify");
  });

  it("without news it is a pass", async () => {
    const out = await assess({ "adverse-media-check": { risk_level: "none", total_hits: 0 } });
    expect(out).toMatchObject({ risk_level: "none", risk_score: 0, flags: [] });
    expect(out.passed_checks).toContain("adverse media check");
  });

  it("a low risk from another kind of check is still a pass", async () => {
    const out = await assess({ "ip-risk-score": { risk_level: "low", risk_score: 5 } });
    expect(out).toMatchObject({ risk_level: "none", flags: [] });
    expect(out.passed_checks).toContain("ip risk score");
  });
});

describe("PEP matches in the assessment without a model", () => {
  it("a contact who matched is medium, not none", async () => {
    const out = await assess({ "pep-check": { is_pep: true, match_count: 1 } });
    expect(out).toMatchObject({ risk_level: "medium", risk_score: 50, passed_checks: ["vat validate", "sanctions check"] });
    expect(out.summary).not.toContain("No risk indicators");
  });

  it("a completed officer screen without a match is a pass", async () => {
    const screen = await officerScreen(["Synthetic Person", "Example Officer"]);
    expect(screen.skipped).toEqual([]);
    const out = await assess({ "officer-pep-screen": screen });
    expect(out).toMatchObject({ risk_level: "none", risk_score: 0, flags: [] });
    expect(out.passed_checks).toContain("officer pep screen");
  });

  it("an officer who matched is medium", async () => {
    const screen = await officerScreen(["Synthetic Person"], [{ id: "x1", source_type: "PEP", source_id: "synthetic", name: "Synthetic Person", entity_type: "INDIVIDUAL" }]);
    expect(screen.any_pep).toBe(true);
    const out = await assess({ "officer-pep-screen": screen });
    expect(out).toMatchObject({ risk_level: "medium", risk_score: 50 });
    expect(out.flags).toEqual([expect.objectContaining({ severity: "medium", finding: "A company officer matched a Politically Exposed Person (PEP) list" })]);
  });

  it("a screen of only some officers is not a pass", async () => {
    const screen = await officerScreen(Array.from({ length: 30 }, (_, i) => `Synthetic Person${String.fromCharCode(65 + i % 26)}${i}`));
    expect(screen.all_people_screened).toBe(false);
    const out = await assess({ "officer-pep-screen": screen });
    expect(out).toMatchObject({ risk_level: "low", risk_score: 25 });
    expect(out.passed_checks).not.toContain("officer pep screen");
    expect(out.flags).toEqual([expect.objectContaining({ severity: "low", finding: "Not every officer the registry lists was screened for PEP status" })]);
  });

  it("officers left out are named beside a match too", async () => {
    const out = await assess({ "officer-pep-screen": { any_pep: true, all_people_screened: false, skipped: [] } });
    expect(out.risk_level).toBe("medium");
    expect(out.flags.map((f) => f.severity)).toEqual(["medium", "low"]);
  });

  it.each([
    [{ skipped: true }], [{ skipped: "no officers" }], [{ skipped: ["no officers"] }], [{ skipped: { reason: "no officers" } }], [{ unavailable: true }],
  ])("a screen that did not run (%j) is still not completed", async (mark) => {
    const out = await assess({ "officer-pep-screen": { ...mark, reason: "Missing input" } });
    expect(out.flags).toEqual([expect.objectContaining({ finding: "officer pep screen could not be completed", source_check: "officer-pep-screen" })]);
    expect(out.passed_checks).not.toContain("officer pep screen");
  });
});

it("a sanctions check the bundle withheld is not a passed one", async () => {
  const out = await assess({ "sanctions-check": { unavailable: true, platform_withheld: true, reason: "Withheld" } });
  expect(out).toMatchObject({ risk_level: "low", passed_checks: ["vat validate"] });
  expect(out.flags).toEqual([expect.objectContaining({ source_check: "sanctions-check", finding: "sanctions check could not be completed" })]);
});

it.each(["french-insolvency-check", "fr-bodacc-lookup"])("a withheld %s leaves insolvency unchecked, whatever a model would write", async (check) => {
  const out = await assess({ [check]: { unavailable: true, platform_withheld: true, reason: "Withheld" } });
  expect(out).toMatchObject({ risk_level: "medium", risk_score: 50, passed_checks: ["vat validate", "sanctions check"] });
  expect(out.flags).toEqual([expect.objectContaining({ source_check: check })]);
  vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-test-key");
  const model = vi.fn(async () => Response.json({}));
  vi.stubGlobal("fetch", model);
  expect(await assess({ [check]: { unavailable: true, reason: "Withheld" } })).toMatchObject({ risk_level: "medium" });
  expect(model).not.toHaveBeenCalled();
});

it("a medium risk from another kind of check is a finding", async () => {
  const out = await assess({ "ip-risk-score": { risk_level: "medium" } });
  expect(out).toMatchObject({ risk_level: "medium", passed_checks: ["vat validate", "sanctions check"] });
});

describe("the overall level with several findings", () => {
  it("is that of the most serious one, in either order", async () => {
    const media = { risk_level: "high", total_hits: 12 }, pep = { is_pep: true };
    for (const checks of [{ "adverse-media-check": media, "pep-check": pep }, { "pep-check": pep, "adverse-media-check": media }]) {
      expect(await assess(checks)).toMatchObject({ risk_level: "high", risk_score: 75, summary: expect.stringContaining("2 of 4 checks flagged issues") });
    }
  });

  it("is not lowered by a finding when more checks failed", async () => {
    const bad = { valid: false };
    const out = await assess({ "pep-check": { is_pep: true }, "iban-validate": bad, "email-validate": bad, "invoice-validate": bad, "bank-bic-lookup": bad });
    expect(out).toMatchObject({ risk_level: "critical", risk_score: 90 });
  });
});
