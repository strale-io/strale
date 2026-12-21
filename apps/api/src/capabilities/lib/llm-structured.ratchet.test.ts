/**
 * Ratchet for audit item 1.2. A capability that calls the model directly
 * (`messages.create`) must use the shared helper (system prompt, fenced
 * customer text, checked output). The files below predate the helper and are
 * the next migration slice: the list may only shrink. Do not add to it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..");

const NOT_YET_MIGRATED = [
  "annual-report-extract.ts",
  "business-license-check-se.ts",
  "code-review.ts",
  "contract-extract.ts",
  "cookie-scan.ts",
  "image-to-text.ts",
  "landing-page-roast.ts",
  "pdf-extract.ts",
  "receipt-categorize.ts",
  "resume-parse.ts",
  "structured-scrape.ts",
  "us-company-data.ts",
  "website-to-company.ts",
];

const direct = readdirSync(dir)
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
  .filter((f) => readFileSync(join(dir, f), "utf8").includes("messages.create"));
const unmigrated = direct.filter((f) => !readFileSync(join(dir, f), "utf8").includes("llm-structured"));

describe("direct model callers use the shared helper", () => {
  it("no new capability calls the model without it", () => {
    expect(unmigrated.filter((f) => !NOT_YET_MIGRATED.includes(f))).toEqual([]);
  });
  it("the allowlist only lists files that still need migrating", () => {
    expect(NOT_YET_MIGRATED.filter((f) => !unmigrated.includes(f))).toEqual([]);
  });
});
