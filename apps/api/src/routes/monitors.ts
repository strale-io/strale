/**
 * /v1/monitors — paid recurring monitors (DEC-20261220-B layer 2).
 *
 * Dark-launched: every route answers 404 unless STRALE_MONITORS_ENABLED is
 * "true", and no route is in the public OpenAPI document yet. Design:
 * docs/strategy/2026-12-22-paid-monitors-design.md.
 *
 * A monitor belongs to the account. A scoped API key sees and manages only
 * the monitors it created, and those runs bill under that key's caps; the
 * primary key sees all of the account's monitors.
 */
import { Hono, type Context } from "hono";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { capabilities, monitorRuns, monitors } from "../db/schema.js";
import { apiError } from "../lib/errors.js";
import { checkCallbackUrl } from "../lib/jobs/callbacks.js";
import { authMiddleware } from "../lib/middleware.js";
import { rateLimitByKey } from "../lib/rate-limit.js";
import {
  MAX_INTERVAL_SECONDS,
  MAX_MONITORS_PER_ACCOUNT,
  MAX_MONTHLY_CAP_CENTS,
  MIN_INTERVAL_SECONDS,
  monitorableSlugs,
  monitorableTool,
  monitorsEnabled,
} from "../lib/monitors/config.js";
import { dispatchToolCall, readOutcome } from "../lib/monitors/dispatch.js";
import type { AppEnv, User } from "../types.js";

export const monitorsRoute = new Hono<AppEnv>();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CREATE_KEYS = new Set(["capability_slug", "inputs", "interval_seconds", "monthly_cap_cents", "webhook_url", "name"]);

monitorsRoute.use("/monitors", gate);
monitorsRoute.use("/monitors/*", gate);

async function gate(c: Context<AppEnv>, next: () => Promise<void>) {
  if (!monitorsEnabled()) return c.json(apiError("not_found", "Not found."), 404);
  return next();
}

type MonitorRow = typeof monitors.$inferSelect;

function present(m: MonitorRow) {
  return {
    id: m.id,
    name: m.name,
    capability_slug: m.capabilitySlug,
    inputs: m.inputs,
    interval_seconds: m.intervalSeconds,
    price_cents: m.maxPriceCents,
    monthly_cap_cents: m.monthlyCapCents,
    webhook_url: m.webhookUrl,
    status: m.status,
    pause_reason: m.pauseReason,
    next_run_at: m.status === "active" ? m.nextRunAt.toISOString() : null,
    last_run_at: m.lastRunAt ? m.lastRunAt.toISOString() : null,
    created_at: m.createdAt.toISOString(),
  };
}

/** The caller's own monitors: the account's, narrowed to the key for a scoped key. */
function ownedBy(c: Context<AppEnv>) {
  const user = c.get("user") as User;
  const keyId = c.get("apiKeyId") ?? null;
  return keyId
    ? and(eq(monitors.userId, user.id), eq(monitors.apiKeyId, keyId), ne(monitors.status, "deleted"))
    : and(eq(monitors.userId, user.id), ne(monitors.status, "deleted"));
}

async function findOwned(c: Context<AppEnv>, id: string): Promise<MonitorRow | null> {
  if (!UUID.test(id)) return null;
  const [m] = await getDb().select().from(monitors).where(and(eq(monitors.id, id), ownedBy(c))).limit(1);
  return m ?? null;
}

function isInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v);
}

// ─── Create ─────────────────────────────────────────────────────────────────

