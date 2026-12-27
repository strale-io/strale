/** The four tools that take a caller's JSON Schema, checked through their executors. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv } from "ajv";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { afterEach, describe, expect, it, vi } from "vitest";
const dns = vi.hoisted(() => ({ resolve4: vi.fn(), resolve6: vi.fn() }));
vi.mock("dns/promises", () => ({ default: dns }));
import { getDirectExecutor } from "./index.js";
import { withAcquisitionMethod } from "../lib/data-access.js";
import { __resetRobotsCacheForTests } from "../lib/robots-txt.js";
import "./api-health-check.js";
import "./json-schema-validate.js";
import "./llm-output-validate.js";
import "./tool-call-validate.js";

type Output = Record<string, any>;
const run = async (slug: string, input: Record<string, unknown>): Promise<Output> => (await getDirectExecutor(slug)!(input)).output as Output;
const validate = (data: unknown, schema: unknown) => run("json-schema-validate", { data, schema });
const llm = (data: unknown, schema: unknown, more: Output = {}) => run("llm-output-validate", { llm_output: JSON.stringify(data), expected_schema: schema, ...more });
const tool = (data: unknown, schema: unknown) => run("tool-call-validate", { tool_name: "t", tool_input: data, expected_schema: schema });
async function api(body: unknown, schema: unknown, fetched: string[] = []): Promise<Output> {
  dns.resolve4.mockResolvedValue(["93.184.216.34"]);
  dns.resolve6.mockResolvedValue([]);
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
    fetched.push(String(url));
    return String(url).endsWith("/robots.txt")
      ? new Response("", { status: 404 })
      : new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }));
  return withAcquisitionMethod("customer_directed_fetch", () => run("api-health-check", { url: "https://api.example.com/x", expected_schema: schema }));
}
afterEach(() => {
  vi.unstubAllGlobals();
  __resetRobotsCacheForTests();
});

const refusal = (field: string, about: string) => ({
  isCapabilityRefusal: true,
  message: expect.stringContaining(about),
  details: { field },
});

describe("answers that were wrong", () => {
  it("json-schema-validate: a whole number is a number", async () => {
    expect(await validate(5, { type: "number" })).toMatchObject({ valid: true, error_count: 0 });
  });
  it("llm-output-validate: a list of types", async () => {
    expect(await llm({ a: null }, { properties: { a: { type: ["string", "null"] } } })).toMatchObject({ valid: true });
  });
  it("api-health-check: integers", async () => {
    expect(await api({ id: 1 }, { type: "object", properties: { id: { type: "integer" } } })).toMatchObject({ schema_valid: true, is_healthy: true });
  });
  it.each(["toString", "constructor", "__proto__", "hasOwnProperty"])("%s is not there just because every object has it", async (key) => {
    const schema = { type: "object", required: [key] };
    expect(await validate({}, schema)).toMatchObject({ valid: false, errors: [{ path: `#/${key}`, message: `Required property '${key}' is missing` }] });
    expect(await llm({}, schema)).toMatchObject({ valid: false, errors: [{ path: `#/${key}`, message: `Required field '${key}' is missing` }] });
    expect(await tool({}, schema)).toMatchObject({ valid: false, errors: [{ path: `#/${key}`, expected: "present", received: "missing" }] });
    expect(await api({}, schema)).toMatchObject({ schema_valid: false, schema_errors: [`Missing required field: ${key}`] });
  });
  it("a __proto__ property is checked like any other", async () => {
    const data = JSON.parse('{"__proto__": 1}');
    const schema = JSON.parse('{"properties": {"__proto__": {"type": "string"}}, "additionalProperties": false}');
    expect(await validate(data, schema)).toMatchObject({ valid: false, error_count: 1, errors: [{ path: "#/__proto__" }] });
  });
  it("a local $ref is followed", async () => {
    const schema = { $defs: { "a/b~c": { type: "integer" } }, properties: { n: { $ref: "#/$defs/a~1b~0c" }, next: { $ref: "#" } } };
    const data = { n: 1, next: { n: "x" } };
    for (const output of [await validate(data, schema), await llm(data, schema), await tool(data, schema)]) {
      expect(output).toMatchObject({ valid: false, errors: [{ path: "#/next/n" }] });
    }
    expect(await api(data, schema)).toMatchObject({ schema_valid: false, schema_errors: ["Field 'next/n': expected integer, got string"] });
  });
  it("enum and const compare values, not the order of keys", async () => {
    expect(await validate({ b: 2, a: 1 }, { enum: [{ a: 1, b: 2 }] })).toMatchObject({ valid: true });
    expect(await llm({ b: 2, a: 1 }, { const: { a: 1, b: 2 } })).toMatchObject({ valid: true });
    expect(await llm([1], { enum: [[1]] })).toMatchObject({ valid: true });
  });
  it("llm-output-validate checks the output null", async () => {
    expect(await llm(null, { type: "object" })).toMatchObject({ valid: false, error_count: 1 });
    expect(await llm(null, { type: "null" })).toMatchObject({ valid: true });
  });
  it("tool-call-validate applies nested rules", async () => {
    const schema = { type: "object", properties: { a: { type: "object", required: ["b"], additionalProperties: false, properties: { n: { type: "integer", maximum: 3 } } } } };
    const output = await tool({ a: { n: "9", x: 1 } }, schema);
    expect(output).toMatchObject({ valid: false, error_count: 3, corrected_input: { a: { n: 9, x: 1 } } });
    expect(output.errors).toEqual(expect.arrayContaining([
      { path: "#/a/b", message: "Required field 'b' is missing", expected: "present", received: "missing" },
      { path: "#/a/n", message: "Value 9 exceeds maximum 3", expected: "3", received: "9" },
      expect.objectContaining({ path: "#/a/x", received: "present" }),
    ]));
  });
  it.each(["5.9", "", "  ", "Infinity", "12345678901234567890"])("tool-call-validate does not turn %j into an integer", async (value) => {
    expect(await tool({ n: value }, { properties: { n: { type: "integer" } } })).toEqual(expect.objectContaining({
      valid: false,
      corrected_input: null,
      errors: [{ path: "#/n", message: "Expected integer", expected: "integer", received: "string" }],
    }));
  });
  it("tool-call-validate keeps a value that one of the listed types allows", async () => {
    expect(await tool({ a: null, b: 2 }, { properties: { a: { type: ["string", "null"] }, b: { type: "number" } } })).toMatchObject({ valid: true, corrected_input: null });
  });
});

describe("what stays as it was", () => {
  it("tool-call-validate still repairs", async () => {
    const schema = { properties: { n: { type: "integer" }, s: { type: "string" }, b: { type: "boolean" }, l: { type: "array", items: { type: "string" } } } };
    expect(await tool({ n: "5", s: 7, b: "false", l: "x" }, schema)).toMatchObject({ valid: true, corrected_input: { n: 5, s: "7", b: false, l: ["x"] } });
    expect(await tool({ n: 1.5 }, schema)).toMatchObject({ errors: [{ path: "#/n", message: "Expected integer", expected: "integer", received: "float" }] });
  });
  it("llm-output-validate tolerates extra properties unless strict_mode is set", async () => {
    const model = { type: "object", properties: { a: { type: "integer" } }, additionalProperties: false };
    for (const schema of [model, { anyOf: [model, { type: "null" }] }, { oneOf: [model, { type: "null" }] }]) {
      expect(await llm({ a: 1, x: 1 }, schema)).toMatchObject({ valid: true });
      expect(await llm({ a: 1, x: 1 }, schema, { strict_mode: true })).toMatchObject({ valid: false });
    }
    expect(await llm({ a: 1, x: 1 }, model, { strict_mode: true })).toMatchObject({ errors: [{ path: "#/x", message: "Unexpected additional property 'x'" }] });
    const either = { oneOf: [{ properties: { a: {} }, additionalProperties: false }, { properties: { a: {}, b: {} }, additionalProperties: false }] };
    expect(await llm({ a: 1, b: 1 }, either)).toMatchObject({ valid: true });
  });
  it("llm-output-validate keeps its messages", async () => {
    const output = await llm({ i: 1.5, s: "a", n: 9, e: "c", t: 1 }, { properties: {
      i: { type: "integer" }, s: { type: "string", minLength: 2 }, n: { maximum: 3 }, e: { enum: ["a", "b"] }, t: { type: "string" },
    } });
    expect((output.errors as Array<{ message: string }>).map((e) => e.message)).toEqual([
      "Expected integer, got number", "String too short (min 2)", "Value 9 is above maximum 3", "Value must be one of: a, b", "Expected type string, got number",
    ]);
  });
  it("api-health-check keeps its messages and lists at most 200", async () => {
    expect(await api([1], { type: "object" })).toMatchObject({ schema_errors: ["Expected type object, got array"] });
    const output = await api(Array(300).fill(1), { items: { type: "string" } });
    expect(output.schema_errors).toHaveLength(201);
    expect((output.schema_errors as string[])[200]).toBe("Lists the first 200 of 300 errors.");
  });
});

describe("a schema that cannot be applied is refused, unbilled", () => {
  const unusable: Array<[string, unknown, string]> = [
    ["a remote $ref", { $ref: "https://example.com/s.json" }, "'$ref'"],
    ["an anchor $ref", { $ref: "#node", $defs: { a: { $anchor: "node" } } }, "'$ref'"],
    ["a $ref to nothing", { $ref: "#/$defs/none" }, "points to nothing"],
    ["a $ref to a built-in name", { $ref: "#/constructor" }, "points to nothing"],
    ["a $ref under a nested $id", { properties: { a: { $id: "urn:a", $defs: { b: {} }, $ref: "#/$defs/b" } } }, "'$id'"],
    ["a $ref into a subschema with its own $id", { $defs: { o: { $id: "https://x/o", $defs: { t: { type: "string" }, u: { $ref: "#/$defs/t" } } }, t: { type: "integer" } }, $ref: "#/$defs/o/$defs/u" }, "'$id'"],
    ["a $ref to itself", { $ref: "#" }, "leads back to itself"],
    ["$refs in a circle", { $defs: { a: { anyOf: [{ $ref: "#/$defs/b" }] }, b: { $ref: "#/$defs/a" } }, $ref: "#/$defs/a" }, "leads back to itself"],
    ["$dynamicRef", { $dynamicRef: "#a" }, "'$dynamicRef'"],
    ["unevaluatedProperties", { unevaluatedProperties: false }, "'unevaluatedProperties'"],
    ["unevaluatedItems", { items: { unevaluatedItems: { type: "string" } } }, "'unevaluatedItems'"],
    ["an unknown type", { properties: { a: { type: "strng" } } }, "#/properties/a/type"],
    ["a pattern that is none", { pattern: "(" }, "#/pattern"],
    ["a name pattern that is none", { patternProperties: { "[": {} } }, "#/patternProperties"],
    ["required as a string", { required: "a" }, "#/required"],
    ["required: true", { properties: { a: { required: true } } }, "#/properties/a/required"],
    ["a limit that is no number", { maxLength: "3" }, "#/maxLength"],
    ["an empty anyOf", { anyOf: [] }, "#/anyOf"],
    ["a null subschema", { properties: { a: null } }, "#/properties/a"],
  ];
  it.each(unusable)("%s", async (_name, schema, about) => {
    const data = { a: "x" };
    await expect(validate(data, schema)).rejects.toMatchObject(refusal("schema", about));
    await expect(llm(data, schema)).rejects.toMatchObject(refusal("expected_schema", about));
    await expect(tool(data, schema)).rejects.toMatchObject(refusal("expected_schema", about));
    const fetched: string[] = [];
    await expect(api(data, schema, fetched)).rejects.toMatchObject(refusal("expected_schema", about));
    // Refused before the caller's endpoint is asked.
    expect(fetched).toEqual([]);
  });

  it("a schema sent as text: the fix says to send an object", async () => {
    const text = '{"type":"string"}';
    for (const [field, call] of [["schema", validate], ["expected_schema", llm], ["expected_schema", tool], ["expected_schema", api]] as const) {
      await expect(call("a", text)).rejects.toMatchObject({ isCapabilityRefusal: true, details: { field, fix: expect.stringMatching(/as a JSON object, not as text/) } });
    }
  });
  it("annotations and unknown words pass", async () => {
    const schema = { $schema: "https://json-schema.org/draft/2020-12/schema", $id: "urn:x", $comment: "c", title: "t", default: 1, examples: [1], "x-ui": {}, format: "int32", unevaluatedProperties: true, $defs: { unused: { $dynamicRef: "#a" } } };
    expect(await validate({ a: 1 }, schema)).toMatchObject({ valid: true });
  });
  it("draft-07 ignores what stands next to $ref", async () => {
    const schema = { $schema: "http://json-schema.org/draft-07/schema#", definitions: { s: { type: "string" } }, properties: { a: { $ref: "#/definitions/s", maxLength: 1 } } };
    expect(await validate({ a: "long" }, schema)).toMatchObject({ valid: true });
    expect(await validate({ a: "long" }, { ...schema, $schema: undefined })).toMatchObject({ valid: false });
  });
});

describe("hostile input", () => {
  const nest = (levels: number, wrap: (inner: any) => any, leaf: any) => Array.from({ length: levels }).reduce<any>(wrap, leaf);
  it.each<[string, unknown, unknown]>([
    ["branches that double at every level", nest(60, (x) => [x], 0), { $defs: { n: { anyOf: [{ items: { $ref: "#/$defs/n" }, type: "array", minItems: 2 }, { items: { $ref: "#/$defs/n" }, maxItems: 0 }] } }, $ref: "#/$defs/n" }],
    ["very deep data under a recursive schema", nest(100_000, (x) => [x], 0), { items: { $ref: "#" } }],
    ["a very deep schema", 1, nest(100_000, (x) => ({ not: x }), {})],
    ["a very deep constant", nest(100_000, (x) => [x], 0), { const: 1 }],
    ["a slow name pattern", { [`${"a".repeat(40)}!`]: 1 }, { patternProperties: { "^(a+)+$": {} } }],
  ])("%s", { timeout: 20_000 }, async (_name, data, schema) => {
    await expect(validate(data, schema)).rejects.toMatchObject({ isCapabilityRefusal: true, details: { field: "schema" } });
  });
  it("long text in a format is answered", async () => {
    for (const format of ["email", "uri", "date", "date-time", "uuid", "hostname", "ipv6"]) {
      expect(await validate(`a@${".".repeat(200_000)} `, { format })).toHaveProperty("valid");
    }
  });
  it.each([
    ["email", "a@b.se", "a@b"], ["uri", "https://x", "x"], ["date", "2026-01-02", "no"], ["date-time", "2028-02-29T23:59:60.5+02:00", "2026-02-29T00:00:00Z"],
    ["uuid", "123e4567-e89b-12d3-a456-426614174000", "123"], ["ipv4", "10.0.0.1", "256.0.0.1"], ["ipv6", "::1", "1.2.3.4"], ["hostname", "a-b.example.com.", "-a.com"],
  ])("format %s", async (format, good, bad) => {
    expect(await validate(good, { format })).toMatchObject({ valid: true });
    expect(await validate(bad, { format })).toMatchObject({ valid: false, error_count: 1 });
  });
});

// ---- ajv as the judge -------------------------------------------------------

const OPTIONS = { strict: false, validateFormats: false, ownProperties: true, logger: false } as const;
const ajvSays = (schema: any, data: unknown, draft7 = false): boolean => (new (draft7 ? Ajv : Ajv2020)(OPTIONS) as Ajv).validate(schema, data);
const weSay = async (schema: unknown, data: unknown) => (await validate(data, schema)).valid as boolean;

/** Each schema with values on both sides of its rule. */
const TABLE: Array<[object | boolean, unknown[]]> = [
  [true, [1, null]], [false, [1, null]], [{}, [1, "a"]],
  [{ type: "number" }, [1, 1.5, "1", null]], [{ type: "integer" }, [1, 1.0, 1.5, "1"]], [{ type: ["string", "null"] }, ["a", null, 1]],
  [{ type: "object" }, [{}, [], null]], [{ type: "array" }, [[], {}, "a"]], [{ type: "boolean" }, [false, 0]], [{ type: "null" }, [null, 0, ""]],
  [{ type: "string", nullable: true }, [null, "a", 1]], [{ type: "string", nullable: false }, [null, "a"]], [{ type: "string", nullable: true, enum: ["a"] }, [null, "a"]],
  [{ const: null }, [null, 0]], [{ const: { a: [1, 2], b: 1 } }, [{ b: 1, a: [1, 2] }, { a: [2, 1], b: 1 }]], [{ const: 0 }, [0, false, "0"]],
  [{ enum: [1, "1", [1], { a: 1 }] }, [1, "1", [1], { a: 1 }, true, [2], { a: 1, b: 2 }]], 
  [{ minimum: 2 }, [1, 2, 3, "1"]], [{ maximum: 2 }, [2, 3]], [{ exclusiveMinimum: 2 }, [2, 3]], [{ exclusiveMaximum: 2 }, [1, 2]],
  [{ multipleOf: 3 }, [9, 10, -9, 0]], [{ multipleOf: 0.5 }, [1.5, 1.2]],
  [{ minLength: 2 }, ["a", "ab", "😀", "😀😀"]], [{ maxLength: 1 }, ["😀", "ab", 12]],
  [{ pattern: "^a+$" }, ["aa", "ab", 1]], [{ pattern: "\\p{L}" }, ["é", "1"]], [{ pattern: "b" }, ["abc", "ac"]],
  [{ required: ["a"] }, [{ a: null }, {}, []]], [{ required: ["toString"] }, [{}, { toString: 1 }]],
  [{ properties: { a: { type: "integer" } } }, [{ a: 1 }, { a: "1" }, {}, "a"]],
  [{ patternProperties: { "^x-": { type: "string" } } }, [{ "x-a": "1" }, { "x-a": 1 }, { y: 1 }]],
  [{ properties: { a: {} }, patternProperties: { "^x-": {} }, additionalProperties: false }, [{ a: 1, "x-b": 1 }, { b: 1 }]],
  [{ additionalProperties: false }, [{}, { a: 1 }]], [{ additionalProperties: { type: "integer" } }, [{ a: 1 }, { a: "1" }]],
  [{ propertyNames: { maxLength: 2 } }, [{ ab: 1 }, { abc: 1 }]], [{ propertyNames: false }, [{}, { a: 1 }]],
  [{ minProperties: 1 }, [{}, { a: 1 }]], [{ maxProperties: 1 }, [{ a: 1 }, { a: 1, b: 1 }]],
  [{ dependentRequired: { a: ["b"] } }, [{ a: 1 }, { a: 1, b: 1 }, { b: 1 }]],
  [{ dependencies: { a: ["b"], c: { required: ["d"] } } }, [{ a: 1 }, { c: 1 }, { c: 1, d: 1 }, {}]],
  [{ dependentSchemas: { a: { properties: { b: { type: "integer" } } } } }, [{ a: 1, b: "x" }, { b: "x" }]],
  [{ items: { type: "integer" } }, [[1, 2], [1, "2"], []]], [{ items: false }, [[], [1]]],
  [{ prefixItems: [{ type: "integer" }, { type: "string" }] }, [[1, "a", null], ["a"], [1]]],
  [{ prefixItems: [{ type: "integer" }], items: { type: "string" } }, [[1, "a"], [1, 2]]],
  [{ prefixItems: [true], items: false }, [[1], [1, 2]]],
  [{ contains: { type: "integer" } }, [["a", 1], ["a"], []]], [{ contains: { const: 1 }, minContains: 2 }, [[1, 1], [1, 2]]],
  [{ contains: { const: 1 }, maxContains: 1 }, [[1], [1, 1], []]], [{ contains: { const: 1 }, minContains: 0 }, [[], [2]]],
  [{ minItems: 1 }, [[], [1]]], [{ maxItems: 1 }, [[1], [1, 2]]],
  [{ uniqueItems: true }, [[1, "1"], [1, 1], [{ a: 1, b: 2 }, { b: 2, a: 1 }], [[1], [1, 2]]]], [{ uniqueItems: false }, [[1, 1]]],
  [{ allOf: [{ type: "integer" }, { minimum: 2 }] }, [3, 1, "3"]], [{ anyOf: [{ type: "string" }, { minimum: 2 }] }, ["a", 3, 1]],
  [{ oneOf: [{ type: "integer" }, { minimum: 2 }] }, [1, 2.5, 3, 1.5]], [{ not: { type: "integer" } }, [1, "a"]], [{ not: true }, [1]], [{ not: false }, [1]],
  [{ if: { type: "integer" }, then: { minimum: 2 }, else: { type: "string" } }, [3, 1, "a", null]],
  [{ then: { type: "string" } }, [1]], [{ if: { type: "integer" } }, [1]],
  [{ $defs: { p: { type: "integer" } }, properties: { a: { $ref: "#/$defs/p" } } }, [{ a: 1 }, { a: "1" }]],
  [{ definitions: { p: { type: "integer" } }, $ref: "#/definitions/p" }, [1, "1"]],
  [{ $ref: "#/$defs/p", maximum: 2, $defs: { p: { type: "integer" } } }, [1, 3, "1"]],
  [{ type: "object", properties: { next: { anyOf: [{ $ref: "#" }, { type: "null" }] } }, required: ["next"] }, [{ next: null }, { next: { next: null } }, { next: { next: 1 } }]],
  [{ $defs: { "a b": { type: "string" } }, $ref: "#/$defs/a%20b" }, ["a", 1]],
  [{ allOf: [{ properties: { a: {} } }], properties: { b: {} }, additionalProperties: false }, [{ a: 1 }, { b: 1 }]],
];
/** Forms only draft-07 reads; 2020-12 judges them differently or not at all. */
const DRAFT7: Array<[object, unknown[]]> = [
  [{ items: [{ type: "integer" }, { type: "string" }] }, [[1, "a", null], ["a"]]],
  [{ items: [{ type: "integer" }], additionalItems: false }, [[1], [1, 2], []]],
  [{ items: [true], additionalItems: { type: "string" } }, [[1, "a"], [1, 2]]],
  [{ items: { type: "integer" }, additionalItems: false }, [[1, 2]]],
];

