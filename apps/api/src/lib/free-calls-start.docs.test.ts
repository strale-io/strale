import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { EARLIER_ACCOUNTS_LIMITED_FROM, LIMIT_START_SENTENCE } from "./free-calls-start.js";

// The published package cannot import the sentence, so it carries a copy.
it.each(["packages/mcp-server/src/tools.ts"])("%s carries the start sentence and its end date", (file) => {
  const text = readFileSync(new URL(`../../../../${file}`, import.meta.url), "utf8");
  expect(text.replace(/\s+/g, " ")).toContain(LIMIT_START_SENTENCE);
  expect(text).toContain(`ACCOUNT_LIMIT_START_ENDS = "${EARLIER_ACCOUNTS_LIMITED_FROM}"`);
});
