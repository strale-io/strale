import { resolveSignupSource } from "../lib/signup-source.js";
import { STATIC_FACTS } from "../lib/platform-facts.js";
import { Hono } from "hono";
import { eq, sql, and, gte } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { users, transactions } from "../db/schema.js";
import { generateApiKey, hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { apiError } from "../lib/errors.js";
import { requirePrimaryKey, authMiddleware, getClientIp, hashIp } from "../lib/middleware.js";
import { rateLimitByIpDb } from "../lib/db-rate-limit.js";
import {
  DailySignupUsedError,
  dailySignupRefusal,
  reportDailySignupTaken,
  SignupLimitUnavailableError,
  signupUnavailable,
  takeDailySignup,
} from "../lib/signup-limit.js";
import { sendWebhook } from "../lib/webhook.js";
import { sendWelcomeEmail, sendRecoveryEmail } from "../lib/welcome-email.js";
import { getFreeTierSlugs } from "../lib/free-tier.js";
import { firstCallFor, getFirstCall } from "../lib/first-call.js";
import { getUpgradePrices, pricedExamples } from "../lib/do/upgrade.js";
import { MIN_TOPUP_CENTS } from "../lib/pricing-constants.js";
import { fireAndForget } from "../lib/fire-and-forget.js";
import {
  createAccount,
  emailIsRegistered,
  EmailAlreadyRegisteredError,
} from "../lib/account-service.js";
import { AccountAlreadyClosedError, closeAccount } from "../lib/close-account.js";
import {
  assessTrialGrant,
  MAX_NAME_LENGTH,
  trialRateBucket,
  PUBLIC_WITHHELD_MESSAGE,
  PUBLIC_WITHHELD_REASON,
  TRIAL_CREDITS_CENTS,
  type TrialAssessment,
} from "../lib/trial-eligibility.js";
import {
  issueRecoveryToken,
  redeemRecoveryToken,
  RECOVERY_TOKEN_TTL_MINUTES,
} from "../lib/key-recovery.js";
import type { AppEnv } from "../types.js";
import type { Context } from "hono";

export { TRIAL_CREDITS_CENTS };

// Cert-audit G7: ToS version recorded at signup. The value lives once, in
// STATIC_FACTS.tos_version_current, and terms-version.test.ts fails when it
// differs from the date the public Terms page shows (LAST_UPDATED), so a
// Terms change cannot ship while signups are stamped with the old version.
export const CURRENT_TOS_VERSION = STATIC_FACTS.tos_version_current;

/**
 * Paid calls the registration answer suggests. No price here: the answer shows
 * the live one (getUpgradePrices) and leaves out a tool that is not listed.
 */
const SIGNUP_PAID_EXAMPLES = [
  { slug: "sanctions-check", description: "Screen against sanctions lists", inputs: { name: "John Smith" } },
  { slug: "package-security-audit", description: "Audit an npm package for vulnerabilities", inputs: { name: "express" } },
];

export const authRoute = new Hono<AppEnv>();

// POST /v1/auth/register — Register new account
// No auth required. DEC-21: 3 req/min per IP (prevent account spam).
// F-0-002: DB-backed — survives Railway restart.
authRoute.post(
  "/register",
  rateLimitByIpDb({ windowSeconds: 60, max: 3, scope: "auth-register" }),
  async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.email !== "string" || !body.email.includes("@")) {
    return c.json(
      apiError("invalid_request", "A valid email address is required.", { fix: "Send 'email' as a valid, non-disposable address belonging to your operator.",
        field: "email",
      }),
      400,
    );
  }

  const email = body.email.trim().toLowerCase();
  const name =
    typeof body.name === "string" ? body.name.trim() || null : null;

  // `users.name` is varchar(255). Unchecked, an over-long value reaches the
  // INSERT and raises 22001, which is not a unique violation, so it propagates
  // as a 500 on what is plainly a 400. The email cap lives in the trial
  // authority; `name` never reaches it, so it is checked here.
  if (name !== null && name.length > MAX_NAME_LENGTH) {
    return c.json(
      apiError("invalid_request", `'name' must be at most ${MAX_NAME_LENGTH} characters.`, { fix: `Shorten 'name' to at most ${MAX_NAME_LENGTH} characters.`,
        field: "name",
      }),
      400,
    );
  }

  const db = getDb();

  // Fast path only. The authoritative duplicate check is the unique index,
  // enforced inside createAccount — this SELECT is a TOCTOU race on its own
  // and exists to answer the common case without attempting a write.
  if (await emailIsRegistered(db, email)) {
    return c.json(
      apiError("invalid_request", "An account with this email already exists.", { fix: "Request a new API key for this email with POST /v1/auth/recover." }),
      409,
    );
  }

  const clientIp = getClientIp(c);
  const signupIpHash = clientIp !== "unknown" ? hashIp(clientIp) : null;
  // WP11: the trial cap counts by /64 for IPv6, so it needs its own bucketed
  // hash. `users.signup_ip_hash` keeps hashing the exact address — it is an
  // existing abuse-investigation column and narrowing it would lose detail.
  // For IPv4 the two are identical by construction.
  const trialBucket = trialRateBucket(clientIp);
  const trialIpHash = trialBucket ? hashIp(trialBucket) : null;

  // WP11: one authority decides the trial, for both signup channels. This
  // path used to decide it by not asking — every registration got EUR 2.00
  // with no gate of any kind, which is how eight accounts behind one signup
  // IP each took the grant in May.
  const assessment = await assessTrialGrant(db, {
    email,
    ipHash: trialIpHash,
    channel: "register",
  });

  if (assessment.decision === "refuse") {
    return c.json(
      apiError("invalid_request", assessment.message, { fix: "Send 'email' as a valid, non-disposable address belonging to your operator.", reason: assessment.reason }),
      400,
    );
  }

  // WP11: user + wallet + opening grant + trial entitlement, one transaction.
  // Previously the user row committed on its own and the wallet followed in a
  // second transaction, so a failure between them left an account that owned
  // its email address and could never spend.
  let account;
  try {
    account = await createAccount(db, {
      email,
      name,
      ipHash: signupIpHash,
      trialIpHash,
      grantCents: assessment.decision === "grant" ? assessment.grantCents : 0,
      grantDescription: "Welcome trial credits",
      channel: "register",
      tosVersion: CURRENT_TOS_VERSION,
      signupSrc: resolveSignupSource(c.req, body),
    });
  } catch (err) {
    if (err instanceof EmailAlreadyRegisteredError) {
      return c.json(
        apiError("invalid_request", "An account with this email already exists.", { fix: "Request a new API key for this email with POST /v1/auth/recover." }),
        409,
      );
    }
    throw err;
  }

  const apiKey = account.apiKey;
  const user = { id: account.userId, email: account.email };

  // Fire-and-forget signup webhook
  const totalUsers = await db
    .select({ count: sql<string>`COUNT(*)` })
    .from(users);
  fireAndForget(
    () =>
      sendWebhook({
        event: "user.signup",
        user: {
          email: user.email,
          created_at: new Date().toISOString(),
        },
        stats: {
          total_users: Number(totalUsers[0]?.count ?? 0),
        },
      }),
    { label: "webhook-user-signup", context: { userId: user.id } },
  );

  // Fire-and-forget welcome email with API key
  fireAndForget(
    () => sendWelcomeEmail(user.email, apiKey, account.grantedCents),
    { label: "welcome-email-send", context: { userId: user.id } },
  );

  // Never throws: without a price list the answer has no paid examples.
  const paidExamples = pricedExamples(SIGNUP_PAID_EXAMPLES, await getUpgradePrices());
  const firstCall = await getFirstCall(db, apiKey);

  return c.json(
    {
      user_id: user.id,
      email: user.email,
      api_key: apiKey, // Shown once — store it safely
      // WP11: what the wallet was actually opened with. This field used to be
      // the TRIAL_CREDITS_CENTS constant, so it asserted a balance it never
      // read — correct only for as long as the grant was unconditional.
      wallet_balance_cents: account.grantedCents,
      // Present whenever nothing was granted, not only when the pre-check said
      // so. `assessTrialGrant` is advisory — the authoritative claim is the
      // UNIQUE index inside the transaction — so a concurrent signup for the
      // same address can withhold a grant the assessment expected to make.
      // Keying this block on the assessment alone would answer that caller
      // with a zero balance and no reason for it.
      ...(account.grantedCents === 0
        ? {
            trial_credits: {
              granted: false,
              // One undifferentiated reason. Registration does not verify the
              // mailbox, so anyone can register victim@corp.com and read this
              // field; `email_already_granted` would tell an unauthenticated
              // stranger that the address was once a Strale customer. The
              // specific reason is logged, not returned.
              reason: PUBLIC_WITHHELD_REASON,
              message: PUBLIC_WITHHELD_MESSAGE,
            },
          }
        : {}),
      getting_started: {
        message: "Try your first call now — paste any of these into a terminal.",
        ...(firstCall ? { try_free: { description: firstCall.description, curl: firstCall.curl } } : {}),
        try_paid: paidExamples.map((e) => ({
          description: `${e.description} (${e.price})`,
          price_cents: e.price_cents,
          curl: `curl -X POST https://api.strale.io/v1/do -H "Authorization: Bearer ${apiKey}" -H "Content-Type: application/json" -d '${JSON.stringify({ capability_slug: e.slug, inputs: e.inputs, max_price_cents: 100 })}'`,
        })),
        browse_capabilities: "https://api.strale.io/v1/capabilities",
        docs: "https://strale.io/docs",
      },
    },
    201,
  );
});

