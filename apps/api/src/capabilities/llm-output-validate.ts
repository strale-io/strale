import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { ErrorList } from "../lib/error-list.js";
import { jsonShape, MAX_NESTING } from "../lib/json-shape.js";
import { withTimeLimit } from "../lib/time-limit.js";
import { extractJsonObject } from "./lib/llm-json.js";

const MAX_INDENTATION = 2_000_000;

registerCapability("llm-output-validate", async (input: CapabilityInput) => {
  const llmOutput = ((input.llm_output as string) ?? (input.output as string) ?? (input.task as string) ?? "").trim();
  if (!llmOutput) throw new Error("'llm_output' is required.");

  const schema = input.expected_schema ?? input.schema;
  const strictMode = (input.strict_mode as boolean) ?? false;

  // Step 1: parse, with repairs
  const { parsed, parseError, autoFixed } = withTimeLimit(() => parseWithRepairs(llmOutput), unreadable);
  const { depth, indentation } = jsonShape(parsed);
  if (depth > MAX_NESTING) throw unreadable();

  const errors = new ErrorList();

  // Step 2: Schema validation if schema provided
  if (parsed !== null && schema) {
    withTimeLimit(
      () => validateSchema(parsed, schema as Record<string, unknown>, "#", errors, strictMode),
      () => inputRefusal("'expected_schema' must be a schema that can be checked in one call.", "expected_schema", "Send 'expected_schema' with simpler patterns, without repeats inside repeats, with less nesting, or check less data at a time."),
    );
  }

  const valid = parsed !== null && errors.count === 0 && parseError === null;

  const output: Record<string, unknown> = {
    valid,
    parsed_output: parsed,
    parse_error: parseError,
    auto_fixed: autoFixed,
    error_count: errors.count + (parseError ? 1 : 0),
    ...errors.toOutput(),
  };

  if (autoFixed && parsed !== null) {
    // Indented for reading, unless the spaces would be most of the answer.
    output.auto_fixed_output = JSON.stringify(parsed, null, indentation > MAX_INDENTATION ? undefined : 2);
  }

  return {
    output,
    provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
  };
});

const unreadable = () => inputRefusal("'llm_output' must be text that can be read as JSON in one call.", "llm_output", "Send 'llm_output' as only the JSON part of the text, with less nesting, or in smaller parts.");

function parseWithRepairs(llmOutput: string): { parsed: unknown; parseError: string | null; autoFixed: boolean } {
  let parsed: unknown = null;
  let parseError: string | null = null;
  let autoFixed = false;

  try {
    parsed = JSON.parse(llmOutput);
  } catch (e) {
    // degraded-ok: no upstream here; unless a repair below succeeds, the answer says valid false with this parse_error.
    parseError = e instanceof Error ? e.message : String(e);

    // Attempt auto-repair
    let repaired = llmOutput;
    // Strip markdown code blocks
    repaired = repaired.replace(/^```(?:json)?\s*\n?/i, "").replace(/\n?```\s*$/i, "");
    // Remove trailing commas before } or ]
    repaired = repaired.replace(/,\s*([}\]])/g, "$1");
    // Quote unquoted keys
    repaired = repaired.replace(/([{,]\s*)(\w+)\s*:/g, '$1"$2":');
    // Replace single quotes around values
    repaired = repaired.replace(/:\s*'([^']*)'/g, ': "$1"');
    // Fix True/False/None → true/false/null
    repaired = repaired.replace(/\bTrue\b/g, "true").replace(/\bFalse\b/g, "false").replace(/\bNone\b/g, "null");

    try {
      parsed = JSON.parse(repaired);
      autoFixed = true;
      parseError = null;
    } catch {
      // degraded-ok: no upstream here; parse_error from the first attempt stays set unless an extraction below succeeds.
      // Try extracting JSON object/array from text
      const from = llmOutput.search(/[\[{]/);
      const to = Math.max(llmOutput.lastIndexOf("]"), llmOutput.lastIndexOf("}"));
      if (from !== -1 && to > from) {
        let extracted = llmOutput.slice(from, to + 1);
        extracted = extracted.replace(/,\s*([}\]])/g, "$1");
        try {
          parsed = JSON.parse(extracted);
          autoFixed = true;
          parseError = null;
        } catch { /* fall through to the balanced-brace scanner */ }
      }

      // Last resort: the greedy match above runs to the LAST bracket in the
      // input, so it over-captures when prose after the JSON contains one
      // ("{...}\n\nNote: use {x}"). The scanner is brace-balanced and
      // string-aware, so it recovers that shape. Object-only by design —
      // the greedy branch above still owns top-level arrays.
      // No empty-extraction guard here, unlike the paid extractors: this
      // capability is free, and `{}` is a perfectly valid thing to ask it to
      // validate. Reporting on empty input is the product, not a failure.
      if (parsed === null) {
        const scanned = extractJsonObject(llmOutput);
        if (scanned !== null) {
          parsed = scanned;
          autoFixed = true;
          parseError = null;
        }
      }
    }
  }

  return { parsed, parseError, autoFixed };
}

