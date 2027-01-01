/**
 * A caller's own text is read whole or refused. It was cut with `.slice(0, N)`
 * before the model saw it, and the call was billed as if all of it had been read.
 */
import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("../lib/anthropic-client.js", () => ({ createAnthropicClient: () => ({ messages: { create } }) }));
const { safeFetch } = vi.hoisted(() => ({ safeFetch: vi.fn() }));
vi.mock("../lib/safe-fetch.js", async (actual) => ({ ...(await actual<object>()), safeFetch }));

import { getDirectExecutor } from "./index.js";
import { CapabilityRefusalError, isRefusalMessage } from "../lib/capability-refusal.js";
import "./agent-trace-analyze.js";
import "./api-docs-generate.js";
import "./api-mock-response.js";
import "./changelog-generate.js";
import "./classify-text.js";
import "./code-convert.js";
import "./code-review.js";
import "./commit-message-generate.js";
import "./context-window-optimize.js";
import "./contract-extract.js";
import "./curl-to-code.js";
import "./docstring-generate.js";
import "./env-template-generate.js";
import "./error-explain.js";
import "./fake-data-generate.js";
import "./job-posting-analyze.js";
import "./jsdoc-generate.js";
import "./meeting-notes-extract.js";
import "./openapi-generate.js";
import "./pii-redact.js";
import "./pr-description-generate.js";
import "./prompt-compress.js";
import "./readme-generate.js";
import "./receipt-categorize.js";
import "./release-notes-generate.js";
import "./resume-parse.js";
import "./schema-migration-generate.js";
import "./sentiment-analyze.js";
import "./sql-explain.js";
import "./sql-generate.js";
import "./sql-optimize.js";
import "./summarize.js";
import "./test-case-generate.js";

/** One object that satisfies every tool's reading of the model's answer. */
const REPLY = {
  summary: "s", primary_category: "c", compressed_prompt: "x", redacted_text: "r",
  rankings: [], variables: [], data: [], type: "fix", subject: "s",
};

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  create.mockReset();
  create.mockResolvedValue({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(REPLY) }] });
});

const run = (slug: string, input: Record<string, unknown>) => getDirectExecutor(slug)!(input);
const prompt = () => {
  const content = create.mock.calls.at(-1)![0].messages[0].content;
  return typeof content === "string" ? content : JSON.stringify(content);
};
/** `length` characters whose end is recognisable, so a cut shows. */
const text = (length: number) => `${"a".repeat(length - 4)}TAIL`;
/** An object whose printed JSON is `length` characters. */
const schema = (length: number) => ({ a: text(length - JSON.stringify({ a: "" }, null, 2).length) });

type Case = [slug: string, field: string, limit: number, other?: Record<string, unknown>];
const CASES: Case[] = [
  ["agent-trace-analyze", "trace", 40_000],
  ["api-docs-generate", "openapi_spec", 10_000],
  ["api-docs-generate", "endpoint_description", 5_000],
  ["changelog-generate", "raw_log", 10_000],
  ["classify-text", "text", 10_000],
  ["code-convert", "code", 5_000, { to_language: "go" }],
  ["code-review", "code", 30_000],
  ["commit-message-generate", "diff", 15_000],
  ["contract-extract", "text", 100_000],
  ["curl-to-code", "curl_command", 3_000],
  ["docstring-generate", "code", 5_000],
  ["env-template-generate", "code", 25_000],
  ["env-template-generate", "project_description", 3_000],
  ["error-explain", "error", 10_000],
  ["job-posting-analyze", "text", 8_000],
  ["jsdoc-generate", "code", 5_000],
  ["meeting-notes-extract", "transcript", 50_000],
  ["openapi-generate", "description", 6_000],
  ["pii-redact", "text", 8_000],
  ["pr-description-generate", "diff", 15_000],
  ["prompt-compress", "prompt_text", 8_000],
  ["readme-generate", "project_description", 4_000],
  ["receipt-categorize", "text", 5_000],
  ["release-notes-generate", "commits", 5_000],
  ["resume-parse", "text", 100_000],
  ["schema-migration-generate", "current_schema", 4_000, { desired_schema: "b" }],
  ["schema-migration-generate", "desired_schema", 4_000, { current_schema: "b" }],
  ["sentiment-analyze", "text", 10_000],
  ["sql-explain", "sql", 5_000],
  ["sql-generate", "table_schema", 6_000, { natural_language_query: "count users" }],
  ["sql-optimize", "sql", 5_000],
  ["sql-optimize", "table_schema", 4_000, { sql: "select 1" }],
  ["summarize", "text", 15_000],
  ["test-case-generate", "function_description", 4_000],
];