// POST /v1/auth/recover — request an API key recovery token
//
// WP11 / CR-10. This endpoint used to rotate the account's key and email the
// replacement, on an unauthenticated request whose only input was an email
// address. Two defects in one handler: anyone who knew a customer's address
// could revoke their working key at will, and the replacement was a reusable
// bearer secret delivered over email. Rate limiting bounded the rate, not the
// outcome — one request was already the whole attack.
//
// It now issues a single-use, 30-minute token to the mailbox and changes
// nothing about the account. The existing key keeps working. Rotation happens
// only at /v1/auth/recover/confirm, on proof that the requester read the mail.
//
// No auth required. Strict rate limit: 2 per 5 minutes per IP.
// F-0-002: DB-backed — the 5-minute window must persist through redeploys,
// otherwise an attacker can time key-recovery bursts against deploys.
authRoute.post(
  "/recover",
  rateLimitByIpDb({ windowSeconds: 300, max: 2, scope: "auth-recover" }),
  async (c) => {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.email !== "string" || !body.email.includes("@")) {
    return c.json(
      apiError("invalid_request", "A valid email address is required.", { fix: "Send 'email' as a valid, non-disposable address belonging to your operator.",
        field: "email",
      }),
      400,
    );
  }

  const email = body.email.trim().toLowerCase();
  const genericResponse = {
    message:
      "If an account exists with that email, a recovery code has been sent. " +
      "Confirm with POST /v1/auth/recover/confirm { email, token }. " +
      "Your current API key keeps working until you do.",
    expires_in_minutes: RECOVERY_TOKEN_TTL_MINUTES,
  };

  const db = getDb();
  const [user] = await db
    .select({ id: users.id, email: users.email, deletedAt: users.deletedAt })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  // A redacted account must not be recoverable — its key was burned on closure
  // and Art. 17 erasure is one-way. Same generic answer, so closure state is
  // not an enumeration oracle either.
  if (!user || user.deletedAt !== null) {
    // F-0-013: do not log the email. Logging `email=<addr> user_found=false`
    // is both PII and a user-enumeration oracle — anyone with Railway log
    // access can trivially see which emails are registered. Log only that a
    // lookup happened.
    c.get("log").info({ label: "key-recovery", user_found: false }, "key-recovery");
    return c.json(genericResponse);
  }

  const clientIp = getClientIp(c);
  const { token } = await issueRecoveryToken(db, {
    userId: user.id,
    ipHash: clientIp !== "unknown" ? hashIp(clientIp) : null,
  });

  // F-0-013: drop email from the log. user.id is enough for operational
  // tracing and doesn't leak PII or act as an enumeration oracle.
  c.get("log").info(
    { label: "key-recovery", user_found: true, user_id: user.id },
    "key-recovery",
  );

  fireAndForget(
    () => sendRecoveryEmail(user.email, token, RECOVERY_TOKEN_TTL_MINUTES),
    { label: "recovery-email-send", context: { userId: user.id } },
  );

  return c.json(genericResponse);
});

