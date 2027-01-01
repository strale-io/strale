import { createAnthropicClient } from "../lib/anthropic-client.js";
import { MODELS } from "../lib/models.js";
import type Anthropic from "@anthropic-ai/sdk";
import { registerCapability, type CapabilityInput } from "./index.js";
import { extractJsonWithLlm } from "./lib/llm-extract.js";
import { buildSystemPrompt } from "./lib/llm-structured.js";
import { wholeText } from "./lib/whole-text.js";
import { affordableOutputTokens, estimateTokens } from "./lib/ai-budget.js";
import { inBundleStep } from "../lib/bundle-step.js";
import { inputRefusal } from "../lib/capability-refusal.js";

/** Longest text in one call, by what the call is sold for (ai-input-cost.test.ts checks it against the manifest price). */
export const PII_REDACT_MAX_CHARS = 8_000;
const PRICE_CENTS = 3;
/** As a step of a bundle, which has a higher price of its own. */
const BUNDLE_MAX_CHARS = 20_000;
const MAX_OUTPUT_TOKENS = 4_000;

const REDACTION_PROMPT = `You are a PII (Personally Identifiable Information) redaction system.

Analyze the text and identify ALL PII, then return a JSON response with:
1. The redacted text (replace each PII instance with [REDACTED_TYPE])
2. A list of detected entities

PII types to detect and redact:
- PERSON_NAME: Full names, first names, last names
- EMAIL: Email addresses
- PHONE: Phone numbers (any format)
- SSN: Swedish personnummer (YYYYMMDD-XXXX or YYMMDD-XXXX), Finnish henkilötunnus (DDMMYY-XXXX), Norwegian fødselsnummer
- ADDRESS: Physical/postal addresses
- IBAN: Bank account numbers / IBANs
- CREDIT_CARD: Credit/debit card numbers
- PASSPORT: Passport numbers
- ID_NUMBER: National ID numbers not covered above

Return ONLY valid JSON in this exact format:
{
  "redacted_text": "string with PII replaced by [REDACTED_TYPE]",
  "entities": [
    {
      "type": "PERSON_NAME|EMAIL|PHONE|SSN|ADDRESS|IBAN|CREDIT_CARD|PASSPORT|ID_NUMBER",
      "start": 0,
      "end": 10,
      "redacted_as": "[REDACTED_PERSON_NAME]"
    }
  ],
  "entity_counts": {
    "PERSON_NAME": 0,
    "EMAIL": 0,
    "PHONE": 0,
    "SSN": 0,
    "ADDRESS": 0,
    "IBAN": 0,
    "CREDIT_CARD": 0,
    "PASSPORT": 0,
    "ID_NUMBER": 0
  }
}`;

registerCapability("pii-redact", async (input: CapabilityInput) => {
  const text = (input.text as string) ?? (input.task as string) ?? "";
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("'text' is required. Provide the text to redact PII from.");
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required for pii-redact.");

  const bundled = inBundleStep();
  const whole = wholeText(text, bundled ? BUNDLE_MAX_CHARS : PII_REDACT_MAX_CHARS, "text", "the text");
  const prompt = `${REDACTION_PROMPT}\n\n--- TEXT TO REDACT ---\n${whole}\n--- END TEXT ---`;

  // The answer repeats the whole text, so a text whose copy cannot fit in the
  // answer we can pay for is refused before the call instead of failing after it.
  const maxTokens = bundled
    ? MAX_OUTPUT_TOKENS
    : Math.min(MAX_OUTPUT_TOKENS, affordableOutputTokens(buildSystemPrompt() + prompt, PRICE_CENTS, "capability_default"));
  if (!bundled && estimateTokens(whole) * 0.8 + 250 > maxTokens) {
    throw inputRefusal(
      `'text' must be shorter than the ${whole.trim().length} characters sent: in non-Latin scripts such as Chinese, Japanese or Korean, and in text made up mostly of numbers or symbols, a call takes less than ${PII_REDACT_MAX_CHARS} characters. Send it in parts of at most 2000 characters.`,
      "text",
      "Send 'text' in parts of at most 2000 characters.",
    );
  }

  const client = createAnthropicClient({ apiKey });
  const parsed = await extractJsonWithLlm({
    client,
    model: MODELS.capability_default.id,
    maxTokens,
    prompt,
    truncationGuidance: "Provide a shorter text excerpt per call.",
    parseFailureError: (responseText) =>
      new Error(`Failed to parse redaction result as JSON. Raw: ${responseText.slice(0, 300)}`),
  });

  // Guard on redacted_text specifically, not isEmptyExtraction: the prompt
  // asks for entity_counts with all nine keys present, zeroed. Zero is
  // information, so the generic "nothing anywhere" check would pass a
  // response whose redacted_text came back blank — the one shape that must
  // never be returned as a success, because the caller would treat empty
  // output as clean output and lose their input.
  const redactedText = parsed.redacted_text;
  if (typeof redactedText !== "string" || !redactedText.trim()) {
    throw new Error(
      `Redaction returned no text. The input was not redacted — do not treat this as ` +
        `clean output. Retry, or fall back to manual review.`,
    );
  }

  return {
    output: parsed,
    provenance: {
      source: "pii-redact:claude-haiku",
      fetched_at: new Date().toISOString(),
    },
  };
});
