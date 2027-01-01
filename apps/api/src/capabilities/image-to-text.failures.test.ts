/** Failed-calls layer 1: image-to-text errors land in the class that owns them. */
import { APIError } from "@anthropic-ai/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { messagesCreate, safeFetchMock } = vi.hoisted(() => ({ messagesCreate: vi.fn(), safeFetchMock: vi.fn() }));

vi.mock("../lib/anthropic-client.js", () => ({
  createAnthropicClient: () => ({ messages: { create: messagesCreate } }),
}));
vi.mock("../lib/safe-fetch.js", () => ({ safeFetch: safeFetchMock, discardBody: vi.fn(async () => {}) }));

import sharp from "sharp";
import { getExecutor } from "./index.js";
import "./image-to-text.js";
import { classifyTransactionFailure, countsAgainstCapability } from "../lib/transaction-failure-taxonomy.js";

const PNG_B64 = (await sharp({ create: { width: 20, height: 10, channels: 3, background: "#fff" } }).png().toBuffer()).toString("base64");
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
    expect(err).toMatchObject({ message: "'base64' must be an image the model can read.", details: { field: "base64" } });

    safeFetchMock.mockResolvedValue(new Response(Buffer.from(PNG_B64, "base64")));
    expect(await fail({ image_url: "https://example.test/a.png" }))
      .toMatchObject({ message: "'image_url' must be an image the model can read.", details: { field: "image_url" } });
  });

  // The provider answers "no money left" with a 400 too. The caller's image was
  // fine, so it must reach the owner's alert, never the caller as a bad image.
  it.each([
    ["empty balance", "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."],
    ["our spend limit", "You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC."],
    ["our workspace spend limit", "You have reached your specified workspace API usage limits. You will regain access on 2027-01-01 at 00:00 UTC."],
    ["empty balance, naming image input", "Your credit balance is too low to access the Claude API. Image requests are paused."],
    ["our spend limit, naming image input", "You have reached your specified API usage limits for image input."],
  ])("a 400 for %s stays our account's, unchanged", async (_name, message) => {
    const thrown = APIError.generate(400, { type: "error", error: { type: "invalid_request_error", message } }, undefined, new Headers());
    messagesCreate.mockRejectedValue(thrown);
    const err = await fail({ base64: PNG_B64 });
    expect(err).toBe(thrown);
    expect(classifyTransactionFailure(err.message)).toBe("own_account");
  });

  it.each([
    "messages.0.content.0.image.source.base64.data: At least one of the image dimensions exceed max allowed size: 8000 pixels",
    "messages.0.content.0.image.source.base64: The image was specified using the image/png media type, but the image appears to be a image/webp image",
    "Could not process image",
  ])("a 400 about the image never reads as our account: %s", async (message) => {
    const thrown = APIError.generate(400, { type: "error", error: { type: "invalid_request_error", message } }, undefined, new Headers());
    expect(classifyTransactionFailure(thrown.message)).not.toBe("own_account");
    messagesCreate.mockRejectedValue(thrown);
    expect(classifyTransactionFailure((await fail({ base64: PNG_B64 })).message)).toBe("caller_input");
  });
});