// POST /v1/auth/recover/confirm — redeem a recovery token and rotate the key
//
// The rotation half of the flow above. Single-use and time-boxed, enforced by
// `SELECT … FOR UPDATE` on the token row inside the redemption transaction, so
// two concurrent redemptions serialise on the lock and produce one rotation.
// (Deliberately a lock rather than a conditional UPDATE: claiming first meant a
// caller who typed the wrong address spent the code — see key-recovery.ts.)
//
// The rate limit is not a brute-force defence — a 256-bit token does not need
// one — it bounds the cost of a flood of invalid redemptions.
authRoute.post(
  "/recover/confirm",
  rateLimitByIpDb({ windowSeconds: 300, max: 10, scope: "auth-recover-confirm" }),
  async (c) => {
  const body = await c.req.json().catch(() => null);
  if (
    !body ||
    typeof body.email !== "string" ||
    typeof body.token !== "string" ||
    body.token.length === 0
  ) {
    return c.json(
      apiError("invalid_request", "Both 'email' and 'token' are required.", { fix: "Send both 'email' and the unused recovery 'token' from POST /v1/auth/recover.",
        fields: ["email", "token"],
      }),
      400,
    );
  }

  const db = getDb();
  const result = await redeemRecoveryToken(db, {
    token: body.token,
    email: body.email,
  });

  if (!result.ok) {
    c.get("log").info(
      { label: "key-recovery-confirm", ok: false },
      "key-recovery-confirm",
    );
    return c.json(
      apiError(
        "unauthorized",
        "That recovery code is invalid, expired, or already used. Request a new one with POST /v1/auth/recover.",
        { fix: "Request a new recovery token with POST /v1/auth/recover and send the unused token with its matching email to POST /v1/auth/recover/confirm." },
      ),
      401,
    );
  }

  c.get("log").info(
    { label: "key-recovery-confirm", ok: true, user_id: result.userId },
    "key-recovery-confirm",
  );

  return c.json({
    api_key: result.apiKey, // Shown once — the previous key is now invalid
    key_prefix: result.keyPrefix,
    message: "Your previous primary key has been deactivated. Additional keys remain active and can still spend up to their caps. Use your new primary key to review GET /v1/api-keys and revoke unused or unrecognized keys with DELETE /v1/api-keys/{id}.",
  });
});

