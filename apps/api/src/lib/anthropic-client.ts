import Anthropic from "@anthropic-ai/sdk";
import { alertOnce } from "./alert-once.js";
import { EUR_USD_RATE } from "./currency.js";
import { log, logError } from "./log.js";
import { AI_OUT_OF_MONEY_RE } from "./transaction-failure-taxonomy.js";
import { MODELS, type ModelEntry, type ModelRequestSettings } from "./models.js";
import { assertPaidCallAllowed } from "./paid-call-guard.js";
import { assertAiSpendAllowed, recordAiSpend } from "./ai-spend-breaker.js";
import { currentCallCost, withCallCost, snapshotCallCost, noteUnknownCost, recordLlmUsage, remainingCallMs, startLlmRequest } from "./call-cost.js";

const ANTHROPIC_CREDIT_ALERT_KEY = "anthropic-credit-exhausted";
const ANTHROPIC_CREDIT_ALERT_COOLDOWN_MS = 6 * 3600_000;

// Synchronous in-process gate so concurrent bursts collapse to a single
// `alertOnce` call while Resend / DB round-trips are in flight. DB-backed
// `alertOnce` still coordinates across restarts and replicas.
let lastCreditAlertAtMs = -Infinity;

export function resetAnthropicCreditAlertCooldownForTest(): void {
  lastCreditAlertAtMs = -Infinity;
}

/**
 * An empty Anthropic balance or a reached spend limit. The same pattern files
 * the call as `own_account`, read from the same text: the whole error as the
 * SDK words it, never a message taken out of it.
 */
export function isAnthropicCreditExhaustedError(error: unknown): boolean {
  if (!error) return false;
  const { message, error: body } = error as { message?: unknown; error?: unknown };
  return AI_OUT_OF_MONEY_RE.test(typeof message === "string" ? message : body ? JSON.stringify(body) : String(error));
}

function notifyIfCreditExhausted(error: unknown, model: string): void {
  try {
    if (!isAnthropicCreditExhaustedError(error)) return;
    logError("anthropic-credit-exhausted", error, { model });
    const now = Date.now();
    if (now - lastCreditAlertAtMs < ANTHROPIC_CREDIT_ALERT_COOLDOWN_MS) return;
    lastCreditAlertAtMs = now;
    void alertOnce(ANTHROPIC_CREDIT_ALERT_KEY, ANTHROPIC_CREDIT_ALERT_COOLDOWN_MS, {
      severity: "critical",
      audience: "founder", // only new money fixes it
      subject: "Anthropic API credit balance exhausted or spend limit reached — LLM-backed tools failing",
      body: [
        `An Anthropic API request (model: ${model}) failed because the Anthropic credit balance is too low or a spend limit is reached.`,
        "Every Claude-backed capability (including uk-company-data, french-company-data, image-to-text, translate, web-extract) will fail until credits are topped up or the limit is raised.",
        "Top up at https://console.anthropic.com/settings/billing and verify auto-reload is enabled, or raise the limit at https://platform.claude.com/spending/spend-limits.",
        "This alert deduplicates for 6 hours.",
      ].join("\n\n"),
    }).catch((alertErr) => {
      logError("anthropic-credit-alert-failed", alertErr, { model });
    });
  } catch (alertErr) {
    logError("anthropic-credit-alert-failed", alertErr, { model });
  }
}

/** Accounting must never replace the SDK result/error. Jobs and CLI calls
 * have no transaction, so emit a bounded standalone event instead. */
function observeCost(record: () => void): void {
  try {
    if (currentCallCost()) record();
    else withCallCost(() => {
      record();
      log.info({ label: "standalone-llm-cost", ...snapshotCallCost() }, "standalone-llm-cost");
    }, EUR_USD_RATE);
  } catch (error) {
    logError("llm-cost-record-failed", error);
  }
}

/**
 * The request a model needs, from its registry settings (models.ts). The
 * call's own `thinking` wins; sampling parameters are dropped where the model
 * rejects them; `max_tokens` grows with a costlier tokenizer.
 */
export function applyModelSettings(
  params: Anthropic.Messages.MessageCreateParamsNonStreaming,
  settings: ModelRequestSettings | undefined,
): Anthropic.Messages.MessageCreateParamsNonStreaming {
  if (!settings) return params;
  const next = { ...params };
  if (settings.thinking && next.thinking === undefined) next.thinking = settings.thinking as Anthropic.Messages.MessageCreateParamsNonStreaming["thinking"]; // `between_tools` is newer than the SDK's type
  if (settings.drop_sampling) {
    delete next.temperature;
    delete next.top_p;
    delete next.top_k;
  }
  if (settings.max_tokens_scale) next.max_tokens = Math.ceil(next.max_tokens * settings.max_tokens_scale);
  return next;
}

