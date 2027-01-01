/** Which tools never show a public example output, and that a new one of the same kind is not forgotten. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { mayPublishExampleOutput, NO_PUBLIC_EXAMPLE_OUTPUT } from "./example-output-policy.js";

const capabilities = resolve(import.meta.dirname, "../capabilities");

describe("tools without a public example output", () => {
  it("each names a real tool and gives its reason", () => {
    expect(Object.keys(NO_PUBLIC_EXAMPLE_OUTPUT)).toContain("search-and-read");
    for (const [slug, reason] of Object.entries(NO_PUBLIC_EXAMPLE_OUTPUT)) {
      expect(existsSync(resolve(capabilities, `${slug}.ts`)), slug).toBe(true);
      expect(reason.length, slug).toBeGreaterThan(20);
      expect(mayPublishExampleOutput(slug)).toBe(false);
    }
  });

  it("leaves other tools as they were, also one named like something every object has", () => {
    for (const slug of ["iban-validate", "constructor", "toString"]) expect(mayPublishExampleOutput(slug)).toBe(true);
  });

  it("covers every tool that reads pages a search picked", () => {
    const readers = readdirSync(capabilities)
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
      .filter((file) => readFileSync(resolve(capabilities, file), "utf8").includes("lib/search-page-rules.js"))
      .map((file) => file.slice(0, -3));
    expect(readers).toContain("search-and-read");
    expect(readers.filter(mayPublishExampleOutput)).toEqual([]);
  });
});
