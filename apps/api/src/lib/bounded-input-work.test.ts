/**
 * Tools whose work depends on the size or shape of what the caller sends must
 * finish for every input: with an answer, or with an unbilled refusal that says
 * what to send instead.
 */
import { describe, expect, it } from "vitest";
import { getDirectExecutor } from "../capabilities/index.js";
import { normalizeCompanyName } from "./company-name-match.js";
import { editDistance } from "./edit-distance.js";
import { withTimeLimit } from "./time-limit.js";
import "../capabilities/company-name-match.js";
import "../capabilities/csv-clean.js";
import "../capabilities/csv-to-json.js";
import "../capabilities/data-quality-check.js";
import "../capabilities/deduplicate.js";
import "../capabilities/diff-json.js";
import "../capabilities/flatten-json.js";
import "../capabilities/http-to-curl.js";
import "../capabilities/json-schema-validate.js";
import "../capabilities/json-to-csv.js";
import "../capabilities/json-to-pydantic.js";
import "../capabilities/json-to-typescript.js";
import "../capabilities/json-to-zod.js";
import "../capabilities/license-compatibility-check.js";
import "../capabilities/llm-output-validate.js";
import "../capabilities/markdown-to-html.js";
import "../capabilities/name-parse.js";
import "../capabilities/schema-infer.js";
import "../capabilities/sepa-xml-validate.js";
import "../capabilities/skill-extract.js";
import "../capabilities/skill-gap-analyze.js";
import "../capabilities/timezone-meeting-find.js";
import "../capabilities/tool-call-validate.js";
import "../capabilities/xml-to-json.js";

const run = async (slug: string, input: Record<string, unknown>) => (await getDirectExecutor(slug)!(input)).output;
const LONG = 200_000;
const SLOW_PATTERN = "^(a+)+$";
const SLOW_TEXT = `${"a".repeat(40)}!`;
/** `value` inside `levels` lists. */
const nested = (levels: number, value: unknown = 0) => Array.from({ length: levels }).reduce<unknown>((inner) => [inner], value);
const LONG_NAME = "n".repeat(20_000);
/** Rows that each have a field of their own. */
const sparse = Array.from({ length: 10_000 }, (_, i) => ({ [`f${i}`]: 1 }));
const nestedSchema = (levels: number) => Array.from({ length: levels }).reduce<object>((inner) => ({ items: inner }), {});