describe("the same verdict as ajv", () => {
  it("on the table", async () => {
    const differences: string[] = [];
    let pairs = 0;
    for (const [draft7, rows] of [[false, TABLE], [true, DRAFT7]] as const) {
      for (const [schema, values] of rows) {
        for (const data of values) {
          pairs++;
          if ((await weSay(schema, data)) !== ajvSays(schema, data, draft7)) differences.push(`${JSON.stringify(schema)} ${JSON.stringify(data)}`);
        }
      }
    }
    expect(differences).toEqual([]);
    expect(pairs).toBeGreaterThan(150);
  });

  /** Values on which ajv-formats and we should agree, per format. */
  const FORMAT_TABLE: Record<string, string[]> = {
    email: ["a@b.se", "a.b+c@example.co.uk", "a", "a@", "@b.se", "a b@c.se", "a@b@c.se"],
    uri: ["https://x.se/a?b=1#c", "http://x", "mailto:a@b.se", "postgres://u:p@host:5432/db", "urn:isbn:0451450523", "s3://bucket/key", "x", "/a/b", "a/b:c", "//host/a", "https://x y", "mailto: a@b.se", ""],
    date: ["2026-12-27", "2028-02-29", "2026-02-29", "2026-02-30", "2026-13-01", "2026-00-10", "12/27/2026", "room 5", "2026", "2026-1-2", "2026-12-27T00:00:00Z"],
    "date-time": ["2026-12-27T10:00:00Z", "2026-12-27t10:00:00.25+01:00", "2026-02-30T10:00:00Z", "2026-12-27T24:00:00Z", "2026-12-27T10:00:00", "2026-12-27", "room 5"],
    uuid: ["123e4567-e89b-12d3-a456-426614174000", "123E4567-E89B-12D3-A456-426614174000", "123e4567e89b12d3a456426614174000", "123"],
    ipv4: ["0.0.0.0", "255.255.255.255", "256.0.0.1", "1.2.3", "1.2.3.4.5"],
    ipv6: ["::1", "::", "2001:db8::8a2e:370:7334", "::ffff:10.0.0.1", "1.2.3.4", "1::2::3", "g::1"],
    hostname: ["localhost", "a-b.example.com", "a.b.", "-a.com", "a-.com", "a..com", "a_b.com", "a b"],
  };
  it.each(Object.entries(FORMAT_TABLE))("on format %s", async (format, values) => {
    const ajv = new Ajv2020({ ...OPTIONS, validateFormats: true });
    addFormats.default(ajv);
    const judge = ajv.compile({ format });
    const differences: string[] = [];
    for (const data of values) if ((await weSay({ format }, data)) !== judge(data)) differences.push(data);
    expect(differences).toEqual([]);
  });

  /** Where we differ on purpose. Also: we refuse what the list above names, and formats are asserted. */
  it.each<[string, object, unknown, boolean]>([
    ["an email address needs a dot in its domain; ajv-formats takes a@b", { format: "email" }, "a@b", false],
    ["0.3 is a multiple of 0.1; ajv divides in binary", { multipleOf: 0.1 }, 0.3, true],
    ["draft-04 wrote exclusiveMinimum as true", { minimum: 2, exclusiveMinimum: true }, 2, false],
    ["draft-04 wrote exclusiveMaximum as true", { maximum: 2, exclusiveMaximum: true }, 2, false],
    ["a pattern only the non-Unicode form reads; ajv rejects the schema", { pattern: "^a\\-b$" }, "a-b", true],
    ["nullable without a type is a note; ajv rejects the schema", { nullable: true }, 1, true],
    ["a minContains without contains means nothing; ajv lets it reach the contains around it", { prefixItems: [{ minContains: 0 }], contains: { const: 1 } }, [], false],
    ["an empty list contains nothing; ajv skips contains after some prefixItems", { prefixItems: [{ type: "number" }], contains: { const: 1 } }, [], false],
  ])("%s", async (_why, schema, data, valid) => {
    expect(await weSay(schema, data)).toBe(valid);
  });

  it("on random schemas and data", { timeout: 30_000 }, async () => {
    let seed = 20_261_227;
    const random = () => ((seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647);
    const int = (n: number) => Math.floor(random() * n);
    const pick = <T>(list: T[]) => list[int(list.length)];
    const many = <T>(max: number, make: () => T) => Array.from({ length: int(max + 1) }, make);
    const KEYS = ["a", "b", "x-c", "toString", "constructor"];
    const value = (depth: number): unknown => pick<() => unknown>([
      () => null, () => random() < 0.5, () => int(7) - 2, () => int(5) + 0.5, () => pick(["", "a", "ab", "b1", "😀"]),
      ...(depth > 0 ? [() => many(3, () => value(depth - 1)), () => Object.fromEntries(many(3, () => [pick(KEYS), value(depth - 1)]))] : []),
    ])();
    const schema = (depth: number, refs: boolean): object | boolean => {
      if (random() < 0.05) return random() < 0.5;
      const sub = () => schema(depth - 1, refs);
      const names = () => [...new Set(many(2, () => pick(KEYS)))];
      const map = () => Object.fromEntries(many(2, () => [pick(KEYS), sub()]));
      const flat: Array<() => [string, unknown]> = [
        () => ["type", pick(["null", "boolean", "object", "array", "number", "integer", "string", ["string", "null"], ["integer", "array"]])],
        () => ["enum", [value(1), ...many(2, () => value(1))]], () => ["const", value(1)],
        () => ["minimum", int(4)], () => ["maximum", int(4)], () => ["exclusiveMinimum", int(4)], () => ["exclusiveMaximum", int(4)],
        () => ["multipleOf", pick([1, 2, 3, 0.5])], () => ["minLength", int(3)], () => ["maxLength", int(3)], () => ["pattern", pick(["a", "^a", "\\d$", "^.$"])],
        () => ["required", names()], () => ["minProperties", int(3)], () => ["maxProperties", int(3)], () => ["dependentRequired", { [pick(KEYS)]: names() }],
        () => ["minItems", int(3)], () => ["maxItems", int(3)], () => ["uniqueItems", random() < 0.7],
      ];
      const deep: Array<() => [string, unknown]> = [
        () => ["properties", map()], () => ["patternProperties", { [pick(["^a", "^x-", "o"])]: sub() }], () => ["additionalProperties", sub()],
        () => ["propertyNames", { maxLength: int(4) + 1 }], () => ["dependentSchemas", map()], () => ["items", sub()], () => ["prefixItems", [sub(), ...many(1, sub)]],
        () => ["contains", sub()], () => ["minContains", int(3)], () => ["maxContains", int(3)],
        () => ["allOf", [sub(), ...many(1, sub)]], () => ["anyOf", [sub(), ...many(2, sub)]], () => ["oneOf", [sub(), ...many(2, sub)]],
        () => ["not", sub()], () => ["if", sub()], () => ["then", sub()], () => ["else", sub()],
        ...(refs ? [() => ["$ref", pick(["#/$defs/p", "#/$defs/q"])] as [string, unknown]] : []),
      ];
      const made = Object.fromEntries(Array.from({ length: 1 + int(3) }, () => pick(depth > 0 && random() < 0.6 ? deep : flat)()));
      // Two faults of ajv's, listed above.
      if ("prefixItems" in made) delete made.contains;
      if (!("contains" in made)) delete made.minContains, delete made.maxContains;
      return made;
    };
    const ajv = new Ajv2020(OPTIONS);
    const differences: string[] = [];
    const verdicts = [0, 0];
    for (let i = 0; i < 700; i++) {
      // The $defs refer to nothing, so no reference can go in a circle.
      const root = schema(2, true);
      const full = typeof root === "boolean" ? root : { ...root, $defs: { p: schema(1, false), q: schema(1, false) } };
      const judge = ajv.compile(full);
      for (let j = 0; j < 5; j++) {
        const data = value(3);
        let expected: boolean;
        try {
          expected = judge(data) as boolean;
        } catch {
          continue; // ajv's own comparison breaks on a property named "toString". The table has those.
        }
        verdicts[Number(expected)]++;
        if ((await weSay(full, data)) !== expected) differences.push(`${JSON.stringify(full)} ${JSON.stringify(data)} ajv: ${expected}`);
      }
    }
    expect(differences.slice(0, 5)).toEqual([]);
    expect(Math.min(...verdicts)).toBeGreaterThan(500);
  });
});

// ---- one reader -------------------------------------------------------------

const reads = (keyword: string) => new RegExp(`\\??\\.${keyword}\\b|\\[["'\`]${keyword}["'\`]\\]|\\{[^{}=]*\\b${keyword}\\b[^{}]*\\}\\s*=[^=]`);
const readsSchemaItself = (source: string) => reads("required").test(source) && reads("properties").test(source);
/** A file that reads both for another purpose goes here, with why. */
const OWN_READING: Record<string, string> = {};

describe("no tool reads a caller's JSON Schema by itself", () => {
  it.each([
    'if (schema.required) for (const [k] of Object.entries(schema.properties)) {}',
    'const r = s["required"]; const p = s?.properties;',
    'const { properties, required } = schema;',
  ])("the guard sees %s", (planted) => {
    expect(readsSchemaItself(planted)).toBe(true);
  });
  it("and leaves other code alone", () => {
    expect(readsSchemaItself("const p = feature.properties; return { required: true };")).toBe(false);
  });
  it("no capability does: use lib/json-schema-check.ts", () => {
    const files = (readdirSync(import.meta.dirname, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    expect(files.length).toBeGreaterThan(300);
    const found = files.filter((f) => readsSchemaItself(readFileSync(join(import.meta.dirname, f), "utf8")));
    expect(found).toEqual(Object.keys(OWN_READING));
  });
});
