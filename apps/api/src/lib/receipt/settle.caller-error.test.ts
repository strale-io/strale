/**
 * The receipt commits to the error text the caller was served. Since
 * 2026-12-23 that text keeps the caller's own domain, so the receipt must be
 * built from the row's input and the tool's schema too, or nobody could recompute its digest.
 */
import { describe, expect, it } from "vitest";
import { sanitizeFailureReason } from "../sanitize.js";
import { toReceiptError } from "./settle.js";

describe("toReceiptError", () => {
  const input = { domain: "example.com" };
  const c_input_schema = { type: "object", properties: { domain: { type: "string" } } };
  const served = 'No DNS records found for "example.com". Domain may not exist.';

  it.each([
    ["the raw message a /v1/do row stores", served],
    ["the already served message an x402 row stores", sanitizeFailureReason(served, { input, inputSchema: c_input_schema })],
  ])("binds the served text from %s", (_label, error) => {
    expect(toReceiptError({ status: "failed", error, input, c_input_schema })).toEqual({ code: "execution_failed", message: served });
  });

  it("still masks a host the caller did not send", () => {
    expect(toReceiptError({ status: "failed", error: "vendor.example.net refused", input, c_input_schema })!.message).toBe("[service] refused");
  });

  it("masks every host for a bundle, which has no tool schema, as its response does", () => {
    expect(toReceiptError({ status: "failed", error: served, input, c_input_schema: null })!.message).toBe(sanitizeFailureReason(served));
  });
});
