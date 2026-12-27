import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { ErrorList } from "../lib/error-list.js";
import { compileSchema } from "../lib/json-schema-check.js";
import { withTimeLimit } from "../lib/time-limit.js";

registerCapability("json-schema-validate", async (input: CapabilityInput) => {
  const data = input.data;
  const schema = input.schema;

  if (data === undefined) throw new Error("'data' is required.");
  if (typeof schema !== "boolean" && (!schema || typeof schema !== "object")) throw new Error("'schema' is required. Provide a JSON Schema object.");

  const errors = new ErrorList();
  withTimeLimit(
    () => compileSchema(schema, "schema")(data, (f) => errors.add(f.path, f.message)),
    () => inputRefusal("'schema' must be a schema that can be checked in one call.", "schema", "Send 'schema' with simpler patterns, without repeats inside repeats, with less nesting, or check less data at a time."),
  );

  const { errors: listed, errors_note } = errors.toOutput();
  return {
    output: {
      valid: errors.count === 0,
      error_count: errors.count,
      errors: listed,
      ...(errors_note ? { errors_note } : {}),
    },
    provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
  };
});
