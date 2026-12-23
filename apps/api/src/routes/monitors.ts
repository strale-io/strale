/**
 * /v1/monitors — paid recurring monitors (DEC-20261220-B layer 2).
 *
 * Dark-launched on STRALE_MONITORS_ENABLED (lib/monitors/config.ts): off,
 * every route answers 404; "internal", every route answers that same 404 to
 * anyone but a Strale account; "true", open to every account and described in
 * the public OpenAPI document (openapi-monitors.ts). Design:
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
import { isInternalAccountEmail } from "../lib/internal-accounts.js";
import { authMiddleware } from "../lib/middleware.js";
import { rateLimitByKey } from "../lib/rate-limit.js";
import {
  MAX_MONITORS_PER_ACCOUNT,
  monitorableSlugs,
  monitorableTool,
  monitorsMode,
} from "../lib/monitors/config.js";
import { dispatchToolCall, readOutcome } from "../lib/monitors/dispatch.js";
import { updateMonitor, type MonitorPatch, type MonitorRow } from "../lib/monitors/update.js";
import { capBelowPriceProblem, capProblem, intervalProblem, nameProblem, webhookProblem } from "../lib/monitors/validate.js";
import type { AppEnv, User } from "../types.js";

export const monitorsRoute = new Hono<AppEnv>();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CREATE_KEYS = new Set(["capability_slug", "inputs", "interval_seconds", "monthly_cap_cents", "webhook_url", "name"]);
const PATCH_KEYS = new Set(["interval_seconds", "monthly_cap_cents", "webhook_url", "name"]);

monitorsRoute.use("/monitors", gate);
monitorsRoute.use("/monitors/*", gate);

async function gate(c: Context<AppEnv>, next: () => Promise<void>) {
  const mode = monitorsMode();
  if (mode === "on") return next();
  if (mode === "internal") {
    // Authenticate here only to learn who is asking. Every refusal, a missing
    // or wrong key included, is the 404 below, so nobody outside Strale can
    // tell this mode from off. The route's own authMiddleware still runs.
    let authenticated = false;
    await authMiddleware(c, async () => { authenticated = true; });
    if (authenticated && isInternalAccountEmail((c.get("user") as User).email)) return next();
  }
  return c.json(apiError("not_found", "Not found."), 404);
}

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

/** What the monitor has been charged this calendar month (UTC). */
async function billedThisMonth(monitorId: string): Promise<number> {
  const [spent] = (await getDb().execute(sql`
    SELECT COALESCE(SUM(billed_cents), 0)::int AS cents FROM monitor_runs
    WHERE monitor_id = ${monitorId} AND scheduled_for >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
  `)) as unknown as Array<{ cents: number }>;
  return spent?.cents ?? 0;
}

function refuse(c: Context<AppEnv>, message: string) {
  return c.json(apiError("invalid_request", message), 400);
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
  const settingsProblem =
    intervalProblem(body.interval_seconds, tool) ??
    capProblem(body.monthly_cap_cents) ??
    (body.name !== undefined ? nameProblem(body.name) : null) ??
    (body.webhook_url !== undefined && body.webhook_url !== null ? await webhookProblem(body.webhook_url) : null);
  if (settingsProblem) return refuse(c, settingsProblem);
  const interval = body.interval_seconds as number;
  const cap = body.monthly_cap_cents as number;
  const name = body.name as string | undefined;
  const webhookUrl = (body.webhook_url as string | null | undefined) ?? null;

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
  const belowPrice = capBelowPriceProblem(cap, cap0.priceCents);
  if (belowPrice) return refuse(c, belowPrice);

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
        name: name ?? null,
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
  return c.json({ monitor: { ...present(m), billed_this_month_cents: await billedThisMonth(m.id) } });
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

// ─── Change ─────────────────────────────────────────────────────────────────

// What each change means for runs, money and alerts: lib/monitors/update.ts.
monitorsRoute.patch("/monitors/:id", authMiddleware, rateLimitByKey(5, 1000), async (c) => {
  const m = await findOwned(c, c.req.param("id") ?? "");
  if (!m) return c.json(apiError("not_found", "Monitor not found."), 404);
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return refuse(c, "Send a JSON object.");
  const keys = Object.keys(body);
  const notChangeable = keys.filter((k) => !PATCH_KEYS.has(k));
  if (notChangeable.length) {
    return refuse(c, `Field(s) that cannot be changed: ${notChangeable.join(", ")}. Changeable: ${[...PATCH_KEYS].join(", ")}.`);
  }
  if (!keys.length) return refuse(c, `Send at least one of: ${[...PATCH_KEYS].join(", ")}.`);

  const patch: MonitorPatch = {};
  if ("interval_seconds" in body) {
    const problem = intervalProblem(body.interval_seconds, monitorableTool(m.capabilitySlug));
    if (problem) return refuse(c, problem);
    patch.intervalSeconds = body.interval_seconds as number;
  }
  if ("monthly_cap_cents" in body) {
    // The price of one run is the one agreed at creation, not today's.
    const problem = capProblem(body.monthly_cap_cents) ?? capBelowPriceProblem(body.monthly_cap_cents as number, m.maxPriceCents);
    if (problem) return refuse(c, problem);
    patch.monthlyCapCents = body.monthly_cap_cents as number;
  }
  if ("name" in body) {
    const problem = body.name === null ? null : nameProblem(body.name);
    if (problem) return refuse(c, problem);
    patch.name = body.name as string | null;
  }
  if ("webhook_url" in body) {
    const problem = body.webhook_url === null ? null : await webhookProblem(body.webhook_url);
    if (problem) return refuse(c, problem);
    patch.webhookUrl = body.webhook_url as string | null;
  }

  const row = await updateMonitor(m.id, ownedBy(c), patch);
  // Deleted between the read and the write.
  if (!row) return c.json(apiError("not_found", "Monitor not found."), 404);
  return c.json({ monitor: { ...present(row), billed_this_month_cents: await billedThisMonth(row.id) } });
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
