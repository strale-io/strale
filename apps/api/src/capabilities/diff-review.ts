import { createAnthropicClient } from "../lib/anthropic-client.js";
import { MODELS } from "../lib/models.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import type Anthropic from "@anthropic-ai/sdk";
import { extractJsonWithLlm } from "./lib/llm-extract.js";

/**
 * Every caller-supplied string that reaches the prompt is bounded (PR #1259
 * review, 2026-12-22: `context` and `focus` were unbounded). Each is cut to its
 * cap, and `truncated_inputs` in the output names the fields that were cut.
 * Tests: diff-review.input-caps.test.ts.
 */
export const DIFF_REVIEW_INPUT_CAPS = { diff: 12_000, context: 2_000, focus: 200 } as const;

registerCapability("diff-review", async (input: CapabilityInput) => {
  const rawDiff = ((input.diff as string) ?? (input.code as string) ?? (input.task as string) ?? "").trim();
  if (!rawDiff || rawDiff.length < 10) {
    throw new Error("'diff' is required. Provide a unified diff (output of `git diff`).");
  }

  const truncatedInputs: Array<keyof typeof DIFF_REVIEW_INPUT_CAPS> = [];
  const bounded = (field: keyof typeof DIFF_REVIEW_INPUT_CAPS, value: string): string => {
    const cap = DIFF_REVIEW_INPUT_CAPS[field];
    if (value.length <= cap) return value;
    truncatedInputs.push(field);
    return value.slice(0, cap);
  };
  const diff = bounded("diff", rawDiff);
  const context = bounded("context", typeof input.context === "string" ? input.context.trim() : "");
  const focus = bounded("focus", typeof input.focus === "string" && input.focus.trim() ? input.focus.trim() : "all");

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required.");

  // Parse diff metadata before sending to LLM (the whole diff: the stats are
  // computed locally and cost nothing, only the prompt copy is cut)
  const files = parseDiffFiles(rawDiff);
  const stats = {
    files_changed: files.length,
    lines_added: files.reduce((s, f) => s + f.added, 0),
    lines_removed: files.reduce((s, f) => s + f.removed, 0),
    file_list: files.map((f) => f.path),
  };

  const focusInstruction = focus !== "all"
    ? `Focus specifically on: ${focus}.`
    : "Review for bugs, security issues, missing error handling, test gaps, and code quality.";

  const contextInstruction = context
    ? `\nProject context: ${context}`
    : "";

  const client = createAnthropicClient({ apiKey });
  const analysis = await extractJsonWithLlm({
    client,
    model: MODELS.capability_default.id,
    maxTokens: 2000,
    prompt: `Review this code diff for a pre-merge check. ${focusInstruction}${contextInstruction}

This is a unified diff (git diff format). Focus ONLY on what changed (+ and - lines). Return ONLY valid JSON.

\`\`\`diff
${diff}
\`\`\`

Return JSON:
{
  "summary": "1-2 sentence summary of what this diff does",
  "risk_level": "low|medium|high|critical",
  "issues": [
    {
      "severity": "critical|high|medium|low|info",
      "category": "bug|security|error-handling|test-gap|performance|style|config",
      "file": "path/to/file.ts",
      "line": "approximate line or null",
      "description": "what the issue is",
      "suggestion": "how to fix it"
    }
  ],
  "missing_tests": ["list of new functions/paths that lack test coverage"],
  "hardcoded_values": ["any hardcoded URLs, IPs, credentials, magic numbers found in added lines"],
  "todos_added": ["any TODO/FIXME/HACK comments in added lines"],
  "approval_recommendation": "approve|request_changes|needs_discussion",
  "approval_reason": "why"
}

Rules:
- Only flag issues in ADDED lines (+ prefix), not removed lines
- Be specific about file paths and line numbers when possible
- "info" severity is for style nits only — don't pad the list
- If the diff looks clean, return an empty issues array and approve`,
    truncationGuidance: "Provide a smaller diff (fewer files or lines) per call.",
    parseFailureError: () => new Error("Failed to analyze diff."),
  });

  return {
    output: {
      ...analysis,
      diff_stats: stats,
      truncated_inputs: truncatedInputs,
    },
    provenance: { source: "claude-haiku-diff-analysis", fetched_at: new Date().toISOString() },
  };
});

// ─── Diff parser ────────────────────────────────────────────────────────────

interface DiffFile {
  path: string;
  added: number;
  removed: number;
}

function parseDiffFiles(diff: string): DiffFile[] {
  const files: DiffFile[] = [];
  let current: DiffFile | null = null;

  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git") || line.startsWith("--- a/") || line.startsWith("+++ b/")) {
      if (line.startsWith("+++ b/")) {
        const path = line.slice(6);
        if (path && path !== "/dev/null") {
          current = { path, added: 0, removed: 0 };
          files.push(current);
        }
      }
      continue;
    }
    if (!current) continue;
    if (line.startsWith("+") && !line.startsWith("+++")) current.added++;
    if (line.startsWith("-") && !line.startsWith("---")) current.removed++;
  }

  return files;
}
