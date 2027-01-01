/**
 * What a buyer can do with a list: price it, start it, stop it, continue it,
 * download it, delete it. The routes (routes/lists.ts) only read the request
 * and write the answer. The checks themselves run in lib/lists/runner.ts.
 */
import { createHash } from "node:crypto";
import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { capabilities, checkListItems, checkLists } from "../../db/schema.js";
import { freeCallsBeforeStart, isMeteredFreeTool, readAccountFreeCalls } from "../account-free-calls.js";
import { apiError, type ApiError } from "../errors.js";
import { readWalletSnapshot } from "../wallet-service.js";
import type { User } from "../../types.js";
import { decodeFile } from "./csv.js";
import {
  LIST_KEEP_DAYS,
  LIST_MAX_STORED_PER_ACCOUNT,
  LIST_QUOTE_KEEP_HOURS,
  listToolBySlug,
  listTools,
  type ListCheck,
  type ListTool,
} from "./config.js";
import { planList, renderList, type ItemAnswer } from "./plan.js";
import { callKeySql, rowsOf, wakeListRunner, type WaitReason } from "./runner.js";

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type ListRow = Omit<typeof checkLists.$inferSelect, "content">;

export type Refusal = { ok: false; status: 400 | 402 | 404 | 409 | 503; error: ApiError };
export type Outcome<T> = ({ ok: true } & T) | Refusal;

const refuse = (status: Refusal["status"], error: ApiError): Refusal => ({ ok: false, status, error });
const euros = (cents: number) => `€${(cents / 100).toFixed(2)}`;

/** Everything but the file, which only the download needs. */
const LIST_COLUMNS = {
  id: checkLists.id, userId: checkLists.userId, apiKeyId: checkLists.apiKeyId, capabilitySlug: checkLists.capabilitySlug,
  status: checkLists.status, stopReason: checkLists.stopReason, waitReason: checkLists.waitReason, notBefore: checkLists.notBefore,
  columnName: checkLists.columnName, delimiter: checkLists.delimiter, hasHeader: checkLists.hasHeader, columnIndex: checkLists.columnIndex,
  rowCount: checkLists.rowCount, valueRows: checkLists.valueRows, checkCount: checkLists.checkCount, perCall: checkLists.perCall, priceCents: checkLists.priceCents, freeCalls: checkLists.freeCalls,
  idempotencyHash: checkLists.idempotencyHash, requestHash: checkLists.requestHash, lastClaimedAt: checkLists.lastClaimedAt,
  startedAt: checkLists.startedAt, finishedAt: checkLists.finishedAt, deletedAt: checkLists.deletedAt,
  expiresAt: checkLists.expiresAt, createdAt: checkLists.createdAt,
} as const;

/** The caller's own lists: the account's, narrowed to the key for a scoped key. */
function ownedBy(user: User, apiKeyId: string | null): SQL {
  return and(
    eq(checkLists.userId, user.id),
    isNull(checkLists.deletedAt),
    ...(apiKeyId ? [eq(checkLists.apiKeyId, apiKeyId)] : []),
  )!;
}

export async function findList(user: User, apiKeyId: string | null, id: string, db: Db | Tx = getDb()): Promise<ListRow | null> {
  const [row] = await db.select(LIST_COLUMNS).from(checkLists).where(and(eq(checkLists.id, id), ownedBy(user, apiKeyId))).limit(1);
  return row ?? null;
}

export async function listLists(user: User, apiKeyId: string | null): Promise<ListRow[]> {
  return getDb().select(LIST_COLUMNS).from(checkLists).where(ownedBy(user, apiKeyId))
    .orderBy(sql`${checkLists.createdAt} DESC`).limit(LIST_MAX_STORED_PER_ACCOUNT);
}

// ─── Showing a list ─────────────────────────────────────────────────────────

interface Progress { checked: number; failed: number; charged: number }

