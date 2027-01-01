// T14 model registry — the only place an AI model id lives.
// Spec: archive/sessions/2026-09-02-t14-cheap-extras-plan.md (part B).
//
// Every capability, embeddings call, and digest job imports a ROLE from
// MODELS rather than writing a model-id string literal. The id is
// unchanged from what each site called before this registry existed —
// this is a pure refactor, not a model change — but the id now has one
// home, a recorded pin date, and (where one exists) a decision reference.
//
// apps/api/scripts/check-model-literals.mjs fails CI on any literal
// matching the vendor-id shape outside this file and outside *.test.ts.
//
// Roles are named by WHAT they're for, not by vendor/tier, so a future
// model swap (or vendor swap) only ever touches this file.
import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

export interface ModelEntry {
  /** Exact id passed to the vendor SDK/API. */
  id: string;
  /** Calendar date this id first appeared in the codebase (git blame/log -S), or the date it was pinned here if newly introduced. */
  pinned_at: string;
  /** DEC id that named this model choice, or "unrecorded" when no decision record ties the choice — most of these were picked as "cheapest capable model per task" (docs/company/BUDGET.md standing rule #1), not through a formal decision. */
  decision: string;
  /** What this role is used for. */
  purpose: string;
  /**
   * Request settings this model needs, applied by createAnthropicClient
   * (lib/anthropic-client.ts) to every call that names this id. Newer models
   * reject some request shapes older ones accepted; the settings keep the 90
   * call sites model-agnostic, so a model change touches only this file.
   */
  settings?: ModelRequestSettings;
}

export interface ModelRequestSettings {
  /** Sent as `thinking` when the call sets none. `disabled` keeps an older model's no-thinking behaviour on a model that thinks by default; Sonnet 5.5 rejects `disabled`, so it uses `between_tools` (no up-front thinking). */
  thinking?: { type: "disabled" } | { type: "adaptive" } | { type: "between_tools" };
  /** The model rejects `temperature`, `top_p` and `top_k`: they are dropped before the request. */
  drop_sampling?: boolean;
  /** `max_tokens` is multiplied by this and rounded up: a tokenizer that spends more tokens on the same text needs a larger budget for the same output. */
  max_tokens_scale?: number;
}

const BASE_MODELS = {
  /**
   * The default model for AI-generation / extraction / classification
   * capabilities (transparency_tag ai_generated or mixed) — roughly 90
   * executor files: summarizers, code generators, extractors, classifiers.
   * Also used for the CEO dashboard's plain-English commit rewrite.
   */
  capability_default: {
    id: "claude-haiku-4-5-20251001",
    pinned_at: "2026-02-26",
    decision: "unrecorded",
    purpose: "Default model for AI-generation/extraction/classification capabilities — cheapest capable model per task (BUDGET.md standing rule #1).",
  },

  /**
   * The higher-reasoning model for capabilities that synthesize
   * structured findings into a narrative and need more judgement than
   * the default tier — currently risk-narrative-generate only.
   *
   * Cert-audit Y-10 (model pinning for replay determinism): this stays
   * on the `claude-sonnet-4-6` MOVING ALIAS, not a dated snapshot,
   * because as of 2026-04-30 Anthropic's GET /v1/models endpoint only
   * publishes the alias for Sonnet 4.6 — no dated snapshot
   * ("claude-sonnet-4-6-YYYYMMDD") exists yet. Setting this to a
   * fabricated snapshot id would 404 every call. The capability records
   * `provenance.model_resolved` (the snapshot Anthropic actually
   * resolved to per call) so replay evidence doesn't depend on this
   * field alone. When Anthropic publishes a dated snapshot, update the
   * id here.
   */
  capability_reasoning: {
    id: "claude-sonnet-4-6",
    pinned_at: "2026-04-10",
    decision: "unrecorded",
    purpose: "Higher-reasoning model for structured-findings-to-narrative synthesis (risk-narrative-generate). Alias, not a dated snapshot — see comment above.",
  },

  search_rank: {
    id: "claude-haiku-5-5",
    pinned_at: "2026-10-26",
    decision: "DEC-20261026-A",
    purpose: "Ranks catalogue items against a natural-language search query for POST /v1/suggest.",
  },

  /** Drafts replies for the daily mail check. Paid from its own monthly allowance (lib/mail-check/spend.ts). */
  mail_reply: {
    id: "claude-haiku-5-5",
    pinned_at: "2027-01-01",
    decision: "DEC-20270101-C",
    purpose: "Reads one incoming mail at a time and suggests a reply, for the daily mail check (apps/api/src/lib/mail-check).",
  },

  /** Model used by the daily CEO/ops digest's synthesis step. */
  digest: {
    id: "claude-sonnet-4-6",
    pinned_at: "2026-12-21",
    decision: "DEC-20261221-A: the previous id was retired; repointed to the current Sonnet already used by capability_reasoning",
    purpose: "Synthesizes the daily digest narrative from the day's operating signals (apps/api/src/lib/daily-digest/analyze.ts).",
  },
} as const satisfies Record<string, ModelEntry>;

