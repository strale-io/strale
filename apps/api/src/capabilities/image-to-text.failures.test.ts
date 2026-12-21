/** Failed-calls layer 1: image-to-text errors land in the class that owns them. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { messagesCreate, safeFetchMock } = vi.hoisted(() => ({ messagesCreate: vi.fn(), safeFetchMock: vi.fn() }));

vi.mock("../lib/anthropic-client.js", () => ({
  createAnthropicClient: () => ({ messages: { create: messagesCreate } }),
}));
vi.mock("../lib/safe-fetch.js", () => ({ safeFetch: safeFetchMock }));

import { getExecutor } from "./index.js";
import "./image-to-text.js";
import { classifyTransactionFailure, countsAgainstCapability } from "../lib/transaction-failure-taxonomy.js";

const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString("base64");
const OK = { content: [{ type: "text", text: '{"text":"hi","confidence":"high","language_detected":"en","text_type":"printed"}' }], stop_reason: "end_turn" };
const PROSE = { content: [{ type: "text", text: "I can see a photo of a cat." }], stop_reason: "end_turn" };

const fail = async (input: Record<string, unknown>) =>
  getExecutor("image-to-text")!(input).then(
    () => { throw new Error("expected a failure"); },
    (e: unknown) => e as Error,
  );

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "offline-test-key";
  messagesCreate.mockReset();
  safeFetchMock.mockReset();
});

describe("image-to-text failure classes", () => {
  it("asks the model once more when its first answer is not JSON", async () => {
    messagesCreate.mockResolvedValueOnce(PROSE).mockResolvedValueOnce(OK);
    const result = await getExecutor("image-to-text")!({ base64: PNG_B64 });
    expect((result.output as { text: string }).text).toBe("hi");
    expect(messagesCreate).toHaveBeenCalledTimes(2);
  });

  it("a model that never returns JSON is our extraction failing, not 'unrecognised'", async () => {
    messagesCreate.mockResolvedValue(PROSE);
    const err = await fail({ base64: PNG_B64 });
    expect(messagesCreate).toHaveBeenCalledTimes(2);
    expect(classifyTransactionFailure(err.message)).not.toBe("unclassified");
    expect(countsAgainstCapability(classifyTransactionFailure(err.message))).toBe(true);
  });

  it("a page returned instead of an image is caller input", async () => {
    safeFetchMock.mockResolvedValue(new Response("<html>", { status: 200, headers: { "content-type": "text/html" } }));
    const err = await fail({ image_url: "https://example.test/page" });
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
    expect(messagesCreate).not.toHaveBeenCalled();
  });

  it.each([403, 429])("HTTP %i from the image host is target_blocked", async (status) => {
    safeFetchMock.mockResolvedValue(new Response("no", { status }));
    const err = await fail({ image_url: "https://example.test/a.png" });
    expect(classifyTransactionFailure(err.message)).toBe("target_blocked");
  });

  it("a 404 on the image URL is caller input", async () => {
    safeFetchMock.mockResolvedValue(new Response("no", { status: 404 }));
    const err = await fail({ image_url: "https://example.test/a.png" });
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
  });

  it("Anthropic rejecting the image itself is caller input", async () => {
    messagesCreate.mockRejectedValue(Object.assign(new Error("400 Could not process image"), { status: 400 }));
    const err = await fail({ base64: PNG_B64 });
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
  });
});
