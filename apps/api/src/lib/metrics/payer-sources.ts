/**
 * Where paying buyers come from, one ISO week at a time (P-016).
 *
 * Built from what each call already recorded (`transactions.client_meta`) and
 * the label saved at sign-up (`users.signup_src`). Nothing here follows a
 * person between visits, and no wallet hash, account id, address, referrer
 * URL or caller-written text leaves `collectPayerSources`: a source is either
 * one of our own fixed names or an "unknown"/"other" line.
 *
 * Money is cash, as in GOALS.md (DEC-20261220-A): x402 in full, wallet calls
 * only for the part a top-up paid for. Someone who has only spent welcome
 * credit is not a paying buyer here. A failed call is never charged, so it is
 * in no revenue figure. Weeks are the same UTC Monday-to-Monday weeks as the
 * rest of the business summary, and our own traffic is excluded by the same
 * rule (`externalCustomers`).
 */
import { sql } from "drizzle-orm";
import { ENTRY_POINTS } from "strale-mcp/entry-points";
import { getDb } from "../../db/index.js";
import { KNOWN_VENUES, PUBLISHED_SOURCE_TAGS, resolveDiscoverySource } from "../discovery-source.js";
import { classifyTransactionFailure, countsAgainstCapability } from "../transaction-failure-taxonomy.js";
import { ACTOR_KEY_SQL } from "./actor-identity.js";
import { CASH_CREDIT_TYPES, cashedCallsBy, type CashedCall } from "./commercial.js";
import { coversWindow } from "./instruments.js";
import { externalCustomers, internalUserIds } from "./populations.js";

const DAY = 86_400_000;
/** As `concentration()`: who is new needs this much recorded history before the week. */
const NEW_PAYER_LOOKBACK_DAYS = 90;

/** What a paid call says about where it came from. Lower-cased and cut in SQL. */
export interface SourceSignals {
  /** Package name from X-Strale-Client, without the version. */
  client?: string | null;
  src?: string | null;
  /** Host of the Referer header. Never the path or the query. */
  referer_host?: string | null;
  /** First word of the user agent, without the version. */
  agent?: string | null;
  /** `users.signup_src` of the account that called. */
  signup?: string | null;
}

const PRINTABLE = new Set<string>([...KNOWN_VENUES, ...PUBLISHED_SOURCE_TAGS, ...ENTRY_POINTS.map((e) => e.src)]);

/** Our own packages, by the name they send in X-Strale-Client. */
const PACKAGES: Record<string, string> = {
  "composio-strale": "Composio",
  "n8n-nodes-strale": "n8n",
  "zapier-strale": "Zapier",
  "clay-template": "Clay template",
  "langchain-strale": "LangChain",
  "straleio-langchain": "LangChain",
  "crewai-strale": "CrewAI",
  "google-adk-strale": "Google ADK",
  "openai-agents-strale": "OpenAI Agents",
  "pydantic-ai-strale": "Pydantic AI",
  "semantic-kernel-strale": "Semantic Kernel",
  "strale-semantic-kernel": "Semantic Kernel",
  "strale-ai-sdk": "Vercel AI SDK",
  "strale-cli": "Strale command line",
  "strale-a2a": "A2A",
  "straleio": "Strale SDK",
  "straleio-js": "Strale SDK",
  "straleio-python": "Strale SDK",
};

/** HTTP clients worth naming for a wallet that carries no source. */
const X402_CLIENTS = new Set([
  "x402-fetch", "x402-axios", "axios", "node", "node-fetch", "undici", "bun", "deno", "python-requests",
  "python-httpx", "python", "go-http-client", "okhttp", "curl", "mozilla",
]);

/** A label that may be printed, "other tag" for one we do not know, or null when none was sent. */
function printable(label: string | null | undefined): string | null {
  const value = label?.trim().toLowerCase();
  if (!value) return null;
  return PRINTABLE.has(value) ? value : "other tag";
}