/** What was charged is read from the calls' own transactions, so it is true also for a call the list lost track of. */
async function progressOf(ids: readonly string[]): Promise<Map<string, Progress>> {
  const out = new Map<string, Progress>();
  if (ids.length === 0) return out;
  const lists = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
  const rows = rowsOf<Progress & { list_id: string }>(await getDb().execute(sql`
    WITH i AS MATERIALIZED (SELECT list_id, call_no, state, claimed_at FROM check_list_items WHERE list_id IN (${lists})),
    paid AS (
      SELECT c.list_id, sum(t.price_cents)::int AS cents
      FROM (SELECT DISTINCT list_id, call_no FROM i WHERE claimed_at IS NOT NULL) c
      JOIN check_lists l ON l.id = c.list_id
      JOIN transactions t ON t.user_id = l.user_id AND t.idempotency_key = ${callKeySql("c")} AND t.status = 'completed'
      GROUP BY 1
    )
    SELECT i.list_id,
           count(*) FILTER (WHERE i.state = 'done')::int AS checked,
           count(*) FILTER (WHERE i.state = 'failed')::int AS failed,
           COALESCE(max(paid.cents), 0)::int AS charged
    FROM i LEFT JOIN paid ON paid.list_id = i.list_id
    GROUP BY 1`));
  for (const r of rows) out.set(r.list_id, r);
  return out;
}

/** Calls a list of this many distinct values takes. */
const callsFor = (checks: number, perCall: number) => Math.ceil(checks / perCall);
const maximumOf = (l: Pick<ListRow, "checkCount" | "perCall" | "priceCents" | "freeCalls">) => (callsFor(l.checkCount, l.perCall) - l.freeCalls) * l.priceCents;
const priced = (calls: number, perCall: number, priceCents: number, free: number) =>
  `${calls} ${perCall > 1 ? `group${calls === 1 ? "" : "s"} of up to ${perCall}` : `check${calls === 1 ? "" : "s"}`} at ${euros(priceCents)}${free ? `, ${free} of them free` : ""}`;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export async function presentLists(rows: readonly ListRow[]): Promise<Record<string, unknown>[]> {
  const progress = await progressOf(rows.map((r) => r.id));
  return rows.map((l) => {
    const p = progress.get(l.id) ?? { checked: 0, failed: 0, charged: 0 };
    const waiting = l.status === "running" && l.waitReason && l.notBefore && l.notBefore.getTime() > Date.now();
    return {
      id: l.id,
      check: listToolBySlug(l.capabilitySlug)?.check ?? null,
      capability_slug: l.capabilitySlug,
      status: l.status,
      stop_reason: l.stopReason,
      waiting: waiting ? { reason: l.waitReason as WaitReason, until: iso(l.notBefore) } : null,
      column: { name: l.columnName, number: l.columnIndex + 1 },
      rows: l.rowCount,
      rows_to_check: l.valueRows,
      checks: l.checkCount,
      calls: callsFor(l.checkCount, l.perCall),
      checks_per_call: l.perCall,
      price_cents: l.priceCents,
      free_calls: l.freeCalls,
      max_total_price_cents: maximumOf(l),
      checked: p.checked,
      failed: p.failed,
      left: l.checkCount - p.checked - p.failed,
      charged_cents: p.charged,
      created_at: iso(l.createdAt),
      started_at: iso(l.startedAt),
      finished_at: iso(l.finishedAt),
      deleted_after: iso(l.expiresAt),
      file_url: l.startedAt ? `/v1/lists/${l.id}/file` : null,
    };
  });
}

// ─── Price and balance ──────────────────────────────────────────────────────

async function onSale(tool: ListTool, db: Db | Tx): Promise<{ priceCents: number; isFreeTier: boolean } | null> {
  const [cap] = await db.select({ priceCents: capabilities.priceCents, isFreeTier: capabilities.isFreeTier })
    .from(capabilities)
    .where(and(eq(capabilities.slug, tool.slug), eq(capabilities.isActive, true), eq(capabilities.visible, true)))
    .limit(1);
  return cap ?? null;
}

const unavailable = () => refuse(503, apiError("capability_unavailable", "This check is not available right now. Nothing was charged."));

interface Sale { tool: ListTool; cap: { priceCents: number; isFreeTier: boolean }; calls: number; free: number; maximum: number }

/**
 * The tool that makes this many checks cheapest for this account, its free
 * monthly calls counted. At the same cost, the one that leaves those alone.
 */
async function cheapest(user: User, check: ListCheck, checks: number, db: Db): Promise<Sale | null> {
  let best: Sale | null = null;
  for (const tool of listTools(check)) {
    const cap = await onSale(tool, db);
    if (!cap) continue;
    const calls = callsFor(checks, tool.perCall);
    const free = await freeCallsFor(user, cap, calls, db);
    const maximum = (calls - free) * cap.priceCents;
    if (!best || maximum < best.maximum || (maximum === best.maximum && free < best.free)) best = { tool, cap, calls, free, maximum };
  }
  return best;
}

