/**
 * translate's input contract on the x402 rail (DEC-20261220-B layer 1).
 *
 * Production, 2026-12-15 to 17: eleven paid GET /x402/translate calls got a
 * 400 after payment verification and before any model call. The manifest
 * required `target_language`, although the executor has always defaulted it
 * to English, and the gateway's check counts an empty value as missing. A
 * caller who left the target out, or sent `target_language=`, was refused a
 * call the tool would have answered.
 *
 * Fixed in two places: the manifest no longer requires `target_language`,
 * and a required field that was sent empty is named as sent empty in the 400.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import yaml from "js-yaml";
import { readFileSync } from "node:fs";

const { messagesCreate } = vi.hoisted(() => ({ messagesCreate: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: messagesCreate };
  },
}));

import { getDirectExecutor } from "./index.js";
import "./translate.js";
import { validateX402Input } from "../lib/x402-input-validation.js";
import { validateDispatchInput } from "../lib/input-validation.js";

const manifest = yaml.load(
  readFileSync(new URL("../../../../manifests/translate.yaml", import.meta.url), "utf8"),
) as { input_schema: Record<string, unknown> };
const schema = manifest.input_schema;

function answer(target: string) {
  return {
    stop_reason: "end_turn",
    content: [{ type: "text", text: JSON.stringify({ translated_text: "hola", source_language: "English", target_language: target, confidence: "high" }) }],
  };
}

describe("translate input schema accepts what the executor accepts", () => {
  // Query-string shapes as a GET caller sends them (every value a string).
  const accepted: Array<[string, Record<string, unknown>]> = [
    ["text only (target defaults to English)", { text: "hello" }],
    ["empty target_language", { text: "hello", target_language: "" }],
    ["empty source_language", { text: "hello", source_language: "", target_language: "es" }],
    ["a BCP 47 code", { text: "hello", target_language: "pt-BR" }],
    ["a region code", { text: "hello", source_language: "en-US", target_language: "sv" }],
    ["a language name", { text: "hello", target_language: "English" }],
  ];

  it.each(accepted)("passes the x402 required-field check: %s", (_label, input) => {
    expect(validateX402Input(input, schema)).toEqual({ ok: true });
  });

  it.each(accepted)("passes the schema check in enforce mode: %s", (_label, input) => {
    // Report mode always returns undefined, so only enforce mode can fail here.
    vi.stubEnv("INPUT_VALIDATION_MODE", "enforce");
    try {
      expect(validateDispatchInput("translate", "x402", schema, input)).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("the enforce-mode schema check still refuses a call with no text", () => {
    vi.stubEnv("INPUT_VALIDATION_MODE", "enforce");
    try {
      expect(validateDispatchInput("translate", "x402", schema, { target_language: "es" })).toMatchObject({ error_code: "invalid_input" });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("still refuses a call with no text", () => {
    const result = validateX402Input({ target_language: "es" }, schema);
    expect(result).toEqual({ ok: false, error: "Missing required fields: text" });
  });

  it("names an empty text as sent empty, so the caller knows what to change", () => {
    const result = validateX402Input({ text: "", target_language: "es" }, schema);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe("Missing required fields: text (text was sent empty; send a non-empty value)");
    }
  });
});

describe("translate executor defaults", () => {
  beforeEach(() => {
    messagesCreate.mockReset();
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  });

  it.each([
    ["absent", {}],
    ["empty", { target_language: "" }],
    ["blank", { target_language: "   " }],
  ])("translates to English when target_language is %s", async (_label, extra) => {
    messagesCreate.mockResolvedValueOnce(answer("English"));
    const out = await getDirectExecutor("translate")!({ text: "hola", ...extra });
    expect(out.output.translated_text).toBe("hola");
    const prompt = messagesCreate.mock.calls[0][0].messages[0].content as string;
    expect(prompt).toContain("Translate the text to English.");
  });

  it("passes a language code through to the model unchanged", async () => {
    messagesCreate.mockResolvedValueOnce(answer("pt-BR"));
    await getDirectExecutor("translate")!({ text: "hello", target_language: "pt-BR", source_language: "en-US" });
    const prompt = messagesCreate.mock.calls[0][0].messages[0].content as string;
    expect(prompt).toContain("Translate the text to pt-BR. The source language is en-US.");
  });
});
