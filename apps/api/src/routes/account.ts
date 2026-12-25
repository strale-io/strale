import { Hono } from "hono";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { users } from "../db/schema.js";
import { ACCOUNT_SPEND_LIMIT_MAX_CENTS, ACCOUNT_SPEND_LIMIT_MIN_CENTS } from "../lib/account-spend-limit.js";
import { accountHourlySpend } from "../lib/do/idempotency.js";
import { apiError } from "../lib/errors.js";
import { log } from "../lib/log.js";
import { authMiddleware, requirePrimaryKey } from "../lib/middleware.js";
import { rateLimitByKey } from "../lib/rate-limit.js";
import type { AppEnv } from "../types.js";

/**
 * The owner's own view of the account-wide hourly spend limit (DEC-21).
 * Primary key only: an additional key is what an owner hands to an agent or a
 * service, so it must not be able to lift the guard on itself. Counted in the
 * account's own rate bucket, so a busy key cannot lock the owner out.
 */
export const accountRoute = new Hono<AppEnv>();
accountRoute.use("*", authMiddleware, requirePrimaryKey, rateLimitByKey(5, 1000, "account"));

const updateFields = z.object({
  max_spend_per_hour_cents: z.number().int().min(ACCOUNT_SPEND_LIMIT_MIN_CENTS).max(ACCOUNT_SPEND_LIMIT_MAX_CENTS),
}).strict();

async function limitBody(userId: string, limitCents: number) {
  return {
    max_spend_per_hour_cents: limitCents,
    spent_hour_cents: await accountHourlySpend(getDb(), userId),
    min_cents: ACCOUNT_SPEND_LIMIT_MIN_CENTS,
    max_cents: ACCOUNT_SPEND_LIMIT_MAX_CENTS,
  };
}

accountRoute.get("/spend-limit", async (c) => {
  const user = c.get("user");
  c.header("Cache-Control", "no-store");
  return c.json(await limitBody(user.id, user.maxSpendPerHourCents));
});

accountRoute.patch("/spend-limit", async (c) => {
  const parsed = updateFields.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json(apiError("invalid_request", "Supply 'max_spend_per_hour_cents' as a whole number of EUR cents from 0 to 1000000, and no other field.", {
      fix: "Send only 'max_spend_per_hour_cents', a whole number from 0 (blocks paid calls) to 1000000 (€10,000 per hour).",
    }), 400);
  }
  const limitCents = parsed.data.max_spend_per_hour_cents;
  const userId = c.get("user").id;
  const previous = await getDb().transaction(async (tx) => {
    const own = and(eq(users.id, userId), isNull(users.deletedAt));
    // NO KEY UPDATE serialises two changes, so each logs the value it replaced,
    // without blocking the calls whose new rows reference this user.
    const [row] = await tx.select({ limitCents: users.maxSpendPerHourCents }).from(users).where(own).for("no key update");
    if (!row) return null;
    await tx.update(users).set({ maxSpendPerHourCents: limitCents, updatedAt: new Date() }).where(own);
    return row.limitCents;
  });
  if (previous === null) return c.json(apiError("unauthorized", "Invalid API key."), 401);
  log.info({ label: "account-spend-limit-changed", user_id: userId, previous_cents: previous, limit_cents: limitCents }, "account-spend-limit-changed");
  c.header("Cache-Control", "no-store");
  return c.json(await limitBody(userId, limitCents));
});
