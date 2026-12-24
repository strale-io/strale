import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { __pricingMeta } from "./llm-cost-calculate.js";

// Prices and context windows come from llm-cost-calculate's table, so the two
// tools never disagree about a model.
const { PRICING, MODEL_ALIASES, PRICING_VERIFIED_ON } = __pricingMeta;

// Characters per token, a rule of thumb for English text. 4 for OpenAI is
// OpenAI's own ("What are tokens and how to count them?", help.openai.com); 3.8
// for the others is Strale's. Claude 4.7 and later give about 30% more tokens
// for the same text (platform.claude.com, Pricing).
function charsPerToken(model: string): number {
  if (/^(gpt|o\d)/.test(model)) return 4;
  const claude = /^claude-(?:fable|opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(model);
  const newTokenizer = claude && (Number(claude[1]) >= 5 || (claude[1] === "4" && Number(claude[2] ?? 0) >= 7));
  return newTokenizer ? 2.9 : 3.8;
}

registerCapability("token-count", async (input: CapabilityInput) => {
  const text = ((input.text as string) ?? (input.task as string) ?? "").trim();
  if (!text) throw inputRefusal("'text' is required.", "text", "Send 'text' as the text to count tokens in.");

  const requested = ((input.model as string) ?? "").trim().toLowerCase();
  const model = requested || "gpt-4o";
  const key = MODEL_ALIASES[model] ?? model;
  const info = Object.hasOwn(PRICING, key) ? PRICING[key]! : null;

  const perToken = charsPerToken(key);
  const tokenCount = Math.ceil(text.length / perToken);

  return {
    output: {
      token_count: tokenCount,
      estimated_cost_usd: info ? Math.round((tokenCount / 1000) * info.inputPer1K * 1000000) / 1000000 : null,
      fits_context_window: info?.context ? tokenCount <= info.context : null,
      max_context_for_model: info?.context ?? null,
      cost_per_1k_tokens: info?.inputPer1K ?? null,
      price_checked_on: !info || info.unverified ? null : (info.checkedOn ?? PRICING_VERIFIED_ON),
      model,
      model_recognized: info !== null,
      model_assumed: !requested,
      text_length: text.length,
      chars_per_token_used: perToken,
    },
    provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
  };
});
