/**
 * The risk summary must not describe a check that never ran as clean: one the
 * bundle skipped because no company name was found, one that was withheld, or
 * one that failed. It must also say when the name that was checked is not
 * confirmed by the register (lib/solution-executor.ts writes both markers).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { messagesCreate } = vi.hoisted(() => ({ messagesCreate: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create: messagesCreate }; } }));

import { getDirectExecutor } from "./index.js";
import "./risk-narrative-generate.js";

const NO_NAME = { skipped: true, reason: "No name was found for the number that was sent, so nothing was screened or looked up", no_name: true };
const REGISTER_DOWN = { error: "The register is closed." };
const UNCONFIRMED = { is_sanctioned: false, checked_name: { value: "Example GmbH", confirmed_by_register: false, note: "The register did not confirm this name." } };
const DOMAIN = { "domain-reputation": { risk_level: "low" } };

const CLEAN = {
  risk_level: "none", risk_score: 0, summary: "No risk indicators found in the sources consulted.", flags: [],
  passed_checks: ["domain-reputation"], checks_performed: 3, data_sources_consulted: ["domain-reputation", "sanctions-check"],
};
const reply = (answer: object) => messagesCreate.mockResolvedValueOnce({
  stop_reason: "end_turn", model: "resolved-model", content: [{ type: "text", text: JSON.stringify(answer) }],
});
const run = (check_results: Record<string, unknown>) =>
  getDirectExecutor("risk-narrative-generate")!({ check_results, context: "kyb" }) as Promise<{ output: any; provenance: any }>;

beforeEach(() => {
  messagesCreate.mockReset();
  process.env.ANTHROPIC_API_KEY = "test-key";
});

describe("a name check that had no name", () => {
  it("is assessed without the model, never as passed, and never as no risk", async () => {
    reply(CLEAN);
    const { output, provenance } = await run({ ...DOMAIN, "german-company-data": { status: "active" }, "sanctions-check": NO_NAME });
    expect(messagesCreate).not.toHaveBeenCalled();
    expect(provenance).toMatchObject({ source: "algorithmic-fallback", fallback_reason: "name_checks_not_completed" });
    expect(output).toMatchObject({ risk_level: "medium", risk_score: 50, checks_performed: 2 });
    expect(output.summary).toContain("No name was found to check, so these checks did not run: sanctions check.");
    expect(output.passed_checks).not.toContain("sanctions check");
    expect(output.data_sources_consulted).toEqual(["domain-reputation", "german-company-data"]);
    expect(output.flags).toEqual([{
      source_check: "sanctions-check", severity: "medium", finding: "sanctions check could not be completed",
      recommendation: `${NO_NAME.reason}. Send the registered name of the company.`,
    }]);
  });

  it("does not lower a level that a finding set", async () => {
    const { output } = await run({ "german-company-data": REGISTER_DOWN, "sanctions-check": NO_NAME, "adverse-media-check": NO_NAME, "ssl-check": { valid: false } });
    expect(output).toMatchObject({ risk_level: "high", risk_score: 75 });
    expect(output.summary).toMatch(/^1 of the 1 answered checks flagged issues/);
  });
});

describe("a name the register did not confirm", () => {
  const results = { ...DOMAIN, "german-company-data": REGISTER_DOWN, "sanctions-check": UNCONFIRMED };
  const flag = {
    source_check: "sanctions-check", severity: "medium", finding: "The register did not confirm the name used for: sanctions check",
    recommendation: "Compare the name with the official register before relying on these results.",
  };

  it("is said in the model's answer", async () => {
    reply(CLEAN);
    const { output, provenance } = await run(results);
    expect(provenance.source).toBe("claude-sonnet");
    expect(output.summary).toBe(`${CLEAN.summary} These checks could not be completed: german company data. The register did not confirm the name that was checked.`);
    expect(output.flags).toEqual([flag]);
    expect(output).toMatchObject({ risk_level: "low", risk_score: 25 });
  });

  it("is said in the assessment without a model, also when every check answered", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const { output } = await run({ ...DOMAIN, "sanctions-check": UNCONFIRMED });
    expect(output.summary).toMatch(/The register did not confirm the name that was checked\.$/);
    expect(output.flags).toEqual([flag]);
    expect(output).toMatchObject({ risk_level: "low", risk_score: 25 });
  });

  it("changes nothing when the register gave the name", async () => {
    reply(CLEAN);
    const { output } = await run({ ...DOMAIN, "sanctions-check": { is_sanctioned: false } });
    expect(output).toMatchObject({ summary: CLEAN.summary, flags: [], risk_level: "none", risk_score: 0, checks_performed: 2 });
  });
});

describe("an officer check that had no names", () => {
  const NO_PEOPLE = { skipped: true, no_name: true, reason: "The register gave no names of the people who run the company, so nobody was screened" };

  it("is not completed: at least medium, without the model", async () => {
    reply(CLEAN);
    const { output, provenance } = await run({ ...DOMAIN, "sanctions-check": { is_sanctioned: false }, "officer-pep-screen": NO_PEOPLE });
    expect(messagesCreate).not.toHaveBeenCalled();
    expect(provenance.fallback_reason).toBe("name_checks_not_completed");
    expect(output).toMatchObject({ risk_level: "medium", risk_score: 50 });
    expect(output.summary).toContain("so these checks did not run: officer pep screen.");
    expect(output.flags).toEqual([{
      source_check: "officer-pep-screen", severity: "medium", finding: "officer pep screen could not be completed",
      recommendation: `${NO_PEOPLE.reason}. Look up who runs the company, and check each person with pep-check.`,
    }]);
  });
});

/** A check that was skipped because the caller did not send what it needs. */
const NOT_ASKED = { skipped: true, reason: "All required inputs were not provided" };
const OPEN_CHECKS = { "vat-validate": NOT_ASKED, "ssl-check": NOT_ASKED };
const NOT_RUN = "These checks did not run: vat validate, ssl check.";

