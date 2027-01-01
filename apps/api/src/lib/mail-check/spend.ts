/**
 * The mail check's own allowance: EUR 10 a calendar month, everything included
 * (DEC-20270101-C). EUR 1 is set aside for the server it runs on, which costs a
 * few cents, and the AI gets the rest.
 *
 * The dearest a call could be is taken out of the month before the call is made
 * and corrected to the real cost afterwards. So the limit cannot be passed, not
 * even by a run that stops halfway: what it had taken stays taken. If the
 * database does not answer, there is no call. The tools' daily allowance
 * (ai-spend-breaker.ts) is neither read nor used.
 */
import { llmUsageDollars } from "../call-cost.js";
import { EUR_USD_RATE } from "../currency.js";
import { MODELS, MODEL_PRICES } from "../models.js";
import type { AiAllowance } from "../anthropic-client.js";
import { MailCheckError } from "./config.js";

const MICRO = 1_000_000;
export const MONTHLY_CAP_EUR = 10;
export const SERVER_SHARE_EUR = 1;
export const AI_CAP_MICRO_EUR = (MONTHLY_CAP_EUR - SERVER_SHARE_EUR) * MICRO;

export interface SpendStore {
  /** Takes the amount out of the month, or returns false when it does not fit under the cap. */
  take(month: string, microEur: number, capMicroEur: number): Promise<boolean>;
  /** Replaces an amount taken earlier by what the call really cost. */
  settle(month: string, takenMicroEur: number, costMicroEur: number): Promise<void>;
}

/** The dearest this request can be. A token is at least one byte of text, so bytes are an upper bound. */
export function worstCaseMicroEur(promptBytes: number, maxOutputTokens: number): number {
  const price = MODEL_PRICES.mail_reply;
  const inputTokens = promptBytes + 2_000; // what the API adds around the prompt
  if (price.long_prompt && inputTokens > price.long_prompt.threshold) throw new MailCheckError("prompt_too_large");
  return Math.ceil((inputTokens * price.input + maxOutputTokens * price.output) / EUR_USD_RATE);
}

/** One AI call's allowance. Make a new one per call. */
export class CallAllowance implements AiAllowance {
  #cost: number | null = null;
  #taken = false;

  constructor(private readonly store: SpendStore, private readonly month: string, private readonly worstMicroEur: number) {}

  async assertAllowed(): Promise<void> {
    let fits: boolean;
    try {
      fits = await this.store.take(this.month, this.worstMicroEur, AI_CAP_MICRO_EUR);
    } catch {
      throw new MailCheckError("spend_not_countable");
    }
    if (!fits) throw new MailCheckError("monthly_limit_reached");
    this.#taken = true;
  }

  record(_model: string, usage: Record<string, unknown>): void {
    const dollars = llmUsageDollars(MODELS.mail_reply.id, usage);
    this.#cost = dollars === null ? null : Math.ceil((dollars * MICRO) / EUR_USD_RATE);
  }

  /** After the call, whatever became of it. An unknown cost counts as the dearest. */
  async settle(): Promise<void> {
    if (!this.#taken) return;
    this.#taken = false;
    await this.store.settle(this.month, this.worstMicroEur, this.#cost ?? this.worstMicroEur);
  }
}
