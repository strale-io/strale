import { STATIC_FACTS } from "./lib/platform-facts.js";
import { accountAllowanceText, accountFreeCallLimitOn } from "./lib/account-free-calls.js";
import { limitStartNotice } from "./lib/free-calls-start.js";
import { additionalPublicPaths } from "./openapi-public-paths.js";
import {
  AUTO_TOPUP_MAX_AMOUNT_CENTS,
  AUTO_TOPUP_MAX_CHARGES_PER_DAY,
  AUTO_TOPUP_MAX_THRESHOLD_CENTS,
  AUTO_TOPUP_MIN_AMOUNT_CENTS,
  AUTO_TOPUP_MIN_THRESHOLD_CENTS,
} from "./lib/auto-topup.js";
import { ACCOUNT_SPEND_LIMIT_MAX_CENTS, ACCOUNT_SPEND_LIMIT_MIN_CENTS } from "./lib/account-spend-limit.js";
import { TOPUP_BONUS_TIERS } from "./lib/topup-bonus.js";
import { monitorsLaunched } from "./lib/monitors/config.js";
import { monitorPaths, monitorsTag } from "./openapi-monitors.js";
/**
 * OpenAPI 3.1.0 specification for the Strale API.
 *
 * Serves at GET /openapi.json. Covers all public and authenticated endpoints.
 * Internal admin, test management, and onboarding endpoints are excluded.
 */

const errorSchema = {
  type: "object" as const,
  properties: {
    error_code: { type: "string" as const, enum: ["insufficient_balance", "no_matching_capability", "capability_unavailable", "execution_failed", "timeout_exceeded", "invalid_input", "invalid_request", "rate_limited", "spend_cap_exceeded", "key_hourly_cap_exceeded", "key_total_cap_exceeded", "primary_key_required", "active_key_limit_exceeded", "unauthorized", "not_found", "freshness_check_failed", "latency_threshold_exceeded", "budget_exceeded", "locked", "token_expired", "legacy_token_sunset", "transaction_finalization_failed", "idempotency_key_reused", "request_in_progress", "payment_failed", "payment_already_used", "internal_error"] },
    message: { type: "string" as const },
    details: {
      type: "object" as const,
      description: "Additive recovery guidance; stable error_code and HTTP status are unchanged. Caller-fixable errors include fix. Service failures include retryable and next_step. Key caps are not automatically retryable.",
      additionalProperties: true,
      properties: {
        fix: { type: "string", minLength: 1, description: "One imperative sentence naming the field, limit or next step to correct before retrying." },
        field: { type: "string", description: "Input field to correct, when known." },
        retryable: { type: "boolean", description: "Whether retrying unchanged input after backoff can help; false means an explicit change is needed." },
        next_step: { type: "string", description: "Safe next step for a failure outside the caller's control." },
        retry_after_seconds: { type: "integer", minimum: 0 },
        required_fields: { type: "array", items: { type: "string" }, description: "Only fields actually required by the failed constraint; optional fields are not inferred as required." },
        any_of: { type: "array", items: { type: "object", additionalProperties: true }, description: "Alternative input-schema groups; at least one must match." },
        one_of: { type: "array", items: { type: "object", additionalProperties: true }, description: "Alternative input-schema groups; exactly one must match." },
        min_topup_cents: { type: "integer", minimum: 0 },
        docs_url: { type: "string", format: "uri" },
        spent_cents: { type: "integer" }, requested_cents: { type: "integer" }, limit_cents: { type: "integer" },
      },
    },
  },
  required: ["error_code", "message"],
};

/** Text on the account limit, left out while its switch is off (read at start-up; changing the variable restarts the service). */
const whenLimited = (text: string) => (accountFreeCallLimitOn() ? text : "");

/** An account's free calls this month (lib/account-free-calls.ts FreeCalls). */
const freeCallsSchema = (description: string) => ({
  type: "object" as const,
  description: accountFreeCallLimitOn()
    ? description + (limitStartNotice(new Date()) && " Before the limit starts for the account: `limit_starts_at` and `note` in place of `used`, `remaining` and `resets_at`.")
    : "Not sent now: with an API key, free tools are free without a monthly limit.",
  required: ["monthly_limit"],
  properties: {
    monthly_limit: { type: "integer" as const, example: STATIC_FACTS.free_tier_monthly_limit },
    used: { type: "integer" as const },
    remaining: { type: "integer" as const },
    resets_at: { type: "string" as const, format: "date-time", description: "Start of the next calendar month (UTC)." },
    limit_starts_at: { type: "string" as const, format: "date-time", description: whenLimited(limitStartNotice(new Date()) || "Present only before the account's limit has started.") },
    note: { type: "string" as const },
  },
});

const errorResponse = (code: string, message: string) => ({
  description: message,
  content: { "application/json": { schema: errorSchema, example: { error_code: code, message } } },
});

const suggestRecommendationSchema = {
  type: "object" as const,
  required: ["type", "slug", "name", "description", "match_reason", "price_cents"],
  properties: {
    type: { type: "string" as const, enum: ["capability", "solution"] },
    slug: { type: "string" as const },
    name: { type: "string" as const },
    description: { type: "string" as const },
    match_reason: { type: "string" as const, maxLength: 240 },
    price_cents: { type: "integer" as const },
    category: { type: "string" as const },
    geography: { type: "string" as const },
    badge: { type: "string" as const },
    step_count: { type: "integer" as const },
    steps: { type: "array" as const, items: {
      type: "object" as const,
      properties: {
        name: { type: "string" as const },
        capability_slug: { type: "string" as const },
        parallel_group: { type: "integer" as const, nullable: true },
      },
    } },
    part_of_solution: { type: "object" as const, nullable: true, properties: {
      slug: { type: "string" as const }, name: { type: "string" as const },
      price_cents: { type: "integer" as const }, extra_description: { type: "string" as const },
    } },
    trust: { type: "object" as const, properties: {
      // null until the automated suite has a recorded run (tests_total 0 or no last_tested_at).
      badge: { type: "string" as const, nullable: true }, badge_label: { type: "string" as const, nullable: true },
      avg_response_time_ms: { type: "number" as const, nullable: true },
      tests_passing: { type: "integer" as const }, tests_total: { type: "integer" as const },
      last_tested_at: { type: "string" as const, format: "date-time", nullable: true },
      data_source: { type: "string" as const, enum: ["internal_testing", "blended", "customer_transactions"] },
    } },
  },
};

const keyCapSchema = { type: ["integer", "null"], minimum: 0, maximum: 2147483647 };
const keyInputSchema = {
  type: "object", additionalProperties: false,
  properties: { label: { type: "string", minLength: 1, maxLength: 64, pattern: "^[^\\u0000-\\u001f\\u007f-\\u009f]*$", description: "Trimmed; 1–64 characters after trimming; control characters rejected before trimming." }, max_spend_per_hour_cents: keyCapSchema, max_spend_total_cents: keyCapSchema },
};
const keyMetadataSchema = {
  type: "object", required: ["id", "key_prefix", "label", "max_spend_per_hour_cents", "max_spend_total_cents", "created_at", "revoked_at", "last_used_at"],
  properties: {
    id: { type: "string", format: "uuid" }, key_prefix: { type: "string" }, label: { type: "string" },
    max_spend_per_hour_cents: keyCapSchema, max_spend_total_cents: keyCapSchema,
    created_at: { type: "string", format: "date-time" },
    revoked_at: { type: ["string", "null"], format: "date-time" }, last_used_at: { type: ["string", "null"], format: "date-time" },
  },
};
/** A refusal by a request limit or a spend limit: one status, told apart by error_code. */
const limitResponse = (message: string) => ({
  ...errorResponse("rate_limited", message),
  headers: { "Retry-After": { description: "Seconds until a retry can succeed. Absent when waiting does not help: a request that costs more than the whole hourly limit, or a key's lifetime cap.", schema: { type: "integer" as const, minimum: 1 } } },
});
const spendLimitSchema = {
  type: "object" as const,
  required: ["max_spend_per_hour_cents", "spent_hour_cents", "min_cents", "max_cents"],
  properties: {
    max_spend_per_hour_cents: { type: "integer" as const, description: "The most the whole account can spend in a rolling 60 minutes, in EUR cents, across every key." },
    spent_hour_cents: { type: "integer" as const, description: "What counts against the limit now, calls still running included." },
    min_cents: { type: "integer" as const }, max_cents: { type: "integer" as const },
  },
};
const keyResponse = (description: string, schema: object) => ({ description, content: { "application/json": { schema } } });
const primaryKeyError = { "403": errorResponse("primary_key_required", "Use the account's primary key for this action") };

