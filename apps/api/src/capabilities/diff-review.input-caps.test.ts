/**
 * diff-review puts three caller strings into its prompt. All three must be
 * bounded before x402 opens the tool (startup block 0176); the PR #1259 review
 * found `context` and `focus` had no limit at all, so a caller could make one
 * 10-cent call carry an arbitrarily large prompt.
 *
 * No model is called: `extractJsonWithLlm` is mocked and the test reads the
 * prompt it was handed.
 *
 * Fail-before: against the executor before this change, all six fail. The
 * prompt carried all 50,000 characters of context or focus, and there was no
 * `truncated_inputs` and no exported caps.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { extractJsonWithLlm } = vi.hoisted(() => ({ extractJsonWithLlm: vi.fn() }));
vi.mock("./lib/llm-extract.js", () => ({ extractJsonWithLlm }));
vi.mock("../lib/anthropic-client.js", () => ({ createAnthropicClient: () => ({}) }));

import { getDirectExecutor } from "./index.js";
import "./diff-review.js";
import { DIFF_REVIEW_INPUT_CAPS } from "./diff-review.js";

const DIFF = "diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-const a = 1;\n+const a = 2;\n";
const run = (input: Record<string, unknown>) =>
  getDirectExecutor("diff-review")!(input) as Promise<{ output: Record<string, unknown> }>;
const prompt = () => (extractJsonWithLlm.mock.calls.at(-1)![0] as { prompt: string }).prompt;

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  extractJsonWithLlm.mockReset();
  extractJsonWithLlm.mockResolvedValue({ summary: "ok", risk_level: "low", issues: [] });
});

describe("diff-review bounds every caller string that reaches the prompt", () => {
  it("caps the documented limits", () => {
    expect(DIFF_REVIEW_INPUT_CAPS).toEqual({ diff: 12_000, context: 2_000, focus: 200 });
  });

  it("cuts context to 2,000 characters and says so", async () => {
    const out = await run({ diff: DIFF, context: "C".repeat(50_000) });
    expect(prompt()).toContain(`Project context: ${"C".repeat(2_000)}\n`);
    expect(prompt()).not.toContain("C".repeat(2_001));
    expect(out.output.truncated_inputs).toEqual(["context"]);
  });

  it("cuts focus to 200 characters and says so", async () => {
    const out = await run({ diff: DIFF, focus: "F".repeat(50_000) });
    expect(prompt()).toContain(`Focus specifically on: ${"F".repeat(200)}.`);
    expect(prompt()).not.toContain("F".repeat(201));
    expect(out.output.truncated_inputs).toEqual(["focus"]);
  });

  it("cuts the diff to 12,000 characters in the prompt, still counts the whole diff, and says so", async () => {
    const big = DIFF + Array.from({ length: 3_000 }, (_, i) => `+line ${i}`).join("\n");
    const out = await run({ diff: big });
    expect(prompt().length).toBeLessThan(12_000 + 3_000);
    expect(out.output.truncated_inputs).toEqual(["diff"]);
    expect((out.output.diff_stats as { lines_added: number }).lines_added).toBe(3_001);
  });

  it("leaves short inputs whole and reports nothing truncated", async () => {
    const out = await run({ diff: DIFF, context: "a Hono API", focus: "security" });
    expect(prompt()).toContain("Focus specifically on: security.");
    expect(prompt()).toContain("Project context: a Hono API");
    expect(out.output.truncated_inputs).toEqual([]);
  });

  it("the whole prompt stays bounded however long every input is", async () => {
    await run({ diff: "+".repeat(1_000_000), context: "c".repeat(1_000_000), focus: "f".repeat(1_000_000) });
    // 12,000 + 2,000 + 200 of caller text, plus the fixed instructions.
    expect(prompt().length).toBeLessThan(12_000 + 2_000 + 200 + 3_000);
  });
});