describe("a check that did not run for lack of input", () => {
  it.each(["with the model", "without it"])("is named apart and changes neither level nor score, %s", async (how) => {
    if (how === "with the model") reply({ ...CLEAN, passed_checks: ["domain-reputation"] });
    else delete process.env.ANTHROPIC_API_KEY;
    const { output } = await run({ ...DOMAIN, "sanctions-check": { is_sanctioned: false }, ...OPEN_CHECKS });
    expect(output).toMatchObject({ risk_level: "none", risk_score: 0, flags: [], checks_performed: 2 });
    expect(output.summary).toContain(NOT_RUN);
    expect(output.summary).not.toMatch(/flagged|All \d/);
  });

  it("does not hide a finding, and is not counted in the sentence about it", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const { output } = await run({ ...DOMAIN, "sanctions-check": { is_sanctioned: true }, ...OPEN_CHECKS });
    expect(output).toMatchObject({ risk_level: "critical", risk_score: 90 });
    expect(output.summary).toMatch(/^1 of the 2 answered checks flagged issues/);
    expect(output.summary).toContain(NOT_RUN);
  });
});

describe("a check that failed", () => {
  it.each<[string, Record<string, unknown>, string]>([
    ["sanctions, failed", { "sanctions-check": { error: "The source is closed." } }, "sanctions check"],
    ["PEP, failed", { "officer-pep-screen": { error: "The source is closed." } }, "officer pep screen"],
    ["adverse media, withheld", { "adverse-media-check": { unavailable: true, reason: "withheld" } }, "adverse media check"],
  ])("a name check is described by the fixed rules, at least medium: %s", async (_label, results, name) => {
    reply({ ...CLEAN, summary: "The company was screened against all lists with no matches." });
    const { output, provenance } = await run({ ...DOMAIN, ...results });
    expect(messagesCreate).not.toHaveBeenCalled();
    expect(provenance.fallback_reason).toBe("name_checks_not_completed");
    expect(output).toMatchObject({ risk_level: "medium", risk_score: 50, passed_checks: ["domain reputation"] });
    expect(output.summary).toBe("Each of the 1 answered checks passed for entity verification. No risk indicators found in the sources consulted. " +
      `These checks could not be completed: ${name}.`);
  });

  it("another check is no finding, but the level is not none", async () => {
    reply(CLEAN);
    const { output, provenance } = await run({ ...DOMAIN, "ssl-check": { error: "timeout" } });
    expect(provenance.source).toBe("claude-sonnet");
    expect(output).toMatchObject({ risk_level: "low", risk_score: 25 });
    expect(output.summary).toBe(`${CLEAN.summary} These checks could not be completed: ssl check.`);
  });

  it("says so when no check answered", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const { output } = await run({ "ssl-check": { error: "timeout" }, "vat-validate": NOT_ASKED });
    expect(output).toMatchObject({ risk_level: "medium", risk_score: 50, passed_checks: [] });
    expect(output.summary).toMatch(/^No check gave an answer during entity verification\./);
  });
});

