/**
 * Paid recurring monitors — what can be monitored and the limits that keep it
 * sane (DEC-20261220-B layer 2; design:
 * docs/strategy/2026-12-22-paid-monitors-design.md).
 *
 * A monitor is one existing tool, a fixed input and an interval. Only the
 * tools listed here can be monitored, and each names the output fields a
 * change is judged on. The list is code, not data, because a tool without a
 * meaningful "watched" snapshot would bill every run and never say anything
 * useful. Whether a listed tool is servable right now (active, visible,
 * priced, not paused) is decided by POST /v1/do on every run, not here.
 */

/**
 * The launch switch, STRALE_MONITORS_ENABLED:
 *
 *  - "true" → "on": launched, for every account;
 *  - "internal:<account id>[,<account id>…]" → "internal": the scheduler runs,
 *    but only the listed accounts see the routes or have monitors run.
 *    Everyone else gets the same 404 as when monitors are off, and nothing is
 *    published (no OpenAPI entry, no MCP tool);
 *  - unset or anything else → "off". That includes "internal" without a list,
 *    and a list with one entry that is not an account id.
 *
 * The accounts are listed by id, not recognised by their email address as in
 * lib/internal-accounts.ts: signup does not verify that the caller owns the
 * address, so anyone could register one that rule matches.
 */
export type MonitorsMode = "off" | "internal" | "on";

const INTERNAL_PREFIX = "internal:";
const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The accounts internal mode is open to; empty in every other mode. */
export function monitorInternalAccountIds(): string[] {
  const value = process.env.STRALE_MONITORS_ENABLED ?? "";
  if (!value.startsWith(INTERNAL_PREFIX)) return [];
  const ids = value.slice(INTERNAL_PREFIX.length).split(",").map((id) => id.trim().toLowerCase());
  return ids.every((id) => ACCOUNT_ID.test(id)) ? ids : [];
}

export function monitorsMode(): MonitorsMode {
  if (process.env.STRALE_MONITORS_ENABLED === "true") return "on";
  return monitorInternalAccountIds().length ? "internal" : "off";
}

/** Open to customers. Everything public (OpenAPI, MCP tools) asks this, never the mode's other values. */
export function monitorsLaunched(): boolean {
  return monitorsMode() === "on";
}

const HOUR = 3_600;
const DAY = 24 * HOUR;

/** No monitor runs more often than hourly: Strale does not compete with 1-minute pingers. */
export const MIN_INTERVAL_SECONDS = HOUR;
/** And at least monthly. */
export const MAX_INTERVAL_SECONDS = 31 * DAY;
/** Monitors per account (deleted ones not counted). */
export const MAX_MONITORS_PER_ACCOUNT = 50;
/** €100 a month for one monitor, the same ceiling as the hourly account cap. */
export const MAX_MONTHLY_CAP_CENTS = 10_000;

export type Snapshot = Record<string, unknown>;

export interface MonitorableTool {
  /** Shortest interval allowed for this tool, in seconds. */
  minIntervalSeconds: number;
  /** The fields a change is judged on, from a successful output. */
  watch: (output: Record<string, unknown>) => Snapshot;
}

function pick(output: Record<string, unknown>, fields: readonly string[]): Snapshot {
  const out: Snapshot = {};
  for (const f of fields) out[f] = output[f] ?? null;
  return out;
}

function sortedStrings(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return [...new Set(value.map((v) => (typeof v === "string" ? v : String(v))))].sort();
}

/**
 * One watched field of a per-keyword result list, as [keyword, value] pairs in
 * keyword order, so the order the tool answers in is not a change. Pairs and
 * not an object: the snapshot is stored as jsonb, which reorders object keys
 * and would make every run look changed. The keyword stays inside the value
 * because field names are sent in alerts and kept on run rows after the
 * monitor is deleted.
 */
function byKeyword(results: unknown, field: string): Array<[string, unknown]> | null {
  if (!Array.isArray(results)) return null;
  return results
    .map((r): [string, unknown] => [String(r?.keyword ?? ""), r?.[field] ?? null])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

const TOOLS: Record<string, MonitorableTool> = {
  "uptime-check": {
    minIntervalSeconds: HOUR,
    watch: (o) => pick(o, ["status", "status_code", "final_url"]),
  },
  "url-health-check": {
    minIntervalSeconds: HOUR,
    watch: (o) => pick(o, ["is_up", "status_code", "ssl_valid"]),
  },
  "ssl-check": {
    minIntervalSeconds: HOUR,
    watch: (o) => pick(o, ["valid", "is_expired", "issuer", "valid_to"]),
  },
  "header-security-check": {
    minIntervalSeconds: HOUR,
    watch: (o) => ({ grade: o.grade ?? null, missing: sortedStrings(o.missing) }),
  },
  "tech-stack-detect": {
    minIntervalSeconds: HOUR,
    watch: (o) => ({
      technologies: Array.isArray(o.technologies)
        ? sortedStrings(o.technologies.map((t) => (t && typeof t === "object" ? (t as { name?: unknown }).name : t)))
        : null,
    }),
  },
  "keyword-rank-check": {
    minIntervalSeconds: HOUR,
    watch: (o) => pick(o, ["found", "position", "url"]),
  },
  // Up to ten keywords for one domain; the same fields, each keyed by keyword.
  "keyword-rank-batch": {
    minIntervalSeconds: HOUR,
    watch: (o) => ({
      found: byKeyword(o.results, "found"),
      position: byKeyword(o.results, "position"),
      url: byKeyword(o.results, "url"),
    }),
  },
  // Registry WHOIS servers rate-limit; nothing there changes hourly.
  "whois-lookup": {
    minIntervalSeconds: DAY,
    watch: (o) => ({
      registrar: o.registrar ?? null,
      expires: o.expires ?? null,
      name_servers: sortedStrings(o.name_servers),
    }),
  },
};

const testTools = new Map<string, MonitorableTool>();

export function monitorableTool(slug: string): MonitorableTool | null {
  return TOOLS[slug] ?? testTools.get(slug) ?? null;
}

export function monitorableSlugs(): string[] {
  return Object.keys(TOOLS).sort();
}

/** Test seam: make a seeded test capability monitorable. */
export function _registerMonitorableForTests(slug: string, tool: MonitorableTool): void {
  testTools.set(slug, tool);
}

/** Field names whose value differs between two snapshots (null previous = first run, no change). */
export function changedFields(previous: Snapshot | null | undefined, current: Snapshot): string[] {
  if (!previous) return [];
  const keys = [...new Set([...Object.keys(previous), ...Object.keys(current)])].sort();
  return keys.filter((k) => JSON.stringify(previous[k] ?? null) !== JSON.stringify(current[k] ?? null));
}

/**
 * The Idempotency-Key a run sends to /v1/do: one per monitor and slot. The
 * slot is in microseconds since the epoch, the precision of `scheduled_for`,
 * so two slots can never share a key (a key in whole seconds did: a monitor
 * resumed within the second of its last run replayed that run's result).
 */
export function runIdempotencyKey(monitorId: string, slotEpochMicros: string): string {
  return `monitor:${monitorId}:${slotEpochMicros}`;
}