function venueOf(s: SourceSignals): string | null {
  const own = s.referer_host && /(^|\.)strale\.(io|dev)$/.test(s.referer_host);
  const found = resolveDiscoverySource({
    referer: s.referer_host && !own ? `https://${s.referer_host}` : null,
    userAgent: s.agent,
  });
  return found && PRINTABLE.has(found.tag) ? found.tag : null;
}

/** The sign-up part of an account's source, as it is printed. */
export function signupSourceName(signup: string | null | undefined): string {
  return printable(signup) ?? "not recorded";
}

/**
 * One fixed name per paid call. The tool it came through first, then the mark on the address or the site it
 * came from, then, for an account, the sign-up.
 */
export function paymentSource(s: SourceSignals, rail: "x402" | "account"): string {
  const tag = printable(s.src);
  if (tag === "claude-connector") return "Claude connector";
  if (s.client === "strale-mcp") return tag ? `MCP (${tag})` : "MCP (listing not recorded)";
  const pkg = s.client && Object.hasOwn(PACKAGES, s.client) ? PACKAGES[s.client] : undefined;
  if (pkg) return pkg;
  const venue = tag ?? venueOf(s);
  if (venue === "n8n") return "n8n";
  if (venue === "zapier") return "Zapier";
  if (venue === "clay-template") return "Clay template";
  if (rail === "x402") {
    if (venue) return `x402 (${venue})`;
    if (s.agent && X402_CLIENTS.has(s.agent)) return `x402 (directory unknown, client ${s.agent === "mozilla" ? "browser" : s.agent})`;
    return "x402 (directory and client unknown)";
  }
  return venue ? `Direct API (${venue})` : `Direct API (sign-up: ${signupSourceName(s.signup)})`;
}

export interface SourceRow {
  source: string;
  /** A payer that used two sources is in both rows. */
  payers: number;
  new_payers: number | null;
  cents: number;
}

export interface SignupSourceRow { source: string; signups: number; payers: number; cents: number }

export interface PayerSourceWeek {
  from: string;
  to: string;
  /** Cash behind completed calls, and everything billed (given credit included). */
  cash_cents: number;
  billed_cents: number;
  /** Cash without the largest payer. */
  cash_without_top_cents: number;
  /** Cash on calls no payer could be tied to. */
  unattributed_cents: number;
  payers: number;
  /** Paid for the first time. Null while the history is too short to know. */
  new_payers: number | null;
  returning_payers: number | null;
  returning_cents: number | null;
  top_share: number | null;
  signups: number;
  /** Sign-ups old enough for their first 24 hours to be over, and those that made a call in them. */
  signups_judged: number;
  signups_called: number;
  attempts: number;
  failed_our_side: number;
  failed_unclassified: number;
  sources: SourceRow[];
  signup_sources: SignupSourceRow[];
}

type SourcedCall = CashedCall & { group: string | null };
type SignupRow = { signup: string | null; signups: number; judged: number; called: number };
type AttemptRow = { status: string; error: string | null; n: number };

