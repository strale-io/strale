import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { LIMIT_START_SENTENCE } from "./free-calls-start.js";

// Prose and the published package cannot import the sentence, so these files carry a copy.
it.each(["docs/api-quickstart.md", "docs/claude-connector.md", "README.md", "packages/mcp-server/src/tools.ts"])("%s carries the start sentence", (file) => {
  const text = readFileSync(new URL(`../../../../${file}`, import.meta.url), "utf8");
  expect(text.replace(/\s+/g, " ")).toContain(LIMIT_START_SENTENCE);
});
