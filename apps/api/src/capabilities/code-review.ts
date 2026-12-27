import { createAnthropicClient } from "../lib/anthropic-client.js";
import { MODELS } from "../lib/models.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import type Anthropic from "@anthropic-ai/sdk";
import { CapabilityRefusalError } from "../lib/capability-refusal.js";
import { messageText } from "../lib/llm-response.js";
import { wholeText } from "./lib/whole-text.js";

registerCapability("code-review", async (input: CapabilityInput) => {
  const code = ((input.code as string) ?? (input.task as string) ?? "").trim();
  if (!code) throw new Error("'code' is required.");

  const language = ((input.language as string) ?? "auto-detect").trim();
  const focus = ((input.focus as string) ?? "all").trim();

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required.");

  const focusInstruction = focus !== "all"
    ? `Focus specifically on: ${focus} (security/performance/readability/bugs)`
    : "Review for security, performance, readability, and bugs.";

  const client = createAnthropicClient({ apiKey });
  const r = await client.messages.create({
    model: MODELS.capability_default.id,
    max_tokens: 1500,
    messages: [
      {
        role: "user",
        content: `Review this code. ${focusInstruction} Return ONLY valid JSON.

Language: ${language}

\`\`\`
${wholeText(code, 30000, "code", "the code")}
\`\`\`

Return JSON:
{
  "language_detected": "string",
  "overall_score": <1-100>,
  "issues": [
    {
      "severity": "critical/high/medium/low",
      "category": "security/performance/readability/bug/style",
      "line_number": <number or null>,
      "description": "what's wrong",
      "fix_suggestion": "how to fix it"
    }
  ],
  "security_flags": ["security-specific concerns"],
  "quick_wins": ["easy improvements that would help most"],
  "positive_aspects": ["things done well"],
  "summary": "1-2 sentence overall assessment"
}`,
      },
    ],
  });

  // Structurally skipped from the extractJsonWithLlm migration (the
  // sanitize-and-retry below doesn't fit the helper's single parse path),
  // but the truncation guard applies here all the same: a sample with many
  // findings can exceed the 1500-token budget, and without this check the
  // failure would classify as `internal` and count against the quality floor.
  if (r.stop_reason === "max_tokens") {
    throw new CapabilityRefusalError(
      "Extraction result too large for one call: the output exceeded the per-call budget before completing. " +
        "Review a smaller code sample, or narrow the focus to one category.",
    );
  }

  const responseText = messageText(r).trim();
  const jsonMatch = responseText.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error("Failed to review code.");

  let output: Record<string, unknown>;
  try {
    output = JSON.parse(jsonMatch[0]);
  } catch {
    // Claude occasionally emits raw (unescaped) control characters inside
    // string values. Strip them and retry before giving up.
    const sanitized = jsonMatch[0].replace(/[\x00-\x1F]/g, (ch) => {
      if (ch === "\n") return "\\n";
      if (ch === "\r") return "\\r";
      if (ch === "\t") return "\\t";
      return "";
    });
    try {
      output = JSON.parse(sanitized);
    } catch {
      throw new Error("Failed to parse code review output. The model returned malformed JSON.");
    }
  }
  output.focus = focus;
  output.code_length = code.length;

  return {
    output,
    provenance: { source: "claude-haiku", fetched_at: new Date().toISOString() },
  };
});
