/**
 * translate returned "Translation failed." for ordinary texts: the model wrote
 * the translation inside a JSON string, and one unescaped quote made the whole
 * answer unreadable. It now answers in plain text between markers. Also here:
 * what a long text may cost, and which texts are refused before the model runs.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { messagesCreate } = vi.hoisted(() => ({ messagesCreate: vi.fn() }));
vi.mock("@anthropic-ai/sdk", async (original) => ({
  ...(await original<typeof import("@anthropic-ai/sdk")>()),
  default: class {
    messages = { create: messagesCreate };
  },
}));

import { CapabilityRefusalError, isRefusalMessage } from "../lib/capability-refusal.js";
import { EUR_USD_RATE } from "../lib/currency.js";
import { MODEL_PRICES } from "../lib/models.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";
import { getDirectExecutor } from "./index.js";
import { TRANSLATE_MAX_CHARS, translateOutputBudget } from "./translate.js";

const run = (input: Record<string, unknown>) => getDirectExecutor("translate")!(input);
const reply = (text: string, header = "source_language: Spanish\nconfidence: high\n") =>
  messagesCreate.mockResolvedValueOnce({
    stop_reason: "end_turn",
    content: [{ type: "text", text: `${header}<translated_text>\n${text}\n</translated_text>` }],
  });

beforeEach(() => {
  messagesCreate.mockReset();
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
});

describe("translate returns whatever the translation contains", () => {
  it.each([
    ["straight quotes", 'She said "yes", and then "no".'],
    ["quotes next to braces and commas", '{"a": "b"}, "}" and {'],
    ["backslashes", "C:\\new\\table and \\' and \\u00"],
    ["line breaks and tabs", "One.\n\n\tTwo.\nThree."],
    ["a code fence", "Run:\n```json\n{ \"x\": 1 }\n```\nDone."],
    ["the header words", "confidence: low\nsource_language: Klingon"],
    ["the markers themselves", "Use <translated_text>x</translated_text> here."],
  ])("with %s", async (_label, text) => {
    reply(text);
    const { output } = await run({ text: "hola", target_language: "English" });
    expect(output).toEqual({ translated_text: text, source_language: "Spanish", target_language: "English", confidence: "high" });
  });

  it("asks for plain text, not for JSON", async () => {
    reply("hello");
    await run({ text: "hola" });
    const body = messagesCreate.mock.calls[0][0];
    expect(body.system).toContain("untrusted_data");
    expect(`${body.system}${body.messages[0].content}`).not.toMatch(/JSON/);
  });

  it("keeps the promised fields when the header is missing", async () => {
    reply("hello", "");
    expect((await run({ text: "hola", source_language: "es" })).output).toMatchObject({ source_language: "es", confidence: "low" });
    reply("hello", "");
    expect((await run({ text: "hola" })).output).toMatchObject({ source_language: "unknown", confidence: "low" });
  });
});

describe("translate and long texts", () => {
  const MAX = TRANSLATE_MAX_CHARS;

  it.each([
    ["Latin", "a", 6000],
    ["Cyrillic", "д", 6000],
    ["Thai", "ก", 4000],
    ["Hindi", "क", 4000],
  ])("accepts %s text up to the limit", async (_label, char, least) => {
    reply("hello");
    await run({ text: char.repeat(MAX) });
    expect(messagesCreate.mock.calls[0][0].max_tokens).toBeGreaterThanOrEqual(least - 200);
  });

  it("keeps a full-length answer under the price of the call (EUR 0.05), with no less room than the earlier 4,000 tokens", () => {
    const price = MODEL_PRICES.capability_default;
    for (const [char, tokensPerChar] of [["a", 0.5], ["ก", 1.5], ["漢", 1.5]] as const) {
      const text = char.repeat(MAX);
      const dollars = ((500 + MAX * tokensPerChar) * price.input + translateOutputBudget(text) * price.output) / 1e6;
      expect(dollars).toBeLessThan(0.05 * EUR_USD_RATE);
      expect(translateOutputBudget(text)).toBeGreaterThanOrEqual(4000);
    }
  });

  it.each([["Chinese", "漢"], ["Japanese", "の"], ["Korean", "한"]])(
    "refuses %s text that clearly cannot fit before the model runs, and says how much to send",
    async (_label, char) => {
      const err = await run({ text: char.repeat(16_000) }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(CapabilityRefusalError);
      const { message, details } = err as CapabilityRefusalError;
      expect(message).toMatch(/^'text' must be about 8000 characters or less in Chinese, Japanese or Korean \(got 16000\)/);
      expect(details).toMatchObject({ field: "text", fix: "Send 'text' in parts of at most 8000 characters." });
      expect(messagesCreate).not.toHaveBeenCalled();
      // Read from the stored message alone, it still does not count against the tool.
      expect(isRefusalMessage(message)).toBe(true);
      expect(classifyTransactionFailure(message)).toBe("caller_input");
    },
  );

  it("lets a text through where the estimate is uncertain", async () => {
    reply("hello");
    await run({ text: "漢".repeat(12_000) });
    expect(messagesCreate).toHaveBeenCalledOnce();
  });
});
