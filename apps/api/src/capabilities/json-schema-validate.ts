import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { ErrorList } from "../lib/error-list.js";
import { withTimeLimit } from "../lib/time-limit.js";

registerCapability("json-schema-validate", async (input: CapabilityInput) => {
  const data = input.data;
  const schema = input.schema;

  if (data === undefined) throw new Error("'data' is required.");
  if (!schema || typeof schema !== "object") throw new Error("'schema' is required. Provide a JSON Schema object.");

  const errors = new ErrorList();
  withTimeLimit(
    () => validateNode(data, schema as SchemaNode, "#", errors),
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

interface SchemaNode {
  type?: string | string[];
  required?: string[];
  properties?: Record<string, SchemaNode>;
  items?: SchemaNode;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minItems?: number;
  maxItems?: number;
  format?: string;
  const?: unknown;
  oneOf?: SchemaNode[];
  anyOf?: SchemaNode[];
  allOf?: SchemaNode[];
  not?: SchemaNode;
  additionalProperties?: boolean | SchemaNode;
}

function matches(data: unknown, schema: SchemaNode, path: string): boolean {
  const errors = new ErrorList(0);
  validateNode(data, schema, path, errors);
  return errors.count === 0;
}

function validateNode(data: unknown, schema: SchemaNode, path: string, errors: ErrorList): void {
  // const
  if ("const" in schema && data !== schema.const) {
    errors.add(path, () => `Expected constant value ${JSON.stringify(schema.const)}, got ${JSON.stringify(data)}`);
    return;
  }

  // enum
  if (schema.enum && !schema.enum.some((v) => JSON.stringify(v) === JSON.stringify(data))) {
    errors.add(path, () => `Value must be one of: ${schema.enum!.map((v) => JSON.stringify(v)).join(", ")}`);
    return;
  }

  // type
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actualType = getJsonType(data);
    if (!types.includes(actualType)) {
      errors.add(path, () => `Expected type ${types.join("|")}, got ${actualType}`);
      return;
    }
  }

  // string validations
  if (typeof data === "string") {
    if (schema.minLength !== undefined && data.length < schema.minLength) {
      errors.add(path, () => `String length ${data.length} is less than minimum ${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && data.length > schema.maxLength) {
      errors.add(path, () => `String length ${data.length} exceeds maximum ${schema.maxLength}`);
    }
    if (schema.pattern) {
      try {
        if (!new RegExp(schema.pattern).test(data)) {
          errors.add(path, () => `String does not match pattern: ${schema.pattern}`);
        }
      } catch {
        // degraded-ok: no upstream here; a pattern that is not a valid regular expression cannot be checked and is left out, as before.
      }
    }
    if (schema.format === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data)) {
      errors.add(path, () => "Invalid email format");
    }
    if (schema.format === "uri" && !/^https?:\/\/.+/.test(data)) {
      errors.add(path, () => "Invalid URI format");
    }
    if (schema.format === "date" && isNaN(Date.parse(data))) {
      errors.add(path, () => "Invalid date format");
    }
  }

  // number validations
  if (typeof data === "number") {
    if (schema.minimum !== undefined && data < schema.minimum) {
      errors.add(path, () => `Value ${data} is less than minimum ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && data > schema.maximum) {
      errors.add(path, () => `Value ${data} exceeds maximum ${schema.maximum}`);
    }
  }

  // object validations
  if (data !== null && typeof data === "object" && !Array.isArray(data)) {
    const obj = data as Record<string, unknown>;

    if (schema.required) {
      for (const key of schema.required) {
        if (!(key in obj)) {
          errors.add(`${path}/${key}`, () => `Required property '${key}' is missing`);
        }
      }
    }

    if (schema.properties) {
      for (const [key, propSchema] of Object.entries(schema.properties)) {
        if (key in obj) {
          validateNode(obj[key], propSchema, `${path}/${key}`, errors);
        }
      }
    }

    if (schema.additionalProperties === false && schema.properties) {
      const allowed = new Set(Object.keys(schema.properties));
      for (const key of Object.keys(obj)) {
        if (!allowed.has(key)) {
          errors.add(`${path}/${key}`, () => `Additional property '${key}' is not allowed`);
        }
      }
    }
  }

  // array validations
  if (Array.isArray(data)) {
    if (schema.minItems !== undefined && data.length < schema.minItems) {
      errors.add(path, () => `Array length ${data.length} is less than minimum ${schema.minItems}`);
    }
    if (schema.maxItems !== undefined && data.length > schema.maxItems) {
      errors.add(path, () => `Array length ${data.length} exceeds maximum ${schema.maxItems}`);
    }
    if (schema.items) {
      for (let i = 0; i < data.length; i++) {
        validateNode(data[i], schema.items, `${path}/${i}`, errors);
      }
    }
  }

  // Combinators
  if (schema.allOf) {
    for (const sub of schema.allOf) {
      validateNode(data, sub, path, errors);
    }
  }
  if (schema.anyOf) {
    const anyValid = schema.anyOf.some((sub) => matches(data, sub, path));
    if (!anyValid) {
      errors.add(path, () => "Value does not match any of the anyOf schemas");
    }
  }
  if (schema.oneOf) {
    const matchCount = schema.oneOf.filter((sub) => matches(data, sub, path)).length;
    if (matchCount !== 1) {
      errors.add(path, () => `Value must match exactly one of oneOf schemas (matched ${matchCount})`);
    }
  }
}

function getJsonType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}
