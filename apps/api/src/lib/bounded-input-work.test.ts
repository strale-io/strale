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
import "../capabilities/data-quality-check.js";
import "../capabilities/deduplicate.js";
import "../capabilities/json-schema-validate.js";
import "../capabilities/llm-output-validate.js";
import "../capabilities/markdown-to-html.js";
import "../capabilities/name-parse.js";
import "../capabilities/skill-extract.js";
import "../capabilities/timezone-meeting-find.js";
import "../capabilities/xml-to-json.js";

const run = async (slug: string, input: Record<string, unknown>) => (await getDirectExecutor(slug)!(input)).output;
const LONG = 200_000;
const SLOW_PATTERN = "^(a+)+$";
const SLOW_TEXT = `${"a".repeat(40)}!`;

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
    ["many brackets that never close", "markdown-to-html", { markdown: "[".repeat(LONG) }, "markdown"],
  ])("%s", { timeout: 15_000 }, async (_name, slug, input, field) => {
    await expect(run(slug, input)).rejects.toMatchObject({
      isCapabilityRefusal: true,
      message: expect.stringMatching(/^'\w+' must /),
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

  it("normalises a very long name of single letters", () => {
    expect(normalizeCompanyName("x ".repeat(LONG))).toHaveLength(2 * LONG - 1);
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
  ])("%s", async (slug, input, expected) => {
    expect(await run(slug, input)).toMatchObject(expected);
  });
});

describe("withTimeLimit", () => {
  const limit = () => new Error("limit");

  it("stops synchronous work at the limit", () => {
    expect(() => withTimeLimit(() => { for (;;); }, limit, 50)).toThrow("limit");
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
