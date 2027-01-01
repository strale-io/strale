import { createAnthropicClient } from "../lib/anthropic-client.js";
import { MODELS } from "../lib/models.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import type Anthropic from "@anthropic-ai/sdk";
import { extractJsonWithLlm } from "./lib/llm-extract.js";
import { readArray } from "../lib/capability-input.js";
import { wholeJson, wholeText } from "./lib/whole-text.js";

export const FAKE_DATA_MAX_FIELDS_CHARS = 8_000;

registerCapability("fake-data-generate", async (input: CapabilityInput) => {
  const schema = input.schema;
  const fields = readArray(input.fields, "fields") as Array<{ name: string; type: string; constraints?: string }>;
  const count = Math.min(Math.max((input.count as number) ?? 10, 1), 1000);
  const locale = ((input.locale as string) ?? "en").trim();

  if (!schema && fields.length === 0) throw new Error("'schema' (JSON Schema) or 'fields' (array of {name, type}) is required.");

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required.");

  const schemaDesc = schema
    ? `JSON Schema:\n${wholeJson(schema, 3000, "schema")}`
    : `Fields:\n${wholeText(fields.map((f) => `- ${f.name}: ${f.type}${f.constraints ? ` (${f.constraints})` : ""}`).join("\n"), FAKE_DATA_MAX_FIELDS_CHARS, "fields", "the list")}`;

  const client = createAnthropicClient({ apiKey });
  const output = await extractJsonWithLlm({
    client,
    model: MODELS.capability_default.id,
    maxTokens: 4000,
    prompt: `Generate ${count} records of realistic fake data. Locale: ${locale}. Return ONLY valid JSON.

${schemaDesc}

Requirements:
- Data must look realistic (real-looking names, valid email formats, plausible addresses for the locale)
- For locale "${locale}": use culturally appropriate names, addresses, phone formats
- Vary the data — don't repeat patterns
- Numbers should be in reasonable ranges
- Dates should be recent (2020-2026)

Return JSON:
{
  "data": [<array of ${count} objects matching the schema>]
}`,
    truncationGuidance: "Request a smaller 'count' — fewer records per call.",
    parseFailureError: () => new Error("Failed to generate fake data."),
  });
  output.schema_used = schema ? "json_schema" : "field_list";
  output.locale = locale;
  output.record_count = Array.isArray(output.data) ? output.data.length : 0;

  return {
    output,
    provenance: { source: "claude-haiku", fetched_at: new Date().toISOString() },
  };
});
