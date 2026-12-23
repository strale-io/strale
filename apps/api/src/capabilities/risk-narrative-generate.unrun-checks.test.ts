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
    expect(provenance).toMatchObject({ source: "algorithmic-fallback", fallback_reason: "name_checks_not_run" });
    expect(output).toMatchObject({ risk_level: "medium", risk_score: 50, checks_performed: 2 });
    expect(output.summary).toContain("No name was found for the company, so the checks that need its name did not run.");
    expect(output.passed_checks).not.toContain("sanctions check");
    expect(output.data_sources_consulted).toEqual(["domain-reputation", "german-company-data"]);
    expect(output.flags).toEqual([{
      source_check: "sanctions-check", severity: "medium", finding: "sanctions check could not be completed",
      recommendation: `${NO_NAME.reason}. Send the registered name of the company.`,
    }]);
  });

  it("does not lower a level that is already higher", async () => {
    const { output } = await run({ "german-company-data": REGISTER_DOWN, "sanctions-check": NO_NAME, "adverse-media-check": NO_NAME, "lei-lookup": NO_NAME });
    expect(output).toMatchObject({ risk_level: "critical", risk_score: 90 });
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
    expect(output.summary).toBe(`${CLEAN.summary} The register did not confirm the name that was checked.`);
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

describe("a model that lists a check without an answer as passed", () => {
  it.each<[string, Record<string, unknown>, string[]]>([
    ["failed", { ...DOMAIN, "sanctions-check": { error: "The source is closed." } }, ["Sanctions screening"]],
    ["was withheld", { ...DOMAIN, "adverse-media-check": { unavailable: true, reason: "withheld" } }, ["adverse_media"]],
    ["was skipped", { ...DOMAIN, "vat-validate": { skipped: true, reason: "All required inputs were not provided" } }, ["VAT validate"]],
  ])("is not used when the check %s", async (_label, results, passed_checks) => {
    reply({ ...CLEAN, passed_checks });
    const { output, provenance } = await run(results);
    expect(provenance.fallback_reason).toBe("llm_unrun_check_passed");
    expect(output.passed_checks).toEqual(["domain reputation"]);
  });

  it("is used when the words can mean a check that did answer", async () => {
    reply({ ...CLEAN, passed_checks: ["PEP screening"] });
    const { provenance } = await run({ "pep-check": { is_pep: false }, "officer-pep-screen": { skipped: true, reason: "All required inputs were not provided" } });
    expect(provenance.source).toBe("claude-sonnet");
  });

  it("counts and lists only checks that were started", async () => {
    reply({ ...CLEAN, data_sources_consulted: ["domain-reputation", "vat-validate", "lei-lookup"] });
    const { output } = await run({ ...DOMAIN, "vat-validate": { skipped: true, reason: "x" }, "lei-lookup": { error: "x" } });
    expect(output).toMatchObject({ checks_performed: 2, data_sources_consulted: ["domain-reputation", "lei-lookup"] });
  });
});
