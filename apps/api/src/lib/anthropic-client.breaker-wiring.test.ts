import { beforeEach, describe, expect, it, vi } from "vitest";

const { createMock, assertMock, recordMock } = vi.hoisted(() => ({
  createMock: vi.fn(),
  assertMock: vi.fn(),
  recordMock: vi.fn(),
}));

vi.mock("@anthropic-ai/sdk", () => ({
  default: class MockAnthropic {
    messages = { create: createMock };
    constructor(_opts?: unknown) {}
  },
}));
vi.mock("./ai-spend-breaker.js", () => ({
  assertAiSpendAllowed: assertMock,
  recordAiSpend: recordMock,
}));

import { createAnthropicClient } from "./anthropic-client.js";
import { MODELS } from "./models.js";

const params = { model: MODELS.capability_default.id, max_tokens: 10, messages: [{ role: "user" as const, content: "hi" }] };

describe("Anthropic client is wrapped by the daily AI spend breaker", () => {
  beforeEach(() => vi.clearAllMocks());

  it("does not reach the SDK once the cap is reached", async () => {
    assertMock.mockRejectedValue(new Error("AI usage is paused for today"));
    await expect(createAnthropicClient().messages.create(params)).rejects.toThrow("paused for today");
    expect(createMock).not.toHaveBeenCalled();
    expect(recordMock).not.toHaveBeenCalled();
  });

  it("records spend after a successful response", async () => {
    assertMock.mockResolvedValue(undefined);
    createMock.mockResolvedValue({ content: [], usage: { input_tokens: 5, output_tokens: 7 } });
    await createAnthropicClient().messages.create(params);
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(recordMock).toHaveBeenCalledWith(params.model, { input_tokens: 5, output_tokens: 7 });
  });
});
