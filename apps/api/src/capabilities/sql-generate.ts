import { createAnthropicClient } from "../lib/anthropic-client.js";
import { MODELS } from "../lib/models.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import type Anthropic from "@anthropic-ai/sdk";
import { extractJsonWithLlm } from "./lib/llm-extract.js";
import { wholeText } from "./lib/whole-text.js";

registerCapability("sql-generate", async (input: CapabilityInput) => {
  const query = ((input.natural_language_query as string) ?? (input.query as string) ?? (input.task as string) ?? "").trim();
  if (!query) throw new Error("'natural_language_query' is required.");

  const tableSchema = ((input.table_schema as string) ?? "").trim();
  const dialect = ((input.dialect as string) ?? "postgres").trim().toLowerCase();

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required.");

  const schemaSection = tableSchema ? `\nTable schema:\n${wholeText(tableSchema, 6000, "table_schema", "the table schema")}` : "";

  const client = createAnthropicClient({ apiKey });
  const output = await extractJsonWithLlm({
    client,
    model: MODELS.capability_default.id,
    maxTokens: 1500,
    prompt: `Generate a SQL query from this natural language description. Dialect: ${dialect}. Return ONLY valid JSON.

Query: "${query}"${schemaSection}

Return JSON:
{
  "sql": "the SQL query",
  "explanation": "plain language explanation of what the query does",
  "tables_referenced": ["list of tables used"],
  "joins_used": ["list of join types used, e.g. 'INNER JOIN users ON...'"],
  "estimated_complexity": "simple/moderate/complex"
}`,
    truncationGuidance: "Provide a smaller table_schema per call.",
    parseFailureError: () => new Error("Failed to generate SQL."),
  });
  output.dialect = dialect;

  return {
    output,
    provenance: { source: "claude-haiku", fetched_at: new Date().toISOString() },
  };
});
