import { createAnthropicClient } from "../lib/anthropic-client.js";
import { MODELS } from "../lib/models.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import type Anthropic from "@anthropic-ai/sdk";
import { extractJsonWithLlm } from "./lib/llm-extract.js";
import { wholeText } from "./lib/whole-text.js";

registerCapability("curl-to-code", async (input: CapabilityInput) => {
  const curlCommand = ((input.curl_command as string) ?? (input.curl as string) ?? (input.task as string) ?? "").trim();
  if (!curlCommand) throw new Error("'curl_command' is required.");

  const targetLanguage = ((input.target_language as string) ?? (input.language as string) ?? "typescript").trim().toLowerCase();

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required.");

  const client = createAnthropicClient({ apiKey });
  const output = await extractJsonWithLlm({
    client,
    model: MODELS.capability_default.id,
    maxTokens: 1500,
    prompt: `Convert this curl command to ${targetLanguage} code. Return ONLY valid JSON.

curl command:
${wholeText(curlCommand, 3000, "curl_command", "the curl command")}

Return JSON:
{
  "code": "the equivalent code in ${targetLanguage}",
  "language": "${targetLanguage}",
  "dependencies_needed": ["list of packages/libraries needed"],
  "notes": ["any conversion notes or caveats"]
}`,
    truncationGuidance: "Provide a shorter curl command.",
    parseFailureError: () => new Error("Failed to convert curl."),
  });

  return {
    output,
    provenance: { source: "claude-haiku", fetched_at: new Date().toISOString() },
  };
});
