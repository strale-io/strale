/**
 * A file the model cannot read is refused as input, with what to change.
 *
 * Before this, the caller got the model API's raw HTTP 400 and no advice.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { messagesCreate, safeFetchMock } = vi.hoisted(() => ({ messagesCreate: vi.fn(), safeFetchMock: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: messagesCreate };
  },
}));
vi.mock("../lib/safe-fetch.js", async (original) => ({
  ...(await original<typeof import("../lib/safe-fetch.js")>()),
  safeFetch: safeFetchMock,
}));

import { getDirectExecutor } from "./index.js";
import "./pdf-extract.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";

/** An error as the Anthropic SDK throws it: the status, then the raw JSON body. */
function apiError(message: string, status = 400, type = "invalid_request_error"): Error {
  const body = JSON.stringify({ type: "error", error: { type, message }, request_id: "req_test" });
  return Object.assign(new Error(`${status} ${body}`), { status });
}

async function failure(input: Record<string, unknown>, err: Error): Promise<Error> {
  messagesCreate.mockRejectedValueOnce(err);
  return getDirectExecutor("pdf-extract")!(input).then(
    () => { throw new Error("expected a failure"); },
    (e: Error) => e,
  );
}

const byUrl = { url: "https://example.com/report.pdf" };
const byFile = { base64: Buffer.from("not a pdf").toString("base64") };

describe("pdf-extract, a file the model cannot read", () => {
  beforeEach(() => {
    messagesCreate.mockReset();
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    safeFetchMock.mockImplementation(async () => new Response("<html>Sign in</html>", { status: 200 }));
  });

  it.each([
    ["not a PDF", "messages.0.content.0.pdf.source.base64.data: The PDF specified was not valid.", "must be a readable PDF file."],
    ["damaged", "Could not process PDF", "must be a readable PDF file."],
    ["password protected", "messages.0.content.0.pdf.source.base64.data: The PDF specified is password protected.", "must be a PDF without a password."],
    ["too many pages", "messages.0.content.0.pdf.source.base64.data: A maximum of 100 PDF pages may be provided.", "must be a PDF of at most 100 pages."],
    ["too much text", "prompt is too long: 250000 tokens > 200000 maximum", "must be a PDF with less text; this one is too long to read in one call."],
  ])("refuses it by field: %s", async (_name, providerText, expected) => {
    for (const [field, input] of [["url", byUrl], ["base64", byFile]] as const) {
      const err = await failure(input, apiError(providerText));
      expect(err.message).toBe(`'${field}' ${expected}`);
      expect(isCapabilityRefusal(err)).toBe(true);
      expect(classifyTransactionFailure(err.message)).toBe("caller_input");
      const { details } = err as { details?: { field?: string; fix?: string } };
      expect(details?.field).toBe(field);
      expect(details?.fix).toMatch(new RegExp(`^Send '${field}' as .*\\.$`));
    }
  });

  it.each([
    ["our account out of money", apiError("Your credit balance is too low to access the Anthropic API.")],
    ["a request we built wrongly", apiError("messages.0.content.0.type: Field required")],
    ["the provider failing", apiError("Could not process PDF", 500, "api_error")],
  ])("leaves the error as it is: %s", async (_name, thrown) => {
    expect(await failure(byUrl, thrown)).toBe(thrown);
  });
});
