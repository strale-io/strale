import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { LIMIT_START_SENTENCE } from "./free-calls-start.js";

// Prose cannot import the sentence, so these files carry a copy.
it.each(["docs/api-quickstart.md", "docs/claude-connector.md", "README.md"])("%s carries the notice sentence", (file) => {
  const text = readFileSync(new URL(`../../../../${file}`, import.meta.url), "utf8");
  expect(text.replace(/\s+/g, " ")).toContain(LIMIT_START_SENTENCE);
});
