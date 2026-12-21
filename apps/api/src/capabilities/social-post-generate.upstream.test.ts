/** social-post-generate: an SSRF block or a failing page must not be billed as a post written from the URL string (audit 2026-12-21). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ safe: vi.fn(), llm: vi.fn() }));
vi.mock("../lib/safe-fetch.js", async (orig) => ({ ...(await orig<typeof import("../lib/safe-fetch.js")>()), safeFetch: h.safe }));
vi.mock("./lib/llm-extract.js", () => ({ extractJsonWithLlm: h.llm }));

import { getDirectExecutor } from "./index.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { UrlValidationError } from "../lib/url-validator.js";
import "./social-post-generate.js";

const run = () => getDirectExecutor("social-post-generate")!({ url: "https://example.com/post", platform: "twitter" });

describe("social-post-generate page fetch failures", () => {
  beforeEach(() => { h.safe.mockReset(); h.llm.mockReset(); process.env.ANTHROPIC_API_KEY = "k"; h.llm.mockResolvedValue({ post_text: "x" }); });

  it("rethrows an SSRF/URL refusal and never calls the model", async () => {
    h.safe.mockRejectedValue(new UrlValidationError("Blocked address"));
    await expect(run()).rejects.toBeInstanceOf(UrlValidationError);
    expect(h.llm).not.toHaveBeenCalled();
  });

  it("throws an unbilled upstream error on a 5xx page and never calls the model", async () => {
    h.safe.mockResolvedValue(new Response("err", { status: 503 }));
    await expect(run()).rejects.toBeInstanceOf(UpstreamUnavailableError);
    expect(h.llm).not.toHaveBeenCalled();
  });

  it("throws on a network failure and never calls the model", async () => {
    h.safe.mockRejectedValue(new TypeError("fetch failed"));
    await expect(run()).rejects.toBeInstanceOf(UpstreamUnavailableError);
    expect(h.llm).not.toHaveBeenCalled();
  });
});