/** How many of these calls the account's free monthly calls can cover at this moment. */
async function freeCallsFor(user: User, tool: { priceCents: number; isFreeTier: boolean }, calls: number, db: Db | Tx = getDb()): Promise<number> {
  if (!tool.isFreeTier) return 0;
  if (!isMeteredFreeTool(tool) || freeCallsBeforeStart(user)) return calls;
  return Math.min(calls, (await readAccountFreeCalls(db, user.id)).remaining);
}

interface StartCheck { needCents: number; availableCents: number }

async function balanceFor(user: User, needCents: number, db: Db | Tx): Promise<StartCheck> {
  return { needCents, availableCents: (await readWalletSnapshot(db, user.id))?.availableCents ?? 0 };
}

const tooLittle = (b: StartCheck) => refuse(402, apiError("insufficient_balance",
  `This list can cost up to ${euros(b.needCents)} and your balance is ${euros(b.availableCents)}. Nothing was charged.`,
  { required_cents: b.needCents, available_cents: b.availableCents, topup_url: "https://strale.io/topup" }));

const anotherRunning = () => refuse(409, apiError("request_in_progress",
  "Another list of yours is running. Wait for it or stop it, then start this one.",
  { retryable: true, fix: "See GET /v1/lists for the running list; stop it with POST /v1/lists/{id}/stop." }));

