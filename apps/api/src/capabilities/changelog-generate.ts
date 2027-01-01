import { createAnthropicClient } from "../lib/anthropic-client.js";
import { MODELS } from "../lib/models.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import type Anthropic from "@anthropic-ai/sdk";
import { extractJsonWithLlm } from "./lib/llm-extract.js";
import { readArray } from "../lib/capability-input.js";
import { wholeText } from "./lib/whole-text.js";

export const CHANGELOG_MAX_LOG_CHARS = 9_000;

registerCapability("changelog-generate", async (input: CapabilityInput) => {
  const commits = readArray(input.commits, "commits") as Array<{ message: string; author?: string; date?: string }>;
  const rawLog = (input.raw_log as string)?.trim() ?? (input.git_log as string)?.trim();
  const format = ((input.format as string) ?? "keep_a_changelog").trim();

  if (commits.length === 0 && !rawLog) throw new Error("'commits' (array) or 'raw_log' (git log text) is required.");

  // The limit counts the text that is sent: the messages with their authors and dates.
  let commitText = "";
  if (commits.length > 0) {
    commitText = wholeText(commits.map((c) => {
      const parts = [c.message];
      if (c.author) parts.push(`by ${c.author}`);
      if (c.date) parts.push(`on ${c.date}`);
      return parts.join(" ");
    }).join("\n"), CHANGELOG_MAX_LOG_CHARS, "commits", "the list");
  } else if (rawLog) {
    commitText = wholeText(rawLog, CHANGELOG_MAX_LOG_CHARS, "raw_log", "the git log");
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required.");

  const formatInstruction = format === "semantic"
    ? "Use Semantic Versioning format (## [version] - date)"
    : format === "bullet"
      ? "Use simple bullet point format"
      : "Use Keep a Changelog format (## [Unreleased] with ### Added/Changed/Fixed/Removed sections)";

  const client = createAnthropicClient({ apiKey });
  const output = await extractJsonWithLlm({
    client,
    model: MODELS.capability_default.id,
    maxTokens: 1500,
    prompt: `Generate a user-facing changelog from these commits. ${formatInstruction}. Return ONLY valid JSON.

Commits:
${commitText}

Return JSON:
{
  "changelog_markdown": "the full changelog in markdown",
  "sections": [
    {
      "type": "added/changed/fixed/removed/breaking/chore",
      "entries": [
        {"description": "user-facing description", "commit_reference": "original commit message"}
      ]
    }
  ],
  "breaking_changes": ["list of breaking changes, or empty array"],
  "version_suggestion": "suggested version bump: major/minor/patch",
  "commit_count": <number of commits processed>
}`,
    truncationGuidance: "Provide fewer commits per call.",
    parseFailureError: () => new Error("Failed to generate changelog."),
  });
  output.format = format;

  return {
    output,
    provenance: { source: "claude-haiku", fetched_at: new Date().toISOString() },
  };
});
