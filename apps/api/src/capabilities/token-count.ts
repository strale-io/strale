import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { __pricingMeta } from "./llm-cost-calculate.js";

// Prices and context windows come from llm-cost-calculate's table, so the two
// tools never disagree about a model.
const { PRICING, resolveModel, PRICING_VERIFIED_ON } = __pricingMeta;

// Characters per token, rules of thumb. OpenAI's 4 is its own ("What are tokens and how to
// count them?", help.openai.com). Both Claude figures are Anthropic's (platform.claude.com,
// read 2026-12-24): 2.5 for the tokenizer that came with Opus 4.7 (Models overview: 1M tokens
// is about 2.5M characters) and 3.5 for the models before it (Glossary, English text). 3.8 for
// other models is Strale's.
function charsPerToken(model: string): number {
  if (/^(gpt|o\d)/.test(model)) return 4;
  if (!model.startsWith("claude-")) return 3.8;
  const version = /^claude-(?:fable|mythos|opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(model);
  const newer = version && (Number(version[1]) >= 5 || (version[1] === "4" && Number(version[2] ?? 0) >= 7));
  return newer || model === "claude-mythos-preview" ? 2.5 : 3.5;
}

registerCapability("token-count", async (input: CapabilityInput) => {
  const text = ((input.text as string) ?? (input.task as string) ?? "").trim();
  if (!text) throw inputRefusal("'text' is required.", "text", "Send 'text' as the text to count tokens in.");

  const requested = ((input.model as string) ?? "").trim().toLowerCase();
  const model = requested || "gpt-4o";
  const key = resolveModel(model);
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
