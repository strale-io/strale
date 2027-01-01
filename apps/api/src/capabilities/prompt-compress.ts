import { createAnthropicClient } from "../lib/anthropic-client.js";
import { MODELS } from "../lib/models.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import type Anthropic from "@anthropic-ai/sdk";
import { extractJsonWithLlm } from "./lib/llm-extract.js";
import { wholeText } from "./lib/whole-text.js";
import { affordableOutputTokens } from "./lib/ai-budget.js";

registerCapability("prompt-compress", async (input: CapabilityInput) => {
  const promptText = ((input.prompt_text as string) ?? (input.prompt as string) ?? (input.task as string) ?? "").trim();
  if (!promptText) throw new Error("'prompt_text' is required.");

  const targetReduction = Math.min(Math.max((input.target_reduction_percent as number) ?? 30, 10), 70);

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required.");

  const originalTokens = Math.ceil(promptText.length / 4);

  const whole = wholeText(promptText, 8000, "prompt_text", "the prompt");
  const client = createAnthropicClient({ apiKey });
  // extractJsonWithLlm's stop_reason check now catches the truncation case
  // the old try/catch's "response may have been truncated" message was
  // guessing at — a genuine max_tokens cutoff is refused distinctly, before
  // parsing is attempted at all.
  const output = await extractJsonWithLlm({
    client,
    model: MODELS.capability_default.id,
    // All 4000 for any text in Latin script; less where the text itself costs most of the price.
    maxTokens: Math.min(4000, affordableOutputTokens(whole, 3, "capability_default", 0.9)),
    prompt: `Compress the following prompt to be ~${targetReduction}% shorter while preserving ALL semantic meaning and instructions. Return ONLY valid JSON.

Original prompt:
${whole}

Return JSON:
{
  "compressed_prompt": "the shortened prompt preserving all meaning",
  "removed_content": ["list of specific content/phrases removed or condensed"],
  "preserved_instructions": ["list of key instructions that were preserved"]
}`,
    truncationGuidance: "Provide a shorter prompt_text per call.",
    // Short, structured message: never echo the model's raw output.
    parseFailureError: () =>
      new Error("Failed to extract compressed prompt: the model returned an unreadable result. Please retry."),
  });
  const compressedTokens = Math.ceil((output.compressed_prompt as string).length / 4);

  output.original_tokens = originalTokens;
  output.compressed_tokens = compressedTokens;
  output.actual_reduction_percent = Math.round(((originalTokens - compressedTokens) / originalTokens) * 100);

  return {
    output,
    provenance: { source: "claude-haiku", fetched_at: new Date().toISOString() },
  };
});
