import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  bigserial,
  boolean,
  timestamp,
  date,
  jsonb,
  decimal,
  uniqueIndex,
  index,
  primaryKey,
  bigint,
  pgView,
  customType,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// ─── Types ──────────────────────────────────────────────────────────────────

export interface ComplianceCoverageItem {
  framework: string;
  reference: string;
  requirement: string;
  straleProvides: string;
  scope: "eu" | "us" | "global";
  geographyRelevance: "primary" | "supporting";
}

// ─── users ──────────────────────────────────────────────────────────────────
export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  name: varchar("name", { length: 255 }),
  apiKeyHash: varchar("api_key_hash", { length: 255 }).notNull().unique(),
  keyPrefix: varchar("key_prefix", { length: 16 }).notNull(),
  signupSrc: text("signup_src"), // nullable venue label, DB CHECK limits it to 64 characters
  signupIpHash: varchar("signup_ip_hash", { length: 16 }),
  maxSpendPerHourCents: integer("max_spend_per_hour_cents")
    .notNull()
    .default(10000), // €100/hr
  // Activation funnel tracking
  firstTransactionAt: timestamp("first_transaction_at", { withTimezone: true }),
  activationEmailStage: integer("activation_email_stage").notNull().default(0),
  activationCompletedAt: timestamp("activation_completed_at", { withTimezone: true }),
  // Cert-audit G1 (GDPR Art. 17): erasure marker. When set, the row is
  // anonymized (email/name/apiKeyHash overwritten with sentinel values)
  // and the user can no longer authenticate. Historical transactions are
  // NOT deleted because they participate in the audit hash chain (Art. 30
  // records-of-processing balance, DEC-20260428-B); the FK still points
  // to this redacted row.
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  deletionReason: text("deletion_reason"),
  // Cert-audit G7: ToS acceptance is recorded at signup so we can show
  // proof of contract formation if disputed. Version string lets us
  // identify which Terms revision the user accepted.
  tosAcceptedAt: timestamp("tos_accepted_at", { withTimezone: true }),
  tosVersion: varchar("tos_version", { length: 32 }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Additional keys leave the primary users key and account cap unchanged.
export const apiKeys = pgTable("api_keys", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id),
  apiKeyHash: varchar("api_key_hash", { length: 255 }).notNull().unique(),
  keyPrefix: varchar("key_prefix", { length: 16 }).notNull(),
  label: varchar("label", { length: 100 }).notNull(),
  maxSpendPerHourCents: integer("max_spend_per_hour_cents"),
  maxSpendTotalCents: integer("max_spend_total_cents"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
}, (table) => [
  index("api_keys_prefix_idx").on(table.keyPrefix),
  index("api_keys_user_idx").on(table.userId),
]);

