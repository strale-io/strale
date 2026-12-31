/**
 * A sanctions match is rated critical, whoever writes the assessment: the fixed
 * rules counted failed checks only, so one match among passed checks read "low".
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { messagesCreate } = vi.hoisted(() => ({ messagesCreate: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create: messagesCreate }; } }));

import { getDirectExecutor } from "./index.js";
import "./risk-narrative-generate.js";

const passed = { "vat-validate": { valid: true }, "company-enrich": { company_name: "EXAMPLE AB" } };
const hit = { ...passed, "sanctions-check": { is_sanctioned: true, match_count: 1 } };

const run = async (check_results: Record<string, unknown>, context = "kyb") =>
  getDirectExecutor("risk-narrative-generate")!({ check_results, context }) as Promise<{
    output: Record<string, any>;
    provenance: Record<string, any>;
  }>;

const flag = { severity: "critical", finding: "Screening checks found a match on a sanctions list.", source_check: "sanctions-check" };
const answer = { risk_level: "critical", risk_score: 95, summary: "Screening checks found a sanctions list match.", flags: [flag], passed_checks: ["vat-validate"] };
const reply = (obj: unknown) => messagesCreate.mockResolvedValueOnce({
  stop_reason: "end_turn", model: "resolved-model", content: [{ type: "text", text: JSON.stringify(obj) }],
});

function expectCritical(output: Record<string, any>) {
  expect(output.risk_level).toBe("critical");
  expect(output.risk_score).toBeGreaterThanOrEqual(90);
  expect(output.flags).toContainEqual(expect.objectContaining({ severity: "critical", source_check: "sanctions-check" }));
  expect(output.passed_checks.join(" ")).not.toContain("sanctions");
}

beforeEach(() => {
  messagesCreate.mockReset();
  process.env.ANTHROPIC_API_KEY = "test-key";
});

describe("a sanctions match without a model answer", () => {
  it.each(["kyb", "invoice_fraud"])("is critical among passed checks (%s)", async (context) => {
    delete process.env.ANTHROPIC_API_KEY;
    expectCritical((await run(hit, context)).output);
  });

  it("is critical when the model call fails", async () => {
    messagesCreate.mockRejectedValueOnce(new Error("overloaded"));
    expectCritical((await run(hit)).output);
  });

  it("is critical when the result also carries an error", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    expectCritical((await run({ ...passed, "sanctions-check": { is_sanctioned: true, error: "one list did not answer" } })).output);
  });

  it("is critical beside a register finding that is only high", async () => {
    expectCritical((await run({ ...hit, "german-company-data": { status: "liquidation" } })).output);
  });

  it("leaves results without a match as they were", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const clear = await run({ ...passed, "sanctions-check": { is_sanctioned: false } });
    expect(clear.output).toMatchObject({ risk_level: "none", risk_score: 0, flags: [] });
    const oneFailed = await run({ ...passed, "iban-validate": { valid: false } });
    expect(oneFailed.output).toMatchObject({ risk_level: "low", risk_score: 25 });
  });
});

describe("a sanctions match with a model answer", () => {
  it("keeps an answer that rates it critical", async () => {
    reply(answer);
    const { output, provenance } = await run(hit);
    expect(provenance.source).toBe("claude-sonnet");
    expect(output).toMatchObject({ risk_level: "critical", risk_score: 95, summary: answer.summary });
  });

  it("raises a score that does not fit the level", async () => {
    reply({ ...answer, risk_score: 40 });
    expect((await run(hit)).output.risk_score).toBe(90);
  });

  it.each([
    ["rates it lower", { ...answer, risk_level: "medium", risk_score: 50 }],
    ["has no flag for it", { ...answer, flags: [] }],
    ["flags it as information", { ...answer, flags: [{ ...flag, severity: "info" }] }],
  ])("replaces an answer that %s", async (_name, understated) => {
    reply(understated);
    const { output, provenance } = await run(hit);
    expectCritical(output);
    expect(provenance).toMatchObject({ source: "algorithmic-fallback", fallback_reason: "llm_understated_sanctions_match" });
  });

  it("does not touch an answer about results without a match", async () => {
    reply({ ...answer, risk_level: "low", risk_score: 20, flags: [] });
    const { output } = await run({ ...passed, "sanctions-check": { is_sanctioned: false } });
    expect(output).toMatchObject({ risk_level: "low", risk_score: 20 });
  });
});
