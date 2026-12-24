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

const NO_NAME = { skipped: true, reason: "No name was found, so nothing was screened or looked up. Send the registered name of the company", no_name: true };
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
  it.each(["with the model", "without it"])("is never passed and never no risk, %s", async (how) => {
    if (how === "with the model") reply(CLEAN);
    else delete process.env.ANTHROPIC_API_KEY;
    const { output, provenance } = await run({ ...DOMAIN, "german-company-data": { status: "active" }, "sanctions-check": NO_NAME });
    expect(provenance.source).toBe(how === "with the model" ? "claude-sonnet" : "algorithmic-fallback");
    expect(output).toMatchObject({ risk_level: "medium", risk_score: 50, checks_performed: 2 });
    expect(output.summary).toBe("The entity verification is not complete: 2 of 3 checks gave an answer. Manual review is recommended before proceeding. No name was found to check, so these checks did not run: sanctions check.");
    expect(output.passed_checks).not.toContain("sanctions check");
    expect(output.data_sources_consulted).toEqual(["domain-reputation", "german-company-data"]);
    expect(output.flags).toEqual([{
      source_check: "sanctions-check", severity: "medium", finding: "sanctions check could not be completed",
      recommendation: `${NO_NAME.reason}.`,
    }]);
  });

  it("does not lower a level that a finding set", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const { output } = await run({ "german-company-data": REGISTER_DOWN, "sanctions-check": NO_NAME, "adverse-media-check": NO_NAME, "ssl-check": { valid: false } });
    expect(output).toMatchObject({ risk_level: "high", risk_score: 75 });
    expect(output.summary).toMatch(/^The only answered check flagged issues during entity verification\./);
  });
});

describe("a name the register did not confirm", () => {
  const results = { ...DOMAIN, "german-company-data": REGISTER_DOWN, "sanctions-check": UNCONFIRMED };
  const flag = {
    source_check: "sanctions-check", severity: "medium", finding: "The register did not confirm the name used for: sanctions check",
    recommendation: "Compare the name with the official register before relying on these results.",
  };

  const NOTHING_CLEAN = /passed|no risk|no match|not listed|sanctions lists/i;

  it("takes the place of the model's text, and the check is not a passed one", async () => {
    reply({ ...CLEAN, summary: "No matches on sanctions lists. No risk indicators found.", passed_checks: ["domain-reputation", "sanctions-check"] });
    const { output, provenance } = await run(results);
    expect(provenance.source).toBe("claude-sonnet");
    expect(output.summary).toBe("The entity verification is not complete: 2 of 3 checks gave an answer. Manual review is recommended before proceeding. " +
      "These checks could not be completed: german company data. The register did not confirm the name that was checked.");
    expect(output.passed_checks).toEqual(["domain reputation"]);
    expect(output.flags).toEqual([expect.objectContaining({ source_check: "german-company-data", severity: "low", finding: "german company data could not be completed" }), flag]);
    expect(output).toMatchObject({ risk_level: "medium", risk_score: 50 });
  });

  it("is said in the assessment without a model, also when every check answered", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const { output } = await run({ ...DOMAIN, "sanctions-check": UNCONFIRMED });
    expect(output.summary).toBe("The entity verification is not complete. Manual review is recommended before proceeding. The register did not confirm the name that was checked.");
    expect(output.flags).toEqual([flag]);
    expect(output).toMatchObject({ risk_level: "medium", risk_score: 50, passed_checks: ["domain reputation"] });
  });

  it.each(["with the model", "without it"])("no check of the name reads as clean, and nothing in the text does, %s", async (how) => {
    const checked_name = UNCONFIRMED.checked_name;
    if (how === "with the model") reply({ ...CLEAN, summary: "All checks passed. No matches on sanctions lists.", passed_checks: ["sanctions-check", "lei-lookup", "adverse-media-check"] });
    else delete process.env.ANTHROPIC_API_KEY;
    const { output } = await run({
      "german-company-data": REGISTER_DOWN, "sanctions-check": UNCONFIRMED, "lei-lookup": { found: true, checked_name }, "adverse-media-check": { risk_level: "none", total_hits: 0, checked_name },
    });
    expect(output).toMatchObject({ risk_level: "medium", risk_score: 50, passed_checks: [] });
    expect(output.summary).not.toMatch(NOTHING_CLEAN);
    expect(output.summary).toMatch(/^The entity verification is not complete: 3 of 4 checks gave an answer\./);
  });

  it("a match on such a name is still a finding, and a higher level of the model stays", async () => {
    reply({ ...CLEAN, risk_level: "high", risk_score: 80 });
    const { output } = await run({ ...DOMAIN, "sanctions-check": UNCONFIRMED });
    expect(output).toMatchObject({ risk_level: "high", risk_score: 80 });
    expect(output.summary).toMatch(/^The overall risk for entity verification was rated high, although no single check was flagged\./);
    delete process.env.ANTHROPIC_API_KEY;
    const { output: match } = await run({ ...DOMAIN, "sanctions-check": { ...UNCONFIRMED, is_sanctioned: true } });
    expect(match).toMatchObject({ risk_level: "critical", risk_score: 90, passed_checks: ["domain reputation"] });
    expect(match.summary).toMatch(/^1 of the 2 answered checks flagged issues/);
  });

  it("names every check of such a name, not only the first", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const { checked_name } = UNCONFIRMED;
    const { output } = await run({ ...DOMAIN, "sanctions-check": UNCONFIRMED, "lei-lookup": { found: true, checked_name }, "adverse-media-check": { risk_level: "none", total_hits: 0, checked_name } });
    expect(output.flags).toEqual([{ ...flag, finding: "The register did not confirm the name used for: sanctions check, lei lookup, adverse media check" }]);
  });

  it("changes nothing when the register gave the name", async () => {
    reply(CLEAN);
    const { output } = await run({ ...DOMAIN, "sanctions-check": { is_sanctioned: false } });
    expect(output).toMatchObject({ summary: CLEAN.summary, flags: [], risk_level: "none", risk_score: 0, checks_performed: 2 });
  });
});