describe("the checks a model lists as passed", () => {
  it.each<[string, string[], string[]]>([
    ["exact keys", ["domain-reputation", "sanctions-check", "vat-validate"], ["domain-reputation", "sanctions-check"]],
    ["keys in words", ["Sanctions check", "SSL check"], ["Sanctions check"]],
    ["words that name no check", ["VAT validation", "SSL certificate check", "sanctions-check"], ["sanctions-check"]],
  ])("loses only the wrong entries, the answer is kept: %s", async (_label, passed_checks, kept) => {
    reply({ ...CLEAN, passed_checks });
    const { output, provenance } = await run({ ...DOMAIN, "sanctions-check": { is_sanctioned: false }, ...OPEN_CHECKS });
    expect(provenance.source).toBe("claude-sonnet");
    expect(output.passed_checks).toEqual(kept);
  });

  it("stay as written when every check answered", async () => {
    reply({ ...CLEAN, passed_checks: ["Sanctions screening", "The domain has a good reputation"] });
    const { output } = await run({ ...DOMAIN, "sanctions-check": { is_sanctioned: false } });
    expect(output.passed_checks).toEqual(["Sanctions screening", "The domain has a good reputation"]);
  });

  it("the counts and sources hold only checks that were started", async () => {
    reply({ ...CLEAN, data_sources_consulted: ["domain-reputation", "vat-validate", "lei-lookup"] });
    const { output } = await run({ ...DOMAIN, "vat-validate": { skipped: true, reason: "x" }, "lei-lookup": { error: "x" } });
    expect(output).toMatchObject({ checks_performed: 2, data_sources_consulted: ["domain-reputation", "lei-lookup"] });
  });
});