/** Whole cents per row that add up to the rounded total (largest remainder first). */
function roundToTotal(parts: number[]): number[] {
  const out = parts.map(Math.floor);
  let left = Math.round(parts.reduce((a, b) => a + b, 0)) - out.reduce((a, b) => a + b, 0);
  const order = parts.map((p, i) => [p - Math.floor(p), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) { if (left <= 0) break; out[i]! += 1; left -= 1; }
  return out;
}

/** Pure: everything the table says, from rows. `priorPayers` is null when who is new cannot be known. */
export function summarizePayerWeek(input: {
  from: Date; to: Date;
  calls: SourcedCall[];
  priorPayers: Set<string> | null;
  signups: SignupRow[];
  attempts: AttemptRow[];
}): PayerSourceWeek {
  const { priorPayers } = input;
  // Round per payer and way of paying, as cashedCalls does, so the total is
  // the same figure the rest of the email gives for the week.
  const byActor = new Map<string, SourcedCall[]>();
  for (const c of input.calls) {
    const key = `${c.actorKey}|${c.funding}`;
    byActor.set(key, [...(byActor.get(key) ?? []), c]);
  }
  const calls = [...byActor.values()].flatMap((list) => {
    const cents = roundToTotal(list.map((c) => c.cashCents));
    return list.map((c, i) => ({ ...c, cashCents: cents[i]! }));
  });

  const cashByPayer = new Map<string, number>();
  for (const c of calls) {
    if (c.actorKey !== null && c.cashCents > 0) cashByPayer.set(c.actorKey, (cashByPayer.get(c.actorKey) ?? 0) + c.cashCents);
  }
  const cash = calls.reduce((a, c) => a + c.cashCents, 0);
  const top = Math.max(0, ...cashByPayer.values());
  const returning = priorPayers && [...cashByPayer].filter(([key]) => priorPayers.has(key));

  const sources = new Map<string, { payers: Set<string>; cents: number }>();
  const signupSources = new Map<string, { signups: number; payers: Set<string>; cents: number }>();
  const signupRow = (name: string) => {
    const row = signupSources.get(name) ?? { signups: 0, payers: new Set<string>(), cents: 0 };
    signupSources.set(name, row);
    return row;
  };
  for (const c of calls) {
    if (c.cashCents <= 0) continue;
    const signals = JSON.parse(c.group ?? "{}") as SourceSignals;
    const name = paymentSource(signals, c.funding === "x402" ? "x402" : "account");
    const row = sources.get(name) ?? { payers: new Set<string>(), cents: 0 };
    sources.set(name, row);
    row.cents += c.cashCents;
    if (c.actorKey !== null) row.payers.add(c.actorKey);
    if (c.actorKey?.startsWith("user:")) {
      const signup = signupRow(signupSourceName(signals.signup));
      signup.payers.add(c.actorKey);
      signup.cents += c.cashCents;
    }
  }
  for (const r of input.signups) signupRow(signupSourceName(r.signup)).signups += Number(r.signups);

  let attempts = 0;
  let ours = 0;
  let unclassified = 0;
  for (const r of input.attempts) {
    const n = Number(r.n);
    attempts += n;
    if (r.status === "completed") continue;
    const cls = classifyTransactionFailure(r.error);
    if (cls === "unclassified") unclassified += n;
    // An empty or refused account of ours is no fault of the tool, and still our side to the buyer.
    else if (countsAgainstCapability(cls) || cls === "own_account") ours += n;
  }
  const sum = (pick: (r: SignupRow) => number) => input.signups.reduce((a, r) => a + Number(pick(r)), 0);
  const byCents = <T extends { source: string; cents: number }>(a: T, b: T) => b.cents - a.cents || a.source.localeCompare(b.source);

  return {
    from: input.from.toISOString(), to: input.to.toISOString(),
    cash_cents: cash,
    billed_cents: calls.reduce((a, c) => a + c.cents, 0),
    cash_without_top_cents: cash - top,
    unattributed_cents: calls.filter((c) => c.actorKey === null).reduce((a, c) => a + c.cashCents, 0),
    payers: cashByPayer.size,
    new_payers: returning ? cashByPayer.size - returning.length : null,
    returning_payers: returning ? returning.length : null,
    returning_cents: returning ? returning.reduce((a, [, cents]) => a + cents, 0) : null,
    top_share: cash > 0 && cashByPayer.size > 0 ? top / cash : null,
    signups: sum((r) => r.signups), signups_judged: sum((r) => r.judged), signups_called: sum((r) => r.called),
    attempts, failed_our_side: ours, failed_unclassified: unclassified,
    sources: [...sources].map(([source, r]) => ({
      source, payers: r.payers.size, cents: r.cents,
      new_payers: priorPayers ? [...r.payers].filter((key) => !priorPayers.has(key)).length : null,
    })).sort(byCents),
    signup_sources: [...signupSources].map(([source, r]) => ({ source, signups: r.signups, payers: r.payers.size, cents: r.cents }))
      .sort((a, b) => b.signups - a.signups || byCents(a, b)),
  };
}

async function rows<T>(q: ReturnType<typeof sql>): Promise<T[]> {
  return (await getDb().execute(q)) as unknown as T[];
}

/** Only the first word of the user agent and the host of the referrer are read. */
const SIGNALS = sql`jsonb_build_object(
  'client', lower(split_part(left(t.client_meta->>'client_header', 64), '/', 1)),
  'src', lower(left(t.client_meta->>'src', 64)),
  'referer_host', lower(substring(t.client_meta->>'referer' from '^https?://([A-Za-z0-9.-]+)')),
  'agent', lower(split_part(split_part(left(t.client_meta->>'ua', 64), '/', 1), ' ', 1)),
  'signup', (SELECT su.signup_src FROM users su WHERE su.id = t.user_id))::text`;

async function collectWeek(from: Date, endExclusive: Date, asOf: Date): Promise<PayerSourceWeek> {
  const to = new Date(endExclusive.getTime() - 1);
  const fromIso = from.toISOString();
  const endIso = endExclusive.toISOString();
  const cashTypes = sql.raw(CASH_CREDIT_TYPES.map((t) => `'${t}'`).join(", "));
  const knowsHistory = coversWindow("x402_payer_identity", new Date(from.getTime() - NEW_PAYER_LOOKBACK_DAYS * DAY)).ok;
  const [calls, prior, signups, attempts] = await Promise.all([
    cashedCallsBy(from, endExclusive, SIGNALS, { endExclusive: true }),
    // Everyone who paid cash before the week: x402, or a wallet call after the first top-up. The first
    // top-up is worked out once per account: looking it up per call reads the whole ledger every time.
    knowsHistory ? rows<{ actor_key: string | null }>(sql`
      WITH first_cash AS (
        SELECT w.user_id, MIN(wt.created_at) AS at
        FROM wallet_transactions wt JOIN wallets w ON w.id = wt.wallet_id
        WHERE wt.type IN (${cashTypes}) GROUP BY w.user_id)
      SELECT DISTINCT ${sql.raw(ACTOR_KEY_SQL)} AS actor_key
      FROM transactions t LEFT JOIN first_cash fc ON fc.user_id = t.user_id
      WHERE t.status = 'completed' AND t.price_cents > 0 AND t.created_at < ${fromIso}
        AND ${externalCustomers("t")}
        AND (t.payment_method = 'x402' OR fc.at <= t.created_at)`) : null,
    rows<SignupRow>(sql`
      SELECT u.signup_src AS signup, COUNT(*)::int AS signups,
        COUNT(*) FILTER (WHERE u.created_at <= ${new Date(asOf.getTime() - DAY).toISOString()})::int AS judged,
        COUNT(*) FILTER (WHERE u.created_at <= ${new Date(asOf.getTime() - DAY).toISOString()} AND EXISTS (
          SELECT 1 FROM transactions t WHERE t.user_id = u.id AND t.status = 'completed'
            AND t.created_at >= u.created_at AND t.created_at < u.created_at + interval '24 hours'))::int AS called
      FROM users u
      WHERE u.created_at >= ${fromIso} AND u.created_at < ${endIso} AND u.id NOT IN (${internalUserIds()})
      GROUP BY 1`),
    rows<AttemptRow>(sql`
      SELECT t.status, CASE WHEN t.status = 'failed' THEN t.error END AS error, COUNT(*)::int AS n
      FROM transactions t
      WHERE t.status IN ('completed', 'failed') AND t.price_cents > 0
        AND t.created_at >= ${fromIso} AND t.created_at < ${endIso} AND ${externalCustomers("t")}
      GROUP BY 1, 2`),
  ]);
  return summarizePayerWeek({
    from, to, calls, signups, attempts,
    priorPayers: prior ? new Set(prior.map((r) => r.actor_key).filter((k): k is string => k !== null)) : null,
  });
}

export interface PayerSources { last: PayerSourceWeek; before: PayerSourceWeek }

/** The last full week and the week before it; `weekEnd` is the UTC Monday that closes the last one. */
export async function collectPayerSources(weekEnd: Date, asOf: Date): Promise<PayerSources> {
  const start = new Date(weekEnd.getTime() - 7 * DAY);
  const last = await collectWeek(start, weekEnd, asOf);
  return { last, before: await collectWeek(new Date(start.getTime() - 7 * DAY), start, asOf) };
}
