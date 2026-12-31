import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { ErrorList } from "../lib/error-list.js";
import { compileSchema, plain, type Finding } from "../lib/json-schema-check.js";
import { jsonShape, MAX_NESTING, printJson } from "../lib/json-shape.js";
import { withTimeLimit } from "../lib/time-limit.js";
import { extractJsonObject } from "./lib/llm-json.js";

registerCapability("llm-output-validate", async (input: CapabilityInput) => {
  const llmOutput = ((input.llm_output as string) ?? (input.output as string) ?? (input.task as string) ?? "").trim();
  if (!llmOutput) throw new Error("'llm_output' is required.");

  const schema = input.expected_schema ?? input.schema;
  const strictMode = (input.strict_mode as boolean) ?? false;

  // Step 1: parse, with repairs
  const { parsed, parseError, autoFixed } = withTimeLimit(() => parseWithRepairs(llmOutput), unreadable);
  if (jsonShape(parsed).depth > MAX_NESTING) throw unreadable();

  const errors = new ErrorList();

  // Step 2: Schema validation if schema provided
  if (parseError === null && schema !== undefined && schema !== null && schema !== "") {
    withTimeLimit(
      () => compileSchema(schema, "expected_schema")(
        parsed,
        (f) => errors.add(f.path, () => wording(f)),
        { allowAdditional: !strictMode },
      ),
      () => inputRefusal("'expected_schema' must be a schema that can be checked in one call.", "expected_schema", "Send 'expected_schema' with simpler patterns, without repeats inside repeats, with less nesting, or check less data at a time."),
    );
  }

  const valid = errors.count === 0 && parseError === null;

  const output: Record<string, unknown> = {
    valid,
    parsed_output: parsed,
    parse_error: parseError,
    auto_fixed: autoFixed,
    error_count: errors.count + (parseError ? 1 : 0),
    ...errors.toOutput(),
  };

  if (autoFixed && parsed !== null) {
    output.auto_fixed_output = printJson(parsed);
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

/** The words this tool has always used, where they differ from the checker's. */
function wording(f: Finding): string {
  switch (f.keyword) {
    case "type": {
      const actual = f.received() === "integer" ? "number" : f.received();
      return f.expected() === "integer" ? `Expected integer, got ${actual}` : `Expected type ${f.expected()}, got ${actual}`;
    }
    case "required": return `Required field '${f.key}' is missing`;
    case "additionalProperties": return `Unexpected additional property '${f.key}'`;
    case "enum": return `Value must be one of: ${f.allowed!.map(plain).join(", ")}`;
    case "minLength": return `String too short (min ${f.expected()})`;
    case "maxLength": return `String too long (max ${f.expected()})`;
    case "minimum": return `Value ${f.received()} is below minimum ${f.expected()}`;
    case "maximum": return `Value ${f.received()} is above maximum ${f.expected()}`;
    default: return f.message();
  }
}
