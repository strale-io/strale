/**
 * Regression tests for the 2026-08-17 LLM output-truncation bug — the
 * product-reviews-extract half of the fix.
 *
 * See web-extract-truncation.test.ts for the production incident this class
 * of bug caused on web-extract. product-reviews-extract had the same latent
 * bug (fixed max_tokens, no stop_reason check) plus a second, independent
 * defect: it parsed with the greedy regex `/\{[\s\S]*\}/`, which is exactly
 * the over-capture bug lib/llm-json.ts's docstring warns about — the regex
 * runs to the LAST `}` in the string, so trailing prose containing a brace
 * silently pulls unrelated text into the "parsed" object instead of failing.
 *
 * Mocking pattern matches the existing product-reviews-extract.test.ts file
 * (mock ./lib/browserless-extract.js and @anthropic-ai/sdk directly).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { fetchRenderedHtml, messagesCreate } = vi.hoisted(() => ({
  fetchRenderedHtml: vi.fn(),
  messagesCreate: vi.fn(),
}));

vi.mock("./lib/browserless-extract.js", () => ({
  fetchRenderedHtml,
  htmlToText: (h: string) => h,
}));

vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: messagesCreate };
  },
}));

import { getDirectExecutor } from "./index.js";
import "./product-reviews-extract.js";
import { CapabilityRefusalError } from "../lib/capability-refusal.js";

describe("product-reviews-extract output-truncation handling", () => {
  beforeEach(() => {
    fetchRenderedHtml.mockReset();
    messagesCreate.mockReset();
    process.env.ANTHROPIC_API_KEY = "test-key";
    fetchRenderedHtml.mockResolvedValue("<html>lots of reviews</html>");
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  const exec = () => getDirectExecutor("product-reviews-extract")!;

  it("throws the truncation refusal (not a parse error) when stop_reason is max_tokens — the bug case", async () => {
    messagesCreate.mockResolvedValueOnce({
      stop_reason: "max_tokens",
      content: [{ type: "text", text: '{"recent_reviews": [{"rating": 5, "text": "great product but the box was' }],
    });

    let error: unknown;
    try {
      await exec()({ url: "https://www.consumerlab.com/example/" });
    } catch (e) {
      error = e;
    }

    expect(error).toBeInstanceOf(CapabilityRefusalError);
    expect((error as Error).message).toMatch(/too large for one call/);
    expect((error as Error).message).toMatch(/fewer reviews/i);
    expect((error as Error).message).not.toMatch(/Failed to extract product review data/);
  });

  it("still throws the ordinary parse-failure error for genuinely malformed, non-truncation output (must not regress)", async () => {
    messagesCreate.mockResolvedValueOnce({
      stop_reason: "end_turn",
      content: [{ type: "text", text: "Sorry, I could not read this page." }],
    });

    let error: unknown;
    try {
      await exec()({ url: "https://www.consumerlab.com/example/" });
    } catch (e) {
      error = e;
    }

    expect(error).not.toBeInstanceOf(CapabilityRefusalError);
    expect((error as Error).message).toMatch(/Failed to extract product review data/);
  });

  it("still succeeds normally when the response completes within budget (no over-triggering)", async () => {
    messagesCreate.mockResolvedValueOnce({
      stop_reason: "end_turn",
      content: [{ type: "text", text: '{"average_rating":4.1,"review_count":5}' }],
    });

    const result = await exec()({ url: "https://www.consumerlab.com/example/" });

    expect(result.output).toMatchObject({ average_rating: 4.1, review_count: 5 });
  });
});
