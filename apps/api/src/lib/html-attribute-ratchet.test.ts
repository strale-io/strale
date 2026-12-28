/**
 * A ratchet on patterns that read HTML attributes out of a page in
 * capabilities. Each tool used to have its own, and each got quoting wrong in
 * its own way ("Bob's Shop" read as "Bob", unquoted attributes read as
 * missing). Read tags through capabilities/lib/html-tags.ts instead.
 *
 * Counted (TypeScript AST): every regular expression literal, and every
 * argument of `new RegExp(...)`, whose source has a name followed by "=" and an
 * opening quote, such as href=["'] or content="([^"]*)". The baseline may only
 * shrink. Not counted: a pattern assembled from pieces that do not hold the
 * "=" and the quote together, and string searches without a pattern.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const CAPABILITIES = join(dirname(fileURLToPath(import.meta.url)), "..", "capabilities");

/**
 * What is left, by file. Lower a number when a pattern goes; never raise one.
 * Some read XML, headers or log lines, which the count cannot tell from HTML.
 */
const BASELINE: Record<string, number> = {
  "annual-report-extract.ts": 2,
  "arxiv-search.ts": 4,
  "austrian-company-data.ts": 5,
  "canadian-company-data.ts": 2,
  "cz-unreliable-vat-payer.ts": 11,
  "domain-contact-extract.ts": 2, // finds the JSON-LD scripts
  "email-finder.ts": 1,
  "lib/page-metadata/head-values.ts": 3, // meta-extract's long-standing fields
  "lib/strip-tags.ts": 4,
  "lib/tech-detect.ts": 4,
  "lib/tech-signatures.ts": 13,
  "log-parse.ts": 1,
  "paid-api-preflight.ts": 3,
};

// name, "=", maybe spaces and a group, then a quote or a class of quotes.
const ATTRIBUTE_PATTERN = /[\w\]})-](?:\\s\*)?=(?:\\s\*)?(?:\((?:\?:)?)?(?:\\?["']|\[\^?\\?["'])/;

function count(fileName: string, text: string): number {
  const file = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let found = 0;
  const visit = (node: ts.Node) => {
    if (ts.isRegularExpressionLiteral(node) && ATTRIBUTE_PATTERN.test(node.text)) found++;
    if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && node.expression.getText(file) === "RegExp") {
      const pattern = node.arguments?.[0];
      if (pattern && !ts.isRegularExpressionLiteral(pattern) && ATTRIBUTE_PATTERN.test(pattern.getText(file).slice(1, -1))) found++;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [full] : [];
  });
}

describe("patterns that read HTML attributes only ever go down (capabilities/lib/html-tags.ts is the reader)", () => {
  it("matches the baseline", () => {
    const found: Record<string, number> = {};
    for (const path of sources(CAPABILITIES)) {
      const name = relative(CAPABILITIES, path).split(sep).join("/");
      const n = count(name, readFileSync(path, "utf8"));
      if (n) found[name] = n;
    }
    expect(
      found,
      "A number above the baseline is a new pattern: read the tag with openTags from lib/html-tags.ts. " +
        "A number below it: lower the baseline so it stays down.",
    ).toEqual(BASELINE);
  });

  it.each([
    `const a = /<a[^>]*href=["']([^"']+)/gi;`,
    `const a = /<meta[^>]*content="([^"]*)"/;`,
    `const a = /lang\\s*=\\s*["'][^"']+/i;`,
    `const a = /for="([^"]*)"/g;`,
    `const a = new RegExp(\`<meta[^>]*\${attr}=["']x["']\`, "i");`,
    `const a = RegExp("src=[\\"']([^\\"']+)");`,
    `const a = /href=(?:"([^"]*)"|'([^']*)')/;`,
  ])("counts a planted pattern: %s", (planted) => {
    expect(count("planted.ts", planted)).toBe(1);
  });

  it("does not count other patterns, strings or comments", () => {
    expect(count("x.ts", `const a = /[?&]q=([^&]+)/; const b = 'href="x"'; // /href=["']/`)).toBe(0);
    expect(count("x.ts", `const a = /(?<=[\\s"'\\/])([^\\s"'>\\/=]+)/; const b = /(?=["'])/;`)).toBe(0);
  });
});
