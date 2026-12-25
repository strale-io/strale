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
import { classifyTransactionFailure } from "./transaction-failure-taxonomy.js";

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

  // The alarm and the class must give one answer for every wording: raw error,
  // parsed body, and what classifyTransactionFailure makes of the stored text.
  const sdkError = (status: number, error: Record<string, unknown>) => {
    const body = { type: "error", error, request_id: "req_1" };
    return Object.assign(new Error(`${status} ${JSON.stringify(body)}`), { status, error: body });
  };
  const vendorError = (error: Record<string, unknown>) =>
    Object.assign(new Error(`Vendor error 402: ${JSON.stringify({ error })}`), { status: 402, error: { error } });
  const BALANCE = "Your credit balance is too low to access the Anthropic API.";
  const LIMIT = "You have reached your specified API usage limits.";
  const CAP = { error_code: "enforced_spend_limit_reached" };
  it.each([
    ["empty balance", true, sdkError(400, { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." })],
    ["empty balance, other product name", true, sdkError(400, { type: "invalid_request_error", message: "Your credit balance is too low to access the Claude API." })],
    ["spend limit", true, sdkError(400, { type: "invalid_request_error", message: "You have reached your specified API usage limits." })],
    ["billing stop", true, sdkError(402, { type: "billing_error", message: "x" })],
    ["monthly cap", true, sdkError(429, { type: "rate_limit_error", message: "x", details: { error_code: "enforced_spend_limit_reached" } })],
    // The provider may add a field or move one: neither may silence the class or the alarm.
    ["empty balance, details first", true, sdkError(400, { details: null, type: "invalid_request_error", message: BALANCE })],
    ["empty balance, message first", true, sdkError(400, { message: BALANCE, type: "invalid_request_error" })],
    ["empty balance, unknown fields first", true, sdkError(400, { new_field: 'a "quoted" } word', codes: ["a", 1], retry: false, type: "invalid_request_error", message: BALANCE })],
    ["spend limit, message first", true, sdkError(400, { message: LIMIT, type: "invalid_request_error" })],
    ["spend limit, unknown field between", true, sdkError(400, { type: "invalid_request_error", new_field: { a: "}" }, message: LIMIT })],
    ["billing stop, message first", true, sdkError(402, { message: "x", type: "billing_error" })],
    ["billing stop, unknown field first", true, sdkError(402, { new_field: 1.5, type: "billing_error", message: "x" })],
    ["monthly cap, details first", true, sdkError(429, { details: CAP, type: "rate_limit_error", message: "x" })],
    ["monthly cap, details between", true, sdkError(429, { message: "x", details: CAP, type: "rate_limit_error" })],
    ["monthly cap, unknown fields first", true, sdkError(429, { type: "rate_limit_error", new_field: null, message: "x", details: { new_field: "y", ...CAP } })],
    ["quoted fields after a stepped-over field", false, sdkError(400, { details: null, message: 'x","type":"billing_error","message":"Your credit balance is too low', type: "invalid_request_error" })],
    ["quoted fields inside details", false, sdkError(400, { details: { value: '"},"type":"billing_error"' }, type: "invalid_request_error", message: "x" })],
    ["the error code quoted inside details", false, sdkError(429, { details: { value: '","error_code":"enforced_spend_limit_reached"' }, type: "rate_limit_error", message: "x" })],
    ["another error code", false, sdkError(429, { details: { error_code: "ramp_limit_exceeded" }, type: "rate_limit_error", message: BALANCE.slice(5) })],
    ["another vendor's reordered answer", false, vendorError({ message: LIMIT, type: "billing_error", details: CAP })],
    ["a message that quotes a billing stop", false, sdkError(400, { type: "invalid_request_error", message: 'bad value {"type":"billing_error"}' })],
    ["a message that quotes a whole answer", false, sdkError(400, { type: "invalid_request_error", message: '{"type":"error","error":{"type":"billing_error","message":"x"}}' })],
    ["a message that quotes the credit words", false, sdkError(400, { type: "invalid_request_error", message: "bad value: your credit balance is too low to access the anthropic api" })],
    ["a message that quotes the limit words", false, sdkError(400, { type: "invalid_request_error", message: 'bad value "message":"You have reached your API usage limits"' })],
    ["a rate limit", false, sdkError(429, { type: "rate_limit_error", message: "This request would exceed your organization's rate limit." })],
  ])("the alarm and the failure class agree: %s", (_name, ours, error) => {
    expect(isAnthropicCreditExhaustedError(error)).toBe(ours);
    expect(isAnthropicCreditExhaustedError({ status: error.status, error: error.error })).toBe(ours);
    expect(classifyTransactionFailure(error.message) === "own_account").toBe(ours);
  });

  it("allows white space between fields, and stays linear on a very long answer", () => {
    const open = '402 { "type": "error", "error": { "message": "x", ';
    expect(isAnthropicCreditExhaustedError(new Error(`${open}"type": "billing_error" } }`))).toBe(true);
    const started = performance.now();
    for (const long of ['"a":"b",'.repeat(250_000), `"details":{${'"a":"b",'.repeat(250_000)}`, `"a":"${'\\"'.repeat(1_000_000)}`]) {
      expect(isAnthropicCreditExhaustedError(new Error(open + long))).toBe(false);
    }
    expect(performance.now() - started).toBeLessThan(5_000);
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

  it.each([
    ["", '{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}'],
    [", with the provider's fields in another order", '{"details":null,"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}'],
  ])("fires a deduplicated critical alert when Anthropic rejects due to low credit balance and still rethrows%s", async (_name, error) => {
    const billingErr = new Error(`400 {"type":"error","error":${error}}`);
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
        audience: "founder",
        body: expect.stringMatching(/settings\/billing.*platform\.claude\.com\/spending\/spend-limits/),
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