monitorsRoute.post("/monitors", authMiddleware, rateLimitByKey(5, 1000), async (c) => {
  const user = c.get("user") as User;
  const apiKeyId = c.get("apiKeyId") ?? null;
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return c.json(apiError("invalid_request", "Send a JSON object."), 400);
  }
  const unknownKeys = Object.keys(body).filter((k) => !CREATE_KEYS.has(k));
  if (unknownKeys.length) {
    return c.json(apiError("invalid_request", `Unknown field(s): ${unknownKeys.join(", ")}.`), 400);
  }

  const slug = body.capability_slug;
  const tool = typeof slug === "string" ? monitorableTool(slug) : null;
  if (typeof slug !== "string" || !tool) {
    return c.json(apiError("invalid_request", "This tool cannot be monitored.", { monitorable: monitorableSlugs() }), 400);
  }
  const inputs = body.inputs;
  if (!inputs || typeof inputs !== "object" || Array.isArray(inputs)) {
    return c.json(apiError("invalid_request", "'inputs' must be an object."), 400);
  }
  if (JSON.stringify(inputs).length > 4_000) {
    return c.json(apiError("invalid_request", "'inputs' is too large for a monitor."), 400);
  }
  const interval = body.interval_seconds;
  const minInterval = Math.max(MIN_INTERVAL_SECONDS, tool.minIntervalSeconds);
  if (!isInt(interval) || interval < minInterval || interval > MAX_INTERVAL_SECONDS) {
    return c.json(apiError("invalid_request", `'interval_seconds' must be a whole number from ${minInterval} to ${MAX_INTERVAL_SECONDS}.`), 400);
  }
  const cap = body.monthly_cap_cents;
  if (!isInt(cap) || cap < 1 || cap > MAX_MONTHLY_CAP_CENTS) {
    return c.json(apiError("invalid_request", `'monthly_cap_cents' must be a whole number from 1 to ${MAX_MONTHLY_CAP_CENTS}.`), 400);
  }
  const name = body.name;
  if (name !== undefined && (typeof name !== "string" || name.length > 120)) {
    return c.json(apiError("invalid_request", "'name' must be a string of at most 120 characters."), 400);
  }
  let webhookUrl: string | null = null;
  if (body.webhook_url !== undefined && body.webhook_url !== null) {
    const problem = await checkCallbackUrl(body.webhook_url);
    if (problem) return c.json(apiError("invalid_request", `'webhook_url': ${problem}`), 400);
    webhookUrl = body.webhook_url as string;
  }

  const db = getDb();
  const [cap0] = await db
    .select({ priceCents: capabilities.priceCents, isFreeTier: capabilities.isFreeTier, inputSchema: capabilities.inputSchema })
    .from(capabilities)
    .where(eq(capabilities.slug, slug))
    .limit(1);
  if (!cap0) return c.json(apiError("not_found", `Tool '${slug}' is not available.`), 404);
  if (cap0.isFreeTier || cap0.priceCents <= 0) {
    return c.json(apiError("invalid_request", "Free tools cannot be monitored."), 400);
  }
  if (cap < cap0.priceCents) {
    return c.json(apiError("invalid_request", `'monthly_cap_cents' is below the price of one run (${cap0.priceCents}).`), 400);
  }

  // A dry run stops before /v1/do's required-field check (and schema checks
  // only report while INPUT_VALIDATION_MODE is not enforce), so check the
  // top-level required fields here rather than create a monitor whose every
  // run would be refused.
  const required = (cap0.inputSchema as { required?: unknown } | null)?.required;
  if (Array.isArray(required)) {
    const missing = required.filter((f) => typeof f === "string" && ((inputs as Record<string, unknown>)[f] ?? "") === "");
    if (missing.length) {
      return c.json(apiError("invalid_request", `Missing required input(s): ${missing.join(", ")}.`), 400);
    }
  }

  // The same checks a real call would make (tool servable, input valid,
  // price), without running or charging anything.
  const dry = await dispatchToolCall(user, {
    userId: user.id, apiKeyId, capabilitySlug: slug, inputs: inputs as Record<string, unknown>,
    maxPriceCents: cap0.priceCents, idempotencyKey: null, dryRun: true,
  });
  if (dry.httpStatus !== 200 || dry.body?.dry_run !== true) {
    const o = readOutcome(dry);
    return c.json(
      apiError("invalid_request", "A check run of this monitor was refused, so it was not created.", {
        reason: o.errorCode ?? `http_${dry.httpStatus}`,
        upstream_message: typeof dry.body?.message === "string" ? dry.body.message : null,
      }),
      400,
    );
  }

  const created = await db.transaction(async (tx) => {
    // Serialise creates per account so the per-account limit holds.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"monitors:" + user.id}))`);
    const [count] = (await tx.execute(sql`
      SELECT count(*)::int AS n FROM monitors WHERE user_id = ${user.id} AND status <> 'deleted'
    `)) as unknown as Array<{ n: number }>;
    if ((count?.n ?? 0) >= MAX_MONITORS_PER_ACCOUNT) return null;
    const [row] = await tx
      .insert(monitors)
      .values({
        userId: user.id,
        apiKeyId,
        capabilitySlug: slug,
        inputs: inputs as Record<string, unknown>,
        name: (name as string | undefined) ?? null,
        intervalSeconds: interval,
        maxPriceCents: cap0.priceCents,
        monthlyCapCents: cap,
        webhookUrl,
        status: "active",
        nextRunAt: sql`now()` as unknown as Date,
      })
      .returning();
    return row;
  });
  if (!created) {
    return c.json(apiError("invalid_request", `An account can have at most ${MAX_MONITORS_PER_ACCOUNT} monitors.`), 400);
  }
  return c.json({ monitor: present(created) }, 201);
});

