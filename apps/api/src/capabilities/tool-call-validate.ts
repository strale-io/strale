import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { compileSchema, plain, type Finding } from "../lib/json-schema-check.js";
import { withinOneCall } from "../lib/time-limit.js";

registerCapability("tool-call-validate", async (input: CapabilityInput) => withinOneCall(
  () => validate(input),
  () => inputRefusal("'tool_input' must be an object that can be checked in one call.", "tool_input", "Send 'tool_input' with less nesting or shorter names, or check one part at a time."),
));

function validate(input: CapabilityInput) {
  const toolName = ((input.tool_name as string) ?? "").trim();
  const toolInput = input.tool_input;
  const expectedSchema = input.expected_schema as Record<string, unknown> | undefined;

  if (!toolName) throw new Error("'tool_name' is required.");
  if (toolInput === undefined) throw new Error("'tool_input' (JSON object) is required.");
  if (!expectedSchema && typeof expectedSchema !== "boolean") throw new Error("'expected_schema' (JSON Schema) is required.");

  const check = compileSchema(expectedSchema, "expected_schema");

  const corrections: Record<string, unknown> = {};
  const correctedInput = JSON.parse(JSON.stringify(toolInput)); // deep clone

  // Repair first, so that the errors are about what is left after repair.
  repair(correctedInput, expectedSchema, "#", corrections);

  const errors: Array<{ path: string; message: string; expected: string; received: string }> = [];
  check(correctedInput, (f) => errors.push(asError(f)));

  const hasCorrections = Object.keys(corrections).length > 0;

  return {
    output: {
      tool_name: toolName,
      valid: errors.length === 0,
      error_count: errors.length,
      errors,
      corrected_input: hasCorrections ? correctedInput : null,
      corrections_applied: hasCorrections ? corrections : null,
    },
    provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
  };
}

/** The words this tool has always used for a wrong type; every other rule in the checker's. */
function asError(f: Finding) {
  const error = { path: f.path, message: f.message(), expected: f.expected(), received: f.received() };
  if (f.keyword === "required") error.message = `Required field '${f.key}' is missing`;
  if (f.keyword === "enum") error.message = `Value must be one of: ${f.allowed!.map(plain).join(", ")}`;
  if (f.keyword === "type") {
    if (error.expected === "integer" && error.received === "number") error.received = "float";
    else if (error.received === "integer") error.received = "number";
    error.message = `Expected ${error.expected}`;
  }
  return error;
}

/** Changes common type mismatches in place, along `properties`. The checker judges the result. */
function repair(data: unknown, schema: unknown, path: string, corrections: Record<string, unknown>): void {
  const props = (schema as { properties?: Record<string, { type?: unknown; properties?: unknown }> }).properties;
  if (!props || typeof data !== "object" || data === null) return;
  const obj = data as Record<string, unknown>;

  for (const [key, propSchema] of Object.entries(props)) {
    if (!Object.hasOwn(obj, key)) continue;
    const value = obj[key];
    const fixed = repaired(value, propSchema.type);
    if (fixed) {
      obj[key] = fixed.value;
      corrections[`${path}/${key}`] = fixed.note;
    } else {
      repair(value, propSchema, `${path}/${key}`, corrections);
    }
  }
}

function repaired(value: unknown, type: unknown): { value: unknown; note: string } | null {
  const from = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
  if ((type === "number" || type === "integer") && typeof value === "string" && value.trim() !== "") {
    const num = Number(value);
    // Nothing is rounded or lost: "5.9" is no integer, and a longer number than a double holds stays text.
    const exact = Number.isFinite(num) && (Number.isInteger(num) ? Number.isSafeInteger(num) : type === "number");
    return exact ? { value: num, note: `string "${value}" → number ${num}` } : null;
  }
  if (type === "string" && (typeof value === "number" || typeof value === "boolean")) {
    return { value: String(value), note: `${from} ${JSON.stringify(value)} → string "${value}"` };
  }
  if (type === "boolean" && (value === "true" || value === 1)) return { value: true, note: `${from} ${JSON.stringify(value)} → boolean true` };
  if (type === "boolean" && (value === "false" || value === 0)) return { value: false, note: `${from} ${JSON.stringify(value)} → boolean false` };
  if (type === "array" && !Array.isArray(value) && value !== null) return { value: [value], note: `${from} wrapped in array` };
  return null;
}