describe("what a model writes about a name check that did not run", () => {
  const RESULTS = { ...DOMAIN, "sanctions-check": { is_sanctioned: false }, "officer-pep-screen": { any_pep: false }, "pep-check": NOT_ASKED };
  const GAP = "These checks did not run: pep check.";
  const flag = (severity: string, finding: string, source_check: string, recommendation?: string) => ({ severity, finding, source_check, ...(recommendation && { recommendation }) });

  it.each([
    "No matches on sanctions or PEP lists.", "The contact person is not politically exposed.", "All automated checks passed.",
    "The company was screened against all lists.", "Nobody holds public office.", "The contact person raises no concern.",
  ])("a summary about it is replaced by one that counts: %s", async (summary) => {
    reply({ ...CLEAN, summary });
    const { output, provenance } = await run(RESULTS);
    expect(provenance.source).toBe("claude-sonnet");
    expect(output.summary).toBe(`Each of the 3 answered checks passed for entity verification. No risk indicators found in the sources consulted. ${GAP}`);
    expect(output).toMatchObject({ risk_level: "none", risk_score: 0, flags: [] });
  });

  it("the replaced summary counts the findings that are kept", async () => {
    const kept = flag("medium", "The domain is new", "domain-reputation");
    reply({ ...CLEAN, risk_level: "medium", risk_score: 40, summary: "The domain is new. No PEP matches.", flags: [kept] });
    const { output } = await run(RESULTS);
    expect(output.summary).toBe(`1 of the 3 answered checks flagged issues during entity verification. Manual review is recommended before proceeding. ${GAP}`);
    expect(output).toMatchObject({ risk_level: "medium", flags: [kept] });
  });

  it.each([
    ["cites it", flag("info", "The contact person was not found on any list.", "pep-check")],
    ["cites another check", flag("info", "No sanctions or PEP matches.", "sanctions-check")],
    ["in the advice", flag("low", "The domain is new.", "domain-reputation", "No PEP matches, so no further check is needed.")],
  ])("a remark about it is left out, the rest is kept: %s", async (_label, remark) => {
    const kept = flag("info", "The domain has a normal reputation.", "domain-reputation");
    reply({ ...CLEAN, flags: [remark, kept] });
    const { output, provenance } = await run(RESULTS);
    expect(provenance.source).toBe("claude-sonnet");
    expect(output.flags).toEqual([kept]);
    expect(output.summary).toBe(`${CLEAN.summary} ${GAP}`);
  });

  it.each([
    ["a finding about it", { flags: [flag("medium", "The contact person is a PEP.", "pep-check")] }],
    ["a finding with another source", { flags: [flag("high", "A politically exposed person was found.", "domain-reputation")] }],
    ["a level that only its summary explains", { risk_level: "medium", risk_score: 50, summary: "A PEP match needs review." }],
  ])("the fixed rules replace the answer: %s", async (_label, answer) => {
    reply({ ...CLEAN, ...answer });
    const { output, provenance } = await run(RESULTS);
    expect(provenance.fallback_reason).toBe("llm_unrun_check");
    expect(output).toMatchObject({ risk_level: "none", flags: [], passed_checks: ["domain reputation", "sanctions check", "officer pep screen"] });
    expect(output.summary).toContain(GAP);
  });

  it("a finding from the officer check stays, also when nobody checked the contact person", async () => {
    const officer = flag("medium", "An officer matched a list of politically exposed persons (PEP).", "officer-pep-screen");
    reply({ ...CLEAN, risk_level: "medium", risk_score: 45, summary: "One officer needs review.", flags: [officer] });
    const { output, provenance } = await run({ ...RESULTS, "officer-pep-screen": { any_pep: true } });
    expect(provenance.source).toBe("claude-sonnet");
    expect(output).toMatchObject({ risk_level: "medium", flags: [officer], summary: `One officer needs review. ${GAP}` });
  });

  it("changes nothing when each name check answered", async () => {
    const answer = { ...CLEAN, summary: "All automated checks passed. No matches on sanctions or PEP lists.", flags: [flag("info", "No PEP match.", "pep-check")] };
    reply(answer);
    const { output } = await run({ ...RESULTS, "pep-check": { is_pep: false } });
    expect(output).toMatchObject({ summary: answer.summary, flags: answer.flags });
  });

  it.each(["skipped", "failed"])("another check that %s may be described, but a flag must rest on a check that was started", async (how) => {
    reply({ ...CLEAN, summary: "The VAT number was not checked.", flags: [flag("info", "No VAT number was sent.", "vat-validate")] });
    const { output } = await run({ ...DOMAIN, "vat-validate": how === "skipped" ? NOT_ASKED : { error: "timeout" } });
    expect(output.summary).toMatch(/^The VAT number was not checked\./);
    expect(output.flags).toHaveLength(how === "skipped" ? 0 : 1);
  });
});