describe("an officer check that had no names", () => {
  const NO_PEOPLE = { skipped: true, no_name: true, reason: "The register gave no names of the people who run the company, so nobody was screened. Look up who runs the company, and check each person with pep-check" };

  it("is not completed: at least medium, whatever the model says", async () => {
    reply(CLEAN);
    const { output } = await run({ ...DOMAIN, "sanctions-check": { is_sanctioned: false }, "officer-pep-screen": NO_PEOPLE });
    expect(output).toMatchObject({ risk_level: "medium", risk_score: 50 });
    expect(output.summary).toContain("so these checks did not run: officer pep screen.");
    expect(output.flags).toEqual([{
      source_check: "officer-pep-screen", severity: "medium", finding: "officer pep screen could not be completed",
      recommendation: `${NO_PEOPLE.reason}.`,
    }]);
  });
});

describe("a name check that answered, but not about everyone or with nothing in it", () => {
  it.each<[string, string, Record<string, unknown>, RegExp]>([
    ["some officers not screened", "officer-pep-screen", { any_pep: false, all_people_screened: false, unscreened_count: 3 }, /^Not every officer/],
    ["an empty sanctions answer", "sanctions-check", {}, /returned no data$/],
    ["an empty PEP answer", "pep-check", {}, /returned no data$/],
  ])("the text is not the model's: %s", async (_label, check, result, finding) => {
    reply({ ...CLEAN, summary: "No matches on sanctions or PEP lists. All checks passed.", passed_checks: [check, "Officer screening"] });
    const { output, provenance } = await run({ ...DOMAIN, [check]: result });
    expect(provenance.source).toBe("claude-sonnet");
    expect(output.summary).toBe("1 of the 2 answered checks flagged issues during entity verification. Manual review is recommended before proceeding.");
    expect(output).toMatchObject({ risk_level: "low", risk_score: 25, passed_checks: ["domain reputation"], note: expect.stringContaining("not by AI") });
    expect(output.flags).toEqual([expect.objectContaining({ source_check: check, severity: "low", finding: expect.stringMatching(finding) })]);
  });

  it("an empty answer of another check leaves the model's text", async () => {
    reply(CLEAN);
    const { output } = await run({ ...DOMAIN, "ssl-check": {} });
    expect(output).toMatchObject({ risk_level: "low", summary: CLEAN.summary });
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
    const { output } = await run({ ...DOMAIN, ...results });
    expect(output).toMatchObject({ risk_level: "medium", risk_score: 50, passed_checks: ["domain reputation"] });
    expect(output.summary).toBe("The entity verification is not complete: 1 of 2 checks gave an answer. Manual review is recommended before proceeding. " +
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

describe("the sentence that counts", () => {
  it.each<[string, Record<string, unknown>, string]>([
    ["one check, clean", DOMAIN, "The automated check passed for entity verification. No risk indicators found in the sources consulted."],
    ["one answer, clean", { ...DOMAIN, "vat-validate": NOT_ASKED }, "The only answered check passed for entity verification. No risk indicators found in the sources consulted. These checks did not run: vat validate."],
    ["one check, a finding", { "ssl-check": { valid: false } }, "The only answered check flagged issues during entity verification. Manual review is recommended before proceeding."],
    ["one check that had no name", { "sanctions-check": NO_NAME, ...DOMAIN }, "The entity verification is not complete: 1 of 2 checks gave an answer. Manual review is recommended before proceeding. No name was found to check, so these checks did not run: sanctions check."],
    ["one check, name not confirmed", { "sanctions-check": UNCONFIRMED }, "The entity verification is not complete. Manual review is recommended before proceeding. The register did not confirm the name that was checked."],
    ["two checks, clean", { ...DOMAIN, "ssl-check": { valid: true } }, "All 2 automated checks passed for entity verification. No risk indicators found in the sources consulted."],
  ])("%s", async (_label, results, summary) => {
    delete process.env.ANTHROPIC_API_KEY;
    expect((await run(results)).output.summary).toBe(summary);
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

describe("a model's answer when a name check gave no answer", () => {
  const RESULTS = { ...DOMAIN, "sanctions-check": { is_sanctioned: false }, "officer-pep-screen": { any_pep: false }, "pep-check": NOT_ASKED };
  const GAP = "These checks did not run: pep check.";
  const flag = (severity: string, finding: string, source_check: string, recommendation?: string) => ({ severity, finding, source_check, ...(recommendation && { recommendation }) });

  /** The model's words are not judged: each of these is a finding from a check that answered. */
  it.each([
    ["the advice names the missing check", flag("high", "The domain was registered five days ago.", "domain-reputation", "Run a PEP check on the contact person before paying.")],
    ["the finding uses its words", flag("high", "Media reports link the company to a politically exposed person in public office.", "adverse-media-check")],
    ["another name check's own hit", flag("medium", "An officer matched a list of politically exposed persons (PEP).", "officer-pep-screen")],
  ])("keeps a finding that cites a check that answered: %s", async (_label, finding) => {
    reply({ ...CLEAN, risk_level: finding.severity, risk_score: finding.severity === "high" ? 80 : 55, summary: "One point needs review.", flags: [finding] });
    const { output, provenance } = await run({ ...RESULTS, "adverse-media-check": { risk_level: "none", total_hits: 0 } });
    expect(provenance.source).toBe("claude-sonnet");
    expect(output.flags).toEqual([finding]);
    expect(output).toMatchObject({ risk_level: finding.severity, risk_score: finding.severity === "high" ? 80 : 55 });
    expect(output.summary).toBe(`1 of the 4 answered checks flagged issues during entity verification. Manual review is recommended before proceeding. ${GAP}`);
    expect(output.passed_checks).toHaveLength(3);
    expect(output.passed_checks).not.toContain(finding.source_check.replace(/-/g, " "));
  });

  it.each([
    "No matches on sanctions or PEP lists.", "The contact person raises no concern.", "The screening found nothing.", "Nobody holds public office.",
  ])("writes the summary and the passed checks from the results, not from the model: %s", async (summary) => {
    reply({ ...CLEAN, summary, passed_checks: ["pep-check"] });
    const { output } = await run(RESULTS);
    expect(output).toMatchObject({
      risk_level: "none", risk_score: 0, flags: [], passed_checks: ["domain reputation", "sanctions check", "officer pep screen"],
      summary: `Each of the 3 answered checks passed for entity verification. No risk indicators found in the sources consulted. ${GAP}`,
      note: expect.stringContaining("written from the check results, not by AI"),
    });
  });

  it.each(["info", "medium", "critical"])("drops a flag that cites the check without an answer, but keeps the level the model gave: %s", async (severity) => {
    const kept = flag("info", "The domain has a normal reputation.", "domain-reputation");
    const level = severity === "info" ? "none" : severity;
    reply({ ...CLEAN, risk_level: level, risk_score: { none: 0, medium: 50, critical: 95 }[level], flags: [flag(severity, "The contact person is a PEP.", "pep-check"), kept] });
    const { output } = await run(RESULTS);
    expect(output.flags).toEqual([kept]);
    expect(output.risk_level).toBe(level);
    if (level === "none") expect(output.summary).toContain("No risk indicators found");
    else {
      expect(output.summary).toBe(`The overall risk for entity verification was rated ${level}, although no single check was flagged. Manual review is recommended before proceeding. ${GAP}`);
    }
  });

  it("adds what the fixed rules find and the model left out, once", async () => {
    const sanctioned = { ...RESULTS, "sanctions-check": { is_sanctioned: true, match_count: 1 }, "ssl-check": { valid: false } };
    const ssl = flag("high", "The website has no valid certificate.", "ssl-check");
    reply({ ...CLEAN, flags: [ssl] });
    const { output } = await run(sanctioned);
    expect(output.flags).toEqual([ssl, expect.objectContaining({ source_check: "sanctions-check", severity: "critical" })]);
    expect(output).toMatchObject({ risk_level: "critical", risk_score: 90, passed_checks: ["domain reputation", "officer pep screen"] });
    expect(output.summary).toMatch(/^2 of the 4 answered checks flagged issues/);
  });

  it("a milder remark of the model does not take the place of the finding", async () => {
    reply({ ...CLEAN, flags: [flag("info", "A list returned a name.", "sanctions-check")] });
    const { output } = await run({ ...RESULTS, "sanctions-check": { is_sanctioned: true } });
    expect(output.flags.map((f: { severity: string }) => f.severity)).toEqual(["info", "critical"]);
  });

  it.each<[string, number, string, number]>([
    ["low", 10, "low", 25], ["medium", 40, "medium", 50], ["none", 60, "medium", 60], ["high", 88, "high", 88], ["critical", 70, "critical", 90],
  ])("level and score fit each other and are never below the model's: %s with %i", async (risk_level, risk_score, level, score) => {
    reply({ ...CLEAN, risk_level, risk_score });
    const { output } = await run(RESULTS);
    expect(output).toMatchObject({ risk_level: level, risk_score: score });
  });

  it.each<[string, object, string, number]>([["below it", { risk_level: "none", risk_score: 0 }, "medium", 50], ["above it", { risk_level: "high", risk_score: 80 }, "high", 80]])(
    "a failed name check sets a floor, not a level: %s", async (_label, answer, level, score) => {
      reply({ ...CLEAN, ...answer });
      const { output } = await run({ ...DOMAIN, "sanctions-check": REGISTER_DOWN });
      expect(output).toMatchObject({ risk_level: level, risk_score: score });
      expect(output.passed_checks).toEqual(["domain reputation"]);
    });

  it("another check that had no name is treated the same way", async () => {
    reply({ ...CLEAN, summary: "The company has an identifier." });
    const { output } = await run({ ...DOMAIN, "lei-lookup": NO_NAME });
    expect(output.summary).toMatch(/^The entity verification is not complete: 1 of 2 checks gave an answer\./);
    expect(output.passed_checks).toEqual(["domain reputation"]);
  });

  it("the model's answer is untouched when each name check answered", async () => {
    const answer = { ...CLEAN, summary: "All automated checks passed. No matches on sanctions or PEP lists.", flags: [flag("info", "No PEP match.", "pep-check")] };
    reply(answer);
    const { output } = await run({ ...RESULTS, "pep-check": { is_pep: false } });
    expect(output).toMatchObject({ summary: answer.summary, flags: answer.flags });
    expect(output.note).toBeUndefined();
  });

  it.each<[string, object, number]>([["skipped", NOT_ASKED, 0], ["failed", { error: "timeout" }, 1]])("a remark that cites another check that %s is left out, the text stays", async (_how, vat, gaps) => {
    reply({ ...CLEAN, summary: "The VAT number was not checked.", flags: [flag("info", "No VAT number was sent.", "vat-validate")] });
    const { output } = await run({ ...DOMAIN, "vat-validate": vat });
    expect(output.summary).toMatch(/^The VAT number was not checked\./);
    expect(output.flags).toEqual(gaps === 0 ? [] : [expect.objectContaining({ finding: "vat validate could not be completed" })]);
  });
});

describe("one rule for the level, the findings and the passed checks", () => {
  const flag = (severity: string, finding: string, source_check: string) => ({ severity, finding, source_check });
  const YOUNG = flag("high", "The domain was registered five days ago.", "domain-reputation");

  it("a real finding stays beside a dropped one about a check that did not run", async () => {
    reply({ ...CLEAN, risk_level: "high", risk_score: 75, summary: "The domain is new and the VAT number is missing.", flags: [YOUNG, flag("medium", "The VAT number could not be confirmed.", "vat-validate")] });
    const { output, provenance } = await run({ ...DOMAIN, "sanctions-check": { is_sanctioned: false }, "vat-validate": NOT_ASKED });
    expect(provenance.source).toBe("claude-sonnet");
    expect(output).toMatchObject({ risk_level: "high", risk_score: 75, flags: [YOUNG], passed_checks: ["sanctions check"] });
    expect(output.summary).toBe("1 of the 2 answered checks flagged issues during entity verification. Manual review is recommended before proceeding. These checks did not run: vat validate.");
  });

  it("a level that came only from a dropped finding is kept", async () => {
    reply({ ...CLEAN, risk_level: "high", risk_score: 80, flags: [flag("high", "The VAT number belongs to another company.", "vat-validate")] });
    const { output } = await run({ ...DOMAIN, "vat-validate": NOT_ASKED });
    expect(output).toMatchObject({ risk_level: "high", risk_score: 80, flags: [] });
    expect(output.summary).toMatch(/^The overall risk for entity verification was rated high, although no single check was flagged\./);
  });

  it("a sanctions match cannot be passed or no risk, whatever the model says", async () => {
    reply({ ...CLEAN, passed_checks: ["sanctions-check", "domain-reputation"], flags: [flag("info", "Sanctions screening passed.", "sanctions-check")] });
    const { output } = await run({ ...DOMAIN, "sanctions-check": { is_sanctioned: true, match_count: 1 } });
    expect(output).toMatchObject({ risk_level: "critical", risk_score: 90, passed_checks: ["domain reputation"] });
    expect(output.summary).toMatch(/^1 of the 2 answered checks flagged issues/);
    expect(output.flags).toContainEqual(expect.objectContaining({ source_check: "sanctions-check", severity: "critical" }));
  });

  it("a finding that the model rates one level milder keeps the model's text, at the higher level", async () => {
    const mild = flag("medium", "The website has no valid certificate.", "ssl-check");
    reply({ ...CLEAN, risk_level: "medium", risk_score: 55, summary: "The website has no valid certificate.", flags: [mild], passed_checks: ["domain-reputation", "ssl-check", "SSL certificate"] });
    const { output } = await run({ ...DOMAIN, "ssl-check": { valid: false } });
    expect(output).toMatchObject({ risk_level: "high", risk_score: 75, summary: "The website has no valid certificate.", passed_checks: ["domain-reputation"] });
    expect(output.flags).toEqual([mild, expect.objectContaining({ source_check: "ssl-check", severity: "high" })]);
    expect(output.note).toBeUndefined();
  });

  it("a finding of the model itself is not a passed check, and the level is never below a flag", async () => {
    reply({ ...CLEAN, flags: [YOUNG], summary: "The domain is new.", passed_checks: ["domain-reputation", "sanctions-check"] });
    const { output } = await run({ ...DOMAIN, "sanctions-check": { is_sanctioned: false } });
    expect(output).toMatchObject({ risk_level: "high", risk_score: 75, summary: "The domain is new.", passed_checks: ["sanctions-check"] });
  });

  /** What the three tools really return for a bad value, not a copy of it. */
  describe.each<[string, string, object]>([
    ["iban-validate", "an IBAN of the wrong length", { iban: "DE8937040044053201300" }],
    ["bank-bic-lookup", "a BIC of the wrong length", { bic: "XYZ" }],
    ["vat-format-validate", "a VAT number without a country", { vat_number: "129273398" }],
  ])("%s", (slug, what, input) => {
    it.each(["with a model that saw nothing", "without a model"])(`${what} is a finding, %s`, async (how) => {
      await import(`./${slug}.ts`);
      const { output: answer } = await getDirectExecutor(slug)!(input as never) as { output: Record<string, unknown> };
      expect(answer).toMatchObject({ valid: false, error: expect.any(String) });
      if (how === "without a model") delete process.env.ANTHROPIC_API_KEY;
      else reply({ ...CLEAN, passed_checks: [slug, "domain-reputation"] });
      const { output } = await run({ ...DOMAIN, [slug]: answer });
      expect(output).toMatchObject({ risk_level: "high", risk_score: 75, checks_performed: 2, passed_checks: ["domain reputation"] });
      expect(output.flags).toEqual([expect.objectContaining({ source_check: slug, severity: "high", finding: `${slug.replace(/-/g, " ")} validation failed` })]);
      expect(output.summary).toBe("1 of the 2 answered checks flagged issues during entity verification. Manual review is recommended before proceeding.");
    });
  });

  it.each<[string, string, number]>([["ssl-check", "low", 25], ["sanctions-check", "medium", 50]])("an answer that holds an error and no verdict is not passed: %s", async (check, level, score) => {
    delete process.env.ANTHROPIC_API_KEY;
    const { output } = await run({ ...DOMAIN, [check]: { error: "The source answered 503", status: 503 } });
    expect(output).toMatchObject({ risk_level: level, risk_score: score, passed_checks: ["domain reputation"] });
    expect(output.flags).toEqual([expect.objectContaining({ source_check: check, severity: level, finding: `${check.replace(/-/g, " ")} answered with an error` })]);
  });
});

describe("a check with hits, or an answer that settles nothing, is not a passed one in the fixed rules", () => {
  it.each<[string, string, Record<string, unknown>, string, number, RegExp]>([
    ["adverse media, medium", "adverse-media-check", { risk_level: "medium", total_hits: 9, categories: { terrorism: 9 } }, "medium", 50, /flagged a medium risk/],
    ["adverse media, low", "adverse-media-check", { risk_level: "low", total_hits: 1 }, "low", 25, /returned 1 result$/],
    ["adverse media, high", "adverse-media-check", { risk_level: "high", total_hits: 7 }, "high", 75, /flagged an elevated risk/],
    ["adverse media, hits without a level", "adverse-media-check", { total_hits: 3 }, "low", 25, /returned 3 results/],
    ["sanctions, results but no match", "sanctions-check", { is_sanctioned: false, match_count: 2 }, "medium", 50, /returned 2 results/],
    ["PEP, results but no match", "pep-check", { is_pep: false, match_count: 1 }, "medium", 50, /returned 1 result$/],
    ["PEP, match", "pep-check", { is_pep: true, match_count: 1 }, "medium", 50, /PEP\) match detected/],
    ["officers, match", "officer-pep-screen", { any_pep: true, all_people_screened: true }, "medium", 50, /company officer matched/],
    ["officers, some not screened", "officer-pep-screen", { any_pep: false, all_people_screened: false, unscreened_count: 3 }, "low", 25, /Not every officer/],
    ["insolvency, proceedings", "insolvency-check", { supported_country: true, has_insolvency_proceedings: true, proceedings: [{}] }, "high", 75, /insolvency proceedings on record/],
    ["insolvency, company not found", "insolvency-check", { supported_country: true, found: false, message: "x" }, "low", 25, /did not find the company/],
    ["insolvency, country not covered", "insolvency-check", { supported_country: false, message: "x" }, "low", 25, /does not cover this country/],
    ["French insolvency notices", "fr-bodacc-lookup", { has_insolvency_filing: true, insolvency_count: 1 }, "high", 75, /insolvency proceedings on record/],
    ["Norwegian register remark", "no-bankruptcy-check", { has_any_distress_signal: false, is_deleted: false, registry_annotations: [{}] }, "low", 25, /carries a remark/],
    ["registry, unknown status", "finnish-company-data", { company_name: "Example Oy", status: "unknown" }, "low", 25, /does not settle/],
  ])("%s", async (_label, check, result, level, score, finding) => {
    delete process.env.ANTHROPIC_API_KEY;
    const { output } = await run({ ...DOMAIN, [check]: result });
    expect(output).toMatchObject({ risk_level: level, risk_score: score, passed_checks: ["domain reputation"] });
    expect(output.flags).toEqual([{ source_check: check, severity: level, finding: expect.stringMatching(finding), recommendation: expect.any(String) }]);
    expect(output.summary).toBe("1 of the 2 answered checks flagged issues during entity verification. Manual review is recommended before proceeding.");
  });

  it.each<[string, Record<string, unknown>]>([
    ["adverse-media-check", { risk_level: "none", total_hits: 0 }], ["sanctions-check", { is_sanctioned: false, match_count: 0 }], ["pep-check", { is_pep: false, match_count: 0 }],
    ["officer-pep-screen", { any_pep: false, all_people_screened: true, unscreened_count: 0 }],
    ["insolvency-check", { supported_country: true, has_insolvency_proceedings: false, proceedings: [] }], ["fr-bodacc-lookup", { has_insolvency_filing: false, insolvency_count: 0 }],
    ["no-bankruptcy-check", { has_any_distress_signal: false, is_deleted: false, registry_annotations: [] }], ["finnish-company-data", { status: "active" }],
  ])("a clean answer still passes: %s", async (check, result) => {
    delete process.env.ANTHROPIC_API_KEY;
    const { output } = await run({ [check]: result });
    expect(output).toMatchObject({ risk_level: "none", risk_score: 0, flags: [], passed_checks: [check.replace(/-/g, " ")] });
  });

  it("several mild findings do not add up to a serious level", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const { output } = await run({
      "adverse-media-check": { risk_level: "low", total_hits: 1 }, "finnish-company-data": { status: "unknown" },
      "insolvency-check": { supported_country: false }, "officer-pep-screen": { any_pep: false, all_people_screened: false },
    });
    expect(output).toMatchObject({ risk_level: "low", risk_score: 25, passed_checks: [] });
    expect(output.flags).toHaveLength(4);
  });
});