export interface AiAllowance {
  /** Throws when nothing may be spent. Runs before the request. */
  assertAllowed(): Promise<void>;
  /** Counts what an answered request cost. */
  record(model: string, usage: Record<string, unknown>): void;
}

const TOOLS_ALLOWANCE: AiAllowance = { assertAllowed: () => assertAiSpendAllowed(), record: (model, usage) => recordAiSpend(model, usage) };

let toolsAllowanceOpen = true;

/**
 * For a process whose AI calls are paid by an allowance of their own (the daily
 * mail check). From here on `createAnthropicClient` refuses, so a call that forgot
 * to bring its allowance fails instead of passing that allowance's limit unseen.
 */
export function closeToolsAllowance(): void {
  toolsAllowanceOpen = false;
}

/** The client for everything that is paid by the tools' shared daily allowance. */
export function createAnthropicClient(options: ConstructorParameters<typeof Anthropic>[0] = {}): Anthropic {
  if (!toolsAllowanceOpen) throw new Error("This process may not use the tools' AI allowance; use createAnthropicClientPaidBy");
  return createAnthropicClientPaidBy(TOOLS_ALLOWANCE, options);
}

/** SDK retries are ALWAYS off. The sole retry layer is lib/retry.ts around
 * the executor (one transient retry); standalone callers make one attempt.
 * This factory instruments every nonstreaming Messages response before parsing.
 *
 * `allowance` is who pays, and there is no default: the daily mail check has its
 * own, so neither it nor the tools can use up the other's.
 */
export function createAnthropicClientPaidBy(
  allowance: AiAllowance,
  options: ConstructorParameters<typeof Anthropic>[0] = {},
): Anthropic {
  const client = new Anthropic({ ...options, timeout: remainingCallMs(options?.timeout ?? 30_000), maxRetries: 0 });
  const create = client.messages.create.bind(client.messages);
  client.messages.create = ((params: Anthropic.Messages.MessageCreateParamsNonStreaming, requestOptions?: Parameters<typeof create>[1]) => {
    const entry: ModelEntry | undefined = Object.values(MODELS).find((candidate) => candidate.id === params.model);
    if (!entry) throw new Error("Use a MODELS role for Anthropic requests");
    params = applyModelSettings(params, entry.settings);
    // Every Anthropic call bills; Strale's own test traffic may not make one
    // (lib/paid-call-guard.ts). Thrown before the request, so nothing is spent.
    assertPaidCallAllowed("anthropic");
    if (params.stream) throw new Error("Streaming cost recording is not supported");
    const timeout = remainingCallMs(Math.min(options?.timeout ?? Infinity, requestOptions?.timeout ?? options?.timeout ?? 30_000));
    // Daily AI spend breaker (ai-spend-breaker.ts): refuses, unbilled, once the
    // day's estimated AI spend has reached the cap. Async because the shared
    // total is read from the database (cached), so it runs before the request.
    // The request is counted as in flight from the moment of the call, before
    // the (async) breaker check, so a cost snapshot taken meanwhile is unknown.
    const settled = startLlmRequest();
    const run = () => {
      try { return create(params, { ...requestOptions, timeout, maxRetries: 0 }).then((response) => {
        settled();
        observeCost(() => recordLlmUsage(params.model, response.usage as unknown as Record<string, unknown>));
        allowance.record(params.model, response.usage as unknown as Record<string, unknown>);
        return response;
      }, (error: unknown) => {
        settled();
        notifyIfCreditExhausted(error, params.model);
        // A timeout/disconnect can follow billable generation without a usage response.
        observeCost(() => noteUnknownCost("anthropic_failed_attempt_usage_unavailable"));
        throw error;
      }); } catch (error) {
        settled();
        notifyIfCreditExhausted(error, params.model);
        observeCost(() => noteUnknownCost("anthropic_failed_attempt_usage_unavailable"));
        throw error;
      }
    };
    return allowance.assertAllowed().then(run, (error: unknown) => {
      settled();
      throw error;
    });
  }) as typeof client.messages.create;
  return client;
}
