import { createAnthropicClient } from "../lib/anthropic-client.js";
import { MODELS } from "../lib/models.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import type Anthropic from "@anthropic-ai/sdk";
import { extractJsonWithLlm } from "./lib/llm-extract.js";
import { wholeText } from "./lib/whole-text.js";

registerCapability("sql-optimize", async (input: CapabilityInput) => {
  const sql = ((input.sql as string) ?? (input.query as string) ?? (input.task as string) ?? "").trim();
  if (!sql) throw new Error("'sql' is required.");

  const tableSchema = ((input.table_schema as string) ?? "").trim();
  const dialect = ((input.dialect as string) ?? "postgres").trim().toLowerCase();

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required.");

  const schemaSection = tableSchema ? `\nTable schema:\n${wholeText(tableSchema, 4000, "table_schema", "the table schema")}` : "";

  const client = createAnthropicClient({ apiKey });
  const output = await extractJsonWithLlm({
    client,
    model: MODELS.capability_default.id,
    maxTokens: 2000,
    prompt: `Optimize this SQL query for performance. Dialect: ${dialect}. Return ONLY valid JSON.

Original SQL:
${wholeText(sql, 5000, "sql", "the SQL")}${schemaSection}

Return JSON:
{
  "optimized_sql": "the rewritten SQL query",
  "changes_made": ["list of specific changes"],
  "estimated_improvement": "description of expected performance improvement",
  "index_recommendations": ["CREATE INDEX recommendations"],
  "explanation": "why these changes improve performance"
}`,
    truncationGuidance: "Provide a smaller SQL query or table_schema per call.",
    parseFailureError: () => new Error("Failed to optimize SQL."),
  });
  output.dialect = dialect;
  output.original_sql = sql;

  return {
    output,
    provenance: { source: "claude-haiku", fetched_at: new Date().toISOString() },
  };
});
