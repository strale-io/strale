import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { alertOnceMock, messagesCreateMock } = vi.hoisted(() => ({
  alertOnceMock: vi.fn(),
  messagesCreateMock: vi.fn(),
}));

vi.mock("./alert-once.js", () => ({
  alertOnce: alertOnceMock,
}));

vi.mock("@anthropic-ai/sdk", () => {
  return {
    default: class MockAnthropic {
      messages = { create: messagesCreateMock };
      constructor(_opts?: unknown) {}
    },
  };
});

import {
  createAnthropicClient,
  isAnthropicCreditExhaustedError,
  resetAnthropicCreditAlertCooldownForTest,
} from "./anthropic-client.js";
import { MODELS } from "./models.js";

describe("isAnthropicCreditExhaustedError", () => {
  it("recognizes raw SDK error messages and nested Anthropic error payloads", () => {
    expect(
      isAnthropicCreditExhaustedError(
        new Error('400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}'),
      ),
    ).toBe(true);
    expect(
      isAnthropicCreditExhaustedError({
        status: 400,
        error: { type: "error", error: { message: "Your credit balance is too low to access the Anthropic API." } },
      }),
    ).toBe(true);
  });

  it.each([
    '400 {"type":"error","error":{"type":"invalid_request_error","message":"You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC."}}',
    '400 {"type":"error","error":{"type":"invalid_request_error","message":"You have reached your specified workspace API usage limits. You will regain access on 2027-01-01 at 00:00 UTC."}}',
    '402 {"type":"error","error":{"type":"billing_error","message":"Check your payment details."}}',
    '429 {"type":"error","error":{"type":"rate_limit_error","message":"Access paused.","details":{"error_code":"enforced_spend_limit_reached"}}}',
  ])("recognizes a reached spend limit or billing stop: %s", (message) => {
    expect(isAnthropicCreditExhaustedError(new Error(message))).toBe(true);
  });

  it("ignores a refused image", () => {
    expect(isAnthropicCreditExhaustedError(new Error('400 {"type":"error","error":{"type":"invalid_request_error","message":"Could not process image"}}'))).toBe(false);
    expect(isAnthropicCreditExhaustedError(new Error('429 {"type":"error","error":{"type":"rate_limit_error","message":"Number of requests has exceeded your rate limit."}}'))).toBe(false);
  });

  it("ignores unrelated API errors", () => {
    expect(isAnthropicCreditExhaustedError(new Error("429 rate_limit_error"))).toBe(false);
    expect(isAnthropicCreditExhaustedError(new Error("Request timed out"))).toBe(false);
    expect(isAnthropicCreditExhaustedError(null)).toBe(false);
  });
});

describe("createAnthropicClient credit-exhaustion alert", () => {
  beforeEach(() => {
    alertOnceMock.mockReset();
    messagesCreateMock.mockReset();
    resetAnthropicCreditAlertCooldownForTest();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("fires a deduplicated critical alert when Anthropic rejects due to low credit balance and still rethrows", async () => {
    const billingErr = new Error(
      '400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}',
    );
    messagesCreateMock.mockRejectedValueOnce(billingErr);
    alertOnceMock.mockResolvedValueOnce(true);

    const client = createAnthropicClient({ apiKey: "test-key" });
    await expect(
      client.messages.create({
        model: MODELS.capability_default.id,
        max_tokens: 16,
        messages: [{ role: "user", content: "ping" }],
      }),
    ).rejects.toThrow(/credit balance is too low/);

    expect(alertOnceMock).toHaveBeenCalledTimes(1);
    expect(alertOnceMock).toHaveBeenCalledWith(
      "anthropic-credit-exhausted",
      6 * 3600_000,
      expect.objectContaining({
        severity: "critical",
        subject: expect.stringMatching(/Anthropic API credit balance exhausted/),
      }),
    );
  });

  it("does not fire the credit alert on unrelated upstream errors", async () => {
    messagesCreateMock.mockRejectedValueOnce(new Error("529 overloaded_error"));

    const client = createAnthropicClient({ apiKey: "test-key" });
    await expect(
      client.messages.create({
        model: MODELS.capability_default.id,
        max_tokens: 16,
        messages: [{ role: "user", content: "ping" }],
      }),
    ).rejects.toThrow(/overloaded_error/);

    expect(alertOnceMock).not.toHaveBeenCalled();
  });

  it("preserves the original Anthropic error even if alertOnce fails", async () => {
    const billingErr = new Error("Your credit balance is too low to access the Anthropic API.");
    messagesCreateMock.mockRejectedValueOnce(billingErr);
    alertOnceMock.mockRejectedValueOnce(new Error("DB unavailable"));

    const client = createAnthropicClient({ apiKey: "test-key" });
    await expect(
      client.messages.create({
        model: MODELS.capability_default.id,
        max_tokens: 16,
        messages: [{ role: "user", content: "ping" }],
      }),
    ).rejects.toBe(billingErr);

    expect(alertOnceMock).toHaveBeenCalledTimes(1);
  });

  it("collapses concurrent credit-exhaustion bursts to a single alertOnce call", async () => {
    const billingErr = new Error("Your credit balance is too low to access the Anthropic API.");
    messagesCreateMock.mockRejectedValue(billingErr);
    alertOnceMock.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(true), 20)));

    const client = createAnthropicClient({ apiKey: "test-key" });
    const req = () =>
      client.messages.create({
        model: MODELS.capability_default.id,
        max_tokens: 16,
        messages: [{ role: "user", content: "ping" }],
      });

    const results = await Promise.allSettled([req(), req(), req(), req(), req()]);
    expect(results.every((r) => r.status === "rejected")).toBe(true);
    expect(alertOnceMock).toHaveBeenCalledTimes(1);
  });
});
