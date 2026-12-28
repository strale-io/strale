import { CapabilityRefusalError, inputRefusal } from "../lib/capability-refusal.js";
import { loadYaml, SECOND_DOCUMENT, yamlReason } from "../lib/safe-yaml.js";
import { withinOneCall } from "../lib/time-limit.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";
import { registerCapability, type CapabilityInput } from "./index.js";

const MAX_SPEC_BYTES = 1024 * 1024;
/** Reading blocks every other request. Ordinary specs take 0.6 s at 1 MB; this stops the ones built to be slow. */
const TIME_LIMIT_MS = 1_500;

const METHODS = ["get", "post", "put", "patch", "delete", "options", "head", "trace"];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

registerCapability("openapi-validate", async (input: CapabilityInput) => withinOneCall(
  () => validate(input),
  () => inputRefusal("'spec' must be a document that can be validated in one call.", "spec", "Send 'spec' as a smaller document, or split it by path."),
  TIME_LIMIT_MS,
));

/** JSON, else YAML. */
function readSpec(spec: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(spec);
  } catch {
    // degraded-ok: text that is not JSON is read as YAML, which refuses what it cannot read.
    try {
      // `yaml` does not treat a lone CR as a line break.
      parsed = loadYaml(spec.replace(/\r\n?/g, "\n"));
    } catch (e) {
      if (e instanceof Error && e.message === SECOND_DOCUMENT) {
        throw inputRefusal("'spec' must be a single YAML document.", "spec", "Send 'spec' as one OpenAPI document in JSON or YAML.");
      }
      const prefix = "'spec' must be valid JSON or YAML. ";
      const message = prefix + yamlReason(e);
      // The reason quotes the document; a word in it must not read as our failure.
      throw inputRefusal(classifyTransactionFailure(message) === "caller_input" ? message : `${prefix}The document could not be parsed.`, "spec", "Send 'spec' as one OpenAPI document in JSON or YAML.");
    }
  }
  if (!isObject(parsed)) throw inputRefusal("'spec' must be an OpenAPI document, which is an object.", "spec", "Send 'spec' as one OpenAPI document in JSON or YAML.");
  return parsed;
}

function validate(input: CapabilityInput) {
  const raw = input.spec ?? input.task ?? "";
  let spec: string;
  if (typeof raw === "string") {
    // Not trim(): the first line's indent is part of an evenly indented YAML document.
    spec = raw.replace(/^\uFEFF/, "").replace(/^\s*[\r\n]/, "").trimEnd();
  } else if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    // A caller that already parsed the spec: validate the object directly.
    spec = JSON.stringify(raw);
  } else {
    throw new CapabilityRefusalError(
      "'spec' must be an OpenAPI document as a JSON/YAML string or a JSON object.",
    );
  }
  if (!spec) throw new Error("'spec' (OpenAPI JSON or YAML string) is required.");

  const bytes = Buffer.byteLength(spec, "utf8");
  if (bytes > MAX_SPEC_BYTES) {
    throw inputRefusal(`'spec' must be 1 MB or less; received ${Math.ceil(bytes / 1024)} KB.`, "spec", "Send 'spec' as a smaller document, or one part of it at a time.");
  }
  const parsed = readSpec(spec);

  const errors: Array<{ path: string; message: string; severity: string }> = [];
  const warnings: Array<{ path: string; message: string }> = [];

  // Detect version
  // YAML reads `swagger: 2.0` as the number 2, so a whole number gets its ".0" back.
  const declared = parsed.openapi ?? parsed.swagger;
  const version = typeof declared === "string" ? declared
    : typeof declared === "number" ? (Number.isInteger(declared) ? declared.toFixed(1) : String(declared))
    : "unknown";
  const isV3 = version.startsWith("3");

  // Check required top-level fields
  if (version === "unknown" || version === "") {
    errors.push({ path: "/", message: "Missing 'openapi' or 'swagger' version field", severity: "error" });
  }
  if (!parsed.info) {
    errors.push({ path: "/info", message: "Missing required 'info' object", severity: "error" });
  } else {
    const info = parsed.info as Record<string, unknown>;
    if (!info.title) errors.push({ path: "/info/title", message: "Missing required 'info.title'", severity: "error" });
    if (!info.version) errors.push({ path: "/info/version", message: "Missing required 'info.version'", severity: "error" });
  }

  // 3.1 allows a document that only holds components or webhooks.
  const pathsOptional = version.startsWith("3.1") && Boolean(parsed.components || parsed.webhooks);
  if (!parsed.paths && isV3 && !pathsOptional) {
    errors.push({ path: "/paths", message: "Missing 'paths' object", severity: "error" });
  }

  // Count endpoints and schemas
  let endpointCount = 0;
  let schemaCount = 0;

  if (parsed.paths && typeof parsed.paths === "object") {
    const paths = parsed.paths as Record<string, Record<string, unknown>>;
    for (const [path, methods] of Object.entries(paths)) {
      if (typeof methods !== "object" || methods === null) continue;
      for (const [method, operation] of Object.entries(methods)) {
        if (!METHODS.includes(method)) continue;
        endpointCount++;
        const op = isObject(operation) ? operation : {};

        // Check each operation
        if (!op.responses) {
          warnings.push({ path: `${path}.${method}`, message: "Missing 'responses' object" });
        }
        if (!op.operationId) {
          warnings.push({ path: `${path}.${method}`, message: "Missing 'operationId' (recommended)" });
        }
        if (!op.summary && !op.description) {
          warnings.push({ path: `${path}.${method}`, message: "Missing 'summary' or 'description'" });
        }
      }
    }
  }

  // Count schemas
  if (isV3 && parsed.components && typeof parsed.components === "object") {
    const components = parsed.components as Record<string, unknown>;
    if (components.schemas && typeof components.schemas === "object") {
      schemaCount = Object.keys(components.schemas as Record<string, unknown>).length;
    }
  } else if (parsed.definitions && typeof parsed.definitions === "object") {
    schemaCount = Object.keys(parsed.definitions as Record<string, unknown>).length;
  }

  // Check servers (v3)
  if (isV3 && !parsed.servers) {
    warnings.push({ path: "/servers", message: "No 'servers' defined — consumers won't know the base URL" });
  }

  return {
    output: {
      valid: errors.length === 0,
      version_detected: version,
      errors,
      warnings,
      endpoint_count: endpointCount,
      schema_count: schemaCount,
      error_count: errors.length,
      warning_count: warnings.length,
    },
    provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
  };
}
