/**
 * Create a monitor: everything POST /v1/monitors does after it has read a JSON
 * object with known fields, so that every creator (the public route, the
 * one-week trial in trial.ts) passes the same checks.
 */
import { eq, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { capabilities, monitors } from "../../db/schema.js";
import type { User } from "../../types.js";
import { apiError, type ApiError } from "../errors.js";
import { MAX_MONITORS_PER_ACCOUNT, monitorableSlugs, monitorableTool } from "./config.js";
import { dispatchToolCall, readOutcome } from "./dispatch.js";
import type { MonitorRow } from "./update.js";
import { capBelowPriceProblem, capProblem, inputsProblem, intervalProblem, nameProblem, webhookProblem } from "./validate.js";

export type CreateMonitorResult =
  | { ok: true; monitor: MonitorRow }
  | { ok: false; status: 400 | 404; error: ApiError };

export interface CreateMonitorOptions {
  /**
   * Make at most one monitor per (key, tool), ever: when the key already has
   * one, deleted or not, that one is returned and nothing is inserted. Checked
   * inside the insert's own transaction, so two concurrent calls make one.
   */
  oncePerKeyAndTool?: boolean;
}

function refuse(message: string): CreateMonitorResult {
  return { ok: false, status: 400, error: apiError("invalid_request", message) };
}

export async function createMonitor(
  user: User,
  apiKeyId: string | null,
  body: Record<string, unknown>,
  opts: CreateMonitorOptions = {},
): Promise<CreateMonitorResult> {
  const slug = body.capability_slug;
  const tool = typeof slug === "string" ? monitorableTool(slug) : null;
  if (typeof slug !== "string" || !tool) {
    return { ok: false, status: 400, error: apiError("invalid_request", "This tool cannot be monitored.", { monitorable: monitorableSlugs() }) };
  }
  const badInputs = inputsProblem(body.inputs);
  if (badInputs) return refuse(badInputs);
  const inputs = body.inputs as Record<string, unknown>;
  const settingsProblem =
    intervalProblem(body.interval_seconds, tool) ??
    capProblem(body.monthly_cap_cents) ??
    (body.name !== undefined ? nameProblem(body.name) : null) ??
    (body.webhook_url !== undefined && body.webhook_url !== null ? await webhookProblem(body.webhook_url) : null);
  if (settingsProblem) return refuse(settingsProblem);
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
  if (!cap0) return { ok: false, status: 404, error: apiError("not_found", `Tool '${slug}' is not available.`) };
  if (cap0.isFreeTier || cap0.priceCents <= 0) return refuse("Free tools cannot be monitored.");
  const belowPrice = capBelowPriceProblem(cap, cap0.priceCents);
  if (belowPrice) return refuse(belowPrice);

  // A dry run stops before /v1/do's required-field check (and schema checks
  // only report while INPUT_VALIDATION_MODE is not enforce), so check the
  // top-level required fields here rather than create a monitor whose every
  // run would be refused.
  const required = (cap0.inputSchema as { required?: unknown } | null)?.required;
  if (Array.isArray(required)) {
    const missing = required.filter((f) => typeof f === "string" && (inputs[f] ?? "") === "");
    if (missing.length) return refuse(`Missing required input(s): ${missing.join(", ")}.`);
  }

  // The same checks a real call would make (tool servable, input valid,
  // price), without running or charging anything.
  const dry = await dispatchToolCall(user, {
    userId: user.id, apiKeyId, capabilitySlug: slug, inputs,
    maxPriceCents: cap0.priceCents, idempotencyKey: null, dryRun: true,
  });
  if (dry.httpStatus !== 200 || dry.body?.dry_run !== true) {
    const o = readOutcome(dry);
    return {
      ok: false,
      status: 400,
      error: apiError("invalid_request", "A check run of this monitor was refused, so it was not created.", {
        reason: o.errorCode ?? `http_${dry.httpStatus}`,
        upstream_message: typeof dry.body?.message === "string" ? dry.body.message : null,
      }),
    };
  }

  const created = await db.transaction(async (tx) => {
    // Serialise creates per account so the per-account limit holds.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"monitors:" + user.id}))`);
    if (opts.oncePerKeyAndTool && apiKeyId) {
      const [existing] = await tx.select().from(monitors)
        .where(sql`${monitors.apiKeyId} = ${apiKeyId} AND ${monitors.capabilitySlug} = ${slug}`).limit(1);
      if (existing) return existing;
    }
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
        inputs,
        name: name ?? null,
        intervalSeconds: interval,
        maxPriceCents: cap0.priceCents,
        monthlyCapCents: cap,
        webhookUrl,
        status: "active",
        nextRunAt: sql`now()` as unknown as Date,
      })
      .returning();
    return row!;
  });
  if (!created) return refuse(`An account can have at most ${MAX_MONITORS_PER_ACCOUNT} monitors.`);
  return { ok: true, monitor: created };
}
