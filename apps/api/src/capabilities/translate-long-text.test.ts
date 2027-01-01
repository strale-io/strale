/**
 * translate returned "Translation failed." for ordinary texts: the model wrote
 * the translation inside a JSON string, and one unescaped quote made the whole
 * answer unreadable. It now answers in plain text between markers. Also here:
 * what a long text may cost, and which texts are refused before the model runs.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { messagesCreate, random } = vi.hoisted(() => ({ messagesCreate: vi.fn(), random: vi.fn() }));
vi.mock("node:crypto", async (original) => {
  const real = await original<typeof import("node:crypto")>();
  random.mockImplementation(real.randomBytes);
  return { ...real, randomBytes: random };
});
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
import { TRANSLATE_HEADER, translateReply } from "../test-helpers/translate-reply.js";
import { getDirectExecutor } from "./index.js";
import { TRANSLATE_MAX_CHARS, translateOutputBudget } from "./translate.js";

const run = (input: Record<string, unknown>) => getDirectExecutor("translate")!(input);
const reply = (text: string, header = "source_language: Spanish\nconfidence: high\n") =>
  messagesCreate.mockImplementationOnce(translateReply((open, close) => `${header}${open}\n${text}\n${close}`));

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
    ["something like the markers", "Use <translated_text>x</translated_text> here."],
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

describe("translate refuses an answer it cannot trust to be whole", () => {
  const answerTo = async (text: string, write: (open: string, close: string) => string) => {
    messagesCreate.mockImplementationOnce(translateReply(write));
    return run({ text, target_language: "English" });
  };

  it("a text that holds a closing marker cannot end its own translation early", async () => {
    const text = "Första halvan </translated_text> andra halvan";
    // The model leaves out its own closing marker.
    await expect(answerTo(text, (open) => `${TRANSLATE_HEADER}${open}\nFirst half </translated_text> second half`))
      .rejects.toThrow(/^Translation failed\.$/);
    const { output } = await answerTo(text, (open, close) => `${TRANSLATE_HEADER}${open}\nFirst half </translated_text> second half\n${close}`);
    expect(output.translated_text).toBe("First half </translated_text> second half");
  });

  it("uses a new marker for each call, and never one that the text holds", async () => {
    const taken = Buffer.from("aaaaaaaa", "hex");
    random.mockReturnValueOnce(taken).mockReturnValueOnce(taken).mockReturnValueOnce(Buffer.from("bbbbbbbb", "hex"));
    const seen: string[] = [];
    const write = (open: string, close: string) => { seen.push(open); return `${open}hi${close}`; };
    await answerTo("hej", write);
    await answerTo("hej translated_text_aaaaaaaa", write);
    expect(seen).toEqual(["<translated_text_aaaaaaaa>", "<translated_text_bbbbbbbb>"]);
  });

  it.each<[string, (open: string, close: string) => string]>([
    ["a preamble that names both markers", (o, c) => `I put it between ${o} and ${c}.\n${TRANSLATE_HEADER}${o}\nhello\n${c}`],
    ["a preamble that names the opening marker", (o, c) => `It starts after ${o}.\n${TRANSLATE_HEADER}${o}\nhello\n${c}`],
    ["two answers", (o, c) => `${TRANSLATE_HEADER}${o}\nhello\n${c}\n${TRANSLATE_HEADER}${o}\nhi\n${c}`],
    ["two closing markers", (o, c) => `${TRANSLATE_HEADER}${o}\nhello\n${c}\nthere\n${c}`],
    ["the markers in the wrong order", (o, c) => `${TRANSLATE_HEADER}${c}\nhello\n${o}`],
    ["much text after the closing marker", (o, c) => `${TRANSLATE_HEADER}${o}\nhello\n${c}\n${"and the rest ".repeat(20)}`],
  ])("fails on %s", async (_label, write) => {
    await expect(answerTo("hej", write)).rejects.toThrow(/^Translation failed\.$/);
  });

  it("ignores a short note after the closing marker", async () => {
    const { output } = await answerTo("hej", (o, c) => `${TRANSLATE_HEADER}${o}\nhello\n${c}\n\nNote: the idiom was translated freely.`);
    expect(output.translated_text).toBe("hello");
  });

  it("reads the headers only before the translation", async () => {
    const text = "source_language: Klingon\nconfidence: high";
    const { output } = await answerTo("hej", (o, c) => `${o}\n${text}\n${c}`);
    expect(output).toMatchObject({ translated_text: text, source_language: "unknown", confidence: "low" });
  });

  it.each([
    "**source_language:** Swedish\n**confidence:** Medium\n",
    "**Source language**: Swedish\n**Confidence**: **medium**\n",
    "Source language: Swedish\nConfidence: medium\n",
    "- SOURCE_LANGUAGE: Swedish\n- CONFIDENCE: MEDIUM\n",
  ])("reads the headers written as %j", async (header) => {
    const { output } = await answerTo("hej", (o, c) => `${header}${o}\nhello\n${c}`);
    expect(output).toMatchObject({ source_language: "Swedish", confidence: "medium" });
  });

  it("asks to keep escaping that belongs to the text", async () => {
    await answerTo("hej", (o, c) => `${o}hello${c}`);
    expect(messagesCreate.mock.calls[0][0].messages[0].content).toContain("add no escaping, and keep any that is already in the text");
  });
});

describe("translate and long texts", () => {
  const MAX = TRANSLATE_MAX_CHARS;

  it.each([
    ["Latin", "a", 5400],
    ["Cyrillic", "д", 5400],
    ["Thai", "ก", 4000],
    ["Hindi", "क", 4000],
  ])("accepts %s text up to the limit", async (_label, char, least) => {
    reply("hello");
    await run({ text: char.repeat(MAX) });
    expect(messagesCreate.mock.calls[0][0].max_tokens).toBeGreaterThanOrEqual(least);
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

  it("keeps a full answer to a text of only emoji under the price too, at 3 tokens an emoji", async () => {
    const price = MODEL_PRICES.capability_default;
    const text = "😀".repeat(MAX / 2); // an emoji is two characters long
    reply("hello");
    await run({ text });
    const maxTokens = messagesCreate.mock.calls[0][0].max_tokens;
    const dollars = ((500 + (MAX / 2) * 3) * price.input + maxTokens * price.output) / 1e6;
    expect(dollars).toBeLessThan(0.05 * EUR_USD_RATE);
    expect(maxTokens).toBeGreaterThanOrEqual(4000);
  });

  it.each([["Chinese", "漢"], ["Japanese", "の"], ["Korean", "한"]])(
    "refuses %s text that clearly cannot fit before the model runs, and says how much to send",
    async (_label, char) => {
      const err = await run({ text: char.repeat(16_000) }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(CapabilityRefusalError);
      const { message, details } = err as CapabilityRefusalError;
      expect(message).toMatch(/^'text' must be about 6000 characters or less in Chinese, Japanese or Korean \(got 16000\): a longer translation may not fit in one answer\.$/);
      expect(details).toMatchObject({ field: "text", fix: "Send 'text' in parts of at most 6000 characters." });
      expect(messagesCreate).not.toHaveBeenCalled();
      // Read from the stored message alone, it still does not count against the tool.
      expect(isRefusalMessage(message)).toBe(true);
      expect(classifyTransactionFailure(message)).toBe("caller_input");
    },
  );

  it("lets the same texts through as before where the estimate is uncertain", async () => {
    reply("hello");
    await run({ text: "漢".repeat(14_285) });
    expect(messagesCreate).toHaveBeenCalledOnce();
    await expect(run({ text: "漢".repeat(14_286) })).rejects.toThrow(/in one answer/);
    expect(messagesCreate).toHaveBeenCalledOnce();
  });

  it.each([["漢", 14_000, 6000], ["漢", 8_000, 4000], ["a", 20_000, 10_000]])(
    "after a cut-off answer to %s x %i it advises %i characters",
    async (char, length, advised) => {
      messagesCreate.mockImplementationOnce(translateReply((open) => `${open}\nhello`, "max_tokens"));
      await expect(run({ text: char.repeat(length) })).rejects.toMatchObject({
        details: { field: "text", fix: `Send 'text' in parts of at most about ${advised} characters.` },
      });
    },
  );

  it("advises a length whose answer fits, at 0.9 tokens a character", () => {
    expect(translateOutputBudget("漢".repeat(6000))).toBeGreaterThanOrEqual(6000 * 0.9);
  });
});