async function refusal(slug: string, input: Record<string, unknown>): Promise<CapabilityRefusalError> {
  const error = await run(slug, input).then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(CapabilityRefusalError);
  expect(create).not.toHaveBeenCalled();
  // Paths that keep only the message must still read it as a refusal.
  expect(isRefusalMessage((error as Error).message)).toBe(true);
  return error as CapabilityRefusalError;
}

describe.each(CASES)("%s '%s' (limit %i)", (slug, field, limit, other) => {
  it("passes a text at the limit on whole", async () => {
    await run(slug, { ...other, [field]: `  ${text(limit)}\n` });
    expect(prompt()).toContain(text(limit));
  });

  it("refuses one character more before any model call", async () => {
    const error = await refusal(slug, { ...other, [field]: text(limit + 1) });
    expect(error.details?.field).toBe(field);
    expect(error.message).toContain(`'${field}' must be ${limit} characters or less`);
    expect(error.message).toContain(String(limit + 1));
  });
});

describe.each([
  ["api-mock-response", "response_schema", { url: "/users" }],
  ["fake-data-generate", "schema", {}],
] as const)("%s '%s' (limit 3000 as JSON)", (slug, field, other) => {
  it("passes a schema at the limit on whole", async () => {
    await run(slug, { ...other, [field]: schema(3_000) });
    expect(prompt()).toContain(JSON.stringify(schema(3_000), null, 2));
  });

  it("sends a schema compact when only that fits", async () => {
    const value = { items: Array.from({ length: 150 }, (_, i) => ({ id: i })) };
    expect(JSON.stringify(value, null, 2).length).toBeGreaterThan(3_000);
    await run(slug, { ...other, [field]: value });
    expect(prompt()).toContain(JSON.stringify(value));
  });

  it("refuses one character more before any model call", async () => {
    const value = { a: text(3_001 - JSON.stringify({ a: "" }).length) };
    const error = await refusal(slug, { ...other, [field]: value });
    expect(error.details?.field).toBe(field);
  });
});

describe("job-posting-analyze from a URL", () => {
  it("still reads the start of a long fetched page, which the caller did not send", async () => {
    safeFetch.mockResolvedValue(new Response(`<p>${"b".repeat(20_000)}</p>`, { headers: { "content-type": "text/html" } }));
    await run("job-posting-analyze", { url: "https://example.com/job" });
    expect(prompt()).toContain("b".repeat(8_000));
    expect(prompt()).not.toContain("b".repeat(8_001));
  });
});

it.each(["contract-extract", "resume-parse"])("%s refuses, unbilled, when the answer about a long text is cut off", async (slug) => {
  create.mockResolvedValue({ stop_reason: "max_tokens", content: [{ type: "text", text: '{"name": "A' }] });
  const error = await run(slug, { text: text(50_000) }).then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(CapabilityRefusalError);
});

describe("classify-text 'categories'", () => {
  const names = (count: number) => Array.from({ length: count }, (_, i) => `category-${i}`);

  it("passes 50 names of up to 80 characters on whole", async () => {
    const categories = [...names(49), text(80)];
    await run("classify-text", { text: "hello", categories });
    expect(prompt()).toContain(categories.join(", "));
  });

  it.each([
    ["51 names", names(51)],
    ["a name of 81 characters", [text(81)]],
  ])("refuses %s", async (_what, categories) => {
    const error = await refusal("classify-text", { text: "hello", categories });
    expect(error.details?.field).toBe("categories");
  });
});

