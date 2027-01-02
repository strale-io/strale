/**
 * One monitor run = one ordinary POST /v1/do call, made in-process. One row of
 * a checked list (lib/lists/runner.ts) is sent the same way.
 *
 * The run is not a second billing path. It mounts the real `doRoute` in a
 * private Hono app, sets the monitor owner as the authenticated caller (as
 * `authMiddleware` would after checking the key), and sends the same body a
 * customer would. So every rule a normal wallet call obeys applies unchanged:
 * reserve → execute → capture on success (DEC-14), the hourly account spend
 * cap (DEC-21), per-key caps and revocation, `max_price_cents`, the
 * Idempotency-Key replay, the circuit breaker, input validation and the audit
 * trail. A failed run is never charged because a failed /v1/do call is never
 * charged.
 *
 * The request is marked as a loopback peer with no X-Forwarded-For, which is
 * the documented in-process self-call shape (lib/client-ip.ts
 * `isLoopbackPeer`): the per-IP anonymous limiter does not apply, the per-key
 * limiter (10/s) still does.
 */
import { Hono } from "hono";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { apiKeys, users } from "../../db/schema.js";
import { doRoute } from "../../routes/do.js";
import type { AppEnv, User } from "../../types.js";
import { log } from "../log.js";
import { withCallCost } from "../call-cost.js";
import { EUR_USD_RATE } from "../currency.js";
import { MAX_FETCHED_API_RESPONSE_BYTES, readJsonWithLimit } from "../resource-limits.js";

export interface DispatchRequest {
  userId: string;
  apiKeyId: string | null;
  capabilitySlug: string;
  inputs: Record<string, unknown>;
  maxPriceCents: number;
  idempotencyKey: string | null;
  dryRun?: boolean;
  /** Who is calling; a monitor when left out. */
  caller?: DispatchCaller;
}

export interface DispatchCaller {
  /** `source` on the request's log lines. */
  source: string;
  userAgent: string;
  /**
   * Count these calls on a per-second limit of their own, so they do not use up
   * the account's. Only for a caller that paces itself.
   */
  ownRateBucket?: string;
}

const MONITOR_CALLER: DispatchCaller = { source: "monitor", userAgent: "Strale-Monitors/1" };

export interface DispatchResult {
  httpStatus: number;
  body: Record<string, unknown> | null;
}

export type ActorProblem = "account_closed" | "api_key_revoked";

/** Load the caller the way auth would, or say why it can no longer call. */
export async function loadActor(userId: string, apiKeyId: string | null): Promise<{ user: User } | { problem: ActorProblem }> {
  const db = getDb();
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user || user.deletedAt) return { problem: "account_closed" };
  if (apiKeyId) {
    const [key] = await db
      .select({ id: apiKeys.id })
      .from(apiKeys)
      .where(and(eq(apiKeys.id, apiKeyId), eq(apiKeys.userId, userId), isNull(apiKeys.revokedAt)))
      .limit(1);
    if (!key) return { problem: "api_key_revoked" };
  }
  return { user };
}

/** The loopback peer the node server would report for a same-host call. */
const LOOPBACK_ENV = { incoming: { socket: { remoteAddress: "127.0.0.1", remotePort: 0, remoteFamily: "IPv4" } } };

/**
 * The private app a run is sent through. Exported for tests (`route`).
 *
 * - The call-cost scope is opened the way `requestContext()` opens it for a
 *   customer's request, so the run's transaction records its cost instead of
 *   `cost_context_missing`.
 * - A throw is rethrown, not turned into a 500. Hono's `app.request` never
 *   rejects on its own: a route that threw after capture would come back as
 *   an ordinary 500 and be recorded as failed and unbilled while the ledger
 *   says charged. Rethrown, the runner leaves the run `dispatching` and
 *   recovery settles it from the ledger.
 */
export function dispatchApp(user: User, apiKeyId: string | null, route: Hono<AppEnv> = doRoute, caller: DispatchCaller = MONITOR_CALLER): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("user", user);
    c.set("apiKeyId", apiKeyId);
    c.set("log", log.child({ user_id: user.id, source: caller.source }));
    if (caller.ownRateBucket) c.set("ownRateBucket", caller.ownRateBucket);
    await withCallCost(next, EUR_USD_RATE);
  });
  app.route("/v1", route);
  app.onError((err) => {
    throw err;
  });
  return app;
}

export async function dispatchToolCall(user: User, req: DispatchRequest): Promise<DispatchResult> {
  const caller = req.caller ?? MONITOR_CALLER;
  const app = dispatchApp(user, req.apiKeyId, doRoute, caller);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": caller.userAgent,
  };
  if (req.idempotencyKey) headers["Idempotency-Key"] = req.idempotencyKey;

  const res = await app.request(
    "http://localhost/v1/do",
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        capability_slug: req.capabilitySlug,
        inputs: req.inputs,
        max_price_cents: req.maxPriceCents,
        ...(req.dryRun ? { dry_run: true } : {}),
      }),
    },
    LOOPBACK_ENV,
  );
  return { httpStatus: res.status, body: await readDispatchBody(res) };
}

/**
 * Read the in-process /v1/do answer, bounded like every other response read.
 *
 * An answer that cannot be read (over the cap, or not JSON) throws rather than
 * reading as null: a 200 with no body would otherwise be recorded as a failed,
 * unbilled run while the ledger may say charged. Thrown, the runner leaves the
 * run `dispatching` and recovery settles it from the ledger.
 */
export async function readDispatchBody(res: Response): Promise<Record<string, unknown> | null> {
  try {
    return await readJsonWithLimit<Record<string, unknown> | null>(res, MAX_FETCHED_API_RESPONSE_BYTES, "response", "a /v1/do answer that is");
  } catch (err) {
    throw new Error(`in-process dispatch: unreadable /v1/do answer (HTTP ${res.status})`, { cause: err });
  }
}

/**
 * The parts of a /v1/do answer a run needs. First calls and idempotent replays
 * have them under `result`; replays repeat them at the top level. An error has
 * no `result`.
 */
export interface CallOutcome {
  status: string | null;
  transactionId: string | null;
  priceCents: number;
  output: Record<string, unknown> | null;
  errorCode: string | null;
}

export function readOutcome(r: DispatchResult): CallOutcome {
  const b = r.body ?? {};
  const inner = (b.result && typeof b.result === "object" ? b.result : b) as Record<string, unknown>;
  const details = (b.details && typeof b.details === "object" ? b.details : {}) as Record<string, unknown>;
  const txn = inner.transaction_id ?? details.transaction_id ?? null;
  return {
    status: typeof inner.status === "string" ? inner.status : null,
    transactionId: typeof txn === "string" ? txn : null,
    priceCents: typeof inner.price_cents === "number" ? inner.price_cents : 0,
    output: inner.output && typeof inner.output === "object" ? (inner.output as Record<string, unknown>) : null,
    errorCode: typeof b.error_code === "string" ? b.error_code : null,
  };
}
