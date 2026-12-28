/** token-count: one price table with llm-cost-calculate, and no stand-in values for a model it does not know. */
import { describe, expect, it } from "vitest";
import { getExecutor } from "./index.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { __pricingMeta } from "./llm-cost-calculate.js";
import "./token-count.js";

const run = async (input: Record<string, unknown>) => (await getExecutor("token-count")!(input)).output as Record<string, any>;
const text = "a".repeat(4000);

describe("token-count", () => {
  it("prices every model in the llm-cost-calculate table as that table does", async () => {
    for (const [model, row] of Object.entries(__pricingMeta.PRICING)) {
      const out = await run({ text, model });
      expect(out, model).toMatchObject({ model_recognized: true, cost_per_1k_tokens: row.inputPer1K, max_context_for_model: row.context });
      expect(out.fits_context_window, model).toBe(row.context === null ? null : out.token_count <= row.context);
      expect(out.price_checked_on === null, model).toBe(row.unverified === true);
    }
    for (const alias of Object.keys(__pricingMeta.MODEL_ALIASES)) expect((await run({ text, model: alias })).model_recognized, alias).toBe(true);
  });

  it("gives a count but no price, window or verdict for a model it does not know", async () => {
    for (const model of ["some-new-model", "constructor", "claude-haiku-5-5"]) {
      expect(await run({ text, model }), model).toMatchObject({
        model_recognized: false, estimated_cost_usd: null, cost_per_1k_tokens: null,
        fits_context_window: null, max_context_for_model: null, price_checked_on: null,
      });
      expect((await run({ text, model })).token_count, model).toBeGreaterThan(0);
    }
  });

  it("says when it assumed the model", async () => {
    expect(await run({ text })).toMatchObject({ model: "gpt-4o", model_assumed: true, token_count: 1000, estimated_cost_usd: 0.0025 });
    expect(await run({ text, model: "gpt-4o" })).toMatchObject({ model_assumed: false });
  });

  it("counts more tokens for the Claude models with the newer tokenizer", async () => {
    const tokens = async (model: string) => (await run({ text, model })).token_count as number;
    const older = await tokens("claude-sonnet-4-6");
    expect(await tokens("claude-opus-5-20260101")).toBeGreaterThan(older);
    for (const model of ["claude-opus-4-7", "claude-opus-5", "claude-sonnet-5-6", "claude-opus-5.6"]) {
      expect((await tokens(model)) / older, model).toBeGreaterThan(1.25);
    }
    // platform.claude.com, read 2026-12-24: Models overview (2.5) and Glossary (3.5).
    for (const [model, chars] of [["claude-opus-4-7", 2.5], ["claude-opus-4.8", 2.5], ["claude-haiku-5.5", 2.5], ["claude-mythos-5-2", 2.5],
      ["claude-mythos-preview", 2.5], ["claude-sonnet-4-6", 3.5], ["claude-3-haiku", 3.5], ["claude-3.5-sonnet", 3.5], ["gpt-4o", 4], ["gemini-2.5-pro", 3.8]] as const) {
      expect((await run({ text, model })).chars_per_token_used, model).toBe(chars);
    }
    expect(await tokens("claude-sonnet-4-20250514")).toBe(older);
  });

  it("reads a Claude version written with a dot as the same model", async () => {
    for (const name of Object.keys(__pricingMeta.PRICING).filter((n) => /^claude-[a-z]+-\d+-\d+$/.test(n))) {
      const dotted = name.replace(/-(\d+)$/, ".$1");
      const { model: _, ...asListed } = await run({ text, model: name });
      expect(await run({ text, model: dotted }), dotted).toMatchObject(asListed);
      const cost = (await getExecutor("llm-cost-calculate")!({ model: dotted, prompt_tokens: 10 })).output as Record<string, any>;
      expect(cost.model, dotted).toBe(name);
    }
  });

  it("refuses an empty text, unbilled", async () => {
    await expect(run({ text: " " })).rejects.toSatisfy(isCapabilityRefusal);
  });
});
