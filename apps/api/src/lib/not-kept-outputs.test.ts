/**
 * What is written down for a tool whose answer is not kept. That every rail
 * uses it is checked against a database in
 * routes/answers-not-kept.integration.test.ts.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ASYNC_THRESHOLD_MS, shouldExecuteAsync } from "./execution-routing.js";
import { ANSWER_NOT_KEPT_NOTE, NOT_KEPT_OUTPUTS, answerIsNotKept, outputForPersistence } from "./not-kept-outputs.js";

const SLUG = "hacker-news-search";
const answer = () => ({
  query: "q", type: "story", sort: "date", total_results: 40, returned: 1,
  results: [{ title: "the title", text: "the words", author: "the_writer", hn_url: "https://news.ycombinator.com/item?id=1" }],
  added_later: "a field nobody has looked at",
});
const RECORD = {
  answer_not_kept: true, note: ANSWER_NOT_KEPT_NOTE, items_returned: 1,
  answer_sha256: createHash("sha256").update(JSON.stringify(answer())).digest("hex"),
  type: "story", sort: "date", total_results: 40,
};

describe("outputForPersistence", () => {
  it("keeps the listed fields, the number of posts and a hash, and no other field", () => {
    const output = answer();
    expect(outputForPersistence(SLUG, output)).toEqual(RECORD);
    expect(output).toEqual(answer()); // what the caller receives is not touched
  });

  it("keeps no text, handle or link of the public posts", () => {
    const left_out = { not_allowed_by_author: 1, marked_sensitive: 0, not_public_or_unusable: 0 };
    const output = {
      network: "mastodon", topic: "t", hashtag: "t", summary: "s", returned: 1,
      posts: [{ text: "the words", author_handle: "@writer@social.example", url: "https://social.example/@writer/1" }],
      left_out, fetched_at: "2027-01-01T12:00:00.000Z",
    };
    const record = outputForPersistence("public-posts-search", output);
    expect(record).toMatchObject({ answer_not_kept: true, items_returned: 1, network: "mastodon", hashtag: "t", left_out });
    expect(JSON.stringify(record)).not.toMatch(/writer|the words/);
  });

  it("replaces the tool's answer among a bundle's steps, in both stored shapes", () => {
    const steps = { [SLUG]: answer(), "vat-validate": { valid: true } };
    expect(outputForPersistence("some-bundle", steps)).toEqual({ [SLUG]: RECORD, "vat-validate": { valid: true } });
    expect(outputForPersistence("some-bundle", { steps, errors: ["e"] })).toEqual({ steps: { [SLUG]: RECORD, "vat-validate": { valid: true } }, errors: ["e"] });
  });

  it("leaves a step that did not answer as it is", () => {
    for (const marker of [{ error: "timeout" }, { skipped: true, reason: "r" }, { unavailable: true, reason: "r" }]) {
      const steps = { [SLUG]: marker };
      expect(outputForPersistence("some-bundle", steps)).toBe(steps);
    }
  });

  it("returns every other answer itself, and an absent one as absent", () => {
    const output = { results: [1] };
    for (const slug of ["vat-validate", "constructor", "__proto__", "", null, undefined]) expect(outputForPersistence(slug, output)).toBe(output);
    expect(outputForPersistence("vat-validate", "text")).toBe("text");
    expect(outputForPersistence(SLUG, null)).toBeNull();
    expect(outputForPersistence(SLUG, undefined)).toBeUndefined();
  });
});

it("a tool on the list never runs as a job whose answer is collected later", () => {
  for (const slug of NOT_KEPT_OUTPUTS.keys()) {
    expect(answerIsNotKept(slug)).toBe(true);
    expect(shouldExecuteAsync(ASYNC_THRESHOLD_MS * 10, slug)).toBe(false);
  }
  expect(shouldExecuteAsync(ASYNC_THRESHOLD_MS * 10, "vat-validate")).toBe(true);
});

it("every place that asks whether a call runs async names the tool", () => {
  const src = resolve(import.meta.dirname, "..");
  const calls = (readdirSync(src, { recursive: true }) as string[])
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .flatMap((f) => readFileSync(resolve(src, f), "utf8").match(/(?<!function )\bshouldExecuteAsync\([^)]*\)/g) ?? []);
  expect(calls.length).toBeGreaterThan(2);
  for (const call of calls) expect(call).toContain(",");
});

describe("the client packages", () => {
  // Each package is published on its own, so each has a copy of the slugs: a
  // lost answer of one of these tools must not promise that a retry brings it back.
  const packages = resolve(import.meta.dirname, "../../../../packages");
  it.each([
    "mcp-server/src/charge-safety.ts",
    "sdk-typescript/src/charge-safety.ts",
    "cli/src/charge-safety.ts",
    "ai-sdk-strale/src/charge-safety.ts",
    "n8n-nodes-strale/nodes/Strale/chargeSafety.ts",
    "zapier-strale/lib/charge-safety.js",
    "sdk-python/straleio/_charge_safety.py",
    "langchain-strale/langchain_strale/_charge_safety.py",
    "crewai-strale/crewai_strale/_charge_safety.py",
    "composio-strale/composio_strale/toolkit.py",
  ])("%s names the same tools", (file) => {
    const list = readFileSync(resolve(packages, file), "utf8").match(/ANSWERS_NOT_KEPT = [[(]([^\])]*)[\])]/)?.[1];
    expect([...(list ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort()).toEqual([...NOT_KEPT_OUTPUTS.keys()].sort());
  });
});