describe("refuses input it cannot finish", () => {
  it.each<[string, string, Record<string, unknown>, string]>([
    ["an unclosed CDATA section", "xml-to-json", { xml_string: "<a><![CDATA[x</a>" }, "xml_string"],
    ["an unclosed comment", "xml-to-json", { xml_string: "<a><!-- x</a>" }, "xml_string"],
    ["an unclosed processing instruction", "xml-to-json", { xml_string: "<a><?x</a>" }, "xml_string"],
    ["an unclosed closing tag", "xml-to-json", { xml_string: "<a>x</a" }, "xml_string"],
    ["a very long first company name", "company-name-match", { name_a: "a".repeat(1_001), name_b: "b" }, "name_a"],
    ["a very long second company name", "company-name-match", { name_a: "a", name_b: "b".repeat(1_001) }, "name_b"],
    ["a very long person name", "name-parse", { full_name: "(".repeat(1_001) }, "full_name"],
    ["more than 100 timezones", "timezone-meeting-find", { timezones: Array(101).fill("UTC") }, "timezones"],
    ["a wide header over many short rows", "csv-clean", { csv: `${"a,".repeat(3_000)}b\n${"x\n".repeat(1_000)}` }, "csv"],
    ["two very long cells", "deduplicate", { data: [{ a: "a".repeat(LONG) }, { a: "b".repeat(LONG) }] }, "data"],
    ["a slow pattern in a rule", "data-quality-check", { data: [{ a: SLOW_TEXT }], rules: [{ field: "a", check: "pattern", pattern: SLOW_PATTERN }] }, "data"],
    ["a slow pattern in a schema", "json-schema-validate", { data: SLOW_TEXT, schema: { type: "string", pattern: SLOW_PATTERN } }, "schema"],
    ["a slow pattern in an expected schema", "llm-output-validate", { llm_output: JSON.stringify(SLOW_TEXT), expected_schema: { type: "string", pattern: SLOW_PATTERN } }, "expected_schema"],
    ["very deep nesting in XML", "xml-to-json", { xml_string: "<a>".repeat(LONG) }, "xml_string"],
    ["very deep nesting in the output to check", "llm-output-validate", { llm_output: `x ${"[".repeat(LONG)}${"]".repeat(LONG)}` }, "llm_output"],
    ["very deep nesting in data and schema", "json-schema-validate", { data: nested(LONG), schema: nestedSchema(LONG) }, "schema"],
    ["many brackets that never close", "markdown-to-html", { markdown: "[".repeat(LONG) }, "markdown"],
    ["a very long column name over many rows", "csv-to-json", { csv_string: `${LONG_NAME}\n${"1\n".repeat(2_000)}` }, "csv_string"],
    ["rows that share no field, as CSV", "json-to-csv", { data: sparse }, "data"],
    ["rows that share no field, to describe", "schema-infer", { data: sparse }, "data"],
    ["a very long name over many items", "flatten-json", { data: { [LONG_NAME]: Array(2_000).fill(0) } }, "data"],
    ["a very long name over many changes", "diff-json", { before: { [LONG_NAME]: Array(2_000).fill(0) }, after: { [LONG_NAME]: Array(2_000).fill(1) } }, "after"],
    ["a very long name over many corrections", "tool-call-validate", { tool_name: "t", tool_input: { [LONG_NAME]: Object.assign({}, Array(2_000).fill(1)) }, expected_schema: { properties: { [LONG_NAME]: { type: "object", properties: Object.assign({}, Array(2_000).fill({ type: "string" })) } } } }, "tool_input"],
    ["very deep nesting to turn into TypeScript", "json-to-typescript", { json: nested(LONG) }, "json"],
    ["very deep nesting to turn into Zod", "json-to-zod", { json: nested(LONG) }, "json"],
    ["very deep nesting to turn into Pydantic", "json-to-pydantic", { json: nested(LONG) }, "json"],
    ["many payments that never close", "sepa-xml-validate", { xml: `<Document><CstmrCdtTrfInitn>${"<PmtInf>".repeat(100_000)}` }, "xml"],
    ["very deep nesting in a header", "http-to-curl", { url: "https://example.com", headers: { a: nested(4_000) } }, "headers"],
    ["many conflicting licences", "license-compatibility-check", { licenses: Array(2_000).fill(["GPL-2.0-only", "GPL-3.0-only"]).flat() }, "licenses"],
  ])("%s", { timeout: 15_000 }, async (_name, slug, input, field) => {
    await expect(run(slug, input).then(() => "answered")).rejects.toMatchObject({
      isCapabilityRefusal: true,
      message: expect.stringMatching(/^'\w+' .{0,40}must be /),
      details: { field, fix: expect.stringMatching(new RegExp(`^Send '${field}' .*\\.$`)) },
    });
  });
});

