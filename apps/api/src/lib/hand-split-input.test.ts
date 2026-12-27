/**
 * A tool that takes CSV or YAML from the caller reads it with lib/csv.ts or a
 * YAML parser, never by splitting lines. Only input names that say the format
 * are checked, so logs, diffs and fetched files are left alone.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = resolve(import.meta.dirname, "../capabilities");
const TAKES = /\binput\.(csv|csv_string|yaml|spec|openapi_spec|workflow|data)\b/;
const SPLITS_LINES = /\.split\(\s*(["'`]|\/)[^)]{0,12}\\n/;

describe("caller CSV and YAML", () => {
  const takers = readdirSync(DIR)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .filter((f) => TAKES.test(readFileSync(resolve(DIR, f), "utf8")));

  it("is looked for in the tools that take it", () => {
    expect(takers).toEqual(expect.arrayContaining(["csv-clean.ts", "csv-to-json.ts", "openapi-validate.ts", "schema-infer.ts", "workflow-security-audit.ts"]));
  });

  it("is never split into lines by hand", () => {
    expect(takers.filter((f) => SPLITS_LINES.test(readFileSync(resolve(DIR, f), "utf8")))).toEqual([]);
  });
});
