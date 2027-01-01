/**
 * What one AI call may cost when the answer has to grow with the text sent, so a
 * limit on characters alone does not bound it (pii-redact repeats the whole text;
 * risk-narrative-generate runs on the costlier model).
 */
import { MODEL_PRICES } from "../../lib/models.js";

/** An AI call may cost at most this share of the price the customer pays. */
export const MAX_COST_SHARE = 0.7;
/** Dollars per euro, below the ECB rate of 31 December 2026 (1.0585) so that a cost in dollars is never understated in euros. */
export const COST_USD_PER_EUR = 1.05;

/** What the API adds around the text of a request. */
const REQUEST_OVERHEAD_TOKENS = 50;

/**
 * Tokens in a text, estimated high: 2.5 letters or 2 digits a token, one token
 * for every other sign, 1.5 for a Chinese, Japanese, Korean, Indic or Thai
 * character. English runs at about 4 characters a token, printed JSON at about 3.
 */
export function estimateTokens(text: string): number {
  let tokens = 0;
  for (const [part] of text.matchAll(/[A-Za-z]+|[0-9]+| +|[^A-Za-z0-9 ]/gu)) {
    const c = part.codePointAt(0)!;
    if (c === 0x20) tokens += part.length > 1 ? 1 : 0;
    else if (c < 0x80) tokens += Math.ceil(part.length / (/[A-Za-z]/.test(part) ? 2.5 : /[0-9]/.test(part) ? 2 : 1));
    else if (c < 0x0900) tokens += 0.6; // accented Latin, Greek, Cyrillic, Hebrew, Arabic
    else tokens += c > 0xffff ? 3 : 1.5;
  }
  return Math.ceil(tokens);
}

/** Output tokens left in the budget once the whole request text is paid for. */
export function affordableOutputTokens(requestText: string, priceCents: number, model: keyof typeof MODEL_PRICES, share = MAX_COST_SHARE): number {
  const budgetMicroUsd = priceCents * 10_000 * COST_USD_PER_EUR * share;
  const rates = MODEL_PRICES[model]; // dollars per million tokens
  return Math.floor((budgetMicroUsd - (estimateTokens(requestText) + REQUEST_OVERHEAD_TOKENS) * rates.input) / rates.output);
}
