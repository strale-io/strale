import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { validateInputAgainstSchema } from "./test-runner.js";

const manifests = () => {
  const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../manifests");
  return readdirSync(dir)
    .filter((f) => f.endsWith(".yaml"))
    .map((file) => ({ file, manifest: parse(readFileSync(resolve(dir, file), "utf8"), { merge: true }) }));
};

const check = (type: unknown, value: unknown, required: string[] = []) =>
  validateInputAgainstSchema({ field: value }, { type: "object", required, properties: { field: { type } } });

describe("the scheduled schema check of a stored test input", () => {
  it.each([
    [["integer", "string"], 628],
    [["integer", "string"], "628"],
    [["number", "null"], 628],
    [["string", "array"], ["a"]],
    ["integer", 628],
    ["number", 628],
    ["number", 6.28],
    ["object", { a: 1 }],
    [undefined, 628],
  ])("type %j accepts %j", (type, value) => {
    expect(check(type, value)).toEqual([]);
  });

  it.each([
    [["integer", "string"], true, "Input 'field': expected type 'integer' or 'string', got 'boolean'"],
    [["integer", "string"], 6.28, "Input 'field': expected type 'integer' or 'string', got 'number'"],
    ["integer", 6.28, "Input 'field': expected type 'integer', got 'number'"],
    ["integer", "628", "Input 'field': expected type 'integer', got 'string'"],
    ["object", ["a"], "Input 'field': expected type 'object', got 'array'"],
  ])("type %j refuses %j", (type, value, message) => {
    expect(check(type, value)).toEqual([message]);
  });

  it("takes null for a required field only when the schema lists it", () => {
    expect(check(["string", "null"], null, ["field"])).toEqual([]);
    expect(check("string", null, ["field"])).toEqual(["Missing required input field: 'field'"]);
    expect(validateInputAgainstSchema({}, { required: ["field"], properties: { field: { type: ["string", "null"] } } }))
      .toEqual(["Missing required input field: 'field'"]);
    // An optional field sent as null counts as left out.
    expect(check("string", null)).toEqual([]);
  });

  it("passes the stored test inputs of every manifest", () => {
    const failures: string[] = [];
    let checked = 0;
    for (const { file, manifest } of manifests()) {
      const fixtures = manifest.test_fixtures ?? {};
      const known = [fixtures.known_answer ?? []].flat() as Array<{ input?: unknown }>;
      for (const input of [fixtures.health_check_input, ...known.map((k) => k?.input)]) {
        if (!input) continue;
        checked++;
        for (const e of validateInputAgainstSchema(input as Record<string, unknown>, manifest.input_schema ?? {})) failures.push(`${file}: ${e}`);
      }
    }
    expect(checked).toBeGreaterThan(300);
    expect(failures).toEqual([]);
  });
});

// Installed versions of langchain-strale and crewai-strale fail to load every tool when one input field's type is a list.
// They read only the top level of input_schema, so nested fields and output schemas may list types.
it("no manifest declares an input field whose type is a list", () => {
  const fields = manifests().flatMap(({ file, manifest }) =>
    Object.entries((manifest.input_schema?.properties ?? {}) as Record<string, { type?: unknown }>).map(([name, field]) => ({ at: `${file}: ${name}`, type: field?.type })),
  );
  expect(fields.length).toBeGreaterThan(300);
  expect(fields.filter((f) => Array.isArray(f.type)).map((f) => f.at)).toEqual([]);
});