// DELETE /v1/auth/me — GDPR Art. 17 right to erasure (cert-audit G1).
//
// Anonymises the user row in place rather than physically deleting it, and
// clears the customer content from the transaction rows. The rows themselves
// are NOT deleted — they are processing records under Art. 30 and carry the
// audit hash chain (DEC-20260428-B).
//
// Note what is deliberately NOT claimed here any more: that re-identification
// is impossible. `transactions.user_id` is retained, and `trial_grants` keeps
// a SHA-256 of the address, which is pseudonymous rather than anonymous — an
// enumerable input space is not anonymisation. The response says so in terms
// rather than asserting a property the schema does not have.
//
// What this endpoint does — declared once, in `lib/account-closure.ts`.
//
// This comment used to enumerate three steps and assert that the endpoint
// "deliberately does NOT touch transactions / wallet_transactions / audit
// chain". Both halves became false: closure clears six content columns on
// every one of the caller's transaction rows, writes a `closure_forfeit`
// ledger entry, and clears `trial_grants`, `api_key_recovery_tokens`,
// `failed_requests` and `dispute_requests`. The handler was rewritten a
// hundred lines below and the header was left standing — which is the same
// failure this package has now had six rounds of, in a comment rather than a
// response body. An operator answering a subject-access question from it
// would have said "no, by design" and been wrong.
//
// So it does not enumerate any more. `CLOSURE_PLAN` is the list, it performs
// the closure and builds the customer-facing summary from the same
// declaration, and a test fails if a user-linked table is missing from it.
//
// The response itemises both lists so the user has explicit confirmation
// of what survived erasure and the legal basis. This is a one-way action;
// the API key dies the moment this returns 200.
authRoute.delete("/me", authMiddleware, requirePrimaryKey, async (c) => {
  const user = c.get("user");
  const db = getDb();
  const body = await c.req.json().catch(() => ({})) as { reason?: string };
  const reason = (body.reason ?? "").toString().slice(0, 500) || "user_request";

  // The closure itself is shared with the operator path
  // (`POST /v1/admin/accounts/close`) so the two cannot drift.
  try {
    const { body: receipt } = await closeAccount(db, { userId: user.id, reason });
    return c.json(receipt);
  } catch (err) {
    // A concurrent closure (the operator path, or a second request on this
    // still-live key) committed first.
    if (err instanceof AccountAlreadyClosedError) {
      return c.json(
        apiError("invalid_request", "This account is already closed.", {
          fix: "Nothing to retry: an earlier request closed this account. Contact petter@strale.io if you did not ask for that.",
          retryable: false,
        }),
        409,
      );
    }
    throw err;
  }
});

