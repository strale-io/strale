/**
 * Checked lists against a real Postgres and the real POST /v1/do wallet path,
 * so the money promises are read off the wallet and not off a mock:
 *
 *  - a distinct value is charged once, whatever the duplicates, two runners, a
 *    crash before or after the charge, or a list stopped and continued;
 *  - a failed check costs nothing, free monthly calls are used first;
 *  - a list never costs more than the confirmed maximum, and a price rise stops it;
 *  - a killed call, free or paid, gives back its place and its row, whatever the switch says;
 *  - the four limits: one list, all lists, one website, the account's own calls per second;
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

// The switch, and every check on a tool of this suite's own, so no seeded tool is touched.
const live = vi.hoisted(() => {
  const n = Math.random().toString(36).slice(2, 10);
  return { on: true, beforeCall: null as (() => Promise<void>) | null, slug: `list-probe-${n}`, group: `list-group-${n}`, site: `list-site-${n}` };
});
vi.mock("./config.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("./config.js")>();
  const mine: Record<string, string> = { "email-validate": live.slug, "email-validate-bulk": live.group, "url-health-check": live.site };
  const listTools = (c: string) => real.listTools(c).map((t) => ({ ...t, slug: mine[t.slug] ?? t.slug }));
  return {
    ...real,
    listTools,
    checkAListLive: () => live.on,
    listToolBySlug: (s: string) => real.LIST_CHECKS.flatMap(listTools).find((t) => t.slug === s) ?? null,
  };
});

// POST /v1/do asks the breaker before the call has a transaction.
vi.mock("../circuit-breaker.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../circuit-breaker.js")>();
  return { ...real, checkCircuitBreaker: async (slug: string) => { await live.beforeCall?.(); return real.checkCircuitBreaker(slug); } };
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
    registerCapability(live.group, async (input) => {
      const emails = input.emails as string[];
      ran.push(...emails);
      if (hold) await hold;
      if (emails.every((e) => e.startsWith("fail"))) throw new Error("No mail lookup completed");
      return {
        output: { results: emails.map((email) => ({ email, format_valid: true, has_mx_records: !email.startsWith("fail"), ...(email.startsWith("fail") ? { mx_checked: false } : {}) })) },
        provenance: { source: "lists-test", fetched_at: new Date().toISOString() },
      };
    });
    registerCapability(live.site, async (input) => {
      ran.push(String(input.url));
      if (hold) await hold;
      return { output: { is_up: true, status_code: 200, final_url: input.url }, provenance: { source: "lists-test", fetched_at: new Date().toISOString() } };
    });
    await db.insert(capabilities).values([[live.slug, "email", "string"], [live.group, "emails", "array"], [live.site, "url", "string"]].map(([slug, field, type]) => ({
      slug: slug!, name: "List probe", description: "Seeded by the lists integration test.", category: "validation",
      inputSchema: { type: "object", properties: { [field!]: { type } }, required: [field] },
      outputSchema: { type: "object", properties: {} },
      priceCents: PRICE, isActive: true, isFreeTier: false, avgLatencyMs: 50, lifecycleState: "active", visible: slug !== live.group,
    })));
    runner = await import("./runner.js");
    purge = await import("./purge.js");
    ({ app } = await import("../../app.js"));
  }, 120_000);

  beforeEach(async () => {
    live.on = true;
    ran = [];
    hold = null;
    live.beforeCall = null;
    // Nothing of an earlier test may be claimed by this one.
    if (seeded.length) await db.delete(checkLists).where(inArray(checkLists.userId, seeded));
    await client`UPDATE capabilities SET price_cents = ${PRICE}, is_free_tier = false WHERE slug IN (${live.slug}, ${live.site})`;
    // Off sale, so that most tests pay per address.
    await client`UPDATE capabilities SET price_cents = 15, visible = false WHERE slug = ${live.group}`;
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
    await db.delete(capabilities).where(inArray(capabilities.slug, [live.slug, live.group, live.site]));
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
      if (item) { idle = 0; await runner.runCall(item); } else { idle++; await new Promise((r) => setTimeout(r, 130)); }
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
    await dispatchToolCall(actor.user, { userId, apiKeyId: null, capabilitySlug: live.slug, inputs: { email: first.values[0] }, maxPriceCents: PRICE, idempotencyKey: runner.callKey(id, first.callNo) });
    expect(await balance(userId)).toBe(97);
    // Crash before the call was ever made.
    await new Promise((r) => setTimeout(r, 300));
    const second = (await runner.claimNext())!;
    expect(second.callNo).toBe(2);
    await client`UPDATE check_list_items SET claimed_at = now() - interval '5 minutes' WHERE list_id = ${id} AND state = 'running'`;

    expect(await runner.recoverStale()).toBe(2);
    expect((await items(id)).map((i) => i.state)).toEqual(["done", "queued", "queued", "queued"]);
    await drain();
    expect((await items(id)).map((i) => i.state)).toEqual(Array(4).fill("done"));
    expect((await call(apiKey, "GET", `/lists/${id}`)).json.list.charged_cents).toBe(4 * PRICE);
    expect(await balance(userId)).toBe(100 - 4 * PRICE);
    expect(await callsOf(userId)).toHaveLength(4);
    expect(ran).toHaveLength(4);
  }, 60_000);

  it("stops when asked: the call on its way finishes, nothing new starts, and continuing charges only what is left", async () => {
    const { userId, apiKey } = await seedUser(100);
    const id = (await upload(apiKey, file(3), "&max_total_price_cents=9")).json.list.id as string;
    let release!: () => void;
    hold = new Promise((r) => { release = r; });
    const running = runner.runCall((await runner.claimNext())!);
    await vi.waitFor(() => expect(ran).toHaveLength(1));
    const stopped = await call(apiKey, "POST", `/lists/${id}/stop`);
    expect(stopped.json.list).toMatchObject({ status: "stopped", stop_reason: "stopped_by_you" });
    release();
    await running;
    hold = null;
    await drain();
    expect((await items(id)).map((i) => i.state)).toEqual(["done", "queued", "queued"]);
    expect(await balance(userId)).toBe(97);
    expect((await call(apiKey, "GET", `/lists/${id}/file`)).text).toContain("The list had not reached this row when this file was made.");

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

  it("waits out a full hourly limit, and stops when one check costs more than the whole limit", async () => {
    const { userId, apiKey } = await seedUser(100);
    const id = (await upload(apiKey, file(2), "&max_total_price_cents=6")).json.list.id as string;
    await client`UPDATE users SET max_spend_per_hour_cents = 5 WHERE id = ${userId}`;
    await drain();
    expect((await call(apiKey, "GET", `/lists/${id}`)).json.list).toMatchObject({ status: "running", waiting: { reason: "hourly_limit" }, checked: 1, charged_cents: 3 });
    await client`UPDATE users SET max_spend_per_hour_cents = 2 WHERE id = ${userId}`;
    await client`UPDATE check_lists SET not_before = now() WHERE id = ${id}`;
    await drain();
    expect((await call(apiKey, "GET", `/lists/${id}`)).json.list).toMatchObject({ status: "stopped", stop_reason: "account_hourly_limit_too_low", waiting: null, left: 1, charged_cents: 3 });
    await client`UPDATE users SET max_spend_per_hour_cents = 100 WHERE id = ${userId}`;
    expect((await call(apiKey, "POST", `/lists/${id}/start`, JSON.stringify({ max_total_price_cents: 6 }))).json.list.status).toBe("running");
    await drain();
    expect((await call(apiKey, "GET", `/lists/${id}`)).json.list).toMatchObject({ status: "done", charged_cents: 6 });
    expect(await balance(userId)).toBe(94);
  }, 60_000);

  // ─── Free monthly calls ───

  /** Leave the account this many of its free calls this month. */
  const freeLeft = async (userId: string, left: number) => {
    const { freeTierMonth } = await import("../free-tier-allowance.js");
    const { STATIC_FACTS } = await import("../platform-facts.js");
    await client`
      INSERT INTO rate_limit_counters (bucket_key, window_start, count) VALUES (${`free-tier:month:acct:${userId}`}, ${freeTierMonth(new Date()).start.toISOString()}::timestamptz, ${STATIC_FACTS.free_tier_monthly_limit - left})
      ON CONFLICT (bucket_key, window_start) DO UPDATE SET count = EXCLUDED.count`;
  };
  /** An account with `cents` and `left` free calls, both email tools on sale, the single one free, as in the catalogue. */
  async function seedFree(cents: number, left: number) {
    await client`UPDATE capabilities SET is_free_tier = true WHERE slug = ${live.slug}`;
    await client`UPDATE capabilities SET visible = true WHERE slug = ${live.group}`;
    const u = await seedUser(cents);
    await freeLeft(u.userId, left);
    return u;
  }

  it("counts the free calls in when it picks the tool: six addresses cost an account with free calls nothing, and need no balance", async () => {
    const { userId, apiKey } = await seedFree(0, 6);
    const l = (await upload(apiKey, file(6), "&max_total_price_cents=15")).json.list;
    expect(l).toMatchObject({ status: "running", capability_slug: live.slug, calls: 6, free_calls: 6, max_total_price_cents: 0 });
    await drain();
    expect((await call(apiKey, "GET", `/lists/${l.id}`)).json.list).toMatchObject({ status: "done", checked: 6, charged_cents: 0 });
    // None left: the group is cheaper again, and it has to be paid.
    const next = await upload(apiKey, file(6, "v"), "&max_total_price_cents=15");
    expect([next.status, next.json.message]).toEqual([402, "This list can cost up to €0.15 and your balance is €0.00. Nothing was charged."]);
    expect(await balance(userId)).toBe(0);
  }, 60_000);

  it("charges what the free calls leave over, and takes the group where that costs the same", async () => {
    const { userId, apiKey } = await seedFree(100, 4);
    expect((await upload(apiKey, file(9))).json.list).toMatchObject({ capability_slug: live.group, calls: 1, free_calls: 0, max_total_price_cents: 15 });
    const l = (await upload(apiKey, file(8), "&max_total_price_cents=12")).json.list;
    expect(l).toMatchObject({ capability_slug: live.slug, free_calls: 4, max_total_price_cents: 12 });
    // The paid calls wait for the free ones, also for one that is still on its way.
    const free = await claimFor(1_600);
    expect(free.map((c) => [c.callNo, c.freeOnly])).toEqual([[1, true], [2, true], [3, true], [4, true]]);
    for (const c of free.slice(1)) await runner.runCall(c);
    expect(await claimFor(400)).toEqual([]);
    await runner.runCall(free[0]!);
    await drain();
    expect((await call(apiKey, "GET", `/lists/${l.id}`)).json.list).toMatchObject({ status: "done", checked: 8, charged_cents: 12 });
    expect(await balance(userId)).toBe(88);
  }, 60_000);

  it("stops, and charges nothing more, when the free calls it was priced on are used elsewhere", async () => {
    const { userId, apiKey } = await seedFree(100, 4);
    const quoted = (await upload(apiKey, file(4))).json.list;
    expect(quoted).toMatchObject({ free_calls: 4, max_total_price_cents: 0 });
    const begin = () => call(apiKey, "POST", `/lists/${quoted.id}/start`, JSON.stringify({ max_total_price_cents: 0 }));
    await freeLeft(userId, 3);
    const less = await begin();
    expect([less.status, less.json.message]).toEqual([409, "You have fewer free calls left than this list was priced on. Upload the file again to see the new total. Nothing was charged."]);
    await freeLeft(userId, 4);
    expect((await begin()).json.list.status).toBe("running");
    await runner.runCall((await runner.claimNext())!);
    await freeLeft(userId, 1);
    await drain();
    expect((await call(apiKey, "GET", `/lists/${quoted.id}`)).json.list).toMatchObject({ status: "stopped", stop_reason: "free_calls_used_up", checked: 2, left: 2, charged_cents: 0 });
    expect(await balance(userId)).toBe(100);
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
    expect((await callsOf(userId)).every((t) => t.idempotencyFingerprint)).toBe(true);
    expect((await items(id)).every((i) => i.value === null && i.cells === null)).toBe(true);
    await client`UPDATE transactions SET compliance_hash_state = 'complete' WHERE user_id = ${userId}`;
    await client`UPDATE check_lists SET expires_at = now() WHERE id = ${id}`;
    expect(await purge.purgeExpiredLists()).toMatchObject({ deleted: 1, waiting: 0, callsCleared: 2 });
    expect(await items(id)).toEqual([]);

    const calls = await callsOf(userId);
    expect(calls).toHaveLength(2);
    for (const t of calls) {
      expect(t).toMatchObject({ input: {}, output: null, idempotencyKey: null, idempotencyFingerprint: null, priceCents: PRICE, status: "completed", deletionReason: "check_list_retention" });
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
        await runner.runCall(item, d);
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

  // ─── Limits. Each of these fails when its limit is taken out of claimNext or runCall. ───

  /** Claim without running: what a runner holds at one moment. */
  async function claimFor(ms: number) {
    const got: Array<NonNullable<Awaited<ReturnType<typeof runner.claimNext>>>> = [];
    for (const end = Date.now() + ms; Date.now() < end;) {
      const c = await runner.claimNext();
      if (c) got.push(c); else await new Promise((r) => setTimeout(r, 40));
    }
    return got;
  }
  const start = async (rows: number, prefix: string) => {
    const u = await seedUser(1_000);
    const id = (await upload(u.apiKey, file(rows, prefix), `&max_total_price_cents=${rows * PRICE}`)).json.list.id as string;
    return { ...u, id };
  };

  it("gives one list four calls at a time and all lists together eight", async () => {
    await start(12, "a");
    expect(await claimFor(2_500)).toHaveLength(4);
    await start(12, "b");
    await start(12, "c");
    const more = await claimFor(3_000);
    expect(more).toHaveLength(4); // eight in all; without the global limit these two would get eight
    expect(new Set(more.map((c) => c.userId)).size).toBe(2);
  }, 60_000);

  it("asks one website one thing at a time and at most once a second, across lists, and lets other sites pass", async () => {
    const a = await seedUser(1_000);
    const b = await seedUser(1_000);
    const sites = (key: string, urls: string[]) =>
      call(key, "POST", `/lists?check=website&max_total_price_cents=${urls.length * PRICE}`, `Website\n${urls.join("\n")}\n`, { "Content-Type": "text/csv" });
    expect((await sites(a.apiKey, ["https://big.test/1", "https://www.big.test/2", "https://big.test/3"])).status).toBe(201);
    expect((await sites(b.apiKey, ["https://shop.big.test/4", "https://small.test/"])).status).toBe(201);
    const held = await claimFor(2_500);
    // One of big.test's four pages is out; the other list goes on with its own site.
    expect(held.map((c) => new URL(c.values[0]!).hostname).sort()).toEqual(["big.test", "small.test"]);
    for (const c of held) await runner.runCall(c);
    await client`UPDATE check_list_items SET claimed_at = now() WHERE site = 'big.test' AND state = 'done'`;
    expect(await claimFor(600)).toEqual([]);
    expect((await claimFor(1_500)).map((c) => c.values[0])).toHaveLength(1);
  }, 60_000);

  it("does not use up, or wait for, the account's own calls per second", async () => {
    const { userId, id } = await start(1, "a");
    const claimed = (await runner.claimNext())!;
    const { dispatchToolCall, loadActor } = await import("../monitors/dispatch.js");
    const actor = await loadActor(userId, null);
    if ("problem" in actor) throw new Error(actor.problem);
    const own = () => dispatchToolCall(actor.user, { userId, apiKeyId: null, capabilitySlug: live.slug, inputs: { email: "own@b.test" }, maxPriceCents: PRICE, idempotencyKey: null, dryRun: true });
    const burst = await Promise.all(Array.from({ length: 14 }, own));
    expect(burst.some((r) => r.httpStatus === 429)).toBe(true);
    expect((await runner.runCall(claimed)).kind).toBe("done");
    expect((await items(id))[0]!.state).toBe("done");
  }, 60_000);

  it("does not start or continue a priced list the balance cannot cover", async () => {
    const { userId, apiKey } = await seedUser(8);
    const id = (await upload(apiKey, file(3))).json.list.id as string;
    const begin = () => call(apiKey, "POST", `/lists/${id}/start`, JSON.stringify({ max_total_price_cents: 9 }));
    const poor = await begin();
    expect([poor.status, poor.json.error_code, poor.json.details]).toMatchObject([402, "insufficient_balance", { required_cents: 9, available_cents: 8 }]);
    expect((await call(apiKey, "GET", `/lists/${id}`)).json.list.status).toBe("quoted");
    await client`UPDATE wallets SET balance_cents = 9 WHERE user_id = ${userId}`;
    expect((await begin()).json.list.status).toBe("running");
  }, 60_000);

  // ─── A killed process ───

  /** What kill -9 leaves of a free call on its way: a transaction `executing`, no hold, and the row `running`. */
  async function killed(u: { userId: string; id: string }, calls: number, minutes: number) {
    const [cap] = await client`SELECT id FROM capabilities WHERE slug = ${live.slug}`;
    await client`
      INSERT INTO transactions (user_id, capability_id, status, input, price_cents, idempotency_key, is_free_tier, created_at)
      SELECT ${u.userId}, ${cap!.id}, 'executing', '{"email":"secret@b.test"}', 0, 'list:' || ${u.id} || ':' || n, false, now() - make_interval(mins => ${minutes})
      FROM generate_series(1, ${calls}::int) n`;
    await client`UPDATE check_list_items SET state = 'running', claimed_at = now() - make_interval(mins => ${minutes}) WHERE list_id = ${u.id} AND call_no <= ${calls}`;
  }

  it("frees the places of killed free calls, ends them, returns the free calls and finishes the lists", async () => {
    await client`UPDATE capabilities SET is_free_tier = true WHERE slug = ${live.slug}`;
    const [a, b] = [await start(5, "a"), await start(5, "b")];
    await killed(a, 4, 3);
    await killed(b, 4, 3);
    // Three minutes on, the calls are presumed dead: another customer is not held up by them.
    const other = await start(1, "c");
    const next = await claimFor(1_500);
    expect(next.map((c) => c.userId)).toContain(other.userId);
    for (const c of next) await runner.runCall(c);
    expect(await runner.recoverStale()).toBe(0); // still open, so nobody may say how they ended

    const month = `free-tier:month:acct:${a.userId}`;
    await client`INSERT INTO rate_limit_counters (bucket_key, window_start, count) VALUES (${month}, date_trunc('month', now(), 'UTC'), 4)
                 ON CONFLICT (bucket_key, window_start) DO UPDATE SET count = 4`;
    await client`UPDATE transactions SET created_at = now() - interval '20 minutes' WHERE user_id IN (${a.userId}, ${b.userId}) AND status = 'executing'`;
    const { runReservationReconcilerOnce } = await import("../../jobs/reservation-reconciler.js");
    expect((await runReservationReconcilerOnce()).freeCallsClosed).toBe(8);
    expect((await client`SELECT count FROM rate_limit_counters WHERE bucket_key = ${month}`)[0]!.count).toBe(0);
    expect(await runner.recoverStale()).toBe(8);
    for (const u of [a, b]) {
      expect((await call(u.apiKey, "GET", `/lists/${u.id}`)).json.list).toMatchObject({ status: "done", failed: 4, charged_cents: 0 });
      expect((await items(u.id))[0]!.error).toBe("The call was interrupted before it finished. Not charged.");
    }
  }, 60_000);

  it("settles the other calls of a crash when one cannot be settled, says which in the log, and tries it again", async () => {
    const u = await start(2, "secret");
    expect(await claimFor(1_000)).toHaveLength(2);
    const expire = () => client`UPDATE check_list_items SET claimed_at = now() - interval '5 minutes' WHERE list_id = ${u.id} AND state = 'running'`;
    await expire();
    const { getDb } = await import("../../db/index.js");
    const { log } = await import("../log.js");
    const logged = vi.spyOn(log, "error");
    let broken = true;
    const flaky = new Proxy(getDb(), { get(d, name) {
      if (name === "transaction" && broken) { broken = false; return () => Promise.reject(new Error("one bad row")); }
      const v = Reflect.get(d, name); return typeof v === "function" ? v.bind(d) : v;
    } });
    try {
      expect(await runner.recoverStale(flaky)).toBe(1);
      const lines = logged.mock.calls.filter(([, label]) => label === "check-list-recover-failed");
      expect(lines).toHaveLength(1);
      expect(lines[0]![0]).toMatchObject({ list_id: u.id, call_no: expect.any(Number) });
    } finally { logged.mockRestore(); }
    expect((await items(u.id)).map((i) => i.state).sort()).toEqual(["queued", "running"]);
    await expire();
    expect(await runner.recoverStale()).toBe(1);
    expect((await items(u.id)).map((i) => i.state)).toEqual(["queued", "queued"]);
  }, 60_000);

  it("deletes a file while its calls hang, with the switch off, and the calls' content within a day", async () => {
    const u = await start(4, "secret");
    await killed(u, 4, 30);
    await client`UPDATE check_lists SET expires_at = now() WHERE id = ${u.id}`;
    live.on = false;
    const { runCheckListsTickOnce } = await import("../../jobs/check-lists.js");
    expect(await runCheckListsTickOnce()).toMatchObject({ errors: 0, purge: { deleted: 0, waiting: 1 } });
    const [l] = await db.select().from(checkLists).where(eq(checkLists.id, u.id));
    expect(JSON.stringify([l, await items(u.id)])).not.toContain("secret");
    expect(l!.status).toBe("stopped");

    // Nothing ever ends these calls, and a day later their content goes all the same.
    await client`UPDATE check_lists SET expires_at = now(), deleted_at = now() - interval '25 hours' WHERE id = ${u.id}`;
    expect(await runCheckListsTickOnce()).toMatchObject({ errors: 0, purge: { deleted: 1, waiting: 0, callsCleared: 4 } });
    expect(JSON.stringify(await callsOf(u.userId))).not.toContain("secret");
  }, 60_000);

  /** A list of two whose first call got stuck before it had a transaction, and went back in the queue after its lease. */
  async function stuckCall() {
    const u = await start(2, "secret");
    let release!: () => void;
    let late!: Promise<unknown>;
    const gate = new Promise<void>((r) => { release = r; });
    await new Promise<void>((reached, failed) => {
      live.beforeCall = () => { live.beforeCall = null; reached(); return gate; };
      runner.claimNext().then((c) => { late = runner.runCall(c!); }).catch(failed);
    });
    await client`UPDATE check_list_items SET claimed_at = claimed_at - interval '91 seconds' WHERE list_id = ${u.id} AND state = 'running'`;
    expect(await runner.recoverStale()).toBe(1);
    expect((await items(u.id)).map((i) => i.state)).toEqual(["queued", "queued"]);
    expect(await callsOf(u.userId)).toEqual([]);
    return { ...u, goOn: () => { release(); return late; } };
  }

  it("finds a call that finished after the list gave up on it: in the file, in the total, and when deleting", async () => {
    const u = await stuckCall();
    const before = await balance(u.userId);
    await call(u.apiKey, "POST", `/lists/${u.id}/stop`);
    await u.goOn();
    expect((await call(u.apiKey, "GET", `/lists/${u.id}`)).json.list).toMatchObject({ status: "stopped", checked: 1, left: 1, charged_cents: PRICE });
    expect(await balance(u.userId)).toBe(before - PRICE);
    expect((await call(u.apiKey, "GET", `/lists/${u.id}/file`)).text).toContain("secret0@b.test,Domain accepts email");
    await call(u.apiKey, "POST", `/lists/${u.id}/delete`);
    await client`UPDATE transactions SET compliance_hash_state = 'complete' WHERE user_id = ${u.userId}`;
    expect(await purge.purgeExpiredLists()).toMatchObject({ callsCleared: 1 });
    expect(JSON.stringify(await callsOf(u.userId))).not.toContain("secret");
  }, 60_000);

  it("waits for such a call after the list is deleted, and clears it then", async () => {
    const u = await stuckCall();
    await call(u.apiKey, "POST", `/lists/${u.id}/delete`);
    expect(await purge.purgeExpiredLists()).toMatchObject({ deleted: 0, waiting: 1 });
    await u.goOn();
    await client`UPDATE transactions SET compliance_hash_state = 'complete' WHERE user_id = ${u.userId}`;
    await client`UPDATE check_lists SET expires_at = now() WHERE id = ${u.id}`;
    expect(await purge.purgeExpiredLists()).toMatchObject({ deleted: 1, callsCleared: 1 });
    expect(JSON.stringify(await callsOf(u.userId))).not.toContain("secret");
  }, 60_000);

  it("writes nothing to a list deleted while a call was on its way", async () => {
    const u = await start(2, "secret");
    const [before, after] = (await claimFor(1_000));
    await call(u.apiKey, "POST", `/lists/${u.id}/delete`);
    await runner.runCall(before!);
    expect(await items(u.id)).toMatchObject([{ state: "failed", cells: null, error: null }, { state: "running", cells: null }]);
    await purge.purgeExpiredLists();
    await runner.runCall(after!);
    for (const i of await items(u.id)) expect(i).toMatchObject({ state: "failed", value: null, cells: null, error: null });
  }, 60_000);

  it("refuses a repeated upload after the list is gone, for 90 days, and keeps nothing else of it", async () => {
    const { userId, apiKey } = await seedUser(100);
    const key = { "Idempotency-Key": "my order for secret-person" };
    const id = (await upload(apiKey, file(1, "secret"), "&max_total_price_cents=3", key)).json.list.id as string;
    await drain();
    await client`UPDATE transactions SET compliance_hash_state = 'complete' WHERE user_id = ${userId}`;
    await client`UPDATE check_lists SET expires_at = now() WHERE id = ${id}`;
    await purge.purgeExpiredLists();
    const again = await upload(apiKey, file(1, "secret"), "&max_total_price_cents=3", key);
    expect([again.status, again.json.error_code]).toEqual([409, "idempotency_key_reused"]);
    expect(await balance(userId)).toBe(97);
    const kept = (await db.select().from(checkLists).where(eq(checkLists.id, id)))[0]!;
    expect(JSON.stringify(kept)).not.toContain("secret");
    expect(kept).toMatchObject({ content: null, columnName: null, requestHash: null });
    expect(await items(id)).toEqual([]);
    expect(Math.round((kept.expiresAt.getTime() - kept.createdAt.getTime()) / 86_400_000)).toBe(90);
    await client`UPDATE check_lists SET created_at = now() - interval '91 days', expires_at = now() WHERE id = ${id}`;
    await purge.purgeExpiredLists();
    expect(await db.select().from(checkLists).where(eq(checkLists.id, id))).toEqual([]);
  }, 60_000);

  // ─── Groups ───

  it("takes the cheaper email tool: per address for four, in groups of 100 above that", async () => {
    await client`UPDATE capabilities SET visible = true WHERE slug = ${live.group}`;
    const { userId, apiKey } = await seedUser(30);
    expect((await upload(apiKey, file(4))).json.list).toMatchObject({ capability_slug: live.slug, calls: 4, checks_per_call: 1, max_total_price_cents: 12 });
    expect((await upload(apiKey, file(100))).json.list).toMatchObject({ checks: 100, calls: 1, checks_per_call: 100, price_cents: 15, max_total_price_cents: 15 });
    const low = await upload(apiKey, file(150), "&max_total_price_cents=29");
    expect([low.status, low.json.message]).toEqual([402, "This list can cost up to €0.30 (2 groups of up to 100 at €0.15), which is above your max_total_price_cents of 29. Nothing was run or charged."]);

    // Group one: one address without an answer. Group two: none with one, so it costs nothing.
    const csv = `Email\nfail-x@b.test\n${Array.from({ length: 99 }, (_, i) => `u${i}@b.test`).join("\n")}\nfail-y@b.test\nfail-z@b.test\n`;
    const l = (await upload(apiKey, csv, "&max_total_price_cents=30")).json.list;
    expect([l.status, l.checks, l.calls]).toEqual(["running", 102, 2]);
    expect(await claimFor(900)).toHaveLength(1); // one group at a time
    await client`UPDATE check_list_items SET state = 'queued' WHERE list_id = ${l.id}`;
    await drain();
    expect((await call(apiKey, "GET", `/lists/${l.id}`)).json.list).toMatchObject({ status: "done", checked: 99, failed: 3, left: 0, charged_cents: 15 });
    expect(await balance(userId)).toBe(15);
    const rows = (await call(apiKey, "GET", `/lists/${l.id}/file`)).text.replace(/^\uFEFF/, "").split("\r\n");
    expect(rows[1]).toMatch(/^fail-x@b\.test,Could not be checked,The domain's mail settings could not be looked up\.,/);
    expect(rows[2]).toMatch(/^u0@b\.test,Domain accepts email,/);
    expect(rows[102]).toMatch(/Not charged\./);
  }, 60_000);

  it("refuses what is not one CSV file, and a price too many stored lists", async () => {
    const { userId, apiKey } = await seedUser(100);
    expect((await call(apiKey, "POST", "/lists?check=vat", file(1))).json.message).toContain("email, iban, website");
    expect((await call(apiKey, "POST", "/lists?check=email&colum=2", file(1))).status).toBe(400);
    expect((await call(apiKey, "POST", "/lists?check=email", "{}", { "Content-Type": "application/json" })).json.message).toContain("the CSV file itself");
    expect((await upload(apiKey, `Email\n${"x".repeat(1_100_000)}`)).status).toBe(413);
    await client`
      INSERT INTO check_lists (user_id, capability_slug, delimiter, has_header, column_index, row_count, value_rows, check_count, per_call, price_cents, expires_at)
      SELECT ${userId}, ${live.slug}, ',', true, 0, 1, 1, 1, 1, 3, now() + interval '1 day' FROM generate_series(1, 20)`;
    const full = await upload(apiKey, file(1));
    expect([full.status, full.json.message]).toEqual([409, "You have 20 lists stored, which is the most an account can have. Delete one and upload again."]);
  }, 60_000);
});