function isUniqueViolation(err: unknown, index: string): boolean {
  for (let e = err as { code?: string; constraint_name?: string; constraint?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (e.code === "23505") return (e.constraint_name ?? e.constraint ?? "") === index;
  }
  return false;
}

// ─── Upload ─────────────────────────────────────────────────────────────────

export interface UploadRequest {
  bytes: Uint8Array;
  check: ListCheck;
  column: string | null;
  /** The most the caller accepts for the whole list. Given, the list starts at once. */
  maxTotalCents: number | null;
  idempotencyKey: string | null;
}

export interface Uploaded { list: ListRow; extra: Record<string, unknown>; replay: boolean }

export async function uploadList(user: User, apiKeyId: string | null, req: UploadRequest): Promise<Outcome<Uploaded>> {
  const db = getDb();
  const requestHash = createHash("sha256")
    .update(JSON.stringify([req.check, req.column, req.maxTotalCents])).update("\0").update(req.bytes).digest("hex");
  const keyHash = req.idempotencyKey === null ? null : createHash("sha256").update(req.idempotencyKey).digest("hex");
  if (keyHash) {
    const earlier = await byKey(user, keyHash, db);
    if (earlier) return replay(earlier, requestHash, apiKeyId);
  }

  const decoded = decodeFile(req.bytes);
  if (!decoded.ok) return refuse(400, apiError("invalid_request", decoded.problem));
  const plan = planList(decoded.text, listTools(req.check)[0]!, req.column);
  if (!plan.ok) return refuse(400, apiError("invalid_request", plan.problem, plan.columns ? { columns: plan.columns } : undefined));

  const checks = plan.values.length;
  const sale = await cheapest(user, req.check, checks, db);
  if (!sale) return unavailable();
  const { tool, cap, calls, free, maximum } = sale;
  const startNow = req.maxTotalCents !== null;
  if (startNow && req.maxTotalCents! < maximum) {
    return refuse(402, apiError("budget_exceeded",
      `This list can cost up to ${euros(maximum)} (${priced(calls, tool.perCall, cap.priceCents, free)}), which is above your max_total_price_cents of ${req.maxTotalCents}. Nothing was run or charged.`,
      { checks, calls, price_cents: cap.priceCents, free_calls: free, max_total_price_cents: maximum }));
  }
  if (startNow) {
    const b = await balanceFor(user, maximum, db);
    if (b.availableCents < b.needCents) return tooLittle(b);
  }

  try {
    const made = await db.transaction(async (tx): Promise<Outcome<{ list: ListRow }>> => {
      // One upload at a time per account, so the count below holds.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`check-lists:${user.id}`}, 0))`);
      const [stored] = rowsOf<{ n: number }>(await tx.execute(sql`
        SELECT count(*)::int AS n FROM check_lists WHERE user_id = ${user.id} AND deleted_at IS NULL`));
      if ((stored?.n ?? 0) >= LIST_MAX_STORED_PER_ACCOUNT) {
        return refuse(409, apiError("invalid_request",
          `You have ${LIST_MAX_STORED_PER_ACCOUNT} lists stored, which is the most an account can have. Delete one and upload again.`));
      }
      const [row] = rowsOf<{ id: string }>(await tx.execute(sql`
        INSERT INTO check_lists (user_id, api_key_id, capability_slug, status, content, column_name, delimiter, has_header, column_index,
                                 row_count, value_rows, check_count, per_call, price_cents, free_calls, idempotency_hash, request_hash, started_at, expires_at)
        VALUES (${user.id}, ${apiKeyId}, ${tool.slug}, ${startNow ? "running" : "quoted"}, ${decoded.text}, ${plan.columnNames[plan.column]!},
                ${plan.delimiter}, ${plan.hasHeader}, ${plan.column}, ${plan.rowCount}, ${plan.valueRows}, ${checks}, ${tool.perCall}, ${cap.priceCents}, ${free},
                ${keyHash}, ${requestHash}, ${startNow ? sql`now()` : sql`NULL`},
                now() + ${startNow ? sql`make_interval(days => ${LIST_KEEP_DAYS})` : sql`make_interval(hours => ${LIST_QUOTE_KEEP_HOURS})`})
        RETURNING id`));
      await tx.execute(sql`
        INSERT INTO check_list_items (list_id, position, call_no, value, site)
        SELECT ${row!.id}::uuid, v.position, v.call_no, v.value, v.site
        FROM jsonb_to_recordset(${JSON.stringify(plan.values.map((value, i) => (
          { position: i + 1, call_no: Math.floor(i / tool.perCall) + 1, value, site: tool.site(value) })))}::jsonb) AS v(position int, call_no int, value text, site text)`);
      return { ok: true, list: (await findList(user, apiKeyId, row!.id, tx))! };
    });
    if (!made.ok) return made;
    if (startNow) wakeListRunner();
    return { ok: true, list: made.list, replay: false, extra: { columns: plan.columnNames, unlikely: plan.unlikely } };
  } catch (err) {
    if (isUniqueViolation(err, "check_lists_one_running_unique")) return anotherRunning();
    if (keyHash && isUniqueViolation(err, "check_lists_idempotency_unique")) {
      const earlier = await byKey(user, keyHash, db);
      if (earlier) return replay(earlier, requestHash, apiKeyId);
    }
    throw err;
  }
}

async function byKey(user: User, keyHash: string, db: Db): Promise<ListRow | null> {
  const [row] = await db.select(LIST_COLUMNS).from(checkLists)
    .where(and(eq(checkLists.userId, user.id), eq(checkLists.idempotencyHash, keyHash))).limit(1);
  return row ?? null;
}

function replay(earlier: ListRow, requestHash: string, apiKeyId: string | null): Outcome<Uploaded> {
  if (earlier.requestHash !== requestHash || earlier.deletedAt || (apiKeyId && earlier.apiKeyId !== apiKeyId)) {
    return refuse(409, apiError("idempotency_key_reused", "This Idempotency-Key was already used for another list. Use a new key. Nothing was run or charged."));
  }
  return { ok: true, list: earlier, extra: {}, replay: true };
}

// ─── Start, continue, stop, delete ──────────────────────────────────────────

/** Start a priced list, or continue a stopped one. `maxTotalCents` is the maximum the buyer was shown. */
export async function startList(user: User, apiKeyId: string | null, list: ListRow, maxTotalCents: number): Promise<Outcome<{ list: ListRow }>> {
  const db = getDb();
  if (list.status === "running" || list.status === "done") return { ok: true, list };
  const tool = listToolBySlug(list.capabilitySlug);
  const cap = tool ? await onSale(tool, db) : null;
  if (!cap) return unavailable();
  const maximum = maximumOf(list);
  if (maxTotalCents < maximum) {
    return refuse(402, apiError("budget_exceeded",
      `This list can cost up to ${euros(maximum)}, which is above your max_total_price_cents of ${maxTotalCents}. Nothing was run or charged.`,
      { checks: list.checkCount, calls: callsFor(list.checkCount, list.perCall), price_cents: list.priceCents, free_calls: list.freeCalls, max_total_price_cents: maximum }));
  }
  if (cap.priceCents > list.priceCents) {
    return refuse(409, apiError("budget_exceeded",
      `The price of this check is now ${euros(cap.priceCents)}, above the ${euros(list.priceCents)} this list was priced at. Upload the file again to see the new total. Nothing was charged.`,
      { price_cents: cap.priceCents, quoted_price_cents: list.priceCents }));
  }
  // What is on its way has its hold or its free call already.
  const [left] = rowsOf<{ calls: number; free: number }>(await db.execute(sql`
    SELECT count(DISTINCT call_no)::int AS calls, count(DISTINCT call_no) FILTER (WHERE call_no <= ${list.freeCalls})::int AS free
    FROM check_list_items WHERE list_id = ${list.id} AND state = 'queued'`));
  const { calls, free } = left ?? { calls: 0, free: 0 };
  const freeNow = await freeCallsFor(user, cap, calls, db);
  if (freeNow < free) {
    return refuse(409, apiError("budget_exceeded",
      "You have fewer free calls left than this list was priced on. Upload the file again to see the new total. Nothing was charged.",
      { free_calls_needed: free, free_calls_left: freeNow }));
  }
  const b = await balanceFor(user, (calls - freeNow) * list.priceCents, db);
  if (b.availableCents < b.needCents) return tooLittle(b);

  try {
    await db.execute(sql`
      UPDATE check_lists
      SET status = 'running', stop_reason = NULL, wait_reason = NULL, not_before = NULL, finished_at = NULL,
          expires_at = CASE WHEN started_at IS NULL THEN created_at + make_interval(days => ${LIST_KEEP_DAYS}) ELSE expires_at END,
          started_at = now()
      WHERE id = ${list.id} AND status IN ('quoted', 'stopped') AND deleted_at IS NULL AND expires_at > now()
        AND EXISTS (SELECT 1 FROM check_list_items WHERE list_id = ${list.id} AND state IN ('queued', 'running'))`);
  } catch (err) {
    if (isUniqueViolation(err, "check_lists_one_running_unique")) return anotherRunning();
    throw err;
  }
  wakeListRunner();
  const now = await findList(user, apiKeyId, list.id);
  return now ? { ok: true, list: now } : refuse(404, apiError("not_found", "List not found."));
}

/** No new check starts after this; the few already on their way finish. */
export async function stopList(user: User, apiKeyId: string | null, list: ListRow): Promise<ListRow> {
  await getDb().execute(sql`
    UPDATE check_lists SET status = 'stopped', stop_reason = 'stopped_by_you', wait_reason = NULL, not_before = NULL, finished_at = now()
    WHERE id = ${list.id} AND status = 'running'`);
  return (await findList(user, apiKeyId, list.id)) ?? list;
}

/** Gone for the buyer at once; the file and every value in it are cleared within a minute or two (lib/lists/purge.ts). */
export async function deleteList(list: ListRow): Promise<void> {
  await getDb().execute(sql`
    UPDATE check_lists
    SET content = NULL, column_name = NULL, deleted_at = now(), expires_at = now(),
        status = CASE WHEN status = 'running' THEN 'stopped' ELSE status END
    WHERE id = ${list.id} AND deleted_at IS NULL`);
}

// ─── Download ───────────────────────────────────────────────────────────────

/** Time to the second, as a spreadsheet reads it. */
const sheetTime = (d: Date | null) => (d ? d.toISOString().slice(0, 19).replace("T", " ") : null);

export async function renderFile(list: ListRow): Promise<{ csv: string; filename: string } | null> {
  const db = getDb();
  const tool = listToolBySlug(list.capabilitySlug);
  const [row] = await db.select({ content: checkLists.content }).from(checkLists).where(eq(checkLists.id, list.id)).limit(1);
  if (!tool || !row?.content) return null;
  const items = await db.select({
    value: checkListItems.value, state: checkListItems.state, cells: checkListItems.cells, error: checkListItems.error, finishedAt: checkListItems.finishedAt,
  }).from(checkListItems).where(eq(checkListItems.listId, list.id));
  const answers = new Map<string, ItemAnswer>();
  for (const i of items) if (i.value !== null) answers.set(i.value, { state: i.state, cells: i.cells, error: i.error, checkedAt: sheetTime(i.finishedAt) });
  return {
    csv: renderList(row.content, tool, { delimiter: list.delimiter, hasHeader: list.hasHeader, column: list.columnIndex }, answers),
    filename: `strale-${tool.check}-list-${list.createdAt.toISOString().slice(0, 10)}.csv`,
  };
}