describe("context-window-optimize 'documents'", () => {
  const line = (d: { id: string; text: string }) =>
    `ID: ${d.id} | Tokens: ${Math.ceil(d.text.length / 4)} | Preview: ${d.text.slice(0, 200)}`;
  /** Documents whose previews are exactly 6,000 characters together. */
  const full = () => {
    const docs: { id: string; text: string }[] = [];
    const length = () => docs.map(line).join("\n\n").length;
    while (length() < 5_600) docs.push({ id: `d${docs.length}`, text: "y".repeat(900) });
    docs.push({ id: "z", text: "y".repeat(900) });
    docs.at(-1)!.id += "z".repeat(6_000 - length());
    expect(length()).toBe(6_000);
    return docs;
  };

  it("ranks documents whose previews fill the limit", async () => {
    const documents = full();
    await run("context-window-optimize", { query: "q", documents });
    expect(prompt()).toContain(documents.map(line).join("\n\n"));
  });

  it("refuses documents the model would not be shown, saying how many fit", async () => {
    const documents = [...full(), { id: "more", text: "y" }];
    const error = await refusal("context-window-optimize", { query: "q", documents });
    expect(error.details?.field).toBe("documents");
    expect(error.message).toContain(`the first ${documents.length - 1} of ${documents.length} fit`);
  });
});

/**
 * A literal cut of 1,000 or more in a capability is how this fault is written.
 * Text the caller sent goes through `wholeText` (lib/whole-text.ts). The files
 * below cut something else; the number is how many such cuts each holds. A cut
 * at a named constant is not seen: most of those shorten lists or output.
 */
const CUTS: Record<string, [count: number, what: string]> = {
  "annual-report-extract.ts": [1, "fetched report page, marked [Content truncated]; off sale"],
  "api-health-check.ts": [1, "the probed endpoint's response body"],
  "brand-mention-search.ts": [1, "search results"],
  "business-license-check-se.ts": [1, "fetched page; off sale"],
  // company-enrich.ts cuts the fetched page by size in bytes (SITE_TEXT_BYTES); company-enrich.test.ts covers it.
  "company-tech-stack.ts": [1, "fetched page"],
  "competitor-compare.ts": [2, "fetched pages"],
  "container-track.ts": [1, "fetched page"],
  "cookie-scan.ts": [2, "fetched page"],
  "customs-duty-lookup.ts": [1, "fetched tariff section"],
  "email-pattern-discover.ts": [1, "fetched page"],
  "employer-review-summary.ts": [1, "fetched page"],
  "eu-court-case-search.ts": [1, "fetched page"],
  "eu-trademark-search.ts": [1, "fetched page"],
  "gdpr-fine-lookup.ts": [1, "fetched page"],
  "github-repo-analyze.ts": [3, "repository files from GitHub"],
  "landing-page-roast.ts": [1, "fetched page"],
  "patent-search.ts": [1, "fetched page; off sale"],
  "price-compare.ts": [1, "fetched page"],
  "pricing-page-extract.ts": [1, "fetched page"],
  "privacy-policy-analyze.ts": [1, "fetched page"],
  "product-reviews-extract.ts": [1, "fetched page"],
  "product-search.ts": [1, "fetched page; off sale"],
  "return-policy-extract.ts": [3, "fetched page"],
  "salary-benchmark.ts": [1, "fetched page"],
  "social-post-generate.ts": [1, "fetched page"],
  "structured-scrape.ts": [1, "fetched page"],
  "terms-of-service-extract.ts": [1, "fetched page"],
  "trustpilot-score.ts": [1, "fetched page"],
  "url-to-text.ts": [1, "fetched page"],
  "whois-lookup.ts": [2, "the registry's reply, echoed in the output"],
  "youtube-summarize.ts": [1, "fetched transcript"],
  "job-posting-analyze.ts": [2, "fetched page; the caller's own text is checked before"],
  "lib/browserless-extract.ts": [1, "fetched page"],
  "lib/readability-convert-sync.ts": [1, "fetched page"],
};

describe("literal cuts in capability sources", () => {
  it("are all listed with what they cut", () => {
    const root = new URL("./", import.meta.url);
    const found: Record<string, number> = {};
    for (const file of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
      const source = readFileSync(new URL(file, root), "utf8");
      const cuts = [...source.matchAll(/\.(?:slice|substring|substr)\(\s*0\s*,\s*(\d[\d_]*(?:e\d+)?)\s*,?\s*\)/g)]
        .filter((m) => Number(m[1].replaceAll("_", "")) >= 1000);
      if (cuts.length) found[file.replaceAll("\\", "/")] = cuts.length;
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(CUTS).map(([file, [count]]) => [file, count])));
  });
});