// ─── Read ───────────────────────────────────────────────────────────────────

monitorsRoute.get("/monitors", authMiddleware, rateLimitByKey(5, 1000), async (c) => {
  const rows = await getDb().select().from(monitors).where(ownedBy(c)).orderBy(desc(monitors.createdAt)).limit(MAX_MONITORS_PER_ACCOUNT);
  return c.json({ monitors: rows.map(present) });
});

monitorsRoute.get("/monitors/:id", authMiddleware, rateLimitByKey(5, 1000), async (c) => {
  const m = await findOwned(c, c.req.param("id") ?? "");
  if (!m) return c.json(apiError("not_found", "Monitor not found."), 404);
  const [spent] = (await getDb().execute(sql`
    SELECT COALESCE(SUM(billed_cents), 0)::int AS cents FROM monitor_runs
    WHERE monitor_id = ${m.id} AND scheduled_for >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
  `)) as unknown as Array<{ cents: number }>;
  return c.json({ monitor: { ...present(m), billed_this_month_cents: spent?.cents ?? 0 } });
});

monitorsRoute.get("/monitors/:id/runs", authMiddleware, rateLimitByKey(5, 1000), async (c) => {
  const m = await findOwned(c, c.req.param("id") ?? "");
  if (!m) return c.json(apiError("not_found", "Monitor not found."), 404);
  const limitRaw = Number(c.req.query("limit") ?? 50);
  const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : 50;
  const runs = await getDb()
    .select()
    .from(monitorRuns)
    .where(eq(monitorRuns.monitorId, m.id))
    .orderBy(desc(monitorRuns.scheduledFor))
    .limit(limit);
  return c.json({
    runs: runs.map((r) => ({
      id: r.id,
      scheduled_for: r.scheduledFor.toISOString(),
      state: r.state,
      outcome: r.outcome,
      transaction_id: r.transactionId,
      billed_cents: r.billedCents,
      changed_fields: r.changedFields ?? [],
      alert_state: r.alertState,
      finished_at: r.finishedAt ? r.finishedAt.toISOString() : null,
    })),
  });
});

// ─── Pause, resume, delete ─────────────────────────────────────────────────

monitorsRoute.post("/monitors/:id/pause", authMiddleware, rateLimitByKey(5, 1000), async (c) => {
  const m = await findOwned(c, c.req.param("id") ?? "");
  if (!m) return c.json(apiError("not_found", "Monitor not found."), 404);
  const [row] = await getDb()
    .update(monitors)
    .set({ status: "paused", pauseReason: "paused_by_user", pausedAt: sql`now()` as unknown as Date, updatedAt: sql`now()` as unknown as Date })
    .where(and(eq(monitors.id, m.id), ne(monitors.status, "deleted")))
    .returning();
  return c.json({ monitor: present(row ?? m) });
});

monitorsRoute.post("/monitors/:id/resume", authMiddleware, rateLimitByKey(5, 1000), async (c) => {
  const m = await findOwned(c, c.req.param("id") ?? "");
  if (!m) return c.json(apiError("not_found", "Monitor not found."), 404);
  if (m.status !== "paused") return c.json({ monitor: present(m) });
  // Resuming does not lift the price agreed at creation: if the tool now costs
  // more, the next run pauses again with price_changed.
  const [row] = await getDb()
    .update(monitors)
    .set({
      status: "active", pauseReason: null, pausedAt: null,
      nextRunAt: sql`now()` as unknown as Date, updatedAt: sql`now()` as unknown as Date,
    })
    .where(and(eq(monitors.id, m.id), eq(monitors.status, "paused")))
    .returning();
  return c.json({ monitor: present(row ?? m) });
});

monitorsRoute.delete("/monitors/:id", authMiddleware, rateLimitByKey(5, 1000), async (c) => {
  const m = await findOwned(c, c.req.param("id") ?? "");
  if (!m) return c.json(apiError("not_found", "Monitor not found."), 404);
  const db = getDb();
  await db.transaction(async (tx) => {
    // The monitor's content (its input, the watched values) goes with it.
    await tx.execute(sql`
      UPDATE monitors SET status = 'deleted', deleted_at = now(), updated_at = now(),
        inputs = NULL, last_snapshot = NULL, webhook_url = NULL
      WHERE id = ${m.id}
    `);
    await tx.execute(sql`
      UPDATE monitor_runs SET alert_state = 'cancelled', alert_next_attempt_at = NULL
      WHERE monitor_id = ${m.id} AND alert_state = 'pending'
    `);
  });
  return c.json({ deleted: true, id: m.id });
});