describe("answers long input", () => {
  it.each<[string, string, Record<string, unknown>, Record<string, unknown>]>([
    ["many brackets that never close", "llm-output-validate", { llm_output: "[".repeat(LONG) }, { valid: false, parsed_output: null }],
    ["a long run of digits", "skill-extract", { text: `${"1".repeat(LONG)} and 5 years of experience` }, { experience_levels_mentioned: ["5+ years"] }],
    ["more rows than fit in one call's arguments", "csv-clean", { csv: `a,b\n${"x\n".repeat(LONG)}` }, { row_count: LONG + 1, column_count: 2 }],
  ])("%s", { timeout: 15_000 }, async (_name, slug, input, expected) => {
    expect(await run(slug, input)).toMatchObject(expected);
  });

  it.each([["spaces", " "], ["line breaks", "\n"]])("reads output with a fence that never closes, before many %s", { timeout: 3_000 }, async (_name, character) => {
    const output = await run("llm-output-validate", { llm_output: `\`\`\`${character.repeat(LONG)}{"a": 1} x` });
    expect(output).toMatchObject({ valid: true, parsed_output: { a: 1 } });
    expect(await run("llm-output-validate", { llm_output: `\`\`\`${character.repeat(LONG)}x` })).toMatchObject({ valid: false, parsed_output: null });
  });

  it("reads many children under a very long element name", { timeout: 3_000 }, async () => {
    const name = "n".repeat(8_000);
    expect(await run("xml-to-json", { xml_string: `<${name}>${"<b/>".repeat(LONG)}</${name}>` })).toMatchObject({ element_count: LONG + 1 });
  });

  it("matches two long lists of skills", { timeout: 5_000 }, async () => {
    const skills = (first: number) => Array.from({ length: 40_000 }, (_, i) => `s${first + i}`);
    expect(await run("skill-gap-analyze", { required_skills: skills(0), candidate_skills: ["ReactJS", ...skills(20_000)] })).toMatchObject({ match_score_percent: 50 });
  });

  it("describes a long column of numbers", async () => {
    const { fields } = await run("schema-infer", { data: Array.from({ length: LONG }, (_, i) => ({ a: i })) }) as { fields: unknown[] };
    expect(fields).toEqual([expect.objectContaining({ min: 0, max: LONG - 1 })]);
  });

  it("reads XML nested 500 levels deep", async () => {
    expect(await run("xml-to-json", { xml_string: "<a>".repeat(500) + "</a>".repeat(500) })).toMatchObject({ element_count: 500 });
  });

  it("prints repaired output without indentation when the spaces would be most of it", async () => {
    const text = `${"[".repeat(400)}${"1,".repeat(LONG)}1${"]".repeat(400)}`;
    expect((await run("llm-output-validate", { llm_output: `Here: ${text}` })).auto_fixed_output === text).toBe(true);
    expect((await run("llm-output-validate", { llm_output: 'Here: {"a": 1}' })).auto_fixed_output).toBe('{\n  "a": 1\n}');
  });

  it("normalises a very long name of single letters", () => {
    expect(normalizeCompanyName("x ".repeat(LONG))).toHaveLength(2 * LONG - 1);
  });
});

describe("a long list of findings", () => {
  const texts = { items: { type: "string" } };
  const numbers = Array(LONG).fill(0);
  const cut = { valid: false, error_count: LONG, errors_note: `Lists the first 200 of ${LONG} errors.` };

  it.each<[string, Record<string, unknown>]>([
    ["json-schema-validate", { data: numbers, schema: texts }],
    ["llm-output-validate", { llm_output: JSON.stringify(numbers), expected_schema: texts }],
  ])("%s counts every error, lists the first 200 and says so", async (slug, input) => {
    const output = await run(slug, input);
    expect(output).toMatchObject(cut);
    expect(output.errors).toHaveLength(200);
    expect((output.errors as unknown[])[199]).toEqual({ path: "#/199", message: expect.stringMatching(/^Expected type string, got /) });
  });

  it("data-quality-check counts every issue and lists the first 200", async () => {
    const output = await run("data-quality-check", { data: Array(1_000).fill({ a: "x" }), rules: [{ field: "a", check: "is_uuid" }] });
    expect(output).toMatchObject({ issue_count: 1_000, invalid_rows: 1_000, valid_rows: 0 });
    expect(output.issues).toHaveLength(200);
  });

  it("does not repeat long values from the input in every finding", async () => {
    const long = "v".repeat(LONG);
    const outputs = [
      await run("json-schema-validate", { data: { [long]: numbers }, schema: { properties: { [long]: { items: { enum: ["x"] } } } } }),
      await run("json-schema-validate", { data: Array(300).fill(0), schema: { items: { const: long } } }),
      await run("data-quality-check", { data: [{ a: long, b: [long] }], rules: Array(100).fill([{ field: "a", check: "is_uuid" }, { field: "b", check: "is_uuid" }]).flat() }),
    ];
    for (const output of outputs) expect(JSON.stringify(output).length).toBeLessThan(500_000);
  });

  it("adds no note, and keeps the values, when everything is listed", async () => {
    expect(await run("json-schema-validate", { data: [0], schema: texts })).toEqual({
      valid: false, error_count: 1, errors: [{ path: "#/0", message: "Expected type string, got integer" }],
    });
    const { issues } = await run("data-quality-check", { data: [{ a: { b: 1 } }], rules: [{ field: "a", check: "is_uuid" }] });
    expect(issues).toEqual([{ row_index: 0, field: "a", issue_type: "is_uuid", value: { b: 1 }, expected: "is_uuid" }]);
  });

  it("a schema that must not match still sees every error", async () => {
    expect(await run("json-schema-validate", { data: 1, schema: { anyOf: [{ type: "string" }, { type: "integer" }], oneOf: [{ type: "string" }, { type: "boolean" }] } })).toMatchObject({
      errors: [{ message: "Value must match exactly one of oneOf schemas (matched 0)" }],
    });
  });
});

