/**
 * /v1/lists — check a list: a CSV in, the same CSV with the answers added out.
 *
 * Off while CHECK_A_LIST_LIVE (lib/lists/config.ts) is 0: every route answers
 * 404. Every check is an ordinary paid call; see lib/lists/runner.ts.
 *
 *   POST /v1/lists?check=email|iban|website&column=&max_total_price_cents=
 *        body: the CSV file itself. With a maximum that covers the list it
 *        starts at once; without one it is only priced.
 *   GET  /v1/lists, /v1/lists/:id      progress
 *   POST /v1/lists/:id/start           {"max_total_price_cents": n}; continues a stopped list
 *   POST /v1/lists/:id/stop
 *   GET  /v1/lists/:id/file            the file with the answers so far
 *   POST /v1/lists/:id/delete          POST, because browsers may only send GET and POST here (app.ts)
 *
 * A list belongs to the account. A scoped API key sees only its own lists, and
 * their checks bill under that key's limits.
 */
import { Hono, type Context } from "hono";
import { apiError } from "../lib/errors.js";
import { LIST_CHECKS, LIST_MAX_FILE_BYTES, checkAListLive } from "../lib/lists/config.js";
import { deleteList, findList, listLists, presentLists, renderFile, startList, stopList, uploadList, type ListRow, type Refusal } from "../lib/lists/service.js";
import { authMiddleware } from "../lib/middleware.js";
import { rateLimitByKey } from "../lib/rate-limit.js";
import { ResourceLimitError, readBodyWithLimit } from "../lib/resource-limits.js";
import type { AppEnv } from "../types.js";

export const listsRoute = new Hono<AppEnv>();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUERY = new Set(["check", "column", "max_total_price_cents"]);
const limit = rateLimitByKey(5, 1000);

listsRoute.use("/lists", gate);
listsRoute.use("/lists/*", gate);

async function gate(c: Context<AppEnv>, next: () => Promise<void>) {
  if (!checkAListLive()) return c.json(apiError("not_found", "Not found."), 404);
  await next();
  c.header("Cache-Control", "no-store");
}

const invalid = (c: Context<AppEnv>, message: string, details?: Record<string, unknown>) => c.json(apiError("invalid_request", message, details), 400);
const refused = (c: Context<AppEnv>, r: Refusal) => c.json(r.error, r.status);
const missing = (c: Context<AppEnv>) => c.json(apiError("not_found", "List not found."), 404);
const keyOf = (c: Context<AppEnv>) => c.get("apiKeyId") ?? null;

async function one(c: Context<AppEnv>): Promise<ListRow | null> {
  const id = c.req.param("id") ?? "";
  return UUID.test(id) ? findList(c.get("user"), keyOf(c), id) : null;
}
const present = async (l: ListRow) => (await presentLists([l]))[0]!;

const wholeCents = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

listsRoute.post("/lists", authMiddleware, limit, async (c) => {
  const unknown = Object.keys(c.req.query()).filter((k) => !QUERY.has(k));
  if (unknown.length) return invalid(c, `Unknown query parameter(s): ${unknown.join(", ")}. Use check, column and max_total_price_cents.`);
  const check = LIST_CHECKS.find((k) => k === c.req.query("check"));
  if (!check) return invalid(c, `Say what to check with ?check=, one of: ${LIST_CHECKS.join(", ")}.`, { allowed: LIST_CHECKS });
  const maxRaw = c.req.query("max_total_price_cents");
  const max = maxRaw === undefined ? null : /^\d{1,9}$/.test(maxRaw) ? Number(maxRaw) : NaN;
  if (Number.isNaN(max)) return invalid(c, "max_total_price_cents must be a whole number of euro cents.");
  const key = c.req.header("Idempotency-Key") ?? null;
  if (key !== null && (key.length === 0 || key.length > 255)) return invalid(c, "Idempotency-Key must be 1 to 255 characters.");
  if (/^(?:multipart\/|application\/(?:json|x-www-form-urlencoded))/i.test(c.req.header("Content-Type") ?? "")) {
    return invalid(c, "Send the CSV file itself as the request body, with Content-Type: text/csv.", { fix: "curl --data-binary @list.csv -H 'Content-Type: text/csv'" });
  }
  let bytes: Uint8Array;
  try {
    bytes = await readBodyWithLimit(new Response(c.req.raw.body), LIST_MAX_FILE_BYTES, "file");
  } catch (err) {
    if (err instanceof ResourceLimitError) return invalid(c, "The file is larger than 1 MB.");
    throw err;
  }

  const made = await uploadList(c.get("user"), keyOf(c), {
    bytes, check, column: c.req.query("column") ?? null, maxTotalCents: max, idempotencyKey: key,
  });
  if (!made.ok) return refused(c, made);
  return c.json({ list: { ...(await present(made.list)), ...made.extra } }, made.replay ? 200 : 201);
});

listsRoute.get("/lists", authMiddleware, limit, async (c) => c.json({ lists: await presentLists(await listLists(c.get("user"), keyOf(c))) }));

listsRoute.get("/lists/:id", authMiddleware, limit, async (c) => {
  const l = await one(c);
  return l ? c.json({ list: await present(l) }) : missing(c);
});

listsRoute.post("/lists/:id/start", authMiddleware, limit, async (c) => {
  const l = await one(c);
  if (!l) return missing(c);
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const max = body && typeof body === "object" ? body.max_total_price_cents : undefined;
  if (!wholeCents(max)) return invalid(c, "Send {\"max_total_price_cents\": n}, the most you accept for the whole list in euro cents.");
  const started = await startList(c.get("user"), keyOf(c), l, max);
  return started.ok ? c.json({ list: await present(started.list) }) : refused(c, started);
});

listsRoute.post("/lists/:id/stop", authMiddleware, limit, async (c) => {
  const l = await one(c);
  return l ? c.json({ list: await present(await stopList(c.get("user"), keyOf(c), l)) }) : missing(c);
});

listsRoute.post("/lists/:id/delete", authMiddleware, limit, async (c) => {
  const l = await one(c);
  if (!l) return missing(c);
  await deleteList(l);
  return c.json({ id: l.id, deleted: true });
});

listsRoute.get("/lists/:id/file", authMiddleware, limit, async (c) => {
  const l = await one(c);
  if (!l) return missing(c);
  if (!l.startedAt) return invalid(c, "This list has not been started, so there are no answers to download yet.");
  const file = await renderFile(l);
  if (!file) return missing(c);
  c.header("Content-Type", "text/csv; charset=utf-8");
  c.header("Content-Disposition", `attachment; filename="${file.filename}"`);
  return c.body(file.csv);
});
