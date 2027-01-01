/**
 * Checked lists against a real Postgres and the real POST /v1/do wallet path,
 * so the money promises are read off the wallet and not off a mock:
 *
 *  - a distinct value is charged once, whatever the duplicates, two runners, a
 *    crash before or after the charge, or a list stopped and continued;
 *  - a failed check costs nothing, free monthly calls are used first;
 *  - a list never costs more than the confirmed maximum, and a price rise stops it;
 *  - one running list per account; two accounts share the capacity;
 *  - another account, or another key, cannot see a list;
 *  - deletion clears the file, the values and the calls' content, and keeps the charge;
 *  - no value reaches a log line, and no Date or Buffer a sql`` bind (DEC-20260504-A).
 *
 * Runs in the integration-db CI lane (DATABASE_URL_TEST); skipped elsewhere.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, inArray, SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import pino from "pino";
import { useTestDatabase } from "../../test-support/integration-db.js";
import { getKeyPrefix, hashApiKey } from "../auth.js";
import {
  apiKeys, capabilities, checkListItems, checkLists, failedRequests, transactions, users, walletReservations, walletTransactions, wallets,
} from "../../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "lists-integration-secret-at-least-32-chars";
  process.env.ADMIN_SECRET ??= "lists-integration-admin-secret-at-least-32";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_lists_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_lists_placeholder";
}
const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

// The switch, and the email check on a tool of this suite's own, so no seeded tool is touched.
const live = vi.hoisted(() => ({ on: true, slug: `list-probe-${Math.random().toString(36).slice(2, 10)}` }));
vi.mock("./config.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("./config.js")>();
  const mine = { ...real.listTool("email")!, slug: live.slug };
  return {
    ...real,
    checkAListLive: () => live.on,
    listTool: (c: string) => (c === "email" ? mine : real.listTool(c)),
    listToolBySlug: (s: string) => (s === live.slug ? mine : real.listToolBySlug(s)),
  };
});

const PRICE = 3;
type Json = Record<string, any>;

describeMaybe("check a list — real wallet path", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let runner: typeof import("./runner.js");
  let purge: typeof import("./purge.js");
  let app: Awaited<typeof import("../../app.js")>["app"];
  const seeded: string[] = [];
  /** Every value the tool was really run with. */
  let ran: string[] = [];
  let hold: Promise<void> | null = null;

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 10 });
    db = drizzle(client);
    const { registerCapability } = await import("../../capabilities/index.js");
    registerCapability(live.slug, async (input) => {
      const address = String(input.email);
      ran.push(address);
      if (hold) await hold;
      if (address.startsWith("fail")) throw new Error("The mail lookup timed out");
      return {
        output: { format_valid: true, has_mx_records: true, is_disposable: false, is_role_address: false },
        provenance: { source: "lists-test", fetched_at: new Date().toISOString() },
      };
    });
    await db.insert(capabilities).values({
      slug: live.slug, name: "List probe", description: "Seeded by the lists integration test.", category: "validation",
      inputSchema: { type: "object", properties: { email: { type: "string" } }, required: ["email"] },
      outputSchema: { type: "object", properties: { format_valid: { type: "boolean" } } },
      priceCents: PRICE, isActive: true, isFreeTier: false, avgLatencyMs: 50, lifecycleState: "active", visible: true,
    });
    runner = await import("./runner.js");
    purge = await import("./purge.js");
    ({ app } = await import("../../app.js"));
  }, 120_000);

  beforeEach(async () => {
    live.on = true;
    ran = [];
    hold = null;
    // Nothing of an earlier test may be claimed by this one.
    if (seeded.length) await db.delete(checkLists).where(inArray(checkLists.userId, seeded));
    await client`UPDATE capabilities SET price_cents = ${PRICE}, is_free_tier = false WHERE slug = ${live.slug}`;
  });

  afterAll(async () => {
    const own = await db.select({ id: wallets.id }).from(wallets).where(inArray(wallets.userId, seeded));
    await db.delete(checkLists).where(inArray(checkLists.userId, seeded));
    await db.delete(walletReservations).where(inArray(walletReservations.userId, seeded));
    await db.delete(transactions).where(inArray(transactions.userId, seeded));
    await db.delete(walletTransactions).where(inArray(walletTransactions.walletId, own.map((w) => w.id)));
    await db.delete(wallets).where(inArray(wallets.userId, seeded));
    await db.delete(failedRequests).where(inArray(failedRequests.userId, seeded));
    await db.delete(apiKeys).where(inArray(apiKeys.userId, seeded));
    await db.delete(users).where(inArray(users.id, seeded));
    await db.delete(capabilities).where(eq(capabilities.slug, live.slug));
    await client.end();
  });

  async function seedUser(balanceCents: number) {
    const userId = randomUUID();
    seeded.push(userId);
    const apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(users).values({ id: userId, email: `lists-${userId}@example.test`, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) });
    await db.insert(wallets).values({ userId, balanceCents });
    return { userId, apiKey };
  }
  const balance = async (userId: string) => (await db.select({ b: wallets.balanceCents }).from(wallets).where(eq(wallets.userId, userId)))[0]!.b;
  const callsOf = (userId: string) => db.select().from(transactions).where(eq(transactions.userId, userId));
  const items = (id: string) => db.select().from(checkListItems).where(eq(checkListItems.listId, id)).orderBy(checkListItems.position);
  const file = (n: number, prefix = "u") => `Name,Email\n${Array.from({ length: n }, (_, i) => `P${i},${prefix}${i}@b.test`).join("\n")}\n`;

  async function call(apiKey: string | null, method: string, path: string, body?: string, headers: Record<string, string> = {}) {
    await new Promise((r) => setTimeout(r, 210)); // the per-key limit is 5 a second
    const res = await app.request(`http://localhost/v1${path}`, {
      method, headers: { ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}), ...headers }, ...(body === undefined ? {} : { body }),
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, json: (text.startsWith("{") ? JSON.parse(text) : {}) as Json };
  }
  const upload = (key: string, csv: string, query = "", headers: Record<string, string> = {}) =>
    call(key, "POST", `/lists?check=email${query}`, csv, { "Content-Type": "text/csv", ...headers });

  /** Run until nothing can be claimed for a while. */
  async function drain(idleTries = 3) {
    for (let idle = 0; idle < idleTries;) {
      const item = await runner.claimNext();
      if (item) { idle = 0; await runner.runItem(item); } else { idle++; await new Promise((r) => setTimeout(r, 130)); }
    }
  }

  it("prices first, charges nothing until started, then each distinct value once", async () => {
    const { userId, apiKey } = await seedUser(100);
    const csv = "Name;Email\r\nÅsa;a@b.test\r\nOlle;A@b.test\r\n;\r\nTom;\r\nEva;fail@b.test\r\nIda;c@b.test\r\n";
    const quote = await upload(apiKey, csv);
    expect(quote.status, quote.text).toBe(201);
    expect(quote.json.list).toMatchObject({ status: "quoted", rows: 5, rows_to_check: 4, checks: 3, price_cents: PRICE, max_total_price_cents: 9, charged_cents: 0, file_url: null, columns: ["Name", "Email"] });
    const id = quote.json.list.id as string;
    await drain();
    expect(ran).toEqual([]);
    expect((await call(apiKey, "GET", `/lists/${id}/file`)).status).toBe(400);

    const low = await call(apiKey, "POST", `/lists/${id}/start`, JSON.stringify({ max_total_price_cents: 8 }));
    expect([low.status, low.json.error_code]).toEqual([402, "budget_exceeded"]);
    const started = await call(apiKey, "POST", `/lists/${id}/start`, JSON.stringify({ max_total_price_cents: 9 }));
    expect(started.json.list.status).toBe("running");
    await drain();

    const end = (await call(apiKey, "GET", `/lists/${id}`)).json.list;
    expect(end).toMatchObject({ status: "done", checked: 2, failed: 1, left: 0, charged_cents: 2 * PRICE });
    expect(await balance(userId)).toBe(100 - 2 * PRICE);
    expect(ran.sort()).toEqual(["a@b.test", "c@b.test", "fail@b.test"]);

    const got = await call(apiKey, "GET", `/lists/${id}/file`);
    expect(got.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(got.headers.get("cache-control")).toBe("no-store");
    const rows = got.text.replace(/^\uFEFF/, "").split("\r\n");
    expect(rows[1]).toMatch(/^Åsa;a@b\.test;Domain accepts email;;No;;\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
    expect(rows[2]!.split(";").slice(2)).toEqual(rows[1]!.split(";").slice(2));
    expect(rows[4]).toContain("The cell is empty.");
    expect(rows[5]).toMatch(/^Eva;fail@b\.test;Could not be checked;.*Not charged\./);
  }, 60_000);

  it("starts in one call when the maximum covers it, and a repeat with the same key changes nothing", async () => {
    const { userId, apiKey } = await seedUser(100);
    const key = { "Idempotency-Key": randomUUID() };
    const refused = await upload(apiKey, file(2), "&max_total_price_cents=5", key);
    expect([refused.status, refused.json.error_code]).toEqual([402, "budget_exceeded"]);
    const first = await upload(apiKey, file(2), "&max_total_price_cents=6", key);
    expect([first.status, first.json.list.status]).toEqual([201, "running"]);
    const again = await upload(apiKey, file(2), "&max_total_price_cents=6", key);
    expect([again.status, again.json.list.id]).toEqual([200, first.json.list.id]);
    const other = await upload(apiKey, file(3), "&max_total_price_cents=9", key);
    expect([other.status, other.json.error_code]).toEqual([409, "idempotency_key_reused"]);
    await drain();
    expect(await balance(userId)).toBe(94);
  }, 60_000);

  it("charges once when two runners race, and when a crash leaves values half done", async () => {
    const { userId, apiKey } = await seedUser(100);
    const { json } = await upload(apiKey, file(4), "&max_total_price_cents=12");
    const id = json.list.id as string;
    // Two runners race for the first value.
    const pair = (await Promise.all([runner.claimNext(), runner.claimNext()])).filter((x) => x !== null);
    expect(pair).toHaveLength(1);
    const first = pair[0]!;
    // Crash after the charge, before the answer was written down.
    const { dispatchToolCall, loadActor } = await import("../monitors/dispatch.js");
    const actor = await loadActor(userId, null);
    if ("problem" in actor) throw new Error(actor.problem);
    await dispatchToolCall(actor.user, { userId, apiKeyId: null, capabilitySlug: live.slug, inputs: { email: first.value }, maxPriceCents: PRICE, idempotencyKey: runner.itemKey(id, first.position) });
    expect(await balance(userId)).toBe(97);
    // Crash before the call was ever made.
    await new Promise((r) => setTimeout(r, 300));
    const second = (await runner.claimNext())!;
    expect(second.position).toBe(2);
    await client`UPDATE check_list_items SET claimed_at = now() - interval '5 minutes' WHERE list_id = ${id} AND state = 'running'`;

    expect(await runner.recoverStale()).toBe(2);
    expect((await items(id)).map((i) => i.state)).toEqual(["done", "queued", "queued", "queued"]);
    await drain();
    expect((await items(id)).map((i) => [i.state, i.billedCents])).toEqual(Array(4).fill(["done", PRICE]));
    expect(await balance(userId)).toBe(100 - 4 * PRICE);
    expect(await callsOf(userId)).toHaveLength(4);
    expect(ran).toHaveLength(4);
  }, 60_000);

  it("stops when asked: the call on its way finishes, nothing new starts, and continuing charges only what is left", async () => {
    const { userId, apiKey } = await seedUser(100);
    const id = (await upload(apiKey, file(3), "&max_total_price_cents=9")).json.list.id as string;
    let release!: () => void;
    hold = new Promise((r) => { release = r; });
    const running = runner.runItem((await runner.claimNext())!);
    await vi.waitFor(() => expect(ran).toHaveLength(1));
    const stopped = await call(apiKey, "POST", `/lists/${id}/stop`);
    expect(stopped.json.list).toMatchObject({ status: "stopped", stop_reason: "stopped_by_you" });
    release();
    await running;
    hold = null;
    await drain();
    expect((await items(id)).map((i) => i.state)).toEqual(["done", "queued", "queued"]);
    expect(await balance(userId)).toBe(97);
    expect((await call(apiKey, "GET", `/lists/${id}/file`)).text).toContain("The list stopped before this row.");

    await call(apiKey, "POST", `/lists/${id}/start`, JSON.stringify({ max_total_price_cents: 9 }));
    await drain();
    expect((await call(apiKey, "GET", `/lists/${id}`)).json.list).toMatchObject({ status: "done", charged_cents: 9 });
    expect(await balance(userId)).toBe(91);
  }, 60_000);

  it("does not start above the balance, and stops without a charge when the money or the price changes midway", async () => {
    const { userId, apiKey } = await seedUser(8);
    const poor = await upload(apiKey, file(3), "&max_total_price_cents=9");
    expect([poor.status, poor.json.error_code, poor.json.details.required_cents]).toEqual([402, "insufficient_balance", 9]);
    expect(await db.select().from(checkLists).where(eq(checkLists.userId, userId))).toHaveLength(0);

    const id = (await upload(apiKey, file(2), "&max_total_price_cents=6")).json.list.id as string;
    await client`UPDATE wallets SET balance_cents = 4 WHERE user_id = ${userId}`; // spent elsewhere
    await drain();
    expect((await call(apiKey, "GET", `/lists/${id}`)).json.list).toMatchObject({ status: "stopped", stop_reason: "insufficient_balance", checked: 1, left: 1, charged_cents: 3 });
    expect(await balance(userId)).toBe(1);

    await client`UPDATE wallets SET balance_cents = 100 WHERE user_id = ${userId}`;
    await call(apiKey, "POST", `/lists/${id}/start`, JSON.stringify({ max_total_price_cents: 6 }));
    await client`UPDATE capabilities SET price_cents = 4 WHERE slug = ${live.slug}`;
    await drain();
    expect((await call(apiKey, "GET", `/lists/${id}`)).json.list).toMatchObject({ status: "stopped", stop_reason: "price_changed", charged_cents: 3 });
    expect(await balance(userId)).toBe(100);
    const dearer = await call(apiKey, "POST", `/lists/${id}/start`, JSON.stringify({ max_total_price_cents: 6 }));
    expect([dearer.status, dearer.json.error_code]).toEqual([409, "budget_exceeded"]);
  }, 60_000);

  it("uses the account's free monthly calls first", async () => {
    await client`UPDATE capabilities SET is_free_tier = true WHERE slug = ${live.slug}`;
    const { userId, apiKey } = await seedUser(0);
    const quote = await upload(apiKey, file(2));
    expect(quote.json.list).toMatchObject({ free_checks: 2, expected_max_price_cents: 0, max_total_price_cents: 6 });
    await call(apiKey, "POST", `/lists/${quote.json.list.id}/start`, JSON.stringify({ max_total_price_cents: 6 }));
    await drain();
    expect((await call(apiKey, "GET", `/lists/${quote.json.list.id}`)).json.list).toMatchObject({ status: "done", checked: 2, charged_cents: 0 });
    expect(await balance(userId)).toBe(0);
  }, 60_000);

  it("runs one list per account, and lets two accounts take turns", async () => {
    const a = await seedUser(100);
    const b = await seedUser(100);
    const first = (await upload(a.apiKey, file(6, "a"), "&max_total_price_cents=18")).json.list.id as string;
    const second = await upload(a.apiKey, file(1), "&max_total_price_cents=3");
    expect([second.status, second.json.error_code]).toEqual([409, "request_in_progress"]);
    await upload(b.apiKey, file(6, "b"), "&max_total_price_cents=18");
    const turns: string[] = [];
    while (turns.length < 4) {
      const item = await runner.claimNext();
      if (item) turns.push(item.userId); else await new Promise((r) => setTimeout(r, 60));
    }
    expect(new Set(turns.slice(0, 2)).size).toBe(2);
    expect(turns.filter((u) => u === a.userId)).toHaveLength(2);
    // No list may hold more than four calls at once.
    for (let i = 0; i < 12; i++) { await runner.claimNext(); await new Promise((r) => setTimeout(r, 130)); }
    expect((await items(first)).filter((i) => i.state === "running")).toHaveLength(4);
  }, 60_000);

  it("shows a list to its own account and key only", async () => {
    const a = await seedUser(100);
    const b = await seedUser(100);
    const id = (await upload(a.apiKey, file(1))).json.list.id as string;
    const scoped = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(apiKeys).values({ userId: a.userId, label: "other", apiKeyHash: hashApiKey(scoped), keyPrefix: getKeyPrefix(scoped) });
    for (const key of [b.apiKey, scoped]) {
      for (const [m, p, body] of [["GET", ""], ["GET", "/file"], ["POST", "/start", '{"max_total_price_cents":99}'], ["POST", "/stop"], ["POST", "/delete"]] as const) {
        expect((await call(key, m, `/lists/${id}${p}`, body)).status, `${m} ${p}`).toBe(404);
      }
      expect((await call(key, "GET", "/lists")).json.lists).toEqual([]);
    }
    expect((await call(null, "GET", `/lists/${id}`)).status).toBe(401);
  }, 60_000);

  it("deletes the file, the values and the calls' content, and keeps the charge", async () => {
    const { userId, apiKey } = await seedUser(100);
    const id = (await upload(apiKey, file(2, "secret"), "&max_total_price_cents=6")).json.list.id as string;
    await drain();
    const quoted = (await upload(apiKey, file(1, "quoted"))).json.list.id as string;
    expect((await call(apiKey, "POST", `/lists/${id}/delete`)).json).toEqual({ id, deleted: true });
    expect((await call(apiKey, "GET", `/lists/${id}`)).status).toBe(404);
    expect((await db.select().from(checkLists).where(eq(checkLists.id, id)))[0]!.content).toBeNull();

    // While a call's hash is still pending its content must stay, or the hash could never be checked.
    await client`UPDATE transactions SET compliance_hash_state = 'pending' WHERE user_id = ${userId}`;
    expect(await purge.purgeExpiredLists()).toMatchObject({ deleted: 0, waiting: 1, callsCleared: 0 });
    expect((await items(id)).every((i) => i.value === null && i.cells === null)).toBe(true);
    await client`UPDATE transactions SET compliance_hash_state = 'complete' WHERE user_id = ${userId}`;
    await client`UPDATE check_lists SET expires_at = now() WHERE id = ${id}`;
    expect(await purge.purgeExpiredLists()).toMatchObject({ deleted: 1, waiting: 0, callsCleared: 2 });
    expect(await items(id)).toEqual([]);

    const calls = await callsOf(userId);
    expect(calls).toHaveLength(2);
    for (const t of calls) {
      expect(t).toMatchObject({ input: {}, output: null, priceCents: PRICE, status: "completed", deletionReason: "check_list_retention" });
      expect(JSON.stringify(t)).not.toContain("secret");
    }
    expect(await balance(userId)).toBe(94);
    // A list whose time is not up stays.
    expect((await call(apiKey, "GET", `/lists/${quoted}`)).json.list.status).toBe("quoted");
  }, 60_000);

  it("keeps a started list seven days and a priced one a day", async () => {
    const { apiKey } = await seedUser(100);
    const l = (await upload(apiKey, file(1))).json.list;
    const hours = (x: Json) => Math.round((Date.parse(x.deleted_after) - Date.parse(x.created_at)) / 3_600_000);
    expect(hours(l)).toBe(24);
    expect(hours((await call(apiKey, "POST", `/lists/${l.id}/start`, '{"max_total_price_cents":3}')).json.list)).toBe(7 * 24);
  }, 60_000);

  it("closing the account takes its lists with it", async () => {
    const { userId, apiKey } = await seedUser(100);
    const id = (await upload(apiKey, file(2))).json.list.id as string;
    const { applyClosurePlan } = await import("../account-closure.js");
    await db.transaction((tx) => applyClosurePlan(tx, { userId, anonymisedAt: new Date(), deletionReason: "test" }));
    expect(await db.select().from(checkLists).where(eq(checkLists.userId, userId))).toEqual([]);
    expect(await items(id)).toEqual([]);
  }, 60_000);

  it("answers 404 on every route while the switch is off, and still deletes", async () => {
    const { apiKey } = await seedUser(100);
    const id = (await upload(apiKey, file(1))).json.list.id as string;
    await client`UPDATE check_lists SET expires_at = now() WHERE id = ${id}`;
    live.on = false;
    expect((await upload(apiKey, file(1))).status).toBe(404);
    for (const p of ["", `/${id}`, `/${id}/file`]) expect((await call(apiKey, "GET", `/lists${p}`)).status).toBe(404);
    const { runCheckListsTickOnce } = await import("../../jobs/check-lists.js");
    expect(await runCheckListsTickOnce()).toMatchObject({ errors: 0, purge: { deleted: 1 } });
  }, 60_000);

  it("writes no value to a log line, and binds no Date or Buffer", async () => {
    const { apiKey } = await seedUser(100);
    const { getDb } = await import("../../db/index.js");
    const executed: unknown[] = [];
    const wrap = (target: any): any => new Proxy(target, {
      get(t, prop) {
        if (prop === "execute") return (q: unknown) => { executed.push(q); return t.execute(q); };
        if (prop === "transaction") return (fn: (tx: unknown) => unknown, ...rest: unknown[]) => t.transaction((tx: unknown) => fn(wrap(tx)), ...rest);
        const v = t[prop];
        return typeof v === "function" ? v.bind(t) : v;
      },
    });
    const lines: string[] = [];
    // Every logger, child loggers included, writes to this one stream.
    const { log } = await import("../log.js");
    const stream = (log as unknown as Record<symbol, { write: (line: string) => unknown }>)[pino.symbols.streamSym]!;
    const write = vi.spyOn(stream, "write").mockImplementation((line) => { lines.push(String(line)); return true; });
    try {
      const id = (await upload(apiKey, `Email\nprivate-person@b.test\nfail-private-person@b.test\n`, "&max_total_price_cents=6")).json.list.id as string;
      const d = wrap(getDb());
      for (let n = 0; n < 2;) {
        const item = await runner.claimNext(d);
        if (!item) { await new Promise((r) => setTimeout(r, 130)); continue; }
        n++;
        await runner.runItem(item, d);
      }
      await runner.recoverStale(d);
      await runner.stopOverdue(d);
      await client`UPDATE check_lists SET expires_at = now() WHERE id = ${id}`;
      await purge.purgeExpiredLists(d);
    } finally {
      write.mockRestore();
    }
    expect(lines.join("")).toContain("check-list-finished");
    expect(lines.join("")).not.toContain("private-person");
    const params: unknown[] = [];
    const collect = (q: unknown) => {
      if (q instanceof SQL) q.queryChunks.forEach(collect);
      else if (!(q && typeof q === "object" && "value" in (q as object))) params.push(q);
    };
    executed.forEach(collect);
    expect(params.length).toBeGreaterThan(20);
    for (const p of params) expect(p instanceof Date || Buffer.isBuffer(p)).toBe(false);
  }, 60_000);

  it("refuses what is not one CSV file, and a price too many stored lists", async () => {
    const { userId, apiKey } = await seedUser(100);
    expect((await call(apiKey, "POST", "/lists?check=vat", file(1))).json.message).toContain("email, iban, website");
    expect((await call(apiKey, "POST", "/lists?check=email&colum=2", file(1))).status).toBe(400);
    expect((await call(apiKey, "POST", "/lists?check=email", "{}", { "Content-Type": "application/json" })).json.message).toContain("the CSV file itself");
    expect((await upload(apiKey, `Email\n${"x".repeat(1_100_000)}`)).status).toBe(413);
    await client`
      INSERT INTO check_lists (user_id, capability_slug, delimiter, has_header, column_index, row_count, value_rows, check_count, price_cents, expires_at)
      SELECT ${userId}, ${live.slug}, ',', true, 0, 1, 1, 1, 3, now() + interval '1 day' FROM generate_series(1, 20)`;
    const full = await upload(apiKey, file(1));
    expect([full.status, full.json.message]).toEqual([409, "You have 20 lists stored, which is the most an account can have. Delete one and upload again."]);
  }, 60_000);
});
