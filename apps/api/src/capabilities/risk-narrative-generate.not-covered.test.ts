/**
 * A check Strale does not offer for the input (WHOIS on a .uk domain,
 * DEC-20270102-H) says nothing about the company: neither passed nor failed, no
 * risk, no advice to retry, on the fixed rules and with a model answer alike.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { messagesCreate } = vi.hoisted(() => ({ messagesCreate: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create: messagesCreate }; } }));

import { getDirectExecutor } from "./index.js";
import "./risk-narrative-generate.js";

const REASON = "WHOIS is not offered for .uk domains";
const notCovered = { skipped: true, not_covered: true, reason: REASON };
const passed = { "vat-validate": { valid: true }, "uk-company-data": { company_name: "EXAMPLE LTD" } };
const checks = { ...passed, "whois-lookup": notCovered };

const run = async (check_results: Record<string, unknown>, context = "kyb") =>
  getDirectExecutor("risk-narrative-generate")!({ check_results, context }) as Promise<{
    output: Record<string, any>;
    provenance: Record<string, any>;
  }>;

beforeEach(() => {
  messagesCreate.mockReset();
  process.env.ANTHROPIC_API_KEY = "test-key";
});

describe("a check that is not offered, without a model answer", () => {
  it.each(["kyb", "invoice_fraud"])("is neither passed nor failed, and the summary says so (%s)", async (context) => {
    delete process.env.ANTHROPIC_API_KEY;
    const { output } = await run(checks, context);
    expect(output).toMatchObject({ risk_level: "none", risk_score: 0, flags: [], checks_performed: 2, passed_checks: ["vat validate", "uk company data"] });
    expect(output.summary).toMatch(/^All 2 automated checks passed/);
    expect(output.summary).toMatch(/ WHOIS is not offered for \.uk domains\.$/);
    expect(output.data_sources_consulted).not.toContain("whois-lookup");
    expect(output.raw_checks).toEqual(checks);
  });

  it("does not hide or soften what the other checks found", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const { output } = await run({ ...checks, "sanctions-check": { is_sanctioned: true }, "iban-validate": { valid: false } });
    expect(output.risk_level).toBe("critical");
    expect(output.flags.map((f: any) => f.source_check).sort()).toEqual(["iban-validate", "sanctions-check"]);
  });

  it("a step that failed, was skipped for a missing input, or only looks like the marker still counts", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    for (const result of [{ error: "timeout" }, { skipped: true, reason: "No value for 'domain'" }, { ...notCovered, is_sanctioned: true }]) {
      const { output } = await run({ ...passed, "whois-lookup": result });
      expect(output.flags, JSON.stringify(result)).toHaveLength(1);
      expect(output.risk_score, JSON.stringify(result)).toBeGreaterThan(0);
    }
  });
});

describe("a check that is not offered, with a model answer", () => {
  it("is not in what the model reads, and the summary says it after the model's words", async () => {
    messagesCreate.mockResolvedValueOnce({
      stop_reason: "end_turn", model: "resolved-model",
      content: [{ type: "text", text: JSON.stringify({ risk_level: "none", risk_score: 0, summary: "All automated checks passed.", flags: [], passed_checks: ["vat-validate", "uk-company-data"], data_sources_consulted: ["vat-validate", "whois-lookup"] }) }],
    });
    const { output, provenance } = await run(checks);
    expect(provenance.source).toBe("claude-sonnet");
    const sent = JSON.stringify(messagesCreate.mock.calls[0][0]);
    expect(sent).toContain("EXAMPLE LTD");
    expect(sent).not.toMatch(/whois/i);
    expect(output).toMatchObject({
      risk_level: "none", risk_score: 0, flags: [], checks_performed: 2, data_sources_consulted: ["vat-validate"],
      summary: `All automated checks passed. ${REASON}.`, raw_checks: checks,
    });
  });
});
