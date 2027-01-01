/** Adding a website and changing its settings: what a customer may ask for. */
import { and, eq, sql } from "drizzle-orm";
import { assertSendable } from "../../capabilities/lib/site-probe.js";
import { getDb } from "../../db/index.js";
import { careSites } from "../../db/schema.js";
import { isCapabilityRefusal } from "../capability-refusal.js";
import { nameProblem } from "../monitors/validate.js";
import type { Entitlement } from "../plans/entitlement.js";
import { toFetchUrl } from "../target-input.js";
import { findProhibitedTarget } from "../tos-blocklist.js";
import { UrlValidationError, validateUrl } from "../url-validator.js";

export type CareSite = typeof careSites.$inferSelect;

/** The choices offered; a plan's own shortest interval applies on top. */
export const CHECK_MINUTES = [1, 5, 15, 30, 60] as const;
const MAX_URL = 2_000;

export function minutesProblem(value: unknown, plan: Entitlement | null): string | null {
  if (!CHECK_MINUTES.includes(value as never)) return `'check_minutes' must be one of: ${CHECK_MINUTES.join(", ")}.`;
  const shortest = plan?.limits.minCheckMinutes;
  return shortest && (value as number) < shortest ? `'check_minutes' must be at least ${shortest} on this plan.` : null;
}

/** The address as it will be fetched, or what is wrong with it. */
export async function readSiteUrl(value: unknown): Promise<{ url: string } | { problem: string }> {
  if (typeof value !== "string" || !value.trim()) return { problem: "'url' (the website's address) is required." };
  const typed = toFetchUrl(value);
  if (typed.length > MAX_URL) return { problem: `'url' must be at most ${MAX_URL} characters.` };
  if (URL.canParse(typed) && findProhibitedTarget(typed)) return { problem: "This website's terms do not allow automated checks, so it cannot be added." };
  try {
    assertSendable(typed);
    await validateUrl(typed);
  } catch (err) {
    if (err instanceof UrlValidationError || isCapabilityRefusal(err)) return { problem: (err as Error).message };
    throw err;
  }
  const url = new URL(typed);
  url.hash = "";
  return { url: url.href };
}

export interface SiteSettings { name?: string | null; checkMinutes?: number; alerts?: boolean }

/** The settings in a request body, for adding and for changing. */
export function readSettings(body: Record<string, unknown>, plan: Entitlement | null): { settings: SiteSettings } | { problem: string } {
  const settings: SiteSettings = {};
  if (body.name !== undefined) {
    const problem = body.name === null ? null : nameProblem(body.name);
    if (problem) return { problem };
    settings.name = (body.name as string | null)?.trim() || null;
  }
  if (body.check_minutes !== undefined) {
    const problem = minutesProblem(body.check_minutes, plan);
    if (problem) return { problem };
    settings.checkMinutes = body.check_minutes as number;
  }
  if (body.alerts !== undefined) {
    if (typeof body.alerts !== "boolean") return { problem: "'alerts' must be true or false." };
    settings.alerts = body.alerts;
  }
  return { settings };
}

export type AddResult = { kind: "added"; site: CareSite } | { kind: "exists"; site: CareSite } | { kind: "full" };

/** One at a time per account, so two requests cannot both take the last place. */
export async function addSite(userId: string, plan: Entitlement, url: string, settings: SiteSettings): Promise<AddResult> {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"care-sites:" + userId}))`);
    const [same] = await tx.select().from(careSites).where(and(eq(careSites.userId, userId), eq(careSites.url, url))).limit(1);
    if (same) return { kind: "exists", site: same };
    const count = await tx.$count(careSites, eq(careSites.userId, userId));
    if (count >= plan.limits.maxSites) return { kind: "full" };
    const [site] = await tx.insert(careSites).values({
      userId, url, name: settings.name ?? null, alerts: settings.alerts ?? true,
      checkMinutes: settings.checkMinutes ?? Math.max(5, plan.limits.minCheckMinutes),
    }).returning();
    return { kind: "added", site: site! };
  });
}

/**
 * Turning alerts off drops what was not sent yet and forgets what the owner was
 * told, so turning them on again reports the site as it is then.
 */
export async function changeSite(userId: string, id: string, settings: SiteSettings): Promise<CareSite | null> {
  return getDb().transaction(async (tx) => {
    const [site] = await tx.update(careSites).set({
      ...(settings.name !== undefined ? { name: settings.name } : {}),
      ...(settings.alerts !== undefined ? { alerts: settings.alerts } : {}),
      ...(settings.alerts === false ? { toldDown: false } : {}),
      // A shorter interval starts now rather than at the end of the old one.
      ...(settings.checkMinutes !== undefined
        ? { checkMinutes: settings.checkMinutes, nextCheckAt: sql`LEAST(${careSites.nextCheckAt}, now() + make_interval(mins => ${settings.checkMinutes}::int))` }
        : {}),
    }).where(and(eq(careSites.id, id), eq(careSites.userId, userId))).returning();
    if (site && settings.alerts === false) {
      await tx.execute(sql`DELETE FROM care_alerts WHERE site_id = ${id}::uuid AND state = 'pending'`);
    }
    return site ?? null;
  });
}

/** The site, its history and its alerts. */
export async function removeSite(userId: string, id: string): Promise<boolean> {
  const gone = await getDb().delete(careSites).where(and(eq(careSites.id, id), eq(careSites.userId, userId))).returning({ id: careSites.id });
  return gone.length > 0;
}
