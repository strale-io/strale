import { createAnthropicClient } from "../lib/anthropic-client.js";
import { MODELS } from "../lib/models.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import type Anthropic from "@anthropic-ai/sdk";
import { extractJsonWithLlm } from "./lib/llm-extract.js";
import { wholeText } from "./lib/whole-text.js";

registerCapability("commit-message-generate", async (input: CapabilityInput) => {
  const diff = ((input.diff as string) ?? (input.changes as string) ?? (input.task as string) ?? "").trim();
  if (!diff) throw new Error("'diff' (git diff or description of changes) is required.");

  const style = ((input.style as string) ?? "conventional").trim().toLowerCase();

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required.");

  const client = createAnthropicClient({ apiKey });
  const output = await extractJsonWithLlm({
    client,
    model: MODELS.capability_default.id,
    maxTokens: 500,
    prompt: `Generate a git commit message for these changes. Style: ${style}. Return ONLY valid JSON.

Changes:
${wholeText(diff, 15000, "diff", "the diff")}

Return JSON:
{
  "subject": "commit subject line (max 72 chars)",
  "body": "optional longer description or null",
  "type": "feat/fix/refactor/docs/test/chore/style/perf",
  "scope": "affected area or null",
  "breaking_change": false,
  "files_summary": "brief summary of files changed"
}`,
    truncationGuidance: "Provide a smaller diff per call.",
    parseFailureError: () => new Error("Failed to generate commit message."),
  });
  const scope = output.scope ? `(${output.scope})` : "";
  const breaking = output.breaking_change ? "!" : "";
  output.conventional = `${output.type}${scope}${breaking}: ${output.subject}`;
  output.full_message = output.body ? `${output.conventional}\n\n${output.body}` : output.conventional;

  return {
    output,
    provenance: { source: "claude-haiku", fetched_at: new Date().toISOString() },
  };
});
