import { createAnthropicClient } from "../lib/anthropic-client.js";
import { MODELS } from "../lib/models.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import type Anthropic from "@anthropic-ai/sdk";
import { extractJsonWithLlm } from "./lib/llm-extract.js";
import { wholeText } from "./lib/whole-text.js";

registerCapability("jsdoc-generate", async (input: CapabilityInput) => {
  const code = ((input.code as string) ?? (input.source as string) ?? (input.task as string) ?? "").trim();
  if (!code) throw new Error("'code' (JavaScript/TypeScript code to document) is required.");

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required.");

  const client = createAnthropicClient({ apiKey });
  const output = await extractJsonWithLlm({
    client,
    model: MODELS.capability_default.id,
    maxTokens: 2000,
    prompt: `Add JSDoc comments to all functions/classes/methods in this code. Return ONLY valid JSON.

Code:
${wholeText(code, 5000, "code", "the code")}

Return JSON:
{
  "documented_code": "the code with JSDoc comments added",
  "functions_documented": 0,
  "tags_used": ["@param", "@returns", "@throws", "@example"],
  "type_annotations_added": 0
}`,
    truncationGuidance: "Provide a shorter code snippet per call.",
    parseFailureError: () => new Error("Failed to generate JSDoc."),
  });

  return {
    output,
    provenance: { source: "claude-haiku", fetched_at: new Date().toISOString() },
  };
});