describe("ordinary input is answered as before", () => {
  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    ["xml-to-json", { xml_string: '<?xml version="1.0"?><!-- n --><a id="1"><b>2</b><b>x</b></a>' }, { json: { a: { "@id": "1", b: [2, "x"] } }, root_element: "a" }],
    ["company-name-match", { name_a: "Acme Ltd", name_b: "Acne Limited" }, { similarity_scores: { levenshtein: 0.75 } }],
    ["llm-output-validate", { llm_output: 'Here: {"a": 1,} done' }, { valid: true, parsed_output: { a: 1 }, auto_fixed: true }],
    ["json-schema-validate", { data: "abc", schema: { type: "string", pattern: "^x" } }, { valid: false, error_count: 1 }],
    ["data-quality-check", { data: [{ a: "abc" }, { a: "xyz" }], rules: [{ field: "a", check: "pattern", pattern: "^x" }] }, { valid_rows: 1, issue_count: 1 }],
    ["markdown-to-html", { markdown: "# Hi [a](b)" }, { body_html: '<h1>Hi <a href="b">a</a></h1>' }],
    ["name-parse", { full_name: 'Robert "Bob" Smith' }, { first_name: "Robert", last_name: "Smith", nickname: "Bob" }],
    ["deduplicate", { data: [{ n: "Acme AB" }, { n: "acme ab" }, { n: "AB Acme" }, { n: "Other" }] }, {
      deduplicated_count: 2,
      duplicates_found: [
        { original_index: 0, duplicate_index: 1, score: 0.99, fields: { n: { original: "Acme AB", duplicate: "acme ab", score: 0.99 } } },
        { original_index: 0, duplicate_index: 2, score: 0.95, fields: { n: { original: "Acme AB", duplicate: "AB Acme", score: 0.95 } } },
      ],
    }],
    ["skill-gap-analyze", { required_skills: ["React", "Go"], candidate_skills: ["ReactJS", "React"] }, { matched: [{ required: "React", found: "ReactJS", exact: false }], missing: ["Go"], extra: [] }],
    ["csv-to-json", { csv_string: "a,b\n1,x" }, { data: [{ a: 1, b: "x" }], row_count: 1 }],
    ["flatten-json", { data: { a: { b: [1] } } }, { flattened: { "a.b.0": 1 } }],
  ])("%s", async (slug, input, expected) => {
    expect(await run(slug, input)).toMatchObject(expected);
  });
});

describe("withTimeLimit", () => {
  const limit = () => new Error("limit");

  it("stops synchronous work at the limit", () => {
    expect(() => withTimeLimit(() => { for (;;); }, limit, 50)).toThrow("limit");
  });

  it("treats work that nests too deep, or builds too long a text, as over the limit", () => {
    const deeper = (n: number): number => deeper(n + 1) + 1;
    expect(() => withTimeLimit(() => deeper(0), limit)).toThrow("limit");
    expect(() => withTimeLimit(() => "x".repeat(2 ** 29).repeat(4), limit)).toThrow("limit");
  });

  it("returns the result, and passes on an error from the work itself", () => {
    expect(withTimeLimit(() => 7, limit)).toBe(7);
    const own = new Error("own");
    expect(() => withTimeLimit(() => { throw own; }, limit)).toThrow(own);
  });

  it("can be used inside itself, and again after a stop", () => {
    expect(withTimeLimit(() => withTimeLimit(() => 1, limit) + 1, limit)).toBe(2);
    expect(() => withTimeLimit(() => { for (;;); }, limit, 20)).toThrow("limit");
    expect(withTimeLimit(() => 3, limit)).toBe(3);
  });
});

describe("editDistance", () => {
  it.each([["", "", 0], ["", "abc", 3], ["abc", "", 3], ["kitten", "sitting", 3], ["flaw", "lawn", 2], ["same", "same", 0]])("%s / %s", (a, b, distance) => {
    expect(editDistance(a, b)).toBe(distance);
  });

  it("is not affected by a longer comparison before it", () => {
    editDistance("x".repeat(600), "y".repeat(600));
    expect(editDistance("kitten", "sitting")).toBe(3);
  });
});