export type ModelRole = keyof typeof BASE_MODELS;

/**
 * sha256 hex digest of a system-prompt string. Capabilities that build a
 * system prompt add this to their provenance object (alongside the model
 * id already recorded there) so a specific transaction's prompt lineage is
 * reconstructible without storing the prompt text itself in every row.
 */
export function promptDigest(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** USD per million tokens, standard global API (not batch). Source read 2026-10-27. */
export interface TokenPrice {
  input: number; output: number; cache_write_5m: number; cache_write_1h: number; cache_read: number;
  pinned_at: string; source: string;
  long_prompt?: { threshold: number; input: number; output: number; cache_write_5m: number; cache_write_1h: number; cache_read: number };
}
const PRICE_SOURCE = "https://platform.claude.com/docs/en/about-claude/pricing";
const BASE_MODEL_PRICES: Record<ModelRole, TokenPrice> = {
  capability_default: { input: 1, output: 5, cache_write_5m: 1.25, cache_write_1h: 2, cache_read: 0.10, pinned_at: "2026-10-27", source: PRICE_SOURCE },
  capability_reasoning: { input: 3, output: 15, cache_write_5m: 3.75, cache_write_1h: 6, cache_read: 0.30, pinned_at: "2026-10-27", source: PRICE_SOURCE },
  digest: { input: 3, output: 15, cache_write_5m: 3.75, cache_write_1h: 6, cache_read: 0.30, pinned_at: "2026-10-27", source: PRICE_SOURCE },
  search_rank: { input: 0.10, output: 0.50, cache_write_5m: 0.125, cache_write_1h: 0.20, cache_read: 0.01, pinned_at: "2026-10-27", source: PRICE_SOURCE,
    long_prompt: { threshold: 100_000, input: 0.50, output: 2.50, cache_write_5m: 0.625, cache_write_1h: 1, cache_read: 0.05 } },
  mail_reply: { input: 0.10, output: 0.50, cache_write_5m: 0.125, cache_write_1h: 0.20, cache_read: 0.01, pinned_at: "2027-01-01", source: PRICE_SOURCE,
    long_prompt: { threshold: 100_000, input: 0.50, output: 2.50, cache_write_5m: 0.625, cache_write_1h: 1, cache_read: 0.05 } },
};


// ---------------------------------------------------------------------------
// Per-context override. The model-updates comparison job runs a role's
// capabilities on a candidate inside production. Swapping the shared MODELS
// object would change what concurrent customer calls see, so the override is
// carried by AsyncLocalStorage: inside withModelOverride the role's entry and
// price resolve to the candidate; everywhere else they resolve to the real
// values. Callers keep reading MODELS.<role>.id and MODEL_PRICES.<role>
// unchanged.
// ---------------------------------------------------------------------------
type Overrides = Partial<Record<ModelRole, ModelCandidate>>;
const overrideStore = new AsyncLocalStorage<Overrides>();

/** Run `fn` with `role` resolving to `candidate` for this async context only. */
export function withModelOverride<T>(role: ModelRole, candidate: ModelCandidate, fn: () => Promise<T>): Promise<T> {
  return overrideStore.run({ ...overrideStore.getStore(), [role]: candidate }, fn);
}

function overlay<T extends object>(role: ModelRole, base: T, pick: (c: ModelCandidate) => object): T {
  return new Proxy(base, {
    get(target, prop, receiver) {
      const o = overrideStore.getStore()?.[role];
      return o ? Reflect.get(pick(o), prop) : Reflect.get(target, prop, receiver);
    },
    has(target, prop) {
      const o = overrideStore.getStore()?.[role];
      return o ? prop in pick(o) : prop in target;
    },
  });
}

export const MODELS = Object.fromEntries(
  (Object.keys(BASE_MODELS) as ModelRole[]).map((r) => [r, overlay(r, BASE_MODELS[r], (c) => c.entry)]),
) as typeof BASE_MODELS;

export const MODEL_PRICES = Object.fromEntries(
  (Object.keys(BASE_MODEL_PRICES) as ModelRole[]).map((r) => [r, overlay(r, BASE_MODEL_PRICES[r], (c) => c.price)]),
) as Record<ModelRole, TokenPrice>;

/**
 * A proposed replacement for a role. It is not used by production code:
 * apps/api/src/lib/model-compare.ts (the compare-models.ts script and the model-updates job) runs a role's capabilities on the
 * current entry and on the candidate, and the candidate is promoted into
 * MODELS (and MODEL_PRICES) only after that comparison holds up.
 */
export interface ModelCandidate {
  entry: ModelEntry;
  price: TokenPrice;
}

const SONNET_5_5_PRICE: TokenPrice = { input: 2, output: 10, cache_write_5m: 2.5, cache_write_1h: 4, cache_read: 0.10, pinned_at: "2026-12-21", source: PRICE_SOURCE };

export const MODEL_CANDIDATES: Partial<Record<ModelRole, ModelCandidate>> = {
  capability_default: {
    entry: {
      id: "claude-haiku-5-5",
      pinned_at: "2026-11-07",
      decision: "unrecorded",
      purpose: "Default model for AI-generation/extraction/classification capabilities: Haiku 5.5, a tenth of Haiku 4.5's per-token price.",
      // Settings are looked up by model id, and search_rank already uses
      // this id: promoting this candidate must give search_rank the same
      // settings (model-settings.test.ts fails otherwise). Search sets its
      // own `thinking`, so the only effect there is a larger max_tokens cap.
      // Haiku 4.5 ran these calls without thinking; Haiku 5.5 thinks by
      // default, which would eat the 10- and 100-token budgets of the name
      // resolvers. It rejects every sampling parameter, and its tokenizer
      // spends about 30% more tokens on the same text.
      settings: { thinking: { type: "disabled" }, drop_sampling: true, max_tokens_scale: 1.3 },
    },
    price: { ...MODEL_PRICES.search_rank },
  },

  // Sonnet 5.5, for the two Sonnet roles. Sources, read 2026-12-21:
  //   price  https://platform.claude.com/docs/en/about-claude/pricing
  //   shape  https://platform.claude.com/docs/en/models/sonnet-5-5/migration-guide
  // The guide: thinking is on by default and `{type:"disabled"}` returns a
  // 400, so `between_tools` (no up-front thinking) is the way to keep Sonnet
  // 4.6's no-thinking behaviour; `temperature`, `top_p` and `top_k` return a
  // 400; the tokenizer spends about 30% more tokens on the same text.
  capability_reasoning: {
    entry: {
      id: "claude-sonnet-5-5",
      pinned_at: "2026-12-21",
      decision: "unrecorded",
      purpose: "Higher-reasoning model for structured-findings-to-narrative synthesis (risk-narrative-generate): Sonnet 5.5.",
      settings: { thinking: { type: "between_tools" }, drop_sampling: true, max_tokens_scale: 1.3 },
    },
    price: SONNET_5_5_PRICE,
  },
  digest: {
    entry: {
      id: "claude-sonnet-5-5",
      pinned_at: "2026-12-21",
      decision: "unrecorded",
      purpose: "Synthesizes the daily digest narrative from the day's operating signals: Sonnet 5.5.",
      settings: { thinking: { type: "between_tools" }, drop_sampling: true, max_tokens_scale: 1.3 },
    },
    price: SONNET_5_5_PRICE,
  },
};