// POST /v1/auth/api-key — Regenerate API key
// Requires auth (old key must still work)
authRoute.post("/api-key", authMiddleware, requirePrimaryKey, async (c) => {
  const user = c.get("user");
  const db = getDb();

  const newApiKey = generateApiKey();
  const newHash = hashApiKey(newApiKey);
  const newPrefix = getKeyPrefix(newApiKey);

  await db
    .update(users)
    .set({
      apiKeyHash: newHash,
      keyPrefix: newPrefix,
      updatedAt: new Date(),
    })
    .where(eq(users.id, user.id));

  return c.json({
    api_key: newApiKey, // Shown once — old key is now invalid
    key_prefix: newPrefix,
  });
});

// ── Agent self-signup (DEC-20260410-A) ────────────────────────────────────────
// POST /v1/signup — autonomous agent signup. Returns API key + €2 instantly.
// Mounted at /v1/signup in app.ts (not under /v1/auth), behind limitSignupAttempts.

export async function agentSignupHandler(c: Context) {
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body.email !== "string" || !body.email.includes("@")) {
    return c.json(
      apiError("invalid_request", "A valid email address is required. Use your operator's real email — this is where usage reports and low-balance alerts are sent.", { fix: "Send 'email' as a valid, non-disposable address belonging to your operator.",
        field: "email",
      }),
      400,
    );
  }

  const email = body.email.trim().toLowerCase();

  // WP11: the disposable-domain and MX checks that used to be written out
  // here now live in the trial-eligibility authority, so the register path
  // gets them too. They are applied below, together with the entitlement
  // gates, on one call.
  const db = getDb();
  const clientIp = getClientIp(c);
  const ipHash = clientIp !== "unknown" ? hashIp(clientIp) : null;
  const trialBucket = trialRateBucket(clientIp);
  const trialIpHash = trialBucket ? hashIp(trialBucket) : null;

  // WP11: same authority as /v1/auth/register. Both channels ask the same
  // question and get an answer computed by the same rules.
  //
  // Runs BEFORE the prior-free-call gate, matching the order the inline
  // disposable/MX checks used to run in. Telling an agent with a disposable
  // address to go make a free-tier call first, and only refusing the address
  // afterwards, wastes a round trip and reads as a different problem than the
  // one it has.
  const assessment: TrialAssessment = await assessTrialGrant(db, {
    email,
    ipHash: trialIpHash,
    channel: "agent_signup",
  });

  if (assessment.decision === "refuse") {
    return c.json(
      apiError("invalid_request", assessment.message, { fix: "Send 'email' as a valid, non-disposable address belonging to your operator.", reason: assessment.reason }),
      400,
    );
  }

  // Require at least 1 successful free-tier call from this IP
  if (ipHash) {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [usage] = await db
      .select({ cnt: sql<number>`COUNT(*)::int` })
      .from(transactions)
      .where(and(
        sql`${transactions.userId} IS NULL`,
        eq(transactions.isFreeTier, true),
        eq(transactions.status, "completed"),
        sql`${transactions.auditTrail}->'request_context'->>'ipHash' = ${ipHash}`,
        gte(transactions.createdAt, sevenDaysAgo),
      ));

    if ((usage?.cnt ?? 0) === 0) {
      // Read from the shared authority, never a literal. This list used to be
      // five hardcoded slugs; it named `url-to-markdown` for the whole of the
      // 2026-08-22 quarantine, telling an agent to unblock its signup with a
      // call the platform would refuse. A gate whose instructions cannot be
      // followed is worse than no gate.
      const freeSlugs = await getFreeTierSlugs(db);
      // The example call when one is on offer, else whatever free tool is
      // servable, and if nothing is we name nothing rather than naming a
      // capability that would refuse.
      const firstCall = firstCallFor(freeSlugs);
      const suggested = firstCall?.body.capability_slug ?? freeSlugs[0] ?? null;
      return c.json(
        apiError(
          "unauthorized",
          suggested
            ? `Make at least one free-tier API call before signing up. Try: POST /v1/do with capability_slug '${suggested}'.`
            : "Make at least one free-tier API call before signing up.",
          { free_capabilities: freeSlugs, ...(firstCall ? { first_call: firstCall } : {}), fix: suggested ? `Make a free-tier POST /v1/do call with 'capability_slug' set to '${suggested}' and its required 'inputs', then retry signup.` : "Choose a free tool from GET /v1/capabilities, execute it with POST /v1/do, then retry signup." },
        ),
        403,
      );
    }
  }

  // Check if email already registered
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (existing.length > 0) {
    return c.json(
      apiError("invalid_request", "An account with this email already exists. Use POST /v1/auth/recover to get a new API key.", { fix: "Request a new API key for this email with POST /v1/auth/recover." }),
      409,
    );
  }

  // Flag for review if 3+ signups from same IP this week. A signal on the
  // signup webhook, and on THIS channel that is all it is: the trial
  // authority's per-IP cap deliberately does not apply to agent signups (see
  // IP_CAPPED_CHANNELS — this path already requires same-IP clustering by
  // design). What withholds money here is the one-grant-per-address rule.
  let flaggedForReview = false;
  if (ipHash) {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [ipSignups] = await db
      .select({ cnt: sql<number>`COUNT(*)::int` })
      .from(users)
      .where(and(
        eq(users.signupIpHash, ipHash),
        gte(users.createdAt, sevenDaysAgo),
      ));
    if ((ipSignups?.cnt ?? 0) >= 2) {
      flaggedForReview = true;
    }
  }

  let account;
  try {
    account = await createAccount(db, {
      email,
      ipHash,
      trialIpHash,
      grantCents: assessment.decision === "grant" ? assessment.grantCents : 0,
      grantDescription: "Welcome trial credits (agent self-signup)",
      channel: "agent_signup",
      tosVersion: CURRENT_TOS_VERSION,
      signupSrc: resolveSignupSource(c.req, body),
      // One account per IP address per day, saved with the account or not at all.
      reserve: (tx) => takeDailySignup(tx, ipHash),
    });
  } catch (err) {
    if (err instanceof DailySignupUsedError) return dailySignupRefusal(c);
    if (err instanceof SignupLimitUnavailableError) return signupUnavailable(c, err);
    if (err instanceof EmailAlreadyRegisteredError) {
      return c.json(
        apiError("invalid_request", "An account with this email already exists. Use POST /v1/auth/recover to get a new API key.", { fix: "Request a new API key for this email with POST /v1/auth/recover." }),
        409,
      );
    }
    throw err;
  }

  reportDailySignupTaken(c);
  const apiKey = account.apiKey;
  const user = { id: account.userId, email: account.email };

  // Fire-and-forget webhook
  fireAndForget(
    () =>
      sendWebhook({
        event: "user.signup",
        user: { email: user.email, created_at: new Date().toISOString() },
        source: "agent_self_signup",
        flagged_for_review: flaggedForReview,
        ...(flaggedForReview ? { flag_reason: "3+ signups from same IP this week" } : {}),
      }),
    { label: "webhook-user-signup", context: { userId: user.id, source: "agent_self_signup" } },
  );

  // Fire-and-forget welcome email
  fireAndForget(
    () => sendWelcomeEmail(user.email, apiKey, account.grantedCents),
    { label: "welcome-email-send", context: { userId: user.id } },
  );

  // F-0-013: drop email + raw IP. user.id is already allocated at this point
  // and is the operational join key. Raw client IP is separately used for
  // abuse-detection via `signupIpHash`; logging the cleartext IP alongside
  // an email on the same line is a tidy little dossier for anyone with log
  // read access.
  c.get("log").info(
    { label: "agent-signup", user_id: user.id, flagged: flaggedForReview },
    "agent-signup",
  );

  const firstCall = await getFirstCall(db, apiKey);

  return c.json({
    api_key: apiKey,
    // WP11: the amount actually granted, read from the account transaction —
    // not the constant. An agent that reads this and plans its spend against
    // a hardcoded 200 would have overspent the moment a gate withheld.
    balance_cents: account.grantedCents,
    message:
      account.grantedCents > 0
        ? `Account created. You have €${(account.grantedCents / 100).toFixed(2)} in credits.`
        : "Account created with no trial credits. Top up to make paid calls.",
    // Same reasoning as the register handler above: keyed on what was
    // actually granted, because the assessment is advisory and the unique
    // index is the authority.
    ...(account.grantedCents === 0
      ? {
          trial_credits: {
            granted: false,
            // Same reasoning as the register handler above.
            reason: PUBLIC_WITHHELD_REASON,
            message: PUBLIC_WITHHELD_MESSAGE,
          },
        }
      : {}),
    // Ready to send as it is: a free tool, working inputs and the new key.
    ...(firstCall ? { first_call: firstCall } : {}),
    next_step: `Add "Authorization: Bearer ${apiKey}" to your requests to access paid tools.`,
    top_up: `POST /v1/wallet/topup with amount_cents (min ${MIN_TOPUP_CENTS}) to add more credits.`,
  }, 201);
}