function validateSchema(
  data: unknown,
  schema: Record<string, unknown>,
  path: string,
  errors: ErrorList,
  strict: boolean,
): void {
  // Type check
  if (schema.type) {
    const schemaType = schema.type as string;
    const actualType = Array.isArray(data) ? "array" : data === null ? "null" : typeof data;
    if (schemaType === "integer") {
      if (typeof data !== "number" || !Number.isInteger(data)) {
        errors.add(path, () => `Expected integer, got ${actualType}`);
        return;
      }
    } else if (schemaType !== actualType) {
      errors.add(path, () => `Expected type ${schemaType}, got ${actualType}`);
      return;
    }
  }

  // Required fields
  if (schema.required && Array.isArray(schema.required) && typeof data === "object" && data !== null) {
    for (const key of schema.required as string[]) {
      if (!(key in (data as Record<string, unknown>))) {
        errors.add(`${path}/${key}`, () => `Required field '${key}' is missing`);
      }
    }
  }

  // Properties
  if (schema.properties && typeof data === "object" && data !== null && !Array.isArray(data)) {
    const obj = data as Record<string, unknown>;
    const props = schema.properties as Record<string, Record<string, unknown>>;

    for (const [key, propSchema] of Object.entries(props)) {
      if (key in obj) {
        validateSchema(obj[key], propSchema, `${path}/${key}`, errors, strict);
      }
    }

    // Additional properties check in strict mode
    if (strict && schema.additionalProperties === false) {
      for (const key of Object.keys(obj)) {
        if (!(key in props)) {
          errors.add(`${path}/${key}`, () => `Unexpected additional property '${key}'`);
        }
      }
    }
  }

  // Array items
  if (schema.items && Array.isArray(data)) {
    const itemSchema = schema.items as Record<string, unknown>;
    for (let i = 0; i < data.length; i++) {
      validateSchema(data[i], itemSchema, `${path}/${i}`, errors, strict);
    }
  }

  // Enum
  if (schema.enum && Array.isArray(schema.enum)) {
    if (!(schema.enum as unknown[]).includes(data)) {
      errors.add(path, () => `Value must be one of: ${(schema.enum as unknown[]).join(", ")}`);
    }
  }

  // String constraints
  if (typeof data === "string") {
    if (schema.minLength !== undefined && data.length < (schema.minLength as number)) {
      errors.add(path, () => `String too short (min ${schema.minLength})`);
    }
    if (schema.maxLength !== undefined && data.length > (schema.maxLength as number)) {
      errors.add(path, () => `String too long (max ${schema.maxLength})`);
    }
    if (schema.pattern) {
      try {
        if (!new RegExp(schema.pattern as string).test(data)) {
          errors.add(path, () => `String does not match pattern: ${schema.pattern}`);
        }
      } catch { /* invalid regex in schema */ }
    }
  }

  // Number constraints
  if (typeof data === "number") {
    if (schema.minimum !== undefined && data < (schema.minimum as number)) {
      errors.add(path, () => `Value ${data} is below minimum ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && data > (schema.maximum as number)) {
      errors.add(path, () => `Value ${data} is above maximum ${schema.maximum}`);
    }
  }
}