const eurWhole = (cents: number) => `€${(cents / 100).toFixed(0)}`;
/** "A top-up of €100 or more earns 10% bonus credit, and one of €500 or more earns 15%", from lib/topup-bonus.ts. */
const bonusSentence = (() => {
  const [high, low] = TOPUP_BONUS_TIERS;
  return `A top-up of ${eurWhole(low!.min_cents)} or more earns ${low!.percent}% bonus credit, and one of ${eurWhole(high!.min_cents)} or more earns ${high!.percent}% (no cash value).`;
})();
const autoTopUpConfigSchema = {
  type: "object" as const,
  required: ["threshold_cents", "amount_cents"],
  properties: {
    threshold_cents: { type: "integer" as const, minimum: AUTO_TOPUP_MIN_THRESHOLD_CENTS, maximum: AUTO_TOPUP_MAX_THRESHOLD_CENTS, description: "Top up when the balance falls below this, in EUR cents.", example: 1000 },
    amount_cents: { type: "integer" as const, minimum: AUTO_TOPUP_MIN_AMOUNT_CENTS, maximum: AUTO_TOPUP_MAX_AMOUNT_CENTS, description: "How much each automatic top-up adds, in EUR cents.", example: 5000 },
  },
};
const autoTopUpViewSchema = {
  type: "object" as const,
  properties: {
    enabled: { type: "boolean" as const },
    threshold_cents: { type: ["integer", "null"] },
    amount_cents: { type: ["integer", "null"] },
    card: { type: ["object", "null"], properties: { brand: { type: ["string", "null"] }, last4: { type: ["string", "null"] } } },
    last_status: { type: ["string", "null"], description: "Outcome of the last automatic charge, or turned_off." },
    last_error: { type: ["string", "null"] },
    last_charged_at: { type: ["string", "null"], format: "date-time" },
    limits: {
      type: "object" as const,
      properties: {
        min_threshold_cents: { type: "integer" as const },
        max_threshold_cents: { type: "integer" as const },
        min_amount_cents: { type: "integer" as const },
        max_amount_cents: { type: "integer" as const },
        max_charges_per_day: { type: "integer" as const },
      },
    },
    offers: {
      type: "object" as const,
      description: "Returned by GET only.",
      properties: {
        available: { type: "boolean" as const },
        bonus_tiers: { type: "array" as const, items: { type: "object" as const, properties: { min_cents: { type: "integer" as const }, percent: { type: "integer" as const } } } },
      },
    },
  },
};
const keyErrors = {
  ...primaryKeyError,
  "400": errorResponse("invalid_request", "Supply a valid label and non-negative integer caps in cents, or null to remove a cap."),
  "401": errorResponse("unauthorized", "Invalid API key."),
  "429": errorResponse("rate_limited", "Key management is limited to 5 requests per second per account."),
};
const spendLimitErrors = {
  ...primaryKeyError,
  "401": keyErrors["401"],
  "429": errorResponse("rate_limited", "This route and key management share 5 requests per second per account."),
};

// Paid monitors join the public document only at launch. Read once, at boot,
// like the scheduler's own read of the switch (jobs/paid-monitors.ts).
const monitorsPublished = monitorsLaunched();

/** lib/not-kept-outputs.ts. A customer whose connection drops after the charge must know this beforehand. */
const NOT_KEPT_EXCEPTION =
  "Exception: some answers are posts written by other people on public networks. We send them once and do not keep them. A repeat then returns a record of the call without the posts, at no charge, even if the first answer never reached you.";