// ─── OAuth for the Claude connector (block 0133, distribution D4) ──────────
// Tokens and codes are stored as SHA-256 hex; the raw values are never kept.
export const oauthClients = pgTable("oauth_clients", {
  clientId: text("client_id").primaryKey(),
  clientName: text("client_name"),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const oauthGrants = pgTable("oauth_grants", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id),
  apiKeyId: uuid("api_key_id").notNull().references(() => apiKeys.id),
  clientId: text("client_id").notNull(),
  scope: text("scope").notNull(),
  resource: text("resource").notNull(),
  /** True when the grant created its API key; revoking the grant then revokes the key. */
  keyMinted: boolean("key_minted").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (table) => [index("oauth_grants_user_idx").on(table.userId)]);

export const oauthAuthorizationCodes = pgTable("oauth_authorization_codes", {
  codeHash: text("code_hash").primaryKey(),
  clientId: text("client_id").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  scope: text("scope").notNull(),
  resource: text("resource").notNull(),
  userId: uuid("user_id").notNull().references(() => users.id),
  sourceApiKeyId: uuid("source_api_key_id").references(() => apiKeys.id),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  grantId: uuid("grant_id").references(() => oauthGrants.id),
});

export const oauthTokens = pgTable("oauth_tokens", {
  id: uuid("id").defaultRandom().primaryKey(),
  grantId: uuid("grant_id").notNull().references(() => oauthGrants.id),
  kind: text("kind").$type<"access" | "refresh">().notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  rotatedAt: timestamp("rotated_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (table) => [index("oauth_tokens_grant_idx").on(table.grantId)]);

// ─── wallets ────────────────────────────────────────────────────────────────
export const wallets = pgTable("wallets", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .unique()
    .references(() => users.id),
  balanceCents: integer("balance_cents").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ─── auto_topup_settings ────────────────────────────────────────────────────
// One row per account that saved a card for auto top-up (growth bet 1).
// lib/auto-topup.ts charges `amount_cents` off-session when the wallet falls
// below `threshold_cents`. Created by startup-migration block 0158. Deleted on
// account closure (lib/account-closure.ts).
export const autoTopupSettings = pgTable("auto_topup_settings", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id),
  enabled: boolean("enabled").notNull().default(false),
  thresholdCents: integer("threshold_cents").notNull(),
  amountCents: integer("amount_cents").notNull(),
  stripeCustomerId: varchar("stripe_customer_id", { length: 255 }),
  stripePaymentMethodId: varchar("stripe_payment_method_id", { length: 255 }),
  cardBrand: varchar("card_brand", { length: 32 }),
  cardLast4: varchar("card_last4", { length: 4 }),
  /** Lease: set when a worker claims a charge; another worker may take it over after the cooldown. */
  attemptStartedAt: timestamp("attempt_started_at", { withTimezone: true }),
  /** Stripe idempotency key of the charge in flight, also in the PaymentIntent's
   * metadata. Never resent after a crash: recovery looks it up at Stripe. */
  chargeKey: varchar("charge_key", { length: 128 }),
  /** The Stripe customer and the time of the claim that wrote charge_key, so
   * recovery can list that customer's PaymentIntents since then. */
  chargeCustomerId: varchar("charge_customer_id", { length: 255 }),
  chargeClaimedAt: timestamp("charge_claimed_at", { withTimezone: true }),
  /** A charge Stripe left in `processing`; the job re-reads it until it settles. */
  pendingPaymentIntentId: varchar("pending_payment_intent_id", { length: 255 }),
  lastStatus: varchar("last_status", { length: 32 }),
  lastError: text("last_error"),
  lastChargedAt: timestamp("last_charged_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── ai_spend_daily ─────────────────────────────────────────────────────────
// One row per UTC day: the estimated euro-cent cost of every Anthropic request
// Strale made that day. Read before, and added to after, each request by the
// daily AI spend breaker (lib/ai-spend-breaker.ts). Created by startup-migration
// block 0166.
export const aiSpendDaily = pgTable("ai_spend_daily", {
  day: date("day").primaryKey(),
  costCents: decimal("cost_cents", { precision: 14, scale: 4 }).notNull().default("0"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── startup_tool_counts ────────────────────────────────────────────────────
// One row per deployed commit: how many tools it had loaded, had switched on
// and lacked at its last good start. Written and read by lib/startup-tool-check.ts.
// Created by startup-migration block 0219.
export const startupToolCounts = pgTable("startup_tool_counts", {
  commitSha: text("commit_sha").primaryKey(),
  loaded: integer("loaded").notNull(),
  active: integer("active").notNull(),
  missingOnSale: integer("missing_on_sale").notNull(),
  missingActive: integer("missing_active").notNull(),
  lastGoodAt: timestamp("last_good_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── mail_check_* ───────────────────────────────────────────────────────────
// The daily mail check's memory (docs/operations/daily-mail-check.md): times,
// counts, cost, keyed hashes of mail ids, and the encrypted sign-in. Never an
// address, a subject or text from a mail. Created by startup-migration block
// 0218; read and written by lib/mail-check/store.ts.
export const mailCheckRuns = pgTable("mail_check_runs", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  localDay: date("local_day").notNull(),
  status: text("status").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  beatAt: timestamp("beat_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  readThrough: timestamp("read_through", { withTimezone: true }),
  errorCode: text("error_code"),
  drafts: integer("drafts").notNull().default(0),
  decisions: integer("decisions").notNull().default(0),
  skipped: integer("skipped").notNull().default(0),
  summarySent: boolean("summary_sent").notNull().default(false),
}, (table) => [
  uniqueIndex("mail_check_runs_one_running").on(table.status).where(sql`status = 'running'`),
]);

export const mailCheckMessages = pgTable("mail_check_messages", {
  messageKey: text("message_key").primaryKey(),
  state: text("state").notNull(),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  reportedAt: timestamp("reported_at", { withTimezone: true }),
});

export const mailCheckSpend = pgTable("mail_check_spend", {
  month: text("month").primaryKey(),
  heldMicroEur: bigint("held_micro_eur", { mode: "number" }).notNull().default(0),
  spentMicroEur: bigint("spent_micro_eur", { mode: "number" }).notNull().default(0),
  calls: integer("calls").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const mailCheckSignin = pgTable("mail_check_signin", {
  id: integer("id").primaryKey(),
  tokenSealed: text("token_sealed"),
  tokenSavedAt: timestamp("token_saved_at", { withTimezone: true }),
  stateHash: text("state_hash"),
  linkExpiresAt: timestamp("link_expires_at", { withTimezone: true }),
  code: text("code"),
  codeAt: timestamp("code_at", { withTimezone: true }),
});

// ─── wallet_transactions ────────────────────────────────────────────────────
// ─── WP11: trial entitlement ledger ─────────────────────────────────────────
//
// The durable record of "this identity has already been given trial credit".
//
// Before this table the fact lived nowhere: it was inferred, per request, from
// whichever gate the route handler happened to run. `/v1/auth/register` ran
// none, `/v1/signup` ran four, and manual admin grants ran none while reusing
// the same `trial_credit` ledger type. Production shows what that costs — 8
// accounts created from one signup IP over 44 hours, each granted EUR 2.00,
// all through the ungated register path.
//
// It is a separate table rather than a column on `users` for one reason that
// decides the design: the erasure endpoint anonymises the users row, so any
// entitlement fact stored there is destroyed by the delete → re-register loop
// it is meant to close. `email_hash` is a one-way SHA-256 of the normalised
// address, which survives Art. 17 anonymisation precisely because it is not
// the address. `user_id` is intentionally nullable and carries no foreign key
// for the same reason — the entitlement outlives the account.
export const trialGrants = pgTable(
  "trial_grants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** SHA-256 hex of the normalised (trimmed, lower-cased) email address. */
    emailHash: varchar("email_hash", { length: 64 }).notNull().unique(),
    /** Same 16-char truncated SHA-256 the users row stores. Nullable: an IP is not always resolvable. */
    ipHash: varchar("ip_hash", { length: 16 }),
    /** Who received it, when known. No FK — the grant outlives the account. */
    userId: uuid("user_id"),
    grantedCents: integer("granted_cents").notNull(),
    /** 'register' | 'agent_signup' | 'backfill' */
    channel: varchar("channel", { length: 32 }).notNull(),
    grantedAt: timestamp("granted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("trial_grants_ip_granted_idx").on(table.ipHash, table.grantedAt)],
);

// ─── WP11: proof-before-rotation for API key recovery ───────────────────────
//
// `/v1/auth/recover` used to rotate the key and email the new one on an
// unauthenticated request whose only input was an email address. Two defects
// in one handler: anyone who knew a customer's address could revoke their
// working key at will, and the replacement was a reusable bearer secret
// delivered over email.
//
// The token below separates the request from the rotation. Requesting costs
// the account nothing; only redeeming a single-use, short-lived token that
// was delivered to the mailbox rotates anything.
export const apiKeyRecoveryTokens = pgTable(
  "api_key_recovery_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    /** SHA-256 hex of the token. The token itself is never stored. */
    tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    requestedIpHash: varchar("requested_ip_hash", { length: 16 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("api_key_recovery_tokens_user_created_idx").on(
      table.userId,
      table.createdAt,
    ),
  ],
);

export const walletTransactions = pgTable(
  "wallet_transactions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    walletId: uuid("wallet_id")
      .notNull()
      .references(() => wallets.id),
    apiKeyId: uuid("api_key_id").references(() => apiKeys.id),
    amountCents: integer("amount_cents").notNull(), // positive = top-up, negative = purchase
    type: varchar("type", { length: 20 }).notNull(), // 'top_up' | 'top_up_bonus' | 'bonus_reversal' | 'credit_reversal' | 'purchase' | 'refund' | 'trial_credit' | 'operator_credit' | 'closure_forfeit' | 'plan_credit' | 'plan_credit_reversal'
    referenceId: uuid("reference_id"), // links to transactions.id if purchase
    // The Stripe object that funded a top_up: a Checkout Session id (cs_...)
    // or, for auto top-up, a PaymentIntent id (pi_...). Unique, so a replayed
    // delivery or a second confirmation can never credit twice. A top_up_bonus
    // row carries its payment's id plus ":bonus". A take-back after a dispute or
    // refund (lib/stripe-dispute.ts) carries "<id>:bonus:reversed:<event>"
    // (bonus_reversal) or "<id>:reversed:<event>" (credit_reversal), so each
    // event takes back once; rows before 2026-12-21 carry "<id>:bonus:reversed".
    stripeSessionId: varchar("stripe_session_id", { length: 255 }),
    description: text("description"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("wallet_transactions_api_key_created_idx").on(table.apiKeyId, table.createdAt),
    index("wallet_transactions_reference_idx").on(table.referenceId),
    uniqueIndex("wallet_transactions_stripe_session_id_unique")
      .on(table.stripeSessionId)
      .where(sql`stripe_session_id IS NOT NULL`),
  ],
);

// ─── capabilities ───────────────────────────────────────────────────────────
export const capabilities = pgTable("capabilities", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  slug: varchar("slug", { length: 255 }).notNull().unique(),
  description: text("description").notNull(),
  category: varchar("category", { length: 50 }).notNull(),
  inputSchema: jsonb("input_schema").notNull(),
  outputSchema: jsonb("output_schema").notNull(), // documentation only, not enforcement (DEC-16 area)
  priceCents: integer("price_cents").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  avgLatencyMs: integer("avg_latency_ms"),
  successRate: decimal("success_rate", { precision: 5, scale: 4 }),
  transparencyTag: varchar("transparency_tag", { length: 30 }),
  // 'ai_generated' | 'algorithmic' | 'mixed'
  geography: varchar("geography", { length: 50 }),
  // 'global' | 'eu' | 'nordic' | 'us' | 'uk' | etc.
  dataSource: text("data_source"),
  dataClassification: text("data_classification"),
  // SA.2b (F-A-003, F-A-009, migrations 0049 + 0050): per-capability PII
  // classification. NOT NULL after SA.2b.d backfill (all 307 rows have
  // a non-NULL value). Heuristic fallback in audit-helpers.ts was deleted
  // in the paired commit; runtime reads this column directly.
  processesPersonalData: boolean("processes_personal_data").notNull().default(false),
  personalDataCategories: text("personal_data_categories").array().default([]),
  freshnessCategory: text("freshness_category"),
  // 'live-fetch' | 'reference-data' | 'computed'
  dataUpdateCycleDays: integer("data_update_cycle_days"),
  datasetLastUpdated: timestamp("dataset_last_updated", { withTimezone: true }),
  isFreeTier: boolean("is_free_tier").notNull().default(false),
  // Dual-profile SQS columns
  capabilityType: text("capability_type").notNull().default("stable_api"),
  // 'deterministic' | 'stable_api' | 'scraping' | 'ai_assisted'
  fallbackCapabilitySlug: text("fallback_capability_slug"),
  fallbackCoverage: text("fallback_coverage"),
  // 'full' | 'partial' | 'degraded' | null
  fallbackVerificationLevel: text("fallback_verification_level"),
  // 'tested' | 'manual' | 'untested' | null
  errorCodesJson: jsonb("error_codes_json"),
  // Trust metadata (written after each test run + staleness refresh job).
  // The SQS score columns were dropped by startup-migration block 0132.
  freshnessLevel: varchar("freshness_level", { length: 20 }).default("fresh"),
  // 'fresh' | 'aging' | 'stale' | 'expired' | 'unverified'
  lastTestedAt: timestamp("last_tested_at", { withTimezone: true }),
  freshnessDecayedAt: timestamp("freshness_decayed_at", { withTimezone: true }),
  // Pipeline Phase I: Lifecycle management
  lifecycleState: varchar("lifecycle_state", { length: 20 }).notNull().default("draft"),
  // 'draft' | 'validating' | 'probation' | 'active' | 'degraded' | 'suspended' | 'deactivated'
  // ... plus 'hook_failed', written by lib/capability-persistence.ts when the
  // post-commit onboarding hook throws.
  //
  // WP10: how many times the onboarding-retry sweeper has re-run that hook and
  // had it fail again. Bounds the retry blast radius the same way
  // test_suites.fixture_recapture_failures does, and for the same reason: a
  // hook that fails deterministically will not start working on the sixth
  // attempt, and retrying forever buries the escalation an operator is meant
  // to act on. Reset to 0 when the hook finally succeeds.
  //
  // This lives on the row rather than being counted from health_monitor_events
  // because that table is pruned at 30 days (jobs/db-retention.ts). Counting
  // attempts there would silently reset the budget every month AND age out the
  // escalation marker, so an already-escalated capability would rejoin the
  // retry set forever in 30-day cycles.
  onboardingHookFailures: integer("onboarding_hook_failures").notNull().default(0),
  deactivationReason: text("deactivation_reason"),
  outputFieldReliability: jsonb("output_field_reliability"),
  manifestTextHash: text("manifest_text_hash"),
  // { field_name: 'guaranteed' | 'common' | 'rare' }
  visible: boolean("visible").notNull().default(false),
  onboardingManifest: jsonb("onboarding_manifest"),
  degradedRecoveryCount: integer("degraded_recovery_count").notNull().default(0),
  searchTags: text("search_tags").array().default([]),
  // Maintenance classification (operational overhead for Strale to maintain)
  maintenanceClass: varchar("maintenance_class", { length: 40 })
    .notNull()
    .default("scraping-fragile-target"),
  // 'free-stable-api' | 'commercial-stable-api' | 'pure-computation' |
  // 'scraping-stable-target' | 'scraping-fragile-target' | 'requires-domain-expertise'
  // x402 payment gateway (DB-driven, no-deploy exposure).
  // Per DEC-20260502-A, USDC price is derived at runtime from price_cents
  // × EUR_USD_RATE — there is no separate stored USD column.
  x402Enabled: boolean("x402_enabled").notNull().default(false),
  x402Method: varchar("x402_method", { length: 4 }).notNull().default("POST"),
  // Per DEC-20260503-A — controls whether the capability appears on
  // strale.dev's public surfaces (listing, MCP card, A2A card, llms.txt,
  // x402 manifest, /v1/suggest). Internal callers (do.ts, products,
  // routing, lifecycle) IGNORE this flag and see all capabilities.
  // Default true: classified at onboarding time. Set false for thin
  // passthroughs of paid 3rd-party vendors where strale.dev surfacing
  // would constitute reseller-style competitor enablement, or for
  // capabilities whose ToS forbids resale, or for fixed-cost vendors
  // where a self-serve marketplace would burn the budget.
  marketplaceEligible: boolean("marketplace_eligible")
    .notNull()
    .default(true),
  marketplaceEligibleReason: text("marketplace_eligible_reason"),
  // Bucket C — GDPR Art. 22 classification per capability (migration 0058).
  // Surfaced in audit body so the customer (controller) sees the
  // automated-decision posture and the data subject can find the
  // dispute endpoint when applicable.
  //   data_lookup       — factual data, not decision-supporting
  //   screening_signal  — produces matches/findings the customer uses to decide
  //   risk_synthesis    — AI synthesis producing a recommendation
  gdprArt22Classification: varchar("gdpr_art_22_classification", { length: 20 })
    .notNull()
    .default("data_lookup"),
  // Cost-class taxonomy (Phase A0b). Inverted-default: NULL means
  // "not yet classified" — scheduler skips, dispatcher refuses internal
  // callers, customer_paid still allowed during GRACE backfill.
  // Enum enforced by CHECK constraint in Block 0067, not by varchar length.
  //   free_unlimited       — no cost, no quota (gov registries, BRREG, GLEIF)
  //   free_quota           — no per-call cost but vendor enforces a window quota (OpenRegister 50/mo)
  //   paid_with_free_tier  — paid above a free allowance (Dilisense, GitHub)
  //   paid_prepaid         — every call bills (Anthropic, Browserless)
  //   paid_subscription    — flat subscription, calls free at the margin
  costClass: text("cost_class"),
  // Quota reset window — daily, monthly, or none. NULL for free_unlimited
  // and paid_prepaid (no quota). 'none' allowed when cost_class is
  // free_unlimited and there's no rate-limit cap to track.
  quotaWindow: text("quota_window"),
  // Quota cap in calls per window. NULL for free_unlimited (no cap),
  // paid_prepaid (no quota), paid_subscription (no quota).
  // Required for free_quota and paid_with_free_tier (validated at app layer).
  quotaCap: integer("quota_cap"),
  // Day-of-month reset (1..31) for monthly window. NULL for daily / none.
  // OpenRegister resets on the 1st → 1.
  quotaResetDom: integer("quota_reset_dom"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ─── transactions ───────────────────────────────────────────────────────────
export const transactions = pgTable(
  "transactions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .references(() => users.id), // nullable: free-tier unauthenticated calls have no user
    capabilityId: uuid("capability_id")
      .references(() => capabilities.id), // nullable: solution executions have no single capability
    solutionSlug: text("solution_slug"), // set for solution executions, null for capability executions
    idempotencyKey: varchar("idempotency_key", { length: 255 }),
    /**
     * Hash of the request this key was first used for (WP6).
     *
     * A key without one is a key to nothing in particular: the platform
     * replayed on the string alone, so the same key reused for different work
     * returned the earlier answer to the later question. Null on rows predating
     * this column; those still replay, because refusing would break clients
     * holding keys issued before the deploy.
     */
    idempotencyFingerprint: varchar("idempotency_fingerprint", { length: 64 }),
    status: varchar("status", { length: 20 }).notNull().default("pending"),
    // 'pending' | 'executing' | 'completed' | 'failed'
    input: jsonb("input").notNull(),
    output: jsonb("output"),
    error: text("error"),
    costCents: decimal("cost_cents", { precision: 24, scale: 9 }),
    costBreakdown: jsonb("cost_breakdown"),
    priceCents: integer("price_cents").notNull(),
    latencyMs: integer("latency_ms"),
    provenance: jsonb("provenance"),
    // EU AI Act compliance (DEC-20260226-P-s3t4)
    auditTrail: jsonb("audit_trail"), // full execution trace for regulatory compliance
    transparencyMarker: varchar("transparency_marker", { length: 20 })
      .notNull()
      .default("ai_generated"), // 'ai_generated' | 'algorithmic' | 'hybrid'
    dataJurisdiction: varchar("data_jurisdiction", { length: 10 })
      .notNull()
      .default("EU"), // ISO 3166-1 region code where data was processed
    isFreeTier: boolean("is_free_tier").notNull().default(false), // unauthenticated free-tier calls: public lookup allowed by transaction_id
    // Compliance infrastructure
    integrityHash: varchar("integrity_hash", { length: 128 }),
    previousHash: varchar("previous_hash", { length: 128 }),
    /**
     * Position in the hash chain, assigned from a sequence AT HASH TIME (WP7).
     *
     * The head must be "the last row the worker hashed". It cannot be
     * `max(completed_at)`: that column is stamped from a clock read before the
     * row's own `created_at` default (median delta in production: MINUS 1.5 ms),
     * so a row can be admitted after the head while carrying an earlier
     * completion time — it then chains onto the head without becoming it, and
     * the next row chains onto the same parent. Nine such forks in 30 days of
     * real traffic.
     *
     * NULL on the 863,946 rows hashed before this existed. They are not head
     * candidates; their chain is unchanged.
     */
    chainSeq: bigint("chain_seq", { mode: "number" }),
    // F-0-009 Stage 2: 'pending' | 'complete' | 'failed'.
    // Hashing moved off the hot path; jobs/integrity-hash-retry.ts fills it in.
    // NOT called integrity_hash_status — that column exists on prod and is
    // owned by a separate, untracked workflow that tags 'customer' / 'test'.
    // See PHASE_C_COLUMN_INVESTIGATION.md.
    // ── Execution receipt (strale.execution.v1), Phase 4 ──────────────────
    //
    // NULL receipt_status means PRE-EPOCH: the row predates receipts and is
    // reported as legacy_unavailable. Post-epoch rows always carry a status,
    // enforced by a CHECK in migration 0107 — a post-epoch row cannot
    // masquerade as legacy by leaving the column null.
    /** 'complete' | 'pending' | 'failed'; NULL only for pre-epoch rows. */
    /**
     * Defaulted here as well as in block 0109, so `drizzle-kit push` stops
     * dropping it.
     *
     * This comment previously claimed that also protected the epoch instant.
     * It does not, and a reviewer measured it: push additionally drops
     * `transactions_post_epoch_has_receipt`, `transactions_receipt_reason_required`
     * and the manifest-digest FK, and the next boot mints a FRESH epoch
     * (observed moving by 13 minutes across one push). Nothing in production
     * runs push -- `drizzle.config.ts` refuses without DATABASE_URL_TEST, the
     * Dockerfile runs startup migrations only, and CI's order re-adds
     * everything -- so this is a limit worth stating rather than a live risk.
     * The migration remains the authority.
     */
    receiptStatus: varchar("receipt_status", { length: 16 }).default("pending"),
    /** Closed reason code, set when status is 'pending' or 'failed'. */
    /** Defaulted for the same reason as receiptStatus, and it is not optional:
     *  transactions_receipt_reason_required means a `pending` row must say why,
     *  so a status default without this one makes every INSERT fail. */
    receiptFailureReason: varchar("receipt_failure_reason", { length: 40 }).default("not_yet_built"),
    /** 'strale.execution.v1' */
    receiptVersion: varchar("receipt_version", { length: 32 }),
    /** 'RFC8785' — named so a verifier need not infer it. */
    receiptCanonicalization: varchar("receipt_canonicalization", { length: 16 }),
    /** 'sha256' */
    receiptDigestAlg: varchar("receipt_digest_alg", { length: 16 }),
    /** , the full 256-bit digest. Never truncated. */
    receiptDigest: varchar("receipt_digest", { length: 71 }),
    /** The snapshot this receipt's implementation identity resolved to. */
    receiptManifestDigest: varchar("receipt_manifest_digest", { length: 71 }),
    /** Retry bookkeeping for the pending -> complete path. */
    receiptAttempts: integer("receipt_attempts").notNull().default(0),

    /**
     * The surface that created this transaction, captured at INSERT.
     *
     * Not recoverable afterwards, and not guessable: see block 0110. The
     * sweeper needs it to rebuild a receipt the request path could not finish,
     * and a guessed rail inside a commitment is worse than an admitted gap.
     */
    receiptRail: text("receipt_rail"),
    /**
     * The commit that was serving when this transaction was created.
     *
     * Captured at INSERT so a receipt built later - by a retry, or after a
     * deploy - binds the code that actually ran rather than the code asking.
     */
    receiptDeployCommit: text("receipt_deploy_commit"),
    /**
     * Which integrity-chain payload rule hashed this row.
     * NULL = v1 (pre-epoch, by definition). 2 = v2, which anchors
     * receipt_digest. The verifier selects the algorithm from THIS column, so
     * historical rows keep verifying under the rule that produced them.
     */
    integrityPayloadVersion: integer("integrity_payload_version"),
    complianceHashState: varchar("compliance_hash_state", { length: 16 })
      .notNull()
      .default("pending"),
    // EXTERNALLY MANAGED — owned by an untracked external workflow (SCF-3)
    // that tags transactions as 'customer' / 'test' for analytics. Do NOT
    // read, write, or modify from API code. Declared here so the schema
    // shape reflects reality on disk (avoids spurious diff signals from
    // any future schema-introspection tooling). See
    // SESSION_5_CARRY_FORWARD.md and PHASE_C_COLUMN_INVESTIGATION.md.
    // Lint guard: scripts/check-no-external-column-access.mjs.
    integrityHashStatus: varchar("integrity_hash_status", { length: 16 })
      .notNull()
      .default("pending"),
    legalHold: boolean("legal_hold").notNull().default(false),
    // SA.2a soft-delete (migration 0048). deletedAt marks the row logically
    // gone; redactedAt marks input/output/audit_trail zeroed. Two-step so
    // the chain-walk can still traverse deleted rows until retention purges.
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    redactedAt: timestamp("redacted_at", { withTimezone: true }),
    deletionReason: text("deletion_reason"),
    // MED-10 (migration 0055): IP hash for free-tier rate-limit queries.
    // Was previously read from audit_trail->'request_context'->>'ipHash' —
    // a JSONB extract that can't use a native index and that races the
    // post-INSERT audit_trail UPDATE on async paths. Free-tier INSERTs
    // populate this column directly from c.get("requestContext").ipHash;
    // the audit_trail JSONB still carries the same value for record
    // completeness.
    clientIpHash: varchar("client_ip_hash", { length: 16 }),
    // Channel attribution (migration 0081, design doc 2026-08-12): weak-but-
    // joinable signals per call — {ua, referer, src, client_header,
    // ip_day_hash (daily-salted; the ONLY join key against discovery_hits —
    // client_ip_hash below is a different, unsalted keyspace),
    // mcp_client_info}. Write-only at execution time; read by the weekly
    // attribution rollup, never on the hot path. Retention: rides the
    // transactions row (TRANSACTION_RETENTION_DAYS).
    clientMeta: jsonb("client_meta"),
    // x402 payment tracking
    paymentMethod: varchar("payment_method", { length: 20 }).notNull().default("wallet"),
    x402SettlementId: text("x402_settlement_id"),
    // Cert-audit C9: SHA-256 hash of the X-Payment header (first 32 hex
    // chars). Set on every x402 path BEFORE verifyX402PaymentOnly returns;
    // a unique partial index lets the gateway return cached output if the
    // same header is replayed (an upstream client retry, a misbehaving
    // proxy, or an attacker trying to double-charge during the
    // verify-then-settle window). Null on wallet-paid rows.
    x402PaymentHash: varchar("x402_payment_hash", { length: 32 }),
    // Durable invocation budget survives releasing the unique payment claim.
    x402ExecutionAttempts: jsonb("x402_execution_attempts").$type<{ paymentHash: string; count: number }>(),
    // MCP funnel P0 (migration 0083, 2026-08-15): stable (non-rotating)
    // secret-salted sha256 over (AUDIT_HMAC_SECRET || lowercased payer address),
    // truncated to
    // 16 hex chars — see hashX402Payer in lib/attribution.ts. Deliberately
    // NOT daily-salted like discovery_hits.ip_hash / client_meta.ip_day_hash:
    // those rotate on purpose so cross-day correlation is impossible, but a
    // payer hash exists precisely to answer "is this the same wallet as last
    // week" (distinct-payer and repeat-rate questions) — a rotating hash
    // would make that unanswerable. The raw payer address already lives
    // unhashed in audit_trail->>'payer_address' (needed for refund/
    // reconciliation — see x402_orphan_settlements.payer_address) and is
    // NOT duplicated here; this column is the pseudonymous, low-sensitivity
    // surface the weekly rollup and any future analytics should read
    // instead of extracting the raw address from JSONB. Null on wallet-paid
    // rows and on x402 rows recorded before this migration.
    x402PayerHash: varchar("x402_payer_hash", { length: 16 }),
    priceUsd: decimal("price_usd", { precision: 10, scale: 4 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    // WP6: scoped to the CUSTOMER. A global unique index meant two customers
    // picking the same key collided — the second neither replayed (the lookup
    // is per-user) nor inserted (the index is not), surfacing as a 500. It was
    // also a weak oracle for whether a key existed anywhere on the platform.
    uniqueIndex("transactions_user_idempotency_key_unique")
      .on(table.userId, table.idempotencyKey)
      .where(sql`idempotency_key IS NOT NULL`),
    index("transactions_user_id_idx").on(table.userId),
    index("transactions_status_idx").on(table.status),
    // Phase A0c.1.v3 (Block 0078, 2026-05-13): compound index for the
    // list-endpoint GROUP BY MAX(created_at) per capability_id. The
    // detail handler's per-cap query (capabilities.ts:136-144) ALSO
    // benefits — previously seq-scanned the status='completed' filter
    // set looking for one capability_id.
    index("transactions_capability_id_created_at_idx").on(
      table.capabilityId,
      table.createdAt,
    ),
    // Cert-audit C9: x402 payment-header dedup. Partial index so wallet
    // rows (NULL) don't compete for slots; uniqueness keeps two distinct
    // requests with the same X-Payment header from each becoming a
    // recorded charge.
    uniqueIndex("transactions_x402_payment_hash_unique")
      .on(table.x402PaymentHash)
      .where(sql`x402_payment_hash IS NOT NULL`),
    index("transactions_x402_execution_attempt_hash_idx")
      .on(sql`(${table.x402ExecutionAttempts}->>'paymentHash')`)
      .where(sql`x402_execution_attempts IS NOT NULL`),
    // MCP funnel P0: distinct-payer / repeat-rate rollup queries filter on
    // payment_method='x402' and group by this column — not unique (a repeat
    // payer is expected to produce many rows with the same hash).
    index("transactions_x402_payer_hash_idx")
      .on(table.x402PayerHash)
      .where(sql`x402_payer_hash IS NOT NULL`),
  ],
);

// ─── dispute_requests ───────────────────────────────────────────────────────
// Bucket C — GDPR Art. 22(3) "right to obtain human intervention".
// Receives data-subject objections to a recorded transaction. Storage
// only; admins review disposition out-of-band. Anonymous disputes are
// supported (data subject is rarely the same person as the API caller).
// See migration 0058 for the column-by-column rationale.
export const disputeRequests = pgTable("dispute_requests", {
  id: uuid("id").defaultRandom().primaryKey(),
  transactionId: uuid("transaction_id")
    .notNull()
    .references(() => transactions.id),
  userId: uuid("user_id").references(() => users.id),
  reason: text("reason").notNull(),
  affectedField: text("affected_field"),
  contactEmail: varchar("contact_email", { length: 255 }),
  submittedAt: timestamp("submitted_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  disposition: varchar("disposition", { length: 20 })
    .notNull()
    .default("received"),
  // 'received' | 'reviewing' | 'upheld' | 'rejected' | 'no_action'
  dispositionAt: timestamp("disposition_at", { withTimezone: true }),
  dispositionNotes: text("disposition_notes"),
});

// ─── x402_settlement_intents ────────────────────────────────────────────────
// WP5: durable intent, written BEFORE the facilitator is called. The orphan
// table below only catches "the INSERT threw"; it cannot catch "the process
// died", because then its catch block never runs either. This table is what
// survives a SIGKILL between an irreversible on-chain settlement and the row
// that records it.
export const x402SettlementIntents = pgTable(
  "x402_settlement_intents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    // One intent per payment authorization. Unique so a replayed header cannot
    // create a second attempt record for one platform action.
    paymentHash: text("payment_hash").notNull(),
    slug: text("slug").notNull(),
    solutionSlug: text("solution_slug"),
    priceCents: integer("price_cents").notNull(),
    priceUsd: decimal("price_usd", { precision: 10, scale: 4 }),
    // 'settling' | 'settled' | 'recorded' | 'failed' | 'escalated'
    //
    // 'escalated' is terminal-from-the-job's-perspective: a human must resolve
    // it against the chain. It exists so an unresolvable row LEAVES the
    // reconciler's selection set. Without it, a stuck row keeps its original
    // updated_at, stays permanently the oldest row, and — with an ordered,
    // limited sweep — starves every later crash out of ever being examined.
    state: varchar("state", { length: 16 }).notNull().default("settling"),
    escalatedAt: timestamp("escalated_at", { withTimezone: true }),
    settlementId: text("settlement_id"),
    transactionId: uuid("transaction_id"),
    failureReason: text("failure_reason"),
    // Block 0164: what the reconciler needs to ask the chain whether this
    // authorization was spent. Null on intents opened before the block and on
    // payloads that are not a plain EIP-3009 authorization; those keep the
    // old path (a person checks).
    payerAddress: text("payer_address"),
    authorizationNonce: text("authorization_nonce"),
    authorizationValidBefore: timestamp("authorization_valid_before", { withTimezone: true }),
    chainChecks: integer("chain_checks").notNull().default(0),
    lastChainCheckAt: timestamp("last_chain_check_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("x402_settlement_intents_payment_hash_unique").on(
      table.paymentHash,
    ),
    index("x402_settlement_intents_state_updated_idx").on(
      table.state,
      table.updatedAt,
    ),
    // One canonical record per settlement, enforced structurally rather than by
    // convention. Partial, because the column is null until the facilitator
    // answers and null values must not compete for the slot.
    uniqueIndex("x402_settlement_intents_settlement_id_unique")
      .on(table.settlementId)
      .where(sql`${table.settlementId} IS NOT NULL`),
  ],
);

// ─── x402_orphan_settlements ────────────────────────────────────────────────
// CCO P0 #12: log of x402 settlements that succeeded on-chain but whose
// transactions row INSERT failed. See migration 0053 for the recovery
// playbook. A row here means: customer paid USDC, settlement succeeded,
// but our DB write failed — orphaned settlement awaiting reconciliation.
export const x402OrphanSettlements = pgTable("x402_orphan_settlements", {
  id: uuid("id").defaultRandom().primaryKey(),
  settlementId: text("settlement_id").notNull(),
  capabilitySlug: text("capability_slug"),
  solutionSlug: text("solution_slug"),
  payerAddress: text("payer_address"),
  priceUsd: decimal("price_usd", { precision: 10, scale: 4 }).notNull(),
  priceCents: integer("price_cents").notNull(),
  rawArgs: jsonb("raw_args").notNull(),
  failureReason: text("failure_reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  reconciledAt: timestamp("reconciled_at", { withTimezone: true }),
  reconciliationStatus: text("reconciliation_status"),
});

// ─── transaction_quality ────────────────────────────────────────────────────
// Quality signals captured per transaction for SQI scoring
export const transactionQuality = pgTable("transaction_quality", {
  id: uuid("id").defaultRandom().primaryKey(),
  transactionId: uuid("transaction_id")
    .notNull()
    .unique()
    .references(() => transactions.id, { onDelete: "cascade" }),
  responseTimeMs: integer("response_time_ms").notNull(),
  upstreamLatencyMs: integer("upstream_latency_ms"),
  schemaConformant: boolean("schema_conformant").notNull(),
  fieldsReturned: integer("fields_returned").notNull(),
  fieldsExpected: integer("fields_expected").notNull(),
  fieldCompletenessPct: decimal("field_completeness_pct", {
    precision: 5,
    scale: 2,
  }).notNull(),
  errorType: text("error_type"),
  // null = success, otherwise: 'upstream_timeout', 'upstream_error',
  // 'schema_mismatch', 'internal_error', 'rate_limited'
  qualityFlags: jsonb("quality_flags").notNull().default({}),
  // SA.2a soft-delete cascade marker (migration 0048).
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ─── failed_requests (DEC-20260225-P-c5d6) ─────────────────────────────────
// Logs demand signals: no-match responses, validation errors, input confusion.
// userId nullable to capture unauthenticated free-tier failures.
export const failedRequests = pgTable(
  "failed_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").references(() => users.id),
    ipHash: varchar("ip_hash", { length: 16 }),
    task: text("task").notNull(),
    category: varchar("category", { length: 50 }),
    maxPriceCents: integer("max_price_cents"),
    failureType: varchar("failure_type", { length: 50 }).notNull().default("no_match"),
    errorDetail: text("error_detail"),
    userAgent: varchar("user_agent", { length: 255 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("failed_requests_user_id_idx").on(table.userId)],
);

// ─── suggest_log ────────────────────────────────────────────────────────────
// Logs every query against /v1/suggest and /v1/suggest/typeahead so we can
// see what prospects search for — including zero-result queries that indicate
// capability/solution gaps. Non-PII: only the query string + result count.
export const suggestLog = pgTable(
  "suggest_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    query: text("query").notNull(),
    queryLength: integer("query_length").notNull(),
    resultCount: integer("result_count").notNull(),
    searchType: varchar("search_type", { length: 20 }).notNull(), // 'typeahead' | 'suggest'
    typeFilter: varchar("type_filter", { length: 20 }),           // null | 'solution' | 'capability'
    geo: varchar("geo", { length: 10 }),
    ipHash: varchar("ip_hash", { length: 16 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("suggest_log_created_at_idx").on(table.createdAt),
    index("suggest_log_result_count_idx").on(table.resultCount),
  ],
);

// ─── solutions ──────────────────────────────────────────────────────────────
// Bundled multi-capability workflows with outcome-level pricing
export const solutions = pgTable("solutions", {
  id: uuid("id").defaultRandom().primaryKey(),
  slug: varchar("slug", { length: 100 }).notNull().unique(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description").notNull(),
  longDescription: text("long_description"),
  agentDescription: text("agent_description"),
  category: varchar("category", { length: 50 }).notNull(),
  // Categories: "compliance-verification", "finance-banking", "legal-regulatory",
  //             "sales-outreach", "security-risk", "data-research"
  priceCents: integer("price_cents").notNull(),
  componentSumCents: integer("component_sum_cents").notNull(),
  valueTier: varchar("value_tier", { length: 20 }).notNull(),
  // "data-lookup" (1.2-1.3x), "verification" (1.3-1.5x), "compliance" (1.5-2.0x)
  maintenanceLevel: varchar("maintenance_level", { length: 20 }).notNull(),
  // "near-zero", "very-low", "low", "low-medium"
  geography: varchar("geography", { length: 50 }).notNull(),
  // "nordic", "eu", "us", "us-global", "global", "eu-global"
  inputSchema: jsonb("input_schema").notNull(),
  exampleInput: jsonb("example_input"),
  exampleOutput: jsonb("example_output"),
  targetAudience: text("target_audience"),
  marketingName: varchar("marketing_name", { length: 255 }),
  transparencyTag: varchar("transparency_tag", { length: 30 }),
  // null = all algorithmic, "ai_generated", "mixed"
  extendsWith: jsonb("extends_with").$type<string[]>().default([]),
  complianceCoverage: jsonb("compliance_coverage").$type<ComplianceCoverageItem[]>().default([]),
  isActive: boolean("is_active").notNull().default(true),
  // Machine-readable owner marker for reversible vendor suspensions. A
  // restoration only writes back when this marker still matches, so a later
  // human or quality decision cannot be overwritten by the control tower.
  deactivationReason: text("deactivation_reason"),
  displayOrder: integer("display_order").notNull().default(0),
  searchTags: text("search_tags").array().default([]),
  // x402 payment gateway (DB-driven, no-deploy exposure).
  // Per DEC-20260502-A, USDC price is derived at runtime from price_cents
  // × EUR_USD_RATE — there is no separate stored USD column.
  x402Enabled: boolean("x402_enabled").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ─── solution_steps ─────────────────────────────────────────────────────────
// Individual capability steps within a solution, with data flow mapping
export const solutionSteps = pgTable(
  "solution_steps",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    solutionId: uuid("solution_id")
      .notNull()
      .references(() => solutions.id, { onDelete: "cascade" }),
    capabilitySlug: varchar("capability_slug", { length: 255 })
      .notNull()
      .references(() => capabilities.slug, { onDelete: "restrict" }),
    stepOrder: integer("step_order").notNull(),
    canParallel: boolean("can_parallel").notNull().default(false),
    parallelGroup: integer("parallel_group"),
    inputMap: jsonb("input_map").notNull(),
    /**
     * Optional precondition. When this step's output matches, the rest of the
     * solution is skipped and the caller is refunded — the bundle could not do
     * the work it was paid for. Shape: {field, equals}. See
     * lib/solution-executor.ts and migration block 0087.
     */
    gateCondition: jsonb("gate_condition"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("solution_steps_solution_id_idx").on(table.solutionId),
    uniqueIndex("solution_steps_solution_order_unique").on(
      table.solutionId,
      table.stepOrder,
    ),
  ],
);

// ─── test_suites ────────────────────────────────────────────────────────────
// Automated test definitions for capability quality verification
export const testSuites = pgTable(
  "test_suites",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    capabilitySlug: text("capability_slug").notNull(),
    testName: text("test_name").notNull(),
    testType: text("test_type").notNull(),
    // 'known_answer', 'schema_check', 'edge_case', 'negative'
    input: jsonb("input").notNull(),
    expectedOutput: jsonb("expected_output"),
    validationRules: jsonb("validation_rules").notNull(),
    active: boolean("active").notNull().default(true),
    scheduleTier: text("schedule_tier").notNull().default("B"),
    // 'A' = every 6h (cheap), 'B' = every 24h (moderate), 'C' = every 72h (expensive)
    estimatedCostCents: integer("estimated_cost_cents").notNull().default(0),
    baselineOutput: jsonb("baseline_output"),
    baselineCapturedAt: timestamp("baseline_captured_at", { withTimezone: true }),
    // Adaptive Test Intelligence columns
    testStatus: text("test_status").notNull().default("normal"),
    // 'normal' | 'infra_limited' | 'env_dependent' | 'upstream_broken' | 'quarantined'
    quarantineReason: text("quarantine_reason"),
    lastClassification: jsonb("last_classification"),
    autoRemediationLog: jsonb("auto_remediation_log"),
    // Test mode and cost tracking
    testMode: varchar("test_mode", { length: 20 }).default("live"),
    // 'live' (real API), 'fixture' (saved data), 'canary' (periodic live check)
    // Written ONLY by test-runner.ts's captureBaseline() on an actual
    // (re)capture — the dedicated timestamp for fixture-baseline max-age
    // staleness (checkBaselineStaleness), deliberately never overloading
    // updated_at, which unrelated suite edits also bump. See that function's
    // doc comment (HIGH-1, Codex review 2026-08-18).
    fixtureLastRefreshed: timestamp("fixture_last_refreshed", { withTimezone: true }),
    // Consecutive failed fixture-recapture attempts (HIGH-2b, Codex review
    // 2026-08-18). Incremented by recordFixtureRecaptureFailure in
    // test-runner.ts; reset to 0 by captureBaseline on any successful
    // recapture. At MAX_FIXTURE_RECAPTURE_FAILURES the suite is quarantined
    // (test_status), which the scheduler's minRetestIntervalHours floors at
    // a 168h cadence — bounds the retry blast radius instead of retrying a
    // permanently-broken suite on every dispatch tick forever.
    fixtureRecaptureFailures: integer("fixture_recapture_failures")
      .notNull()
      .default(0),
    externalCostCents: integer("external_cost_cents").default(0),
    // Scheduling eligibility — explicit billing/scheduling decoupling per PR A
    // of the May 2026 Haiku-leak structural follow-up (see DEC-20260511-?).
    // The hourly test scheduler reads this column to decide what to dispatch;
    // `external_cost_cents` is billing-only. Block 0066 reconciles eligibility
    // from cost at every boot as an interim derivation bridge (PR A).
    scheduledTestingEligible: boolean("scheduled_testing_eligible")
      .notNull()
      .default(false),
    // For auto-generated tests: the capability's updated_at at generation time.
    // If the capability was modified after this timestamp, the ground truth
    // may be contaminated and should be re-verified.
    generationCapabilityUpdatedAt: timestamp(
      "generation_capability_updated_at",
      { withTimezone: true },
    ),
    // When the ground truth was last verified (human review or clean post-fix run).
    // NULL = never verified — treat with caution for auto-generated tests.
    groundTruthVerifiedAt: timestamp(
      "ground_truth_verified_at",
      { withTimezone: true },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("test_suites_capability_slug_idx").on(table.capabilitySlug)],
);

// ─── test_results ───────────────────────────────────────────────────────────
// Results from automated test suite runs
export const testResults = pgTable(
  "test_results",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    testSuiteId: uuid("test_suite_id")
      .notNull()
      .references(() => testSuites.id, { onDelete: "cascade" }),
    capabilitySlug: text("capability_slug").notNull(),
    passed: boolean("passed").notNull(),
    actualOutput: jsonb("actual_output"),
    failureReason: text("failure_reason"),
    responseTimeMs: integer("response_time_ms").notNull(),
    executedAt: timestamp("executed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    outputHash: text("output_hash"), // SHA-256 of JSON output for staleness detection
    // Adaptive Test Intelligence columns
    failureClassification: text("failure_classification"),
    // 'upstream_transient' | 'upstream_degraded' | 'upstream_changed' | 'test_infrastructure'
    // | 'test_design' | 'capability_bug' | 'stale_input' | 'unknown'
    autoFixed: boolean("auto_fixed").notNull().default(false),
  },
  (table) => [
    index("test_results_capability_slug_idx").on(table.capabilitySlug),
    index("test_results_executed_at_idx").on(table.executedAt),
    index("test_results_test_suite_id_idx").on(table.testSuiteId),
    index("test_results_slug_executed_idx").on(table.capabilitySlug, table.executedAt),
    index("test_results_suite_executed_idx").on(table.testSuiteId, table.executedAt),
  ],
);

// ─── test_run_log ───────────────────────────────────────────────────────────
// Summary log per scheduled test run for cost tracking
export const testRunLog = pgTable("test_run_log", {
  id: uuid("id").defaultRandom().primaryKey(),
  tier: text("tier").notNull(), // 'A', 'B', 'C', or 'all'
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }).notNull(),
  totalTests: integer("total_tests").notNull(),
  passed: integer("passed").notNull(),
  failed: integer("failed").notNull(),
  estimatedCostCents: integer("estimated_cost_cents").notNull().default(0),
  actualCostCents: integer("actual_cost_cents").notNull().default(0),
});

// ─── capability_limitations ─────────────────────────────────────────────────
// Known limitations per capability for trust transparency
export const capabilityLimitations = pgTable(
  "capability_limitations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    capabilitySlug: text("capability_slug").notNull(),
    title: text("title"),
    limitationText: text("limitation_text").notNull(),
    category: text("category").notNull(),
    // 'coverage', 'freshness', 'accuracy', 'performance', 'availability'
    severity: text("severity").notNull().default("info"),
    // 'info', 'warning', 'critical'
    affectedPercentage: decimal("affected_percentage", {
      precision: 5,
      scale: 1,
    }),
    workaround: text("workaround"),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("capability_limitations_slug_idx").on(table.capabilitySlug),
  ],
);

// ─── source_health (circuit breaker) ────────────────────────────────────
// Tracks health state per capability for circuit breaker pattern. Named
// capability_health until block 0134 renamed it (H7, platform-hardening T7).
export const sourceHealth = pgTable("source_health", {
  id: uuid("id").defaultRandom().primaryKey(),
  capabilitySlug: varchar("capability_slug", { length: 255 })
    .notNull()
    .unique(),
  state: varchar("state", { length: 20 }).notNull().default("closed"),
  // 'closed' = healthy, 'open' = suspended, 'half_open' = testing
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  totalFailures: integer("total_failures").notNull().default(0),
  totalSuccesses: integer("total_successes").notNull().default(0),
  lastFailureAt: timestamp("last_failure_at", { withTimezone: true }),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  openedAt: timestamp("opened_at", { withTimezone: true }),
  nextRetryAt: timestamp("next_retry_at", { withTimezone: true }),
  backoffMinutes: integer("backoff_minutes").notNull().default(5),
  // lastFailureCategory deferred until migration 0033 is applied to production
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Compatibility view under the table's old name. Block 0141 has dropped it in
// production, so this declaration exists only so a fresh database can run
// block 0118, which still updates capability_health by name: drizzle-kit push
// creates the view, 0118 updates through it, and 0141 — which runs after 0118
// — drops it again, leaving the same shape as production. No application code
// reads it. Do not add a reader: in production the name resolves to nothing.
export const capabilityHealthCompat = pgView("capability_health").as((qb) => qb.select().from(sourceHealth));

// ─── health_monitor_events (Platform Health Monitor audit trail) ─────────────
export const healthMonitorEvents = pgTable("health_monitor_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  eventType: varchar("event_type", { length: 50 }).notNull(),
  // 'auto_fix' | 'lifecycle_transition' | 'classification' | 'sqs_exclusion'
  // | 'interrupt_sent' | 'proposal_created' | 'proposal_approved' | 'proposal_rejected'
  capabilitySlug: text("capability_slug"), // nullable for platform-level events
  tier: integer("tier").notNull(), // 1, 2, or 3
  actionTaken: text("action_taken").notNull(),
  details: jsonb("details").notNull().default({}),
  humanOverride: boolean("human_override").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ─── rate_limit_counters (F-0-002) ──────────────────────────────────────────
// DB-backed, restart-safe counters for abuse-class endpoints (signup,
// register, recover). Composite PK (bucket_key, window_start) + atomic
// INSERT ... ON CONFLICT DO UPDATE increment. See lib/db-rate-limit.ts.
export const rateLimitCounters = pgTable(
  "rate_limit_counters",
  {
    bucketKey: text("bucket_key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.bucketKey, table.windowStart] }),
    index("rate_limit_counters_window_idx").on(table.windowStart),
  ],
);

// ─── capability_budget_counters (Phase A0b) ─────────────────────────────────
// Per-capability test-budget counter for free_quota and paid_with_free_tier
// classes. Atomic INSERT ... ON CONFLICT DO UPDATE ... RETURNING increments
// under burst load (race-free). Modeled on rate_limit_counters above.
//
// budget_cap is snapshotted from a percentage of capabilities.quota_cap at
// counter creation:
//   - free_quota: 5% of the allowance
//   - paid_with_free_tier: 2% of the allowance
// (Customer traffic against free_quota does NOT increment this counter —
// the budget protects Strale's own test/CI usage. See guarded-executor.ts.)
export const capabilityBudgetCounters = pgTable(
  "capability_budget_counters",
  {
    capabilitySlug: text("capability_slug").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    windowKind: text("window_kind").notNull(),
    // 'daily' | 'monthly' — CHECK enforced by Block 0070.
    testCount: integer("test_count").notNull().default(0),
    budgetCap: integer("budget_cap").notNull(),
    alert30FiredAt: timestamp("alert_30_fired_at", { withTimezone: true }),
    alert50FiredAt: timestamp("alert_50_fired_at", { withTimezone: true }),
    alert80FiredAt: timestamp("alert_80_fired_at", { withTimezone: true }),
    hardStopFiredAt: timestamp("hard_stop_fired_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      columns: [table.capabilitySlug, table.windowStart, table.windowKind],
    }),
    index("capability_budget_counters_window_idx").on(
      table.windowKind,
      table.windowStart,
    ),
  ],
);

// ─── Vendor Control Tower ──────────────────────────────────────────────────
// Account-level billing/allowance state. This is deliberately separate from
// source_health: one vendor balance can govern several capabilities, and
// a healthy network endpoint can still refuse every authenticated request
// because its account has no credits left.
export const vendorAccounts = pgTable("vendor_accounts", {
  providerName: text("provider_name").primaryKey(),
  displayName: text("display_name").notNull(),
  billingModel: text("billing_model").notNull(),
  planName: text("plan_name"),
  currency: varchar("currency", { length: 3 }),
  paymentMethod: text("payment_method"),
  monitorMode: text("monitor_mode").notNull(),
  status: text("status").notNull().default("unknown"),
  statusReason: text("status_reason"),
  includedUnits: integer("included_units"),
  usedUnits: integer("used_units"),
  remainingUnits: integer("remaining_units"),
  overageUnits: integer("overage_units"),
  usageUnit: text("usage_unit"),
  lowBalanceThresholdUnits: integer("low_balance_threshold_units"),
  resetAt: timestamp("reset_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  consecutiveCheckFailures: integer("consecutive_check_failures").notNull().default(0),
  lastError: text("last_error"),
  metadata: jsonb("metadata").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const vendorCapabilityDependencies = pgTable(
  "vendor_capability_dependencies",
  {
    providerName: text("provider_name")
      .notNull()
      .references(() => vendorAccounts.providerName),
    capabilitySlug: text("capability_slug")
      .notNull()
      .references(() => capabilities.slug),
    dependencyKind: text("dependency_kind").notNull().default("required"),
    unitsPerExecution: decimal("units_per_execution", { precision: 12, scale: 3 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.providerName, table.capabilitySlug] }),
    index("vendor_capability_dependencies_slug_idx").on(table.capabilitySlug),
  ],
);

// Saves the exact capability state the tower replaced. Restoration only
// happens while the tower's own suspension marker is still present, so a
// later quality/legal quarantine cannot be accidentally undone by a balance
// refill.
export const vendorCapabilitySuspensions = pgTable(
  "vendor_capability_suspensions",
  {
    providerName: text("provider_name")
      .notNull()
      .references(() => vendorAccounts.providerName),
    capabilitySlug: text("capability_slug")
      .notNull()
      .references(() => capabilities.slug),
    previousLifecycleState: text("previous_lifecycle_state").notNull(),
    previousVisible: boolean("previous_visible").notNull(),
    previousX402Enabled: boolean("previous_x402_enabled").notNull(),
    suspensionMarker: text("suspension_marker").notNull(),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }).notNull().defaultNow(),
    restoreAfter: timestamp("restore_after", { withTimezone: true }),
    restoredAt: timestamp("restored_at", { withTimezone: true }),
    restoreError: text("restore_error"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.providerName, table.capabilitySlug] }),
    index("vendor_capability_suspensions_active_idx")
      .on(table.restoredAt)
      .where(sql`${table.restoredAt} IS NULL`),
  ],
);

export const vendorSolutionSuspensions = pgTable(
  "vendor_solution_suspensions",
  {
    providerName: text("provider_name")
      .notNull()
      .references(() => vendorAccounts.providerName),
    solutionSlug: text("solution_slug")
      .notNull()
      .references(() => solutions.slug),
    previousIsActive: boolean("previous_is_active").notNull(),
    previousX402Enabled: boolean("previous_x402_enabled").notNull(),
    suspensionMarker: text("suspension_marker").notNull(),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }).notNull().defaultNow(),
    restoreAfter: timestamp("restore_after", { withTimezone: true }),
    restoredAt: timestamp("restored_at", { withTimezone: true }),
    restoreError: text("restore_error"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.providerName, table.solutionSlug] }),
    index("vendor_solution_suspensions_active_idx")
      .on(table.restoredAt)
      .where(sql`${table.restoredAt} IS NULL`),
  ],
);

// ─── digest_snapshots ───────────────────────────────────────────────────────
// Private delivery snapshots; never exposed through public health events.
export const businessSummaryDeliveries = pgTable("business_summary_deliveries", {
  reportDay: date("report_day").primaryKey(),
  payload: jsonb("payload").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
});

// Daily digest data snapshots for delta computation
export const digestSnapshots = pgTable("digest_snapshots", {
  id: uuid("id").defaultRandom().primaryKey(),
  snapshotDate: date("snapshot_date").notNull().unique(),
  data: jsonb("data").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ─── ee_directors ───────────────────────────────────────────────────────────
// Estonian directors/representatives cache. Daily ingest of the RIK Ariregister
// CC BY 4.0 open-data dump (`kaardile_kantud_isikud.json.zip`) — see
// `apps/api/src/jobs/ingest-ee-directors.ts`. Primary key is `kirje_id` from
// upstream (unique per registry-card filing). PIDs are redacted by RIK at
// source since 2024-11-01; the hashed UUID lands in `isikukood_hash`. Names
// + roles + start/end dates are retained.
export const eeDirectors = pgTable(
  "ee_directors",
  {
    kirjeId: integer("kirje_id").primaryKey(),
    entityRegCode: text("entity_reg_code").notNull(),
    personType: text("person_type").notNull(), // 'F' (natural) | 'J' (legal entity)
    roleCode: text("role_code").notNull(), // JUHL, NOOK, PROK, LIK, etc.
    roleText: text("role_text").notNull(), // localised label, e.g. "Juhatuse liige"
    firstName: text("first_name"),
    lastName: text("last_name"), // also business name when person_type='J'
    isikukoodHash: text("isikukood_hash"),
    foreignCode: text("foreign_code"),
    foreignCountryCode: text("foreign_country_code"),
    foreignCountryText: text("foreign_country_text"),
    addressText: text("address_text"),
    addressCountryCode: text("address_country_code"),
    startDate: date("start_date"),
    endDate: date("end_date"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("ee_directors_entity_idx").on(table.entityRegCode),
    index("ee_directors_last_synced_idx").on(table.lastSyncedAt),
  ],
);

// ─── ee_directors_sync ──────────────────────────────────────────────────────
// Single-row marker for the EE directors ingest. Tracks the upstream
// `Last-Modified` header so the ingest can skip when there's no new data.
// `id = 1` is the only valid row (CHECK constraint enforced by the migration).
export const eeDirectorsSync = pgTable("ee_directors_sync", {
  id: integer("id").primaryKey(),
  lastModifiedUpstream: text("last_modified_upstream"),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
  rowCount: integer("row_count"),
});

// ─── cy_directors ───────────────────────────────────────────────────────────
// Cyprus directors/officers cache. Monthly ingest of the data.gov.cy DRCOR
// open-data CSV (`organisation_officials_83.csv`, CC BY 4.0) — see
// `apps/api/src/jobs/ingest-cy-directors.ts`. DRCOR publishes no stable per-row
// identifier, so the natural composite key is (entity_reg_code,
// person_or_organisation_name, official_position). The CSV does NOT include
// per-row appointment/cessation dates — all rows are treated as currently-active
// per the snapshot semantics of the upstream file. Greek role labels are stored
// verbatim plus a normalized English `role_standardized` for handler ergonomics.
export const cyDirectors = pgTable(
  "cy_directors",
  {
    entityRegCode: text("entity_reg_code").notNull(),
    personOrOrganisationName: text("person_or_organisation_name").notNull(),
    officialPosition: text("official_position").notNull(),
    organisationName: text("organisation_name"),
    organisationTypeCode: text("organisation_type_code"),
    organisationType: text("organisation_type"),
    roleStandardized: text("role_standardized").notNull(),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      columns: [
        table.entityRegCode,
        table.personOrOrganisationName,
        table.officialPosition,
      ],
    }),
    index("cy_directors_entity_idx").on(table.entityRegCode),
    index("cy_directors_last_synced_idx").on(table.lastSyncedAt),
  ],
);

// ─── cy_directors_sync ──────────────────────────────────────────────────────
// Single-row marker for the CY directors ingest. Tracks the upstream
// `Last-Modified` header so the weekly ingest can skip when the monthly
// DRCOR refresh hasn't fired yet. `id = 1` only (CHECK constraint).
export const cyDirectorsSync = pgTable("cy_directors_sync", {
  id: integer("id").primaryKey(),
  lastModifiedUpstream: text("last_modified_upstream"),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
  rowCount: integer("row_count"),
});

// ─── discovery_hits ─────────────────────────────────────────────────────────
// Channel attribution (migration 0081): one row per discovery-surface fetch
// (/x402/catalog, /.well-known/x402.json, agent-card, llms.txt). src_tag
// comes from tagged directory-submission URLs (?src=bazaar). ip_hash is
// DAILY-salted (cross-day correlation deliberately impossible); 90-day
// retention via db-retention RULES. Read only by the attribution rollup.
export const discoveryHits = pgTable(
  "discovery_hits",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    endpoint: text("endpoint").notNull(),
    srcTag: text("src_tag"),
    ua: text("ua"),
    ipHash: text("ip_hash"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("discovery_hits_created_at_idx").on(table.createdAt),
    index("discovery_hits_src_tag_idx").on(table.srcTag).where(sql`src_tag IS NOT NULL`),
  ],
);

// ─── wallet_reservations (WP3) ──────────────────────────────────────────────
//
// The durable record that makes a charge recoverable after a crash.
//
// The async /v1/do path debits, commits, answers 202, then executes in an
// in-memory promise whose catch block holds the only refund. A SIGKILL between
// the commit and that catch — an OOM, a container replacement — strands the
// charge: the customer stays debited, the transaction stays 'executing', and
// nothing in the codebase ever transitions it. Production is holding 11 such
// rows, the oldest from 2026-04-07.
//
// A row here is the intent, written in the SAME transaction as the debit. It
// outlives the process, so a reconciler can find what the crash abandoned and
// release it. The money movement itself is unchanged and still flows through
// the wallet service (WP2) — this table records WHY it moved and whether that
// movement is still provisional.
//
// State machine, one terminal state per reservation:
//
//     reserved ──▶ executing ──▶ captured
//          ╰────────────┴──────▶ released
//
// Transitions are conditional UPDATEs predicated on the expected current
// state, so a duplicate capture or release is a no-op rather than a second
// money movement — the idempotency the master plan asks for, enforced by the
// database rather than by callers remembering.
export const walletReservations = pgTable(
  "wallet_reservations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    walletId: uuid("wallet_id")
      .notNull()
      .references(() => wallets.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    /** Always positive. The direction is implied by the state. */
    amountCents: integer("amount_cents").notNull(),
    /** reserved | executing | captured | released */
    state: varchar("state", { length: 16 }).notNull().default("reserved"),
    /** debit (legacy async/solutions) or hold (sync: debit only on capture). */
    mode: varchar("mode", { length: 8 }).notNull().default("debit"),
    apiKeyId: uuid("api_key_id"),
    /** The execution this reservation is holding funds for. */
    transactionId: uuid("transaction_id"),
    /**
     * When this reservation stops being plausibly in-flight. The reconciler
     * releases anything still non-terminal past it. Stored rather than derived
     * so a long-running capability can be given a longer window without
     * changing the reconciler.
     */
    deadlineAt: timestamp("deadline_at", { withTimezone: true }).notNull(),
    /** Why it reached its terminal state — set on capture and release. */
    terminalReason: text("terminal_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // The reconciler's only query: non-terminal rows past their deadline.
    index("wallet_reservations_state_deadline_idx").on(
      table.state,
      table.deadlineAt,
    ),
    index("wallet_reservations_wallet_id_idx").on(table.walletId),
    // One reservation per execution. Without this a retry could open a second
    // hold against the same transaction and the reconciler would release both.
    uniqueIndex("wallet_reservations_transaction_id_unique")
      .on(table.transactionId)
      .where(sql`transaction_id IS NOT NULL`),
  ],
);

// ─── batch_orders ────────────────────────────────────────────────────────────
// POST /v1/do/batch (block 0135). Written once when the batch's holds are
// taken and never updated: each item's outcome lives on its hold in
// wallet_reservations and the transaction that hold links to.
export const batchOrders = pgTable(
  "batch_orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id),
    apiKeyId: uuid("api_key_id"),
    capabilityId: uuid("capability_id").notNull().references(() => capabilities.id),
    idempotencyKey: varchar("idempotency_key", { length: 255 }),
    idempotencyFingerprint: varchar("idempotency_fingerprint", { length: 64 }).notNull(),
    itemCount: integer("item_count").notNull(),
    unitPriceCents: integer("unit_price_cents").notNull(),
    quotedTotalCents: integer("quoted_total_cents").notNull(),
    maxTotalPriceCents: integer("max_total_price_cents").notNull(),
    /** One hold per item, in input order. */
    itemReservationIds: jsonb("item_reservation_ids").$type<string[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("batch_orders_user_idempotency_key_unique")
      .on(table.userId, table.idempotencyKey)
      .where(sql`idempotency_key IS NOT NULL`),
  ],
);

// ─── capability_invocations ──────────────────────────────────────────────────
// WP9 — what a capability invocation actually DID, recorded once, as a fact.
//
// Distinct from `transactions` on purpose. A transaction is a BILLING artefact:
// it records a call the platform charged (or declined to charge) a customer for.
// An invocation is a QUALITY artefact: it records that a specific capability ran
// and how it went. For a direct /v1/do call the two coincide, which is why the
// quality floor got away with joining `transactions ON capability_id` for so
// long. For a solution step they do not coincide at all — a bundle writes ONE
// transaction with `capability_id = NULL` and buries its step results in an
// `output.steps` JSONB blob, so every capability invoked inside a bundle was
// invisible to the floor. 694 such rows exist in production; 126 sub-calls in a
// 30-day window had no per-capability record anywhere.
//
// Deliberately carries NO customer content — no inputs, no outputs, no error
// strings. Only the canonical ExecutionOutcome verdict (lib/execution-outcome.ts,
// WP4) plus enough context to know which rail produced it. That is what lets
// this table outlive the 90-day content redaction without holding anything the
// redaction exists to remove.
export const capabilityInvocations = pgTable(
  "capability_invocations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    capabilitySlug: text("capability_slug").notNull(),
    // Which serving path produced this: wallet | x402 | solution_step |
    // harness | onboarding. Not derivable from the other columns — a solution
    // step and a direct call can share every other field.
    rail: text("rail").notNull(),
    // The guarded-executor InvocationContext kind that authorised the call:
    // customer_paid | internal_test | health_probe | ci. The floor counts only
    // customer_paid.
    //
    // Note what this does NOT currently buy. Every live write site hardcodes
    // customer_paid, because the internal test harness invokes executors
    // in-process rather than over /v1/do and so writes no facts at all. The
    // harness exclusion therefore still rests on the email-pattern list, as it
    // did before WP9. The column earns its place the moment any non-customer
    // path starts recording — but it is not what keeps the harness out today,
    // and an earlier version of this comment said it was.
    contextKind: text("context_kind").notNull(),
    // Set when rail = 'solution_step'. The bundle this invocation served.
    // The id, not the slug: it is the durable key (slugs get renamed), it needs
    // no lookup on the execution path, and `solutions` is one join away for
    // anyone who wants the name.
    solutionId: uuid("solution_id"),
    // The billing row this invocation belongs to, when one exists. Nullable by
    // design: solution steps share their parent's transaction, and some rails
    // (dry-run, gate refusals) produce a fact with no transaction at all.
    transactionId: uuid("transaction_id"),
    // Who called. Nullable: x402 callers have no account, and neither do
    // anonymous free-tier callers. Recorded so the floor can apply the SAME
    // internal-account exclusion it already applies to transactions, from the
    // same canonical email-pattern list, rather than this table inventing a
    // second notion of "internal".
    //
    // Precisely what the harness does, because two comments in this PR
    // previously contradicted each other about it and review was right to call
    // that out. `lib/test-runner.ts` invokes executors IN-PROCESS via
    // getExecutor and then INSERTs its own transaction row directly
    // (test-runner.ts:1875), carrying a capability_id and the system account.
    // It never calls /v1/do and never calls recordInvocation. So it accounts
    // for ~98% of `transactions` — about 10k rows a day — and for zero facts.
    //
    // The consequence for this column: it is not what keeps harness traffic out
    // of the floor today, because none of it arrives here. It is what keeps the
    // NEXT non-customer writer out, and it is what makes the fact-versus-billing
    // volume cross-check compare like with like, since the transaction side has
    // to exclude those 10k rows explicitly.
    userId: uuid("user_id"),
    // Whether this call was served under the free tier. Anonymous zero-cost
    // traffic is the cheapest way to fabricate failures against a capability,
    // so the floor excludes it (review H-1). Recorded per call rather than read
    // from `capabilities.is_free_tier`, because an AUTHENTICATED caller of a
    // free-tier capability gets normal treatment and is not free-tier traffic.
    isFreeTier: boolean("is_free_tier").notNull().default(false),
    // ── The canonical WP4 verdict, persisted rather than recomputed ──────────
    success: boolean("success").notNull(),
    failureClass: text("failure_class"),
    fault: text("fault"),
    billable: boolean("billable").notNull(),
    countsAgainstCapability: boolean("counts_against_capability").notNull(),
    latencyMs: integer("latency_ms").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    // The floor's read: one capability, one window, newest first.
    bySlugTime: index("capability_invocations_slug_created_idx").on(
      table.capabilitySlug,
      table.createdAt,
    ),
    // Reserved. NO rail populates transaction_id today -- every live call site
    // omits it, so the column is null for 100% of writes and this index is
    // currently dead. It is kept rather than dropped because the linkage is the
    // natural way to answer "what did this bundle actually run?", and adding
    // the index later costs a migration; but the honest statement is that the
    // question is not answerable yet. Review found the previous wording
    // asserting the linkage as delivered.
    byTransaction: index("capability_invocations_transaction_idx").on(
      table.transactionId,
    ),
    // Serves the floor's epoch probe (MIN(created_at)) and retention pruning.
    // Declared because block 0101 creates it: the migration owns this table's
    // DDL, but a schema that lists two of three indexes is a declaration that
    // is already wrong, and drizzle-kit would propose dropping the third.
    byCreated: index("capability_invocations_created_idx").on(table.createdAt),
  }),
);

// ─── WP10: the durable job coordinator ──────────────────────────────────────
//
// One row per named recurring job. This table owns a fact that used to live
// nowhere durable: *when is this job next due*.
//
// Before WP10 that fact lived in a `setTimeout`/`setInterval` closure, which
// is destroyed and rebuilt on every process start. Measured on production
// over the seven days to 2026-08-23: the median gap between process starts
// was 1.0 hour, so the `setInterval` arm of every job declared at 6h/24h/7d
// was effectively unreachable — the *only* arm that ever fired was the
// startup delay. A job's real cadence was therefore the deploy cadence.
// quality-floor, declared daily, ran 51 times in seven days; the weekly
// health sweep ran 141 times in 17.6 days, 56x its declared frequency.
//
// `next_run_at` is deliberately NOT reset at boot. Registration reconciles
// `interval_ms` from code (code owns recurrence) and leaves `next_run_at`
// alone (the table owns the schedule), clamping it down only when a shorter
// interval makes the stored value unreachable.
export const jobSchedule = pgTable("job_schedule", {
  /** Stable job name, chosen by the caller. Primary key: one row per job. */
  jobName: varchar("job_name", { length: 64 }).primaryKey(),
  /** Recurrence, reconciled from code at every registration. */
  intervalMs: bigint("interval_ms", { mode: "number" }).notNull(),
  /** THE fact. A job is due when this is <= now(). Survives restarts. */
  nextRunAt: timestamp("next_run_at", { withTimezone: true }).notNull(),
  /** Non-null while a runner holds the job. Cleared on release. */
  leaseOwner: varchar("lease_owner", { length: 64 }),
  /** Deadline. A crashed holder's lease expires and the job becomes claimable. */
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  lastStartedAt: timestamp("last_started_at", { withTimezone: true }),
  lastFinishedAt: timestamp("last_finished_at", { withTimezone: true }),
  /** 'ok' | 'error' | 'recovered' — the last terminal outcome. */
  lastOutcome: varchar("last_outcome", { length: 16 }),
  /** Truncated failure message from the last errored run. */
  lastError: text("last_error"),
  /** Drives retry backoff. Reset to 0 on success. */
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── Execution receipts (strale.execution.v1) ───────────────────────────────
//
// Phase 4 of the execution-receipt design. Spec:
// docs/design/execution-receipt/PHASE-2-SPEC.md.

/**
 * Content-addressed, INSERT-ONLY snapshots of the declaration in force at
 * execution time.
 *
 * The problem this exists for: the executor reads `capabilities`, which is a
 * MUTABLE row that four scripts write to (`sync-manifest-canonical-to-db.ts`,
 * `sync-manifest-text-to-db.ts`, `sweep-manifest-drift.ts`, `onboard.ts`).
 * Hashing that row later would prove what the declaration says TODAY, not what
 * it said when the call ran — so a receipt derived from it would assert
 * something nobody measured.
 *
 * Immutability is structural, not conventional:
 *   - the digest IS the primary key, and it is a function of `snapshot`, so a
 *     snapshot cannot change without changing its own identity;
 *   - a BEFORE UPDATE trigger refuses every update (migration 0106);
 *   - a BEFORE DELETE trigger refuses every delete, so generic retention gets
 *     a loud error rather than a row count;
 *   - `db-retention.ts` is asserted never to list this table.
 *
 * Deleting a snapshot makes every receipt that references it unverifiable, with
 * no error anywhere. That is why the refusal is in the database.
 */
export const executionManifestSnapshots = pgTable("execution_manifest_snapshots", {
  /** `sha256:<64 hex>` over the domain-tagged RFC 8785 bytes of `snapshot`. */
  digest: varchar("digest", { length: 71 }).primaryKey(),
  /** 'capability' | 'solution' */
  subjectKind: varchar("subject_kind", { length: 16 }).notNull(),
  subjectSlug: text("subject_slug").notNull(),
  /** The exact normalized declaration these bytes were taken over. */
  snapshot: jsonb("snapshot").notNull(),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── Async jobs: file output and completion callbacks (portfolio 2.11) ──────
//
// An async /v1/do execution is a `transactions` row (DEC-22); these two tables
// hang off it. Created by startup-migration block 0136.

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

/**
 * A file an async execution produced. Bytes live in Postgres (Strale has no
 * object store; sizes are capped in lib/jobs/files.ts) and are served only via
 * a signed, expiring URL. Customer content: deleted with its transaction's
 * content redaction, at the latest PII_RETENTION_DAYS after creation.
 */
export const jobFiles = pgTable(
  "job_files",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    transactionId: uuid("transaction_id").notNull().references(() => transactions.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    name: text("name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    data: bytea("data").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("job_files_transaction_id_idx").on(table.transactionId),
    // The retention purge's age predicate.
    index("job_files_created_at_idx").on(table.createdAt),
  ],
);

/**
 * One completion callback per async execution that asked for one. Delivery is
 * signed, retried with backoff and bounded (lib/jobs/callbacks.ts).
 */
export const jobCallbacks = pgTable(
  "job_callbacks",
  {
    transactionId: uuid("transaction_id").primaryKey().references(() => transactions.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    url: text("url").notNull(),
    /** pending (delivered once the job is terminal) | delivered | failed */
    state: varchar("state", { length: 16 }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    lastStatusCode: integer("last_status_code"),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  },
  (table) => [
    index("job_callbacks_due_idx").on(table.state, table.nextAttemptAt),
  ],
);

// ─── Check a list ───────────────────────────────────────────────────────────
//
// A file a buyer uploaded and one row per distinct value in its chosen column.
// Each row, or group of up to `per_call` rows, is an ordinary wallet call through
// POST /v1/do (lib/lists/runner.ts), billed under the key `list:<list>:<call_no>`,
// so it can be charged once. What it cost stands on its transaction and nowhere else.
//
// `content`, `column_name`, `value`, `cells` and `error` are the customer's
// own data. They are cleared seven days after upload, or as soon as the buyer
// deletes the list, and so are the values on the calls' transactions
// (lib/lists/purge.ts). A list uploaded with an Idempotency-Key then leaves a row
// without content, so a late repeat of that upload cannot be charged again.
// Nothing is written here while CHECK_A_LIST_LIVE is 0.
export const checkLists = pgTable(
  "check_lists",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id),
    /** The key that uploaded it; null for the primary key. Its checks bill under it. */
    apiKeyId: uuid("api_key_id"),
    capabilitySlug: varchar("capability_slug", { length: 128 }).notNull(),
    /** quoted | running | stopped | done */
    status: varchar("status", { length: 16 }).notNull().default("quoted"),
    stopReason: varchar("stop_reason", { length: 48 }),
    /** Why a running list is paused until `not_before`. */
    waitReason: varchar("wait_reason", { length: 48 }),
    notBefore: timestamp("not_before", { withTimezone: true }),
    /** The file as text; null once cleared. */
    content: text("content"),
    columnName: varchar("column_name", { length: 120 }),
    delimiter: varchar("delimiter", { length: 1 }).notNull(),
    hasHeader: boolean("has_header").notNull(),
    columnIndex: integer("column_index").notNull(),
    rowCount: integer("row_count").notNull(),
    valueRows: integer("value_rows").notNull(),
    /** Distinct values: the number of rows in check_list_items. */
    checkCount: integer("check_count").notNull(),
    /** Most values one call takes. */
    perCall: integer("per_call").notNull(),
    /** The tool's price for one call when the file was priced; a call never pays more. */
    priceCents: integer("price_cents").notNull(),
    /** How many of its calls, the first ones, were priced as free monthly calls. They are never charged. */
    freeCalls: integer("free_calls").notNull().default(0),
    /** SHA-256 of the upload's Idempotency-Key. */
    idempotencyHash: varchar("idempotency_hash", { length: 64 }),
    requestHash: varchar("request_hash", { length: 64 }),
    lastClaimedAt: timestamp("last_claimed_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("check_lists_user_idx").on(table.userId, table.createdAt),
    index("check_lists_expiry_idx").on(table.expiresAt),
    uniqueIndex("check_lists_one_running_unique").on(table.userId).where(sql`status = 'running'`),
    uniqueIndex("check_lists_idempotency_unique").on(table.userId, table.idempotencyHash).where(sql`idempotency_hash IS NOT NULL`),
  ],
);

export const checkListItems = pgTable(
  "check_list_items",
  {
    listId: uuid("list_id").notNull().references(() => checkLists.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    /** The call that checks it, from 1. */
    callNo: integer("call_no").notNull(),
    value: text("value"),
    /** The website the call goes to, so no site gets more than one at a time. */
    site: varchar("site", { length: 253 }),
    /** queued | running | done | failed */
    state: varchar("state", { length: 16 }).notNull().default("queued"),
    outcome: varchar("outcome", { length: 48 }),
    /** The added cells of the download. */
    cells: jsonb("cells").$type<string[] | null>(),
    error: text("error"),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ name: "check_list_items_pkey", columns: [table.listId, table.position] }),
    index("check_list_items_running_idx").on(table.claimedAt).where(sql`state = 'running'`),
    index("check_list_items_site_idx").on(table.claimedAt).where(sql`site IS NOT NULL`),
  ],
);

// ─── Paid recurring monitors (DEC-20261220-B layer 2) ───────────────────────
//
// A monitor is an existing tool, a fixed input and an interval. Each run is an
// ordinary wallet call through POST /v1/do (lib/monitors/dispatch.ts), so the
// wallet hold, the hourly spend cap, key policies, idempotency and the audit
// trail are the ones every call gets. Design:
// docs/strategy/2026-12-22-paid-monitors-design.md. Dark-launched behind
// STRALE_MONITORS_ENABLED.
//
// `inputs` and `last_snapshot` are the only content the monitor holds; both
// are cleared when the monitor is deleted. Run rows carry no tool output, only
// which watched fields changed; the output lives on the run's transaction row
// and is redacted with it at 90 days.
export const monitors = pgTable(
  "monitors",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id),
    /** The key that created it; null for the primary key. Runs bill under it. */
    apiKeyId: uuid("api_key_id"),
    capabilitySlug: varchar("capability_slug", { length: 128 }).notNull(),
    inputs: jsonb("inputs").$type<Record<string, unknown> | null>(),
    name: varchar("name", { length: 120 }),
    intervalSeconds: integer("interval_seconds").notNull(),
    /** The tool's price when the monitor was created; a run never pays more. */
    maxPriceCents: integer("max_price_cents").notNull(),
    /** Most this monitor may be billed in one calendar month (UTC). */
    monthlyCapCents: integer("monthly_cap_cents").notNull(),
    webhookUrl: text("webhook_url"),
    /** active | paused | deleted */
    status: varchar("status", { length: 16 }).notNull().default("active"),
    pauseReason: varchar("pause_reason", { length: 48 }),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    nextRunAt: timestamp("next_run_at", { withTimezone: true }).notNull(),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    /** Watched fields of the last successful run, for change detection. */
    lastSnapshot: jsonb("last_snapshot").$type<Record<string, unknown> | null>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("monitors_due_idx").on(table.status, table.nextRunAt),
    index("monitors_user_idx").on(table.userId),
  ],
);

export const monitorRuns = pgTable(
  "monitor_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    monitorId: uuid("monitor_id").notNull().references(() => monitors.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    /** The slot this run is for. One run per (monitor, slot), ever. */
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }).notNull(),
    /** Sent to /v1/do, so a re-dispatch after a crash replays, never re-charges. */
    idempotencyKey: varchar("idempotency_key", { length: 255 }).notNull(),
    /** dispatching | completed | failed | skipped */
    state: varchar("state", { length: 16 }).notNull(),
    outcome: varchar("outcome", { length: 48 }),
    transactionId: uuid("transaction_id"),
    httpStatus: integer("http_status"),
    /** Counted against the monthly cap while the run is dispatching. */
    reservedCents: integer("reserved_cents").notNull().default(0),
    /** What the wallet was actually charged: the tool price on success, else 0. */
    billedCents: integer("billed_cents").notNull().default(0),
    /** Names of watched fields that differ from the previous successful run. */
    changedFields: jsonb("changed_fields").$type<string[] | null>(),
    /** monitor.changed | monitor.paused, when a webhook is due for this run. */
    alertEvent: varchar("alert_event", { length: 32 }),
    /** none | pending | delivered | failed */
    alertState: varchar("alert_state", { length: 16 }).notNull().default("none"),
    alertAttempts: integer("alert_attempts").notNull().default(0),
    alertNextAttemptAt: timestamp("alert_next_attempt_at", { withTimezone: true }),
    alertLastStatusCode: integer("alert_last_status_code"),
    alertLastError: text("alert_last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("monitor_runs_monitor_slot_unique").on(table.monitorId, table.scheduledFor),
    index("monitor_runs_state_idx").on(table.state, table.createdAt),
    index("monitor_runs_alert_due_idx").on(table.alertState, table.alertNextAttemptAt),
  ],
);

// ─── Monthly plans (off by default, STRALE_PLANS_ENABLED) ───────────────────
//
// Stripe is the source of truth; these rows are what we last read from it
// (lib/plans/record.ts). What an account may use is worked out from its paid
// invoices (lib/plans/entitlement.ts), never from a subscription's status.
// Created by startup-migration block 0220.

/** The Stripe customer an account buys plans with. Separate from the one auto top-up uses. */
export const planCustomers = pgTable("plan_customers", {
  userId: uuid("user_id").primaryKey().references(() => users.id),
  stripeCustomerId: varchar("stripe_customer_id", { length: 255 }).notNull().unique("plan_customers_stripe_customer_id_unique"),
  /** Held while one request talks to Stripe about a new checkout, so two cannot sell two plans. */
  checkoutClaimedAt: timestamp("checkout_claimed_at", { withTimezone: true }),
  /** Last time the account's plan was read from Stripe on request, not by a webhook. */
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const planSubscriptions = pgTable(
  "plan_subscriptions",
  {
    stripeSubscriptionId: varchar("stripe_subscription_id", { length: 255 }).primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id),
    /** The plan the next invoice is for. What is paid for now is on the invoice. */
    planKey: varchar("plan_key", { length: 32 }),
    /** Stripe's own word: active, past_due, unpaid, canceled, … */
    status: varchar("status", { length: 32 }),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    /** Counted up before each read from Stripe; a read is written only if no later one was. */
    readSeq: integer("read_seq").notNull().default(0),
    appliedSeq: integer("applied_seq").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("plan_subscriptions_user_idx").on(table.userId)],
);

/** One row per paid invoice, ever: the primary key is what gives a month's allowance exactly once. */
export const planInvoices = pgTable(
  "plan_invoices",
  {
    stripeInvoiceId: varchar("stripe_invoice_id", { length: 255 }).primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id),
    stripeSubscriptionId: varchar("stripe_subscription_id", { length: 255 }).notNull(),
    planKey: varchar("plan_key", { length: 32 }).notNull(),
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    amountPaidCents: integer("amount_paid_cents").notNull(),
    /** Wallet credit this invoice added (ledger type plan_credit, keyed on the invoice id). */
    creditCents: integer("credit_cents").notNull(),
    stripePaymentIntentId: varchar("stripe_payment_intent_id", { length: 255 }),
    /** Set when the payment was refunded in full or disputed: the month no longer counts. */
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    /** The refund and dispute events already handled, so a redelivery takes nothing more. */
    handledReversals: jsonb("handled_reversals").$type<string[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("plan_invoices_user_period_idx").on(table.userId, table.periodEnd),
    index("plan_invoices_payment_intent_idx").on(table.stripePaymentIntentId),
  ],
);

// ─── Looking after websites (off by default, STRALE_PLANS_ENABLED) ──────────
//
// A check updates the site's one row; a finished day becomes one care_days row
// (lib/site-care/checks.ts). Created by startup-migration block 0221.

export const careSites = pgTable(
  "care_sites",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id),
    url: text("url").notNull(),
    name: varchar("name", { length: 120 }),
    /** What the customer chose; the plan's shortest interval applies on top. */
    checkMinutes: integer("check_minutes").notNull(),
    alerts: boolean("alerts").notNull().default(true),
    /** new | up | down. "down" only after a second failed check. */
    status: varchar("status", { length: 8 }).notNull().default("new"),
    statusSince: timestamp("status_since", { withTimezone: true }),
    /** The first failed check of the current run of failures. */
    failingSince: timestamp("failing_since", { withTimezone: true }),
    nextCheckAt: timestamp("next_check_at", { withTimezone: true }).notNull().defaultNow(),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastStatusCode: integer("last_status_code"),
    lastResponseMs: integer("last_response_ms"),
    lastReason: text("last_reason"),
    /** Why the site could not be checked at all, when the customer can do something about it. */
    problem: text("problem"),
    /** The owner has been told it is down and not yet that it is up. */
    toldDown: boolean("told_down").notNull().default(false),
    downToldAt: timestamp("down_told_at", { withTimezone: true }),
    /** The running UTC day; its counters move to care_days when it is over. */
    day: date("day").notNull().default(sql`(now() AT TIME ZONE 'UTC')::date`),
    dayChecks: integer("day_checks").notNull().default(0),
    dayWatchedSeconds: integer("day_watched_seconds").notNull().default(0),
    dayDownSeconds: integer("day_down_seconds").notNull().default(0),
    nextCertificateAt: timestamp("next_certificate_at", { withTimezone: true }).notNull().defaultNow(),
    certificateCheckedAt: timestamp("certificate_checked_at", { withTimezone: true }),
    certificateValidTo: timestamp("certificate_valid_to", { withTimezone: true }),
    /** The certificate (by its end) the owner was last told about, and at how many days left. */
    certificateToldTo: timestamp("certificate_told_to", { withTimezone: true }),
    certificateToldStage: integer("certificate_told_stage"),
    nextHealthAt: timestamp("next_health_at", { withTimezone: true }).notNull().defaultNow(),
    /** The last weekly check (WeeklyCheck in lib/site-care/checks.ts). */
    health: jsonb("health"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("care_sites_user_url_unique").on(table.userId, table.url)],
);

export const careDays = pgTable(
  "care_days",
  {
    siteId: uuid("site_id").notNull().references(() => careSites.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    checks: integer("checks").notNull(),
    watchedSeconds: integer("watched_seconds").notNull(),
    downSeconds: integer("down_seconds").notNull(),
  },
  (table) => [primaryKey({ columns: [table.siteId, table.day] })],
);

/** Who gets the alerts (lib/site-care/confirm-email.ts). On the account, so it outlives any one website. */
export const careAccounts = pgTable("care_accounts", {
  userId: uuid("user_id").primaryKey().references(() => users.id),
  /** Null until the owner has sent back a code from that address. No alert is queued or sent before. */
  emailConfirmedAt: timestamp("email_confirmed_at", { withTimezone: true }),
  /** SHA-256 hex of the last code sent. */
  codeHash: varchar("code_hash", { length: 64 }),
  codeExpiresAt: timestamp("code_expires_at", { withTimezone: true }),
  codeDay: date("code_day"),
  codesToday: integer("codes_today").notNull().default(0),
  /** Alert mails on `mail_day` (UTC), for the limit per account. */
  mailDay: date("mail_day"),
  mailsToday: integer("mails_today").notNull().default(0),
});

export const careAlerts = pgTable(
  "care_alerts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    siteId: uuid("site_id").notNull().references(() => careSites.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id),
    /** down | up | certificate */
    kind: varchar("kind", { length: 16 }).notNull(),
    detail: jsonb("detail").notNull(),
    /** pending | sent | expired */
    state: varchar("state", { length: 16 }).notNull().default("pending"),
    /** The email it goes out in, shared with the account's other alerts of that moment. */
    batchId: uuid("batch_id"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (table) => [
    index("care_alerts_site_idx").on(table.siteId, table.createdAt),
    index("care_alerts_due_idx").on(table.nextAttemptAt).where(sql`state = 'pending'`),
  ],
);