export const openApiSpec = {
  openapi: "3.1.0",
  info: {
    title: "Strale API",
    "x-guidance": "Browse x402 endpoints below and send the required input; payment is requested per call.",
    version: "1.0.0",
    description:
      "New tools for your agent. No new accounts. Search and read the web, read documents, check details and look up companies through one connection. Pay per call with an API key or, on eligible tools, an x402 wallet. Browse /v1/platform/facts for live coverage.",
    contact: { name: "Strale", email: "hello@strale.io", url: "https://strale.io" },
    termsOfService: "https://strale.io/terms",
    license: { name: "MIT", url: "https://opensource.org/licenses/MIT" },
  },
  externalDocs: { description: "Strale Documentation", url: "https://strale.io/docs" },
  servers: [{ url: "https://api.strale.io", description: "Production — includes sandbox access via free trial (€2.00 credits on signup, no card required)" }],
  tags: [
    { name: "capabilities", description: "Browse and execute capabilities" },
    { name: "solutions", description: "Bundled multi-capability workflows" },
    { name: "wallet", description: "Wallet balance and top-ups" },
    { name: "transactions", description: "Transaction history and verification" },
    { name: "auth", description: "Registration and API key management" },
    { name: "trust", description: "Tool sources, limitations and test history" },
    { name: "suggest", description: "AI-powered capability suggestions" },
    { name: "discovery", description: "Agent discovery endpoints" },
    ...(monitorsPublished ? [monitorsTag] : []),
  ],
  components: {
    securitySchemes: {
      BearerAuth: {
        type: "http" as const,
        scheme: "bearer",
        description: "Strale API key (starts with sk_live_). Obtain from https://strale.io after registration.",
      },
    },
    schemas: {
      Error: errorSchema,
      Capability: {
        type: "object" as const,
        properties: {
          slug: { type: "string" as const, example: "iban-validate" },
          name: { type: "string" as const, example: "IBAN Validation" },
          description: { type: "string" as const },
          category: { type: "string" as const, example: "validation" },
          price_cents: { type: "integer" as const, description: "List price in EUR cents." + whenLimited(" A tool with `is_free_tier: true` costs it only when an account's free calls this month are used up."), example: 5 },
          input_schema: { type: "object" as const },
          output_schema: { type: "object" as const },
          transparency_tag: { type: "string" as const, nullable: true, enum: ["algorithmic", "ai_generated", "mixed"] },
          geography: { type: "string" as const, nullable: true },
          data_source: { type: "string" as const, nullable: true },
          is_free_tier: { type: "boolean" as const },
          platform_resale: { type: "boolean" as const, description: "Whether you may offer this tool to your own customers inside your product (Terms, section 5). The tools to leave out are listed at https://strale.io/platforms. If you already offered Strale's tools in your product before this was in the Terms, the list applies to you only after we have emailed you at least 30 days ahead." },
          search_tags: { type: "array" as const, items: { type: "string" as const }, description: "Searchability tags" },
          freshness_level: { type: "string" as const, description: "Test data freshness", enum: ["fresh", "aging", "stale", "expired", "unverified"] },
          last_tested_at: { type: "string" as const, format: "date-time", nullable: true, description: "When this capability was last tested" },
          cost_class: {
            type: "string" as const,
            nullable: true,
            enum: ["free_unlimited", "free_quota", "paid_with_free_tier", "paid_prepaid", "paid_subscription"],
            description: "What the tool's data source costs Strale, not what the tool costs you. A tool with `free_unlimited` can have a price: see `price_cents` and `is_free_tier` for that. Null when not classified.",
          },
          last_customer_call_at: {
            type: "string" as const,
            format: "date-time",
            nullable: true,
            description: "Timestamp of the most recent customer-initiated completed invocation. Excludes internal test runs. Used by clients to distinguish 'paid capability awaiting first customer call' from 'capability with genuine quality issues.'",
          },
        },
      },
      Solution: {
        type: "object" as const,
        properties: {
          slug: { type: "string" as const, example: "kyb-essentials-uk" },
          name: { type: "string" as const },
          description: { type: "string" as const },
          category: { type: "string" as const },
          price_cents: { type: "integer" as const },
          step_count: { type: "integer" as const },
          geography: { type: "string" as const },
          transparency_tag: { type: "string" as const, nullable: true, description: "Data transparency category" },
          compliance_coverage: { type: "array" as const, items: { type: "string" as const }, description: "Compliance frameworks covered" },
          search_tags: { type: "array" as const, items: { type: "string" as const }, description: "Searchability tags" },
          capabilities: { type: "array" as const, items: { type: "string" as const }, description: "Step capability slugs" },
          platform_resale: { type: "boolean" as const, description: "Whether you may offer this bundled check to your own customers inside your product (Terms, section 5). False when any step is on the list at https://strale.io/platforms. If you already offered Strale's tools in your product before this was in the Terms, the list applies to you only after we have emailed you at least 30 days ahead." },
          data_sources: { type: "array" as const, items: { type: "string" as const }, description: "Unique data sources across steps" },
          freshness_level: { type: "string" as const, description: "Worst step freshness", enum: ["fresh", "aging", "stale", "expired", "unverified"] },
          last_tested_at: { type: "string" as const, format: "date-time", nullable: true, description: "Oldest step last-tested timestamp" },
        },
      },
      DoRequest: {
        type: "object" as const,
        description: "Provide either capability_slug (direct execution) or task (semantic matching). `max_total_price_cents`, which is for POST /v1/do/batch, is refused here with HTTP 400 before anything runs, and so is a `dry_run`, `require_fresh` or `max_latency_ms` of any other type than listed (`\"true\"` is not `true`).",
        properties: {
          task: { type: "string" as const, description: "Natural language task description. The system finds the best matching capability.", example: "Validate this IBAN: DE89370400440532013000" },
          capability_slug: { type: "string" as const, description: "Direct capability slug to execute. With an API key and an `Idempotency-Key`, the exact slug of a solution (a bundled check) runs that bundle.", example: "iban-validate" },
          inputs: { type: "object" as const, description: "Capability-specific input fields.", example: { iban: "DE89370400440532013000" } },
          max_price_cents: { type: "integer" as const, minimum: 1, maximum: 2000, description: "Maximum price willing to pay (EUR cents). Required on every request that carries an API key, free-tier capabilities included (HTTP 400 invalid_request when missing or not positive); at most 2000 (EUR 20). " + whenLimited("A free-tier capability is charged its list price only when the account's free calls this month are used up and this covers it. ") + "Optional for anonymous free-tier calls." },
          category: { type: "string" as const, description: "With task: restrict matching to capabilities in this category." },
          require_fresh: { type: "boolean" as const, default: false, description: "If true, a reference-data capability whose data is stale is refused with HTTP 422 freshness_check_failed before any charge." },
          max_latency_ms: { type: "integer" as const, minimum: 1, description: "Refuse with HTTP 422 latency_threshold_exceeded, before any charge, when the capability's p95 latency is above this many milliseconds." },
          timeout_seconds: { type: "number" as const, exclusiveMinimum: 0, description: "Execution budget for synchronous paid calls, in seconds (default 30, unless a tool needs longer: page-speed-test defaults to 50 and refuses a budget under 40, without charge, translate defaults to 50, and us-company-data-cobalt defaults to 60 and refuses a budget under 40 before its lookup, without charge; effective minimum 5 and maximum 60). A value you send always wins over the default. Positive values below 5, including fractional values from existing clients, are clamped to 5; values above 60 are clamped to 60. Starts immediately before execution, including retries, and also bounds Anthropic SDK calls. On a wallet call, expiry returns HTTP 503 timeout_exceeded, with no wallet charge and the reservation released, and late executor completion cannot charge. On a call paid by x402 through this endpoint, the budget bounds the tool's own waits (Anthropic SDK calls, us-company-data-cobalt's lookup) but is not enforced as a 503. Does not change free-tier, async or solution execution. An executing Idempotency-Key returns HTTP 409 request_in_progress with details.retryable=true and details.retry_after_seconds=2; a completed key replays HTTP 200 with meta.idempotency_replay=true; use a new key to attempt execution again." },
          dry_run: { type: "boolean" as const, description: "If true, returns matched capability without executing or charging. It takes no free call. A value that is not true or false is refused with HTTP 400 before anything runs." + whenLimited(" For a free-tier capability called with an API key, `price_cents` is 0 while the account has free calls left and the list price after that, with `would_be_charged`, `list_price_cents` and `free_calls` beside it."), default: false },
          callback_url: { type: "string" as const, format: "uri", description: "Optional public https URL that receives one signed POST when an async execution (HTTP 202) reaches a terminal state. Body: {event: job.completed|job.failed, transaction_id, status, capability_slug, completed_at, poll_url}; no output is sent, read it from poll_url. Headers: Strale-Signature (t=<unix seconds>,v1=<hex HMAC-SHA256 of '<t>.<raw body>'> keyed by the secret from GET /v1/jobs/webhook-secret) and Strale-Event-Id (the transaction id, stable across retries). Up to 6 attempts over about 7 hours on a non-2xx answer; redirects are not followed. Ignored when the capability executes synchronously, since the result is in the response. An invalid or non-public URL is HTTP 400 before any charge." },
        },
      },
      DoAcceptedResponse: {
        type: "object" as const,
        required: ["result", "meta"],
        description: "HTTP 202: the run continues in the background. Poll result.poll_url.",
        properties: {
          result: {
            type: "object" as const,
            required: ["transaction_id", "status", "capability_used", "price_cents", "wallet_balance_cents", "poll_url"],
            properties: {
              transaction_id: { type: "string" as const, format: "uuid" },
              status: { type: "string" as const, enum: ["executing"] },
              capability_used: { type: "string" as const },
              price_cents: { type: "integer" as const },
              wallet_balance_cents: { type: "integer" as const },
              poll_url: { type: "string" as const, example: "/v1/transactions/{transaction_id}" },
            },
          },
          free_calls: freeCallsSchema("On a free-tier capability whose free calls are used up: the account's free calls this month."),
          meta: {
            type: "object" as const,
            required: ["audit"],
            properties: {
              callback: {
                type: "object" as const,
                description: "Present only when a callback URL was registered.",
                properties: {
                  registered: { type: "boolean" as const },
                  signature_header: { type: "string" as const },
                  secret_url: { type: "string" as const },
                },
              },
              audit: {
                type: "object" as const,
                required: ["status", "shareable_url", "shareable_url_expires_at", "poll_url"],
                properties: {
                  status: { type: "string" as const, enum: ["pending"] },
                  shareable_url: { type: "string" as const },
                  shareable_url_expires_at: { type: "integer" as const, description: "Unix seconds." },
                  poll_url: { type: "string" as const },
                },
              },
            },
          },
        },
      },
      DoResponse: {
        type: "object" as const,
        description: "Response from POST /v1/do. Core execution data in `result`, trust metadata in `meta`.",
        properties: {
          result: {
            type: "object" as const,
            description: "What the caller asked for — the execution result.",
            properties: {
              transaction_id: { type: "string" as const, format: "uuid" },
              status: { type: "string" as const, enum: ["completed", "executing", "failed"] },
              capability_used: { type: "string" as const },
              price_cents: { type: "integer" as const, description: "The price of the call. Only a completed call is charged." },
              latency_ms: { type: "integer" as const },
              wallet_balance_cents: { type: "integer" as const, description: "Remaining wallet balance (authenticated only)." },
              solution_slug: { type: "string" as const, description: "Present when a bundled check ran; the same value as capability_used." },
              output: { type: "object" as const, nullable: true, description: "The tool's output. For a bundled check: solution_slug, status (completed or partial; failed when a repeated Idempotency-Key returns a run that failed), steps by tool, step_count, and errors, details or gated when they apply." },
              provenance: {
                type: "object" as const,
                properties: {
                  source: { type: "string" as const },
                  fetched_at: { type: "string" as const, format: "date-time" },
                },
              },
            },
          },
          meta: {
            type: "object" as const,
            description: "Per-call audit trail.",
            properties: {
              audit: { type: "object" as const, description: "EU AI Act compliant audit trail." },
            },
          },
          free_tier: { type: "boolean" as const, description: `True for unauthenticated free-tier calls. Anonymous allowance: ${STATIC_FACTS.free_tier_monthly_limit} calls per calendar month (UTC) per IP, with an hourly anti-abuse guard. ${whenLimited("Calls with an API key carry `free_calls` instead. ")}Monthly usage is returned as calls_this_month, monthly_limit and resets_at; X-RateLimit-Limit/Remaining/Reset describe the allowance (Reset is Unix seconds).` },
          free_calls: freeCallsSchema("With an API key, on a free-tier capability: the account's free calls this month, shared by all free-tier capabilities. Absent on an idempotent replay, which returns the recorded answer."),
          usage: { type: "object" as const, description: "Free-tier usage counter (unauthenticated only)." },
          upgrade: { type: "object" as const, description: "Upgrade prompt with paid capability examples (free-tier only)." },
        },
      },
    },
  },
  paths: {
    ...additionalPublicPaths,
    ...(monitorsPublished ? monitorPaths(errorResponse) : {}),
    "/v1/api-keys": {
      post: {
        tags: ["auth"], summary: "Create an additional API key",
        description: "The primary key remains unchanged. api_key is returned once; store it securely. Null/omitted caps are unlimited; zero blocks paid calls. Primary key required. Additional keys may spend and read, but cannot manage the account. At most 25 active additional keys per account.",
        security: [{ BearerAuth: [] }],
        requestBody: { required: true, content: { "application/json": { schema: { ...keyInputSchema, required: ["label"] } } } },
        responses: { ...keyErrors, "409": errorResponse("active_key_limit_exceeded", "At most 25 active additional keys are allowed. Revoke an unused key first"), "201": keyResponse("Key created; response has Cache-Control: no-store", { ...keyMetadataSchema, required: [...keyMetadataSchema.required, "api_key"], properties: { ...keyMetadataSchema.properties, api_key: { type: "string", description: "Shown once" } } }), "404": errorResponse("not_found", "Wallet not found.") },
      },
      get: {
        tags: ["auth"], summary: "List additional keys and their spending",
        description: "Primary key required. Bounded at 25 active (non-revoked) keys; revoked keys are excluded. Never includes plaintext keys or hashes. Spending is net ledger purchases, including open reservations, less refunds linked to the original purchase; the rolling hour uses purchase time. Last-used writes occur at most once per minute per key.",
        security: [{ BearerAuth: [] }],
        responses: { ...keyErrors, "200": keyResponse("Additional keys", { type: "object", required: ["keys"], properties: { keys: { type: "array", maxItems: 25, items: { ...keyMetadataSchema, required: [...keyMetadataSchema.required, "spent_hour_cents", "spent_total_cents"], properties: { ...keyMetadataSchema.properties, spent_hour_cents: { type: "integer" }, spent_total_cents: { type: "integer" } } } } } }) },
      },
    },
    "/v1/api-keys/{id}": {
      patch: {
        tags: ["auth"], summary: "Update additional key label or caps",
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],

        description: "Primary key required. Omitted fields stay unchanged; null removes a cap. Lowering below existing spending blocks subsequent paid calls. Revoked keys stay revoked.",
        security: [{ BearerAuth: [] }],
        requestBody: { required: true, content: { "application/json": { schema: { ...keyInputSchema, minProperties: 1 } } } },
        responses: { ...keyErrors, "200": keyResponse("Updated key metadata", keyMetadataSchema), "404": errorResponse("not_found", "Key not found.") },
      },
      delete: {
        tags: ["auth"], summary: "Revoke an additional key",
      parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],

        description: "Primary key required. Idempotent. The primary key cannot be revoked through this API and remains usable/recoverable. A call already holding the wallet lock may finish first. Revoked keys return the same 401 as unknown keys.",
        security: [{ BearerAuth: [] }],
        responses: { ...keyErrors, "200": keyResponse("Revoked key metadata", keyMetadataSchema), "404": errorResponse("not_found", "Key not found.") },
      },
    },
    "/v1/account/spend-limit": {
      get: {
        tags: ["auth"], summary: "Read the account's hourly spend limit",
        description: "Primary key required. The limit covers the whole account over a rolling 60 minutes. Additional keys can carry lower limits of their own.",
        security: [{ BearerAuth: [] }],
        responses: { ...spendLimitErrors, "200": keyResponse("The limit and what counts against it", spendLimitSchema) },
      },
      patch: {
        tags: ["auth"], summary: "Change the account's hourly spend limit",
        description: `Primary key required; additional keys are refused. Applies from the next call; a call already in progress finishes under the old limit. 0 blocks paid calls and leaves free tools. At most ${ACCOUNT_SPEND_LIMIT_MAX_CENTS} cents; the limit cannot be removed.`,
        security: [{ BearerAuth: [] }],
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", additionalProperties: false, required: ["max_spend_per_hour_cents"], properties: { max_spend_per_hour_cents: { type: "integer", minimum: ACCOUNT_SPEND_LIMIT_MIN_CENTS, maximum: ACCOUNT_SPEND_LIMIT_MAX_CENTS } } } } } },
        responses: { ...spendLimitErrors, "400": errorResponse("invalid_request", `Supply only max_spend_per_hour_cents, a whole number from ${ACCOUNT_SPEND_LIMIT_MIN_CENTS} to ${ACCOUNT_SPEND_LIMIT_MAX_CENTS}.`), "200": keyResponse("The new limit and what counts against it", spendLimitSchema) },
      },
    },
    // ─── Capabilities ──────────────────────────────────────────────────
    "/v1/capabilities": {
      get: {
        tags: ["capabilities"],
        summary: "List all capabilities",
        description: "Returns the full catalog of active capabilities with their pricing and input schemas. No authentication required. The full list is large: use `fields=compact`, `category`, `q` or `limit` for less. Other parameters are ignored.",
        parameters: [
          { name: "category", in: "query" as const, required: false, schema: { type: "string" as const }, example: "validation", description: "Only the tools in this category. An unknown category is refused with the list of categories." },
          { name: "q", in: "query" as const, required: false, schema: { type: "string" as const }, example: "iban", description: "Only the tools that match these words, best match first. The first 200 characters are used." },
          { name: "limit", in: "query" as const, required: false, schema: { type: "integer" as const, minimum: 1 }, example: 20, description: "The most tools to return. `total` says how many match. There is no paging or offset: raise `limit` to get more." },
          { name: "fields", in: "query" as const, required: false, schema: { type: "string" as const, enum: ["compact"] }, description: "`compact` returns only `slug`, `name`, `description`, `price_cents` and `is_free_tier`. GET /v1/capabilities/{slug} gives a tool's inputs." },
        ],
        responses: {
          "400": errorResponse("invalid_request", "A `limit` that is not a whole number above 0, a `fields` other than `compact`, or a category with no tools. `details.categories` then lists the categories."),
          "200": {
            description: "Capability catalog",
            content: {
              "application/json": {
                schema: {
                  type: "object" as const,
                  properties: {
                    capabilities: { type: "array" as const, items: { $ref: "#/components/schemas/Capability" } },
                    total: { type: "integer" as const, description: "How many tools match. Only with `category`, `q`, `limit` or `fields`." },
                  },
                },
              },
            },
          },
        },
      },
    },
    "/v1/capabilities/{slug}": {
      get: {
        tags: ["capabilities"],
        summary: "Get a single capability",
        description: "Returns detailed information for a specific capability including its input/output schema, pricing, and which solutions include it.",
        parameters: [{ name: "slug", in: "path" as const, required: true, schema: { type: "string" as const }, example: "iban-validate" }],
        responses: {
          "200": { description: "Capability details", content: { "application/json": { schema: { $ref: "#/components/schemas/Capability" } } } },
          "404": errorResponse("not_found", "Capability not found. The closest listed slugs are in details.did_you_mean."),
        },
      },
    },

    // ─── Solutions ─────────────────────────────────────────────────────
    "/v1/solutions": {
      get: {
        tags: ["solutions"],
        summary: "List all solutions",
        description: "Returns all active bundled solutions with pricing and step counts.",
        parameters: [{ name: "category", in: "query" as const, required: false, schema: { type: "string" as const }, description: "Filter by category slug" }],
        responses: {
          "200": {
            description: "Solution catalog",
            content: {
              "application/json": {
                schema: {
                  type: "object" as const,
                  properties: {
                    solutions: { type: "array" as const, items: { $ref: "#/components/schemas/Solution" } },
                    total: { type: "integer" as const },
                  },
                },
              },
            },
          },
        },
      },
    },
    "/v1/solutions/{slug}": {
      get: {
        tags: ["solutions"],
        summary: "Get a single solution",
        description: "Returns detailed solution information including individual steps, input mapping, pricing breakdown, and related solutions.",
        parameters: [{ name: "slug", in: "path" as const, required: true, schema: { type: "string" as const }, example: "kyb-essentials-uk" }],
        responses: {
          "200": { description: "Solution details", content: { "application/json": { schema: { $ref: "#/components/schemas/Solution" } } } },
          "404": errorResponse("not_found", "Solution not found."),
        },
      },
    },

    // ─── Execute ───────────────────────────────────────────────────────
    "/v1/do": {
      post: {
        tags: ["capabilities"],
        summary: "Execute a capability",
        description:
          "Execute a Strale capability. Two patterns:\n\n" +
          "1. **Direct execution**: Provide `capability_slug` and `inputs` to execute a specific capability.\n" +
          "2. **Semantic matching**: Provide `task` as a natural language description — the system finds and executes the best matching capability.\n\n" +
          // No slug list here: it drifted (it named 5 when 11 were free).
          // GET /v1/platform/facts is the canonical list.
          `Free-tier capabilities work without authentication, within ${STATIC_FACTS.free_tier_monthly_limit} calls per calendar month (UTC) per IP. The current list is \`capability_counts.free_tier_slugs\` in GET /v1/platform/facts; GET /v1/capabilities marks them \`is_free_tier: true\`. ${accountAllowanceText(`With an API key the allowance is ${STATIC_FACTS.free_tier_monthly_limit} calls per calendar month (UTC) per account, shared by all of them; a failed call does not count. After that a call costs the capability's list price if \`max_price_cents\` covers it, and is refused uncharged if not. \`free_calls\` shows what is left.`)}\n\n` +
          "For long-running capabilities (>10s), the answer is HTTP 202 with `result.status: \"executing\"`, `result.transaction_id` and `result.poll_url`; `meta.audit` carries the audit link. Poll `GET /v1/transactions/{id}` until `status` is `completed` or `failed`.\n\n" +
          "**Bundled checks**: with an API key, `capability_slug` may be the exact slug of a solution from GET /v1/solutions. An `Idempotency-Key` with a new, unique value for each run is required; without one the answer is HTTP 400 and nothing runs (`dry_run` needs none). It runs as on POST /v1/solutions/{slug}/execute: the same price, `max_price_cents` as a hard ceiling, the same spend limits and refunds, and one `Idempotency-Key` across both routes. `result.output` then holds `solution_slug`, `status` (`completed` or `partial`), `steps` and any `errors`; a run in which no step returned a result is HTTP 500 `execution_failed`, not charged, and repeating its key returns `status: \"failed\"`. `task` never selects a bundle.\n\n" +
          "A bundle answers when all its steps are done, however long that takes: `timeout_seconds` does not shorten it, `callback_url` is not used, and `require_fresh: true` or `max_latency_ms` is refused with HTTP 400 before anything runs. If your client stops waiting first, the run goes on and is charged if it succeeds. Repeat the call with the same `Idempotency-Key` to collect the result: HTTP 409 `request_in_progress` while it runs, then the recorded answer without a second charge.\n\n" +
          "Supports `Idempotency-Key` header for safe retries. With an API key, repeating a finished call with its key answers HTTP 200 with the recorded result and no second charge; the record of a failed call has `status: \"failed\"`. That answer has the same `result` as the first one, so the same code reads both; a failed call, first answered with an error, has `result.status: \"failed\"`. The fields of `result` are also repeated at the top level, for clients that read them there. `meta.idempotency_replay` is `true` on every repeated answer.\n\n" +
          NOT_KEPT_EXCEPTION,
        security: [{ BearerAuth: [] }, {}],
        "x-ratelimit": { limit: 10, window: "1s", scope: "per API key" },
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/DoRequest" } } },
        },
        responses: {
          "200": {
            description: "Capability executed successfully (synchronous).",
            headers: {
              "X-Credits-Remaining": { description: "Wallet balance in EUR cents after this transaction", schema: { type: "integer" as const } },
              "X-Cost-Cents": { description: "Cost of this execution in EUR cents", schema: { type: "integer" as const } },
              "X-Credits-Currency": { description: "Currency for credit values (always EUR)", schema: { type: "string" as const, example: "EUR" } },
            },
            content: { "application/json": { schema: { $ref: "#/components/schemas/DoResponse" } } },
          },
          "202": {
            description: "Capability execution started (asynchronous). Poll GET /v1/transactions/{transaction_id} for result.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/DoAcceptedResponse" },
              },
            },
          },
          "400": errorResponse("invalid_request", "Missing task or capability_slug."),
          "401": errorResponse("unauthorized", "Authentication required for paid capabilities."),
          "402": errorResponse("insufficient_balance", "Not charged. The wallet balance is too low (insufficient_balance), or the price is above max_price_cents (budget_exceeded)." + whenLimited(" On a free-tier capability whose free calls are used up, `details.free_calls` says when they reset and `details.actual_price_cents` or the message gives the price.")),
          "404": errorResponse("no_matching_capability", "No capability matches the task within budget. A capability_slug that names no available capability returns error_code not_found, with the closest slugs in details.did_you_mean."),
          "409": {
            description: "The original request is still running, or the key identifies different work.",
            content: { "application/json": { schema: errorSchema, examples: {
              in_progress: { value: { error_code: "request_in_progress", message: "The original request is still running.",
                details: { retryable: true, retry_after_seconds: 2, fix: "The original request is still running; retry with the same Idempotency-Key after 2 seconds." } } },
              different_request: { value: { error_code: "idempotency_key_reused", message: "This Idempotency-Key was already used for a different request.",
                details: { fix: "Send a new Idempotency-Key for different inputs or a different capability." } } },
            } } },
          },
          "429": limitResponse("The key sent too many requests (rate_limited), or the call would pass the account's hourly spend limit (spend_cap_exceeded) or a limit on this key (key_hourly_cap_exceeded, key_total_cap_exceeded). The call did not run and was not charged."),
          "503": errorResponse("capability_unavailable", "Capability is temporarily unavailable (circuit breaker open)."),
        },
      },
    },

    "/v1/do/batch": {
      post: {
        tags: ["capabilities"],
        summary: "Run one capability over many inputs",
        description:
          "Run one paid capability over up to 100 inputs in one request: one quote, one reservation of the whole quote, results per item in input order.\n\n" +
          "The quote is `price_cents × number of inputs` and must not exceed `max_total_price_cents`. The whole quote is held on the wallet before anything runs; each item is then charged only if it succeeds. Failed items, and items not started because the batch's 90-second budget ran out (`status: \"not_run\"`), are not charged.\n\n" +
          "Every input is validated first; one invalid input refuses the whole batch with its index, and nothing is charged. Free tools and tools that run asynchronously cannot be batched. page-speed-test takes at most 6 inputs per batch, or 3 with `timeout_seconds` above 50; a longer batch is refused before anything runs.\n\n" +
          "Limits count items, not requests: 300 items per minute per API key, and the hourly spend cap and per-key spend limits count the whole quote. One `Idempotency-Key` covers the whole batch; a retry with the same key returns the recorded results without charging again. " + NOT_KEPT_EXCEPTION + " API key and wallet only for now; x402 batches are not available.",
        security: [{ BearerAuth: [] }],
        "x-ratelimit": { limit: 300, window: "1m", scope: "items per API key" },
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object" as const,
                required: ["capability_slug", "inputs", "max_total_price_cents"],
                properties: {
                  capability_slug: { type: "string" as const, example: "vat-validate" },
                  inputs: {
                    type: "array" as const, minItems: 1, maxItems: 100,
                    description: "One object of the tool's parameters per item, as `inputs` on POST /v1/do.",
                    items: { type: "object" as const, additionalProperties: true },
                    example: [{ vat_number: "SE556703748501" }, { vat_number: "DE811569869" }],
                  },
                  max_total_price_cents: { type: "integer" as const, minimum: 1, maximum: 10000, description: "The most the whole batch may cost, in EUR cents." },
                  timeout_seconds: { type: "number" as const, exclusiveMinimum: 0, description: "Time budget per item in seconds (default 30, unless a tool needs longer: the same defaults as on POST /v1/do); values are clamped to 5–60." },
                  dry_run: { type: "boolean" as const, description: "Validate and quote without reserving or running anything. A value that is not true or false is refused with HTTP 400, uncharged; so are `require_fresh: true`, `max_latency_ms` and `max_price_cents`, which a batch does not support." },
                },
              },
            },
          },
        },
        responses: {
          "200": {
            description: "The batch ran. Check `status` and each item's `status`; only completed items were charged. With `dry_run: true`, the body is instead `{dry_run, would_execute, item_count, unit_price_cents, quoted_total_cents, wallet_balance_cents, wallet_sufficient}` and nothing is reserved.",
            headers: {
              "X-Credits-Remaining": { description: "Wallet balance in EUR cents after the batch", schema: { type: "integer" as const } },
              "X-Cost-Cents": { description: "What the batch was charged in EUR cents", schema: { type: "integer" as const } },
            },
            content: {
              "application/json": {
                schema: {
                  type: "object" as const,
                  properties: {
                    batch_id: { type: "string" as const, format: "uuid" },
                    status: { type: "string" as const, enum: ["completed", "partial", "failed"] },
                    capability_used: { type: "string" as const },
                    item_count: { type: "integer" as const },
                    succeeded: { type: "integer" as const },
                    failed: { type: "integer" as const },
                    not_run: { type: "integer" as const },
                    unit_price_cents: { type: "integer" as const },
                    quoted_total_cents: { type: "integer" as const },
                    charged_cents: { type: "integer" as const },
                    released_cents: { type: "integer" as const, description: "Held but not charged: quoted_total_cents − charged_cents." },
                    wallet_balance_cents: { type: "integer" as const },
                    results: {
                      type: "array" as const,
                      items: {
                        type: "object" as const,
                        properties: {
                          index: { type: "integer" as const },
                          status: { type: "string" as const, enum: ["completed", "failed", "not_run"] },
                          transaction_id: { type: ["string", "null"], format: "uuid" },
                          price_cents: { type: "integer" as const, description: "Charged for this item: the unit price if completed, else 0." },
                          latency_ms: { type: ["integer", "null"] },
                          output: { description: "The tool's output, as on POST /v1/do." },
                          provenance: { description: "Source and fetch time, as on POST /v1/do." },
                          error: {
                            type: "object" as const,
                            properties: {
                              error_code: { type: "string" as const },
                              message: { type: "string" as const },
                              retryable: { type: "boolean" as const },
                              detail: { type: "string" as const },
                            },
                          },
                        },
                      },
                    },
                    meta: { type: "object" as const, properties: { idempotency_replay: { type: "boolean" as const } } },
                  },
                },
              },
            },
          },
          "400": errorResponse("invalid_request", "1 of 3 inputs are invalid; nothing was run or charged."),
          "401": errorResponse("unauthorized", "An API key is required for batches."),
          "402": errorResponse("insufficient_balance", "The wallet cannot fund the whole quote, or the quote exceeds max_total_price_cents (budget_exceeded)."),
          "404": errorResponse("no_matching_capability", "No servable capability with this slug."),
          "409": errorResponse("idempotency_key_reused", "The Idempotency-Key was used for other work, or the original batch is still running (request_in_progress)."),
          "429": limitResponse("The item rate limit (rate_limited), the account's hourly spend limit (spend_cap_exceeded) or a limit on this key (key_hourly_cap_exceeded, key_total_cap_exceeded) would be exceeded. Nothing ran and nothing was charged."),
          "503": errorResponse("capability_unavailable", "Capability is temporarily unavailable, or the wallet was busy and nothing was reserved (timeout_exceeded)."),
        },
      },
    },

    // ─── Web3 Assurance ────────────────────────────────────────────────
    "/v1/web3-assurance": {
      post: {
        tags: ["web3-assurance"],
        summary: "Decision-ready answer about an on-chain counterparty (switched off: answers 503)",
        description:
          "Switched off since 2026-12-20 and answers 503 capability_unavailable until it is rebuilt with billing and an audit record. " +
          "Sister product to Payee Assurance for on-chain targets (wallet, contract, token, DeFi protocol, bridge). Returns a verdict (proceed/review/block/insufficient_evidence), reason_codes (UPPERCASE_SNAKE_CASE), critical_flags, suggested_action, evidence map, and a sidecar audit_url. " +
          "Two modes: `outbound` (agent vetting recipient pre-payment, full evaluator set, 8s budget — default) and `reverse-call` (x402 service publisher gating an inbound buyer in real-time, critical evaluators only, sub-second SLA).",
        security: [{ BearerAuth: [] }, {}],
        "x-ratelimit": { limit: 10, window: "1s", scope: "per API key" },
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object" as const,
                required: ["target"],
                properties: {
                  target: { type: "string" as const, description: "Wallet address (0x... or Solana), contract, token, protocol slug, or domain.", example: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045" },
                  target_type: { type: "string" as const, enum: ["wallet", "contract", "token", "protocol", "bridge", "domain"] },
                  chain: { type: "string" as const, example: "ethereum" },
                  action: { type: "string" as const, enum: ["send_payment", "swap", "stake", "mint", "interact", "bridge"] },
                  amount_usd: { type: "number" as const },
                  mode: { type: "string" as const, enum: ["outbound", "reverse-call"], default: "outbound" },
                  agent_id: { type: "string" as const, description: "Optional ERC-8004 agent identifier." },
                  caller_jurisdiction: { type: "string" as const, description: "Optional ISO country code (US, EU, UK, etc.). Adds a jurisdiction-specific note to mixer findings; it does not change the verdict." },
                },
              },
            },
          },
        },
        responses: {
          "200": {
            description: "Decision-ready answer.",
            content: {
              "application/json": {
                schema: {
                  type: "object" as const,
                  properties: {
                    target: { type: "string" as const },
                    target_type: { type: "string" as const },
                    chain: { type: "string" as const },
                    mode: { type: "string" as const, enum: ["outbound", "reverse-call"] },
                    verdict: { type: "string" as const, enum: ["proceed", "review", "block", "insufficient_evidence"] },
                    reason_codes: { type: "array" as const, items: { type: "string" as const, example: "MIXER_DELISTED_ELEVATED" } },
                    confidence: { type: "number" as const, minimum: 0, maximum: 1 },
                    evidence_completeness: { type: "string" as const, enum: ["complete", "partial", "minimal"] },
                    evidence_status: { type: "string" as const, enum: ["corroborated", "partial", "contradictory", "single_source", "minimal"] },
                    critical_flags: { type: "array" as const, items: { type: "string" as const } },
                    suggested_action: { type: "string" as const },
                    expires_at: { type: "string" as const, format: "date-time" },
                    evidence: { type: "object" as const, additionalProperties: true },
                    source_quality: { type: "array" as const, items: { type: "object" as const, properties: { source: { type: "string" as const }, ms: { type: "integer" as const }, ok: { type: "boolean" as const } } } },
                    audit_url: { type: "string" as const, format: "uri" },
                    sla: { type: "object" as const, properties: { mode: { type: "string" as const }, p99_ms: { type: "integer" as const }, p50_ms: { type: "integer" as const } } },
                    meta: { type: "object" as const, properties: { api_version: { type: "string" as const }, fetched_at: { type: "string" as const, format: "date-time" }, response_ms: { type: "integer" as const } } },
                  },
                },
              },
            },
          },
          "400": errorResponse("invalid_request", "Missing or invalid target / mode."),
          "401": errorResponse("unauthorized", "Authentication required."),
          "429": errorResponse("rate_limited", "Rate limit exceeded."),
        },
      },
    },

    // ─── Auth ──────────────────────────────────────────────────────────
    "/v1/auth/register": {
      post: {
        tags: ["auth"],
        summary: "Register a new account",
        description: "Creates a new Strale account and returns the API key — store it securely, it is shown only once. Trial credits (€2.00, no card required) are granted once per email address; when they are withheld the account is still created and `wallet_balance_cents` is 0 with a `trial_credits` object explaining why. Read the granted amount from the response rather than assuming the default.",
        "x-ratelimit": { limit: 3, window: "1m", scope: "per IP" },
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object" as const,
                required: ["email"],
                properties: {
                  email: { type: "string" as const, format: "email", example: "dev@yourcompany.com" },
                  name: { type: "string" as const, example: "Jane Developer" },
                },
              },
            },
          },
        },
        responses: {
          "201": {
            description: "Account created",
            content: {
              "application/json": {
                schema: {
                  type: "object" as const,
                  properties: {
                    user_id: { type: "string" as const, format: "uuid" },
                    email: { type: "string" as const },
                    api_key: { type: "string" as const, description: "Shown once. Starts with sk_live_." },
                    wallet_balance_cents: {
                      type: "integer" as const,
                      example: 200,
                      description: "What the wallet was actually opened with. 0 when trial credits were withheld.",
                    },
                    trial_credits: {
                      type: "object" as const,
                      description: "Present only when no trial credit was granted. The account is still usable; top up to make paid calls.",
                      properties: {
                        granted: { type: "boolean" as const, example: false },
                        reason: {
                          type: "string" as const,
                          enum: ["trial_not_available"],
                          description:
                            "Deliberately undifferentiated. Registration does not verify the mailbox, so a more specific reason would tell anyone who registers an address whether it had previously held an account.",
                        },
                        message: { type: "string" as const },
                      },
                    },
                    getting_started: {
                      type: "object" as const,
                      description: "First calls with the new key filled in. `try_free` is a call to a free tool, ready to paste into a terminal; it may be absent. `try_paid` lists calls that cost money, with their price.",
                    },
                  },
                },
              },
            },
          },
          "400": errorResponse(
            "invalid_request",
            "Invalid email, a disposable-mail domain, or a domain with no mail exchanger. `details.reason` carries disposable_domain or no_mail_exchanger.",
          ),
          "409": errorResponse("invalid_request", "Email already registered."),
        },
      },
    },
    "/v1/auth/recover": {
      post: {
        tags: ["auth"],
        summary: "Request an API key recovery code",
        description:
          "Sends a single-use recovery code to the account's email address. Your current API key keeps working — nothing is rotated until the code is redeemed at /v1/auth/recover/confirm. The response body and status are identical whether or not an account exists. Response TIMING is not equalised, so this is not a constant-time oracle.",
        "x-ratelimit": { limit: 2, window: "5m", scope: "per IP" },
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object" as const,
                required: ["email"],
                properties: {
                  email: { type: "string" as const, format: "email" },
                },
              },
            },
          },
        },
        responses: {
          "200": {
            description: "Accepted (whether or not an account exists)",
            content: {
              "application/json": {
                schema: {
                  type: "object" as const,
                  properties: {
                    message: { type: "string" as const },
                    expires_in_minutes: { type: "integer" as const, example: 30 },
                  },
                },
              },
            },
          },
          "400": errorResponse("invalid_request", "A valid email address is required."),
        },
      },
    },
    "/v1/auth/recover/confirm": {
      post: {
        tags: ["auth"],
        summary: "Redeem a recovery code and rotate the API key",
        description:
          "Redeems the single-use code sent by /v1/auth/recover. Only the primary key rotates; additional keys survive and can still spend up to their caps. Use the new primary key to review GET /v1/api-keys and revoke unused or unrecognized keys with DELETE /v1/api-keys/{id}. The previous primary key stops working the moment this returns 200. Codes expire 30 minutes after issue. Requesting another does NOT invalidate an outstanding one — several can be live at once, each single-use — because an unauthenticated endpoint that invalidates a code on request lets anyone who knows the address keep cancelling a recovery in progress.",
        "x-ratelimit": { limit: 10, window: "5m", scope: "per IP" },
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object" as const,
                required: ["email", "token"],
                properties: {
                  email: { type: "string" as const, format: "email" },
                  token: { type: "string" as const, description: "The code from the recovery email." },
                },
              },
            },
          },
        },
        responses: {
          "200": {
            description: "Key rotated",
            content: {
              "application/json": {
                schema: {
                  type: "object" as const,
                  properties: {
                    api_key: { type: "string" as const, description: "Shown once. The previous key is now invalid." },
                    key_prefix: { type: "string" as const },
                    message: { type: "string" as const },
                  },
                },
              },
            },
          },
          "400": errorResponse("invalid_request", "Both 'email' and 'token' are required."),
          "401": errorResponse("unauthorized", "The code is invalid, expired, or already used."),
        },
      },
    },
    "/v1/auth/me": {
      delete: {
        tags: ["auth"], summary: "Close and redact your account",
        description: "Primary key required. Irreversible: revokes all keys, clears customer content except legal holds, and sets the wallet balance to zero. An unused balance can be refunded on request within 60 days of closure, as section 4 of the Terms (https://strale.io/terms#billing) sets out; `unused_balance` in the answer gives the amount, the last day to ask and how. Save the answer: it holds the `user_id` to quote. Processing records and integrity hashes are retained.",
        security: [{ BearerAuth: [] }],
        responses: { ...primaryKeyError, "200": keyResponse("Account redacted", {
          type: "object",
          properties: {
            user_id: { type: "string", format: "uuid", description: "Quote this when you write to us about the closed account" },
            wallet_status: { type: "string", enum: ["balance_zeroed"] },
            unused_balance: {
              type: "object",
              description: "Only when the wallet held a balance at closure, or a paid call was still running (`amount_cents` can then be 0)",
              required: ["amount_cents", "currency", "refund_request_deadline", "message"],
              properties: {
                amount_cents: { type: "integer", description: "The unused balance at closure. The refundable amount is the unused balance minus any top-up bonus credit you received, and never less than zero. Trial credit has no cash value and cannot be redeemed." },
                currency: { type: "string", enum: ["EUR"] },
                refund_request_deadline: { type: "string", format: "date", description: "Last day (UTC) to ask for a refund" },
                message: { type: "string", description: "The same in plain words, with the address to write to" },
              },
            },
            contact: { type: "string", description: "The address to write to" },
          },
        }), "401": errorResponse("unauthorized", "Invalid API key.") },
      },
    },
    "/v1/auth/api-key": {
      post: {
        tags: ["auth"],
        summary: "Regenerate API key",
        description: "Primary key required. Generates a new primary key and invalidates the current primary key. Additional keys survive rotation; review and revoke unused or unrecognized keys.",
        security: [{ BearerAuth: [] }],
        responses: {
          ...primaryKeyError,
          "200": {
            description: "New API key",
            content: {
              "application/json": {
                schema: {
                  type: "object" as const,
                  properties: {
                    api_key: { type: "string" as const },
                    key_prefix: { type: "string" as const },
                  },
                },
              },
            },
          },
        },
      },
    },

    // ─── Wallet ────────────────────────────────────────────────────────
    "/v1/wallet/balance": {
      get: {
        tags: ["wallet"],
        summary: "Get wallet balance",
        security: [{ BearerAuth: [] }],
        "x-ratelimit": { limit: 5, window: "1s", scope: "per API key" },
        responses: {
          "200": {
            description: "Current balance",
            headers: {
              "X-Credits-Remaining": { description: "The spendable (available) amount in EUR cents, i.e. `available_cents`: the balance minus money held for calls still running", schema: { type: "integer" as const } },
            },
            content: {
              "application/json": {
                schema: {
                  type: "object" as const,
                  properties: {
                    balance_cents: { type: "integer" as const, description: "Balance in EUR cents", example: 1850 },
                    available_cents: { type: "integer" as const, description: "Spendable now: the balance minus money held for calls still running", example: 1850 },
                    held_cents: { type: "integer" as const, description: "Money held for calls still running; returned when they finish or fail", example: 0 },
                    currency: { type: "string" as const, example: "EUR" },
                    free_calls: freeCallsSchema("The account's free calls this month, shared by all free-tier capabilities."),
                  },
                },
              },
            },
          },
        },
      },
    },
    "/v1/wallet/topup": {
      post: {
        tags: ["wallet"],
        summary: "Create a top-up checkout session",
        description: `Primary key required. Creates a Stripe Checkout session for wallet top-up. Minimum €10.00. ` + bonusSentence + ` Send \`auto_topup\` to save the card and top up automatically when the balance falls below a threshold.`,
        security: [{ BearerAuth: [] }],
        "x-ratelimit": { limit: 5, window: "1s", scope: "per API key" },
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object" as const,
                required: ["amount_cents"],
                properties: {
                  amount_cents: { type: "integer" as const, minimum: 1000, description: "Amount in EUR cents (minimum 1000 = €10.00)", example: 2000 },
                  auto_topup: { ...autoTopUpConfigSchema, description: `Optional. Save the card and charge \`amount_cents\` whenever the balance falls below \`threshold_cents\`, at most ${AUTO_TOPUP_MAX_CHARGES_PER_DAY} times in 24 hours.` },
                },
              },
            },
          },
        },
        responses: {
          ...primaryKeyError,
          "200": {
            description: "Checkout session created",
            content: {
              "application/json": {
                schema: {
                  type: "object" as const,
                  properties: {
                    checkout_url: { type: "string" as const, format: "uri" },
                    session_id: { type: "string" as const },
                    amount_cents: { type: "integer" as const },
                    bonus_cents: { type: "integer" as const, description: "Bonus credit added with this top-up, in EUR cents; 0 when no offer applies." },
                  },
                },
              },
            },
          },
          "400": errorResponse("invalid_request", "amount_cents must be >= 1000"),
        },
      },
    },
    "/v1/wallet/auto-topup": {
      get: {
        tags: ["wallet"],
        summary: "Get auto top-up settings",
        description: "Primary key required. Whether auto top-up is on, its threshold and amount, the saved card's brand and last four digits, the last charge's outcome, the limits, and the top-up bonus tiers.",
        security: [{ BearerAuth: [] }],
        "x-ratelimit": { limit: 5, window: "1s", scope: "per API key" },
        responses: {
          ...primaryKeyError,
          "200": { description: "Auto top-up settings", content: { "application/json": { schema: autoTopUpViewSchema } } },
        },
      },
      put: {
        tags: ["wallet"],
        summary: "Change auto top-up",
        description: "Primary key required. Change the threshold or amount, or switch auto top-up on or off. Needs a card saved by a top-up with `auto_topup`.",
        security: [{ BearerAuth: [] }],
        "x-ratelimit": { limit: 5, window: "1s", scope: "per API key" },
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                ...autoTopUpConfigSchema,
                properties: {
                  ...autoTopUpConfigSchema.properties,
                  enabled: { type: "boolean" as const, description: "Defaults to true." },
                },
              },
            },
          },
        },
        responses: {
          ...primaryKeyError,
          "200": { description: "Updated settings", content: { "application/json": { schema: autoTopUpViewSchema } } },
          "400": errorResponse("invalid_request", "No saved card for auto top-up."),
        },
      },
      delete: {
        tags: ["wallet"],
        summary: "Switch auto top-up off",
        description: "Primary key required. Switches auto top-up off and removes the saved card.",
        security: [{ BearerAuth: [] }],
        "x-ratelimit": { limit: 5, window: "1s", scope: "per API key" },
        responses: {
          ...primaryKeyError,
          "200": { description: "Settings after switching off", content: { "application/json": { schema: autoTopUpViewSchema } } },
        },
      },
    },
    "/v1/wallet/transactions": {
      get: {
        tags: ["wallet"],
        summary: "List wallet transactions",
        description: "Returns wallet top-up and credit history.",
        security: [{ BearerAuth: [] }],
        "x-ratelimit": { limit: 5, window: "1s", scope: "per API key" },
        responses: {
          "200": {
            description: "Wallet transaction history",
            content: {
              "application/json": {
                schema: {
                  type: "object" as const,
                  properties: {
                    transactions: {
                      type: "array" as const,
                      items: {
                        type: "object" as const,
                        properties: {
                          id: { type: "string" as const, format: "uuid" },
                          amount_cents: { type: "integer" as const },
                          type: { type: "string" as const },
                          description: { type: "string" as const },
                          created_at: { type: "string" as const, format: "date-time" },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },

    // ─── Transactions ──────────────────────────────────────────────────
    "/v1/transactions": {
      get: {
        tags: ["transactions"],
        summary: "List capability transactions",
        description: "Returns history of capability executions for the authenticated user.",
        security: [{ BearerAuth: [] }],
        "x-ratelimit": { limit: 5, window: "1s", scope: "per API key" },
        responses: {
          "200": {
            description: "Transaction history",
            content: {
              "application/json": {
                schema: {
                  type: "object" as const,
                  properties: {
                    transactions: {
                      type: "array" as const,
                      items: {
                        type: "object" as const,
                        properties: {
                          id: { type: "string" as const, format: "uuid" },
                          type: { type: "string" as const, enum: ["capability", "solution"] },
                          status: { type: "string" as const, enum: ["executing", "completed", "failed"], description: "executing while an async run is in progress." },
                          capability_slug: { type: "string" as const, description: "The capability slug, or the solution slug for a solution run." },
                          solution_slug: { type: "string" as const, nullable: true },
                          price_cents: { type: "integer" as const, description: "The price of the call. Only a completed call is charged." },
                          charged_cents: { type: "integer" as const, description: "Only on a failed call paid from the wallet: what it has cost so far. 0 when it was not charged, or was refunded; the price until a refund on its way arrives." },
                          latency_ms: { type: "integer" as const },
                          created_at: { type: "string" as const, format: "date-time" },
                          completed_at: { type: "string" as const, format: "date-time", nullable: true },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    "/v1/transactions/{id}/dispute": {
      get: {
        summary: "Read a transaction dispute",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Current dispute status" } },
      },
      post: {
        tags: ["transactions"], summary: "Submit a dispute for human review",
        description: "Account-holder submissions require the primary key. Anonymous data subjects may instead use a signed audit token with expires_at and a contact email; that path does not require an account key.",
        parameters: [
          { name: "id", in: "path", required: true, schema: {type: "string", format: "uuid"} },
          { name: "token", in: "query", required: false, schema: {type: "string"} },
          { name: "expires_at", in: "query", required: false, schema: {type: "integer"} },
        ],
        requestBody: {required: true, content: {"application/json": {schema: {type: "object", required: ["reason"], properties: {reason: {type: "string"}, affected_field: {type: "string"}, contact_email: {type: "string", format: "email"}}}}}},
        responses: { ...primaryKeyError, "202": keyResponse("Dispute received", {type: "object"}), "400": errorResponse("invalid_request", "Supply a reason and contact email for token-only submissions."), "401": errorResponse("unauthorized", "Authorization or signed audit token required."), "404": errorResponse("not_found", "Transaction not found.") },
      },
    },
    "/v1/transactions/{id}/audit-token": {
      post: {
        tags: ["transactions"],
        summary: "Re-issue audit token",
        description:
          "Primary key required. Issue a new HMAC-signed audit URL for a transaction you own. " +
          "Replaces the previous token for the caller's convenience; previous tokens remain valid until their own expires_at (stateless). " +
          "Default TTL 90 days (F-A-006). Caller must own the transaction (same 404 for unknown / cross-user / deleted).",
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path" as const, required: true, schema: { type: "string" as const, format: "uuid" } }],
        requestBody: {
          required: false,
          content: {
            "application/json": {
              schema: {
                type: "object" as const,
                properties: {
                  expires_in_days: {
                    type: "integer" as const,
                    minimum: 1,
                    maximum: 365,
                    default: 90,
                    description: "TTL for the new token in days. Integer 1-365. Default 90.",
                  },
                },
              },
            },
          },
        },
        responses: {
          ...primaryKeyError,
          "200": {
            description: "Audit token re-issued.",
            content: {
              "application/json": {
                schema: {
                  type: "object" as const,
                  properties: {
                    transaction_id: { type: "string" as const, format: "uuid" },
                    token: { type: "string" as const, description: "32-char HMAC-SHA256 substring." },
                    expires_at: { type: "integer" as const, description: "Unix seconds." },
                    expires_at_iso: { type: "string" as const, format: "date-time" },
                    audit_url: { type: "string" as const, description: "Full shareable URL with token + expires_at query params." },
                  },
                },
              },
            },
          },
          "400": errorResponse("invalid_request", "expires_in_days must be an integer between 1 and 365."),
          "401": errorResponse("unauthorized", "Missing or invalid API key."),
          "404": errorResponse("not_found", "Transaction not found."),
        },
      },
    },
    "/v1/transactions/{id}": {
      delete: {
        tags: ["transactions"], summary: "Redact a transaction",
        description: "Primary key required. Clears customer content and hides the transaction; integrity hashes remain. Legal holds prevent deletion.",
        security: [{ BearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } }],
        responses: { ...primaryKeyError, "200": keyResponse("Transaction redacted", {type: "object"}), "401": errorResponse("unauthorized", "Invalid API key."), "404": errorResponse("not_found", "Transaction not found."), "423": errorResponse("locked", "Transaction under legal hold.") },
      },
      get: {
        tags: ["transactions"],
        summary: "Get transaction detail",
        description:
          "Returns transaction detail. Authenticated callers receive the full body (output, provenance, audit trail). " +
          "Unauthenticated callers looking up a free-tier transaction by UUID receive a redacted envelope with " +
          "`body_redacted: true` and the body fields (input/output/error/provenance/audit_trail) absent. " +
          "See F-A-005.",
        security: [{ BearerAuth: [] }, {}],
        parameters: [{ name: "id", in: "path" as const, required: true, schema: { type: "string" as const, format: "uuid" } }],
        responses: {
          "200": {
            description: "Transaction detail (full body if authenticated, redacted envelope if unauthenticated free-tier lookup).",
            content: {
              "application/json": {
                schema: {
                  type: "object" as const,
                  properties: {
                    id: { type: "string" as const, format: "uuid" },
                    type: { type: "string" as const, enum: ["capability", "solution"] },
                    status: { type: "string" as const, enum: ["executing", "completed", "failed"], description: "executing while an async run is in progress; poll until completed or failed." },
                    capability_slug: { type: "string" as const, nullable: true },
                    solution_slug: { type: "string" as const, nullable: true },
                    input: { type: "object" as const, nullable: true, description: "Authenticated owner only; absent on a redacted lookup." },
                    output: { type: "object" as const, nullable: true },
                    error: { type: "string" as const, nullable: true },
                    price_cents: { type: "integer" as const, description: "The price of the call. Only a completed call is charged." },
                    charged_cents: { type: "integer" as const, description: "Only on a failed call paid from the wallet: what it has cost so far. 0 when it was not charged, or was refunded; the price until a refund on its way arrives." },
                    latency_ms: { type: "integer" as const },
                    provenance: { type: "object" as const, nullable: true, description: "For a bundle, `attributions` lists the notices its steps' sources ask for; null when no step has one." },
                    audit_trail: { type: "object" as const, nullable: true, description: "Authenticated owner only; absent on a redacted lookup." },
                    transparency_marker: { type: "string" as const },
                    data_jurisdiction: { type: "string" as const },
                    is_free_tier: { type: "boolean" as const },
                    created_at: { type: "string" as const, format: "date-time" },
                    completed_at: { type: "string" as const, format: "date-time", nullable: true },
                    body_redacted: { type: "boolean" as const, description: "Present and true on unauth free-tier lookups; indicates body fields are redacted." },
                    files: {
                      type: "array" as const,
                      description: "Present when an async execution produced files. Each url is signed, needs no API key, and expires an hour after this read; poll again for a fresh one. Files are deleted with the transaction's content (90 days, or on DELETE).",
                      items: {
                        type: "object" as const,
                        properties: {
                          file_id: { type: "string" as const, format: "uuid" },
                          name: { type: "string" as const },
                          content_type: { type: "string" as const },
                          size_bytes: { type: "integer" as const },
                          sha256: { type: "string" as const },
                          url: { type: "string" as const, format: "uri" },
                          url_expires_at: { type: "string" as const, format: "date-time" },
                        },
                      },
                    },
                    callback: {
                      type: "object" as const,
                      description: "Present when the request set callback_url. state is pending, delivered or failed.",
                      properties: {
                        state: { type: "string" as const, enum: ["pending", "delivered", "failed"] },
                        attempts: { type: "integer" as const },
                        next_attempt_at: { type: "string" as const, format: "date-time", nullable: true },
                        last_status_code: { type: "integer" as const, nullable: true },
                        delivered_at: { type: "string" as const, format: "date-time", nullable: true },
                      },
                    },
                    body_redacted_reason: { type: "string" as const, description: "Human-readable explanation of why the body is redacted." },
                  },
                },
              },
            },
          },
          "404": errorResponse("not_found", "Transaction not found."),
        },
      },
    },

    // ─── Async jobs (portfolio plan 2.11) ─────────────────────────────
    "/v1/files/{id}": {
      get: {
        tags: ["transactions"],
        summary: "Download an async job's output file",
        description: "Signed, expiring link minted by GET /v1/transactions/{id}. The signature is the credential: no API key. 403 for an invalid signature, 410 for an expired link (poll for a fresh one), 404 once the file is deleted under the retention policy.",
        parameters: [
          { name: "id", in: "path" as const, required: true, schema: { type: "string" as const, format: "uuid" } },
          { name: "expires", in: "query" as const, required: true, schema: { type: "integer" as const } },
          { name: "sig", in: "query" as const, required: true, schema: { type: "string" as const } },
        ],
        responses: {
          "200": { description: "The file bytes, with its content type and an attachment filename.", content: { "application/octet-stream": { schema: { type: "string" as const, format: "binary" } } } },
          "403": errorResponse("unauthorized", "This file link is not valid."),
          "404": errorResponse("not_found", "File not found."),
          "410": errorResponse("token_expired", "This file link has expired."),
        },
      },
    },
    "/v1/jobs/webhook-secret": {
      get: {
        tags: ["transactions"],
        summary: "Get the callback signing secret",
        description: "Primary key required. The secret that signs completion callbacks (Strale-Signature) for this account.",
        security: [{ BearerAuth: [] }],
        responses: {
          ...primaryKeyError,
          "200": keyResponse("Signing secret and format", { type: "object", properties: { secret: { type: "string" }, signature_header: { type: "string" }, signature_format: { type: "string" }, event_id_header: { type: "string" } } }),
          "401": errorResponse("unauthorized", "Invalid API key."),
        },
      },
    },

    // ─── Verification ─────────────────────────────────────────────────
    "/v1/verify/{transactionId}": {
      get: {
        tags: ["trust"],
        summary: "Verify transaction integrity",
        description: "Recompute a transaction's SHA-256 content hash and walk the recorded chain backward from it, up to a bounded depth. Public, no auth required.",
        parameters: [
          { name: "transactionId", in: "path" as const, required: true, schema: { type: "string" as const, format: "uuid" } },
          { name: "depth", in: "query" as const, required: false, schema: { type: "integer" as const, minimum: 1, maximum: 50, default: 20 }, description: "Max chain depth to verify (default 20, max 50). F-A-012: values >50 are clamped to 50." },
        ],
        responses: {
          "200": {
            description: "Verification result",
            content: {
              "application/json": {
                schema: {
                  type: "object" as const,
                  properties: {
                    transaction_id: { type: "string" as const, format: "uuid" },
                    verified: { type: "boolean" as const, description: "True if hash is valid and chain has no broken links" },
                    hash_valid: { type: "boolean" as const, description: "True if recomputed hash matches stored hash" },
                    chain: {
                      type: "object" as const,
                      properties: {
                        length: { type: "integer" as const },
                        verified_links: { type: "integer" as const },
                        broken_links: { type: "integer" as const },
                        reaches_genesis: { type: "boolean" as const },
                        chain_start_date: { type: "string" as const, format: "date", nullable: true },
                        chain_end_date: { type: "string" as const, format: "date" },
                        max_depth: { type: "integer" as const },
                        truncated: { type: "boolean" as const, description: "F-A-012: true when the chain walk stopped at max_depth before reaching genesis. False when the walk completed (reached genesis, hit a missing link, or the chain was shorter than max_depth)." },
                        truncated_reason: { type: "string" as const, nullable: true, description: "Human-readable reason string (e.g. 'max_depth_reached (N=50)') when truncated=true, otherwise null." },
                      },
                    },
                    transaction_metadata: {
                      type: "object" as const,
                      properties: {
                        created_at: { type: "string" as const, format: "date-time" },
                        capability_slug: { type: "string" as const, nullable: true },
                        transparency_marker: { type: "string" as const },
                        data_jurisdiction: { type: "string" as const },
                        status: { type: "string" as const },
                      },
                    },
                    methodology_url: { type: "string" as const, format: "uri" },
                  },
                },
              },
            },
          },
          "404": errorResponse("not_found", "Transaction not found."),
          "429": errorResponse("rate_limited", "Rate limit exceeded (F-A-012: 10 req/min per IP). Retry after the window resets."),
        },
      },
    },

    // ─── Suggest ──────────────────────────────────────────────────────
    "/v1/suggest": {
      post: {
        tags: ["suggest"],
        summary: "AI capability suggestion",
        description: "Uses AI to find the best capability or solution for a natural language query. Returns a recommendation, alternatives, a match count and a query interpretation. Uses keyword fallback when model ranking is unavailable.",
        "x-ratelimit": { limit: 20, window: "1s", scope: "per IP" },
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object" as const,
                required: ["query"],
                properties: {
                  query: { type: "string" as const, minLength: 2, maxLength: 500, example: "validate a Swedish company's VAT number" },
                  limit: { type: "integer" as const, minimum: 1, maximum: 10, default: 3 },
                },
              },
            },
          },
        },
        responses: {
          "200": {
            description: "Suggestions",
            content: {
              "application/json": {
                schema: {
                  type: "object" as const,
                  properties: {
                    recommendation: { ...suggestRecommendationSchema, nullable: true },
                    alternatives: { type: "array" as const, items: suggestRecommendationSchema },
                    total_matches: { type: "integer" as const },
                    query_understood_as: { type: "string" as const, maxLength: 120 },
                  },
                },
              },
            },
          },
          "400": errorResponse("invalid_request", "Missing query."),
        },
      },
    },
    "/v1/suggest/typeahead": {
      get: {
        tags: ["suggest"],
        summary: "Typeahead search",
        description: "Fast keyword-based autocomplete for capability and solution names. Queries are truncated to the first 200 characters before matching.",
        "x-ratelimit": { limit: 30, window: "1s", scope: "per IP" },
        parameters: [
          { name: "q", in: "query" as const, required: true, schema: { type: "string" as const, minLength: 2 }, description: "Search query; only the first 200 characters are considered." },
          { name: "limit", in: "query" as const, required: false, schema: { type: "integer" as const, minimum: 1, maximum: 10, default: 6 } },
          { name: "geo", in: "query" as const, required: false, schema: { type: "string" as const }, description: "Geography filter" },
          { name: "type", in: "query" as const, required: false, schema: { type: "string" as const, enum: ["capability", "solution"] } },
        ],
        responses: {
          "200": {
            description: "Typeahead matches",
            content: {
              "application/json": {
                schema: {
                  type: "object" as const,
                  required: ["results", "total"],
                  properties: {
                    results: {
                      type: "array" as const,
                      items: {
                        type: "object" as const,
                        required: ["type", "slug", "name", "description", "category", "price_cents", "geography"],
                        properties: {
                          type: { type: "string" as const, enum: ["capability", "solution"] },
                          slug: { type: "string" as const },
                          name: { type: "string" as const },
                          description: { type: "string" as const },
                          category: { type: "string" as const },
                          price_cents: { type: "integer" as const, nullable: true, description: "Integer EUR cents for a solution; always null for a capability (read capability prices from GET /v1/capabilities)." },
                          geography: { type: "string" as const, nullable: true },
                          is_free_tier: { type: "boolean" as const, description: "Present and true for a free-tier capability." },
                          step_count: { type: "integer" as const, description: "Solutions only." },
                          match_snippet: { type: "string" as const },
                          also_available_for: { type: "array" as const, items: { type: "string" as const }, description: "Other geographies the same solution exists for." },
                        },
                      },
                    },
                    total: { type: "integer" as const, description: "Matches before the limit was applied." },
                  },
                },
              },
            },
          },
        },
      },
    },

    // ─── Discovery ────────────────────────────────────────────────────
    "/.well-known/agent-card.json": {
      get: {
        tags: ["discovery"],
        summary: "A2A Agent Card",
        description: "Dynamic Agent Card for the A2A (Agent-to-Agent) protocol. Lists all capabilities as agent skills.",
        responses: { "200": { description: "Agent Card JSON" } },
      },
    },
    "/health": {
      get: {
        tags: ["discovery"],
        summary: "Health check",
        responses: { "200": { description: "Service healthy", content: { "application/json": { schema: { type: "object" as const, properties: { status: { type: "string" as const, example: "ok" } } } } } } },
      },
    },
  },
};
