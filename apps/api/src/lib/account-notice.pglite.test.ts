/** The account notice against the real schema and a stand-in for Resend that keeps its promises about idempotency keys. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { realSchemaDb, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { createHash, createHmac } from "node:crypto";
import { buildClosureSummary } from "./account-closure.js";
import { createAccountNoticeRoute } from "../routes/internal-account-notice.js";
import { runMigration0200_accountNotices } from "../startup-migrations/blocks/0200-account-notices.js";
import {
  NOTICE, PACE_MS, PETTER, RESERVE, figures, parseCutoff, parseText, sendNotice, sendTest,
  type Deps, type MailAnswer, type Message, type NoticeText,
} from "./account-notice.js";
import { log } from "./log.js";

const SECRET = "s".repeat(40);
const RAW = "Subject: A change to free calls\n\nHello,\n\nThis is the approved text.\n";
const text = (raw: string) => parseText(raw) as NoticeText;
const TEXT = text(RAW);
const DATE = "2026-12-29";
const CUTOFF = parseCutoff(DATE)!;
const HOUR = 3_600_000;

let db: PGlite;
/** Every bound parameter of every test (DEC-20260504-A). */
const params: unknown[] = [];

/** Resend counts the day for the free plan only, and the month for everyone. Without a `quota` it says nothing about either. */
interface Quota { daily?: number; monthly?: number }
const PAID: Quota = { monthly: 10 };

/**
 * Resend never takes an address that starts with "bad". `answers` scripts the replies to account holders, in order; undefined means accepted.
 * `refuseAll` refuses every account holder before the key is looked at, as a used-up quota does.
 */
async function setup(emails: string[], answers: Array<MailAnswer | "accepted, then the answer is lost" | undefined> = [], quota?: Quota) {
  await db.exec("TRUNCATE users, account_notice_codes CASCADE");
  await db.query(
    `INSERT INTO users (email, api_key_hash, key_prefix, created_at)
     SELECT e, 'h-' || e, 'sk', timestamptz '2026-01-01T00:00:00Z' + n * interval '1 hour' FROM unnest($1::text[]) WITH ORDINALITY AS t(e, n)`, [emails]);
  const exec = recordingExecutor(db);
  const inbox: Message[] = [];
  // Worst case: a refusal is remembered under its key too.
  const remembered = new Map<string, { answer: MailAnswer; at: number }>();
  let clock = Date.parse("2026-12-30T09:00:00Z");
  let daily = quota?.daily ?? 0;
  let down = false;
  let refuseAll: MailAnswer | null = null;
  const deps: Deps = {
    db: { execute: async (q) => { const n = exec.params.length; const r = await exec.tx.execute(q); params.push(...exec.params.slice(n)); return r; } },
    mail: async (message, key) => {
      clock += 200;
      const headers: Record<string, string> = {};
      if (quota) daily++;
      if (quota?.daily !== undefined) headers["x-resend-daily-quota"] = String(daily);
      if (quota) headers["x-resend-monthly-quota"] = String(quota.monthly ?? daily);
      if (refuseAll && message.to !== PETTER) return refuseAll;
      if (down && message.to !== PETTER) return { error: { name: "application_error", status: null } };
      if (message.to.startsWith("bad")) return { error: { name: "validation_error", status: 422 } };
      const before = remembered.get(key);
      if (before && clock - before.at < 24 * HOUR) return { ...before.answer, headers };
      const answer = message.to === PETTER ? undefined : answers.shift();
      const id = `msg-${remembered.size + 1}`;
      remembered.set(key, { answer: typeof answer === "object" ? answer : { id }, at: clock });
      if (typeof answer === "object") return answer;
      inbox.push(message);
      return answer ? { error: { name: "application_error", status: null } } : { id, headers };
    },
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
    stopping: () => false,
  };
  const holders = () => inbox.filter((m) => m.to !== PETTER).map((m) => m.to);
  const petter = () => inbox.filter((m) => m.to === PETTER);
  return { deps, inbox, holders, petter, later: (ms: number) => { clock += ms; }, now: () => clock,
    nextDay: () => { clock += 24 * HOUR; daily = 0; }, down: (v: boolean) => { down = v; }, refuseAll: (v: MailAnswer | null) => { refuseAll = v; } };
}
async function addUser(email: string, createdAt: string, deletedAt: string | null = null) {
  await db.query("INSERT INTO users (email, api_key_hash, key_prefix, created_at, deleted_at) VALUES ($1, $2, 'sk', $3, $4)", [email, `h-${email}`, createdAt, deletedAt]);
}
const rows = async () => (await db.query<{ sent_at: Date | null; provider_message_id: string | null; refusal: string | null; text_sha256: string }>(
  "SELECT sent_at, provider_message_id, refusal, text_sha256 FROM account_notices ORDER BY attempted_at")).rows;
const people = (n: number) => Array.from({ length: n }, (_, i) => `person${i}@customer.test`);
const refusal = (name: string, status: number): MailAnswer => ({ error: { name, status } });

beforeAll(async () => { db = await realSchemaDb(); }, 60_000);
afterAll(async () => { await db.close(); });
afterEach(() => {
  vi.restoreAllMocks();
  expect(params.filter((p) => p instanceof Date || Buffer.isBuffer(p))).toEqual([]);
});

/** The route with the stand-ins; `settle` waits for the background run. */
function api(deps: Deps) {
  const route = createAccountNoticeRoute({ secret: () => SECRET, deps: () => deps });
  return async (body: Record<string, unknown>, secret = SECRET) => {
    const res = await route.request("/", {
      method: "POST", body: JSON.stringify({ cutoff: DATE, text: RAW, ...body }),
      headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
    });
    return { http: res.status, text: await res.text() };
  };
}
const quiet = () => { for (const level of ["info", "warn", "error"] as const) vi.spyOn(log, level).mockImplementation((() => {}) as never); };
const codeIn = (m: Message) => /^Code: (\S+)$/m.exec(m.text)![1]!;

describe("what the route lets through", () => {
  it("check sends nothing and answers without a number", async () => {
    const t = await setup(people(3));
    const r = await api(t.deps)({ action: "check" });
    expect(r).toEqual({ http: 200, text: '{"action":"check","state":"ready"}' });
    expect(t.inbox).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it("test writes to Petter only: the exact text, then the figures and the code", async () => {
    const t = await setup(people(3), [], { daily: 11 });
    const r = await api(t.deps)({ action: "test" });
    expect(r).toEqual({ http: 200, text: '{"action":"test","state":"sent_to_petter"}' });
    expect(t.holders()).toEqual([]);
    expect(t.petter()).toHaveLength(2);
    expect(t.petter()[0]).toEqual({ to: PETTER, subject: "A change to free calls", text: "Hello,\n\nThis is the approved text." });
    expect(t.petter()[1]!.text).toContain("Accounts the email is for: 3");
    expect(t.petter()[1]!.text).toContain("counted 12 of 100 emails today");
    expect(codeIn(t.petter()[1]!)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{8}$/);
    expect(t.petter()[1]!.text).toContain("It works until 6 January at 10:00 Swedish time");
    // The code itself is not in the database.
    expect(JSON.stringify((await db.query("SELECT * FROM account_notice_codes")).rows)).not.toContain(codeIn(t.petter()[1]!));
    expect(await rows()).toEqual([]);
  });

  it("send goes out with the code from the test email, and answers before it is finished", async () => {
    const t = await setup(people(3));
    const call = api(t.deps);
    await call({ action: "test" });
    const r = await call({ action: "send", code: codeIn(t.petter()[1]!) });
    expect(r).toEqual({ http: 202, text: '{"action":"send","state":"started"}' });
    await vi.waitFor(() => expect(t.petter().at(-1)!.subject).toBe("The account notice: finished"));
    expect(t.holders().sort()).toEqual(people(3));
  });

  it("send refuses another text, another date, another number of accounts, an old code and no code", async () => {
    const t = await setup(people(3));
    const call = api(t.deps);
    await call({ action: "test" });
    const code = codeIn(t.petter()[1]!);
    const refused = async (body: Record<string, unknown>) => (JSON.parse((await call({ action: "send", ...body })).text) as { error: { code: string } }).error.code;
    expect(await refused({})).toBe("code_missing");
    expect(await refused({ code, text: RAW.replace("approved", "changed") })).toBe("text_or_date_changed");
    expect(await refused({ code, cutoff: "2026-12-30" })).toBe("text_or_date_changed");
    await addUser("fourth@customer.test", "2026-11-01T00:00:00Z");
    expect(await refused({ code })).toBe("accounts_changed");
    await db.exec("DELETE FROM users WHERE email = 'fourth@customer.test'");
    t.later(7 * 24 * HOUR);
    expect(await refused({ code })).toBe("code_unknown");
    expect(t.holders()).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it("whoever holds the run secret cannot make or guess a code", async () => {
    quiet();
    const t = await setup(people(3));
    const call = api(t.deps);
    // How the first version made its codes, for every plausible number of accounts.
    const part = (v: string) => createHmac("sha256", SECRET).update(`account-notice|${NOTICE}|${CUTOFF}|${TEXT.sha256}|${v}`).digest("hex").slice(0, 8);
    for (let n = 0; n < 40; n++) expect((await call({ action: "send", code: `${part("text")}-${part(`accounts=${n}`)}` })).http).toBe(409);
    // The right shape, and the stored hash itself, but never issued.
    await call({ action: "test" });
    const stored = (await db.query<{ h: string }>("SELECT code_sha256 AS h FROM account_notice_codes")).rows[0]!.h;
    for (const code of ["0123abcd-0123abcd", stored, createHash("sha256").update(SECRET).digest("hex")])
      expect((await call({ action: "send", code })).text).toContain("code_unknown");
    // A test run for a text of their own puts its code in Petter's mailbox, not in the answer.
    const own = await call({ action: "test", text: "Subject: Anything\n\nNot the approved text." });
    expect(own.text).toBe('{"action":"test","state":"sent_to_petter"}');
    expect(t.holders()).toEqual([]);
  });

  it("refuses a wrong secret, a bad date, and a text that is missing or unfinished", async () => {
    const t = await setup(people(1));
    const call = api(t.deps);
    expect((await call({ action: "test" }, "y".repeat(40))).http).toBe(401);
    for (const bad of [{ cutoff: "29/12/2026" }, { cutoff: "2026-02-30" }, { text: "" }, { text: " \n" }, { text: 5 }, { text: "Hello" }, { action: "go" }])
      expect((await call({ action: "test", ...bad })).http, JSON.stringify(bad)).toBe(400);
    expect(t.inbox).toEqual([]);
  });

  it("names the line and the cause of a faulty text, and takes any white space for an empty line", () => {
    const wrong = { "Hello\n\nx": [1, "subject"], "Subject:\n\nx": [1, "subject"], "Subject: a\nBcc: x@y.test\n\nx": [2, "no_empty_line"], "Subject: a": [3, "no_message"],
      "Subject: a\n\nHi\nfrom [DATE]": [4, "bracket"], "Subject: a\n\nTODO": [3, "todo"], [`Subject: ${"a".repeat(201)}\n\nx`]: [1, "subject_too_long"], [`Subject: a\n\n${"x".repeat(20_001)}`]: [3, "too_long"] };
    for (const [raw, [line, cause]] of Object.entries(wrong)) expect(parseText(raw), raw.slice(0, 40)).toEqual({ line, cause });
    for (const gap of ["", " ", "\t", "\u00a0", "\u200b", "\u2003 "]) expect(parseText(`\ufeffSubject:\u00a0a\r\n${gap}\r\nbody\r\n`), JSON.stringify(gap)).toMatchObject({ subject: "a", body: "body" });
  });

  it("refuses a second run while one is going on", async () => {
    const t = await setup(people(2));
    const call = api(t.deps);
    await sendTest(t.deps, CUTOFF, TEXT);
    const code = codeIn(t.petter()[1]!);
    let release = () => {};
    const held = new Promise<void>((r) => { release = r; });
    const mail = t.deps.mail;
    t.deps.mail = async (m, k) => { await held; return mail(m, k); };
    expect((await call({ action: "send", code })).http).toBe(202);
    expect(await call({ action: "send", code })).toMatchObject({ http: 409 });
    release();
    await vi.waitFor(() => expect(t.petter().at(-1)?.subject).toBe("The account notice: finished"));
    await vi.waitFor(async () => expect((await call({ action: "check" })).http).toBe(200));
  });
});

describe("who gets it", () => {
  it("skips internal and closed accounts and accounts created at or after the date", async () => {
    const t = await setup(["one@customer.test"]);
    const early = "2026-05-01T00:00:00Z";
    for (const internal of ["a@strale.io", "B@STRALE.DEV", "system@strale.internal", "x@example.com"]) await addUser(internal, early);
    await addUser("closed@customer.test", early, "2026-06-01T00:00:00Z");
    await addUser("redacted-1@deleted.local", early);
    await addUser("later@customer.test", "2026-12-29T00:00:00Z");
    await addUser("justbefore@customer.test", "2026-12-28T23:59:59Z");
    expect(await figures(t.deps, CUTOFF, TEXT.sha256)).toEqual({ accounts: 2, sent: 0, left: 2, refused: 0, unclear: 0, unclearUntil: null, unresolved: 0 });
    await sendNotice(t.deps, CUTOFF, TEXT);
    expect(t.holders()).toEqual(["one@customer.test", "justbefore@customer.test"]);
  });

  it("a date still ahead: everyone who has an account now, and a later sign-up needs a new test run and nobody gets it twice", async () => {
    const ahead = "2027-01-01";
    const t = await setup(people(2));
    const call = api(t.deps);
    const testThenSend = async () => {
      await call({ action: "test", cutoff: ahead });
      const code = codeIn(t.petter().at(-1)!);
      expect((await call({ action: "send", cutoff: ahead, code })).http).toBe(202);
      await vi.waitFor(() => expect(t.petter().at(-1)!.subject).toBe("The account notice: finished"));
      await vi.waitFor(async () => expect((await call({ action: "check", cutoff: ahead })).http).toBe(200));
      return code;
    };
    const old = await testThenSend();
    expect(t.petter()[1]!.text).toContain("That date is still ahead.");
    expect(t.holders()).toEqual(people(2));
    await addUser("later@customer.test", "2026-12-31T18:00:00Z");
    expect((await call({ action: "send", cutoff: ahead, code: old })).text).toContain("accounts_changed");
    await testThenSend();
    expect(t.holders()).toEqual([...people(2), "later@customer.test"]);
  });

  it("skips someone who closes their account while the run is going on", async () => {
    const t = await setup(people(2));
    const mail = t.deps.mail;
    t.deps.mail = async (m, k) => {
      if (m.to === "person0@customer.test") await db.exec("UPDATE users SET deleted_at = now() WHERE email = 'person1@customer.test'");
      return mail(m, k);
    };
    await sendNotice(t.deps, CUTOFF, TEXT);
    expect(t.holders()).toEqual(["person0@customer.test"]);
  });
});

describe("the run", () => {
  it("sends one message per person, one a second, and records id and time; a second run writes to nobody", async () => {
    const t = await setup(people(4));
    const began = t.now();
    expect(await sendNotice(t.deps, CUTOFF, TEXT)).toEqual({ ending: "done", sentNow: 4, refusedNow: 0, unknownNow: 0 });
    expect(t.now() - began).toBeGreaterThanOrEqual(4 * PACE_MS);
    for (const r of await rows()) {
      expect(r.sent_at).toBeInstanceOf(Date);
      expect(r.provider_message_id).toMatch(/^msg-\d$/);
      expect(r.text_sha256).toBe(TEXT.sha256);
    }
    // Three days on, with a corrected text: still nobody.
    t.later(72 * HOUR);
    const other = text(RAW.replace("approved", "corrected"));
    expect((await sendNotice(t.deps, CUTOFF, other)).sentNow).toBe(0);
    expect(t.holders().sort()).toEqual(people(4));
    expect(t.petter().at(-1)!.text).toContain("Already sent: 4");
  });

  it("stops at the first quota error; the next run writes only to the rest", async () => {
    const t = await setup(people(4), [undefined, refusal("daily_quota_exceeded", 429)]);
    expect(await sendNotice(t.deps, CUTOFF, TEXT)).toEqual({ ending: "quota", sentNow: 1, refusedNow: 1, unknownNow: 0 });
    expect(t.holders()).toHaveLength(1);
    expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "done", sentNow: 3 });
    expect(t.holders().sort()).toEqual(people(4));
  });

  it("stops while the free plan still has room for welcome and recovery emails", async () => {
    const t = await setup(people(5), [], { daily: 100 - RESERVE.daily - 3 });
    expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "daily_room", sentNow: 2 });
    expect(t.petter().at(-1)!.text).toContain("after 01:00 Swedish time");
    const m = await setup(people(5), [], { daily: 5, monthly: 3000 - RESERVE.monthly });
    expect(await sendNotice(m.deps, CUTOFF, TEXT)).toMatchObject({ ending: "monthly_room", sentNow: 0 });
  });

  describe("which plan", () => {
    it("a monthly count without a daily one is a paid plan: no daily stop", async () => {
      const t = await setup(people(90), [], PAID);
      expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "done", sentNow: 90 });
      await sendTest(t.deps, CUTOFF, TEXT);
      expect(t.petter().at(-1)!.text).toContain("shows a paid plan");
    }, 60_000);

    it("no count at all: our own count stops it at 70 a day, unclear ones included", async () => {
      quiet();
      const t = await setup(people(90), ["accepted, then the answer is lost"]);
      expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "daily_room", sentNow: 69, unknownNow: 1 });
      // Another run the same day settles the unclear one and adds nobody.
      expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "daily_room", sentNow: 1 });
      expect(t.holders()).toHaveLength(70);
      await sendTest(t.deps, CUTOFF, TEXT);
      expect(t.petter().at(-1)!.text).toContain("does not say which plan we have, so the free plan's limit of 100 emails a day is used. We count 70 of these notices today.");
      expect(t.petter().at(-1)!.text).toContain("about 0 can go out today");
      // The day starts at midnight UTC.
      t.later(Date.parse("2026-12-30T23:59:00Z") - t.now());
      expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "daily_room", sentNow: 0 });
      t.later(HOUR);
      expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "done", sentNow: 20 });
      expect(t.holders().sort()).toEqual(people(90).sort());
    }, 60_000);

    it("no count at all: our own count stops it at 2,700 in 31 days", async () => {
      const t = await setup(people(3));
      const earlier = (n: number, days: number) => db.query(
        `WITH u AS (INSERT INTO users (email, api_key_hash, key_prefix, created_at, deleted_at)
           SELECT 'old' || $2 || '-' || g || '@deleted.local', 'old' || $2 || '-' || g, 'sk', '2026-01-01', '2026-12-01' FROM generate_series(1, $1::int) g RETURNING id)
         INSERT INTO account_notices (notice, user_id, text_sha256, attempted_at, sent_at)
           SELECT 'another-notice', id, 'x', $3::timestamptz, $3::timestamptz FROM u`, [n, String(days), new Date(t.now() - days * 24 * HOUR).toISOString()]);
      await earlier(500, 32);
      await earlier(2698, 5);
      expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "monthly_room", sentNow: 2 });
    }, 60_000);

    it("a free plan seen once is not forgotten when later answers leave the daily count out", async () => {
      const t = await setup(people(90), [], { daily: 60 });
      const mail = t.deps.mail;
      t.deps.mail = async (m, k) => {
        const answer = await mail(m, k);
        if (m.to !== PETTER) delete answer.headers!["x-resend-daily-quota"];
        return answer;
      };
      expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "daily_room", sentNow: 70 });
    }, 60_000);
  });

  it("stops after three failures in a row, and tries refused people again next time", async () => {
    const no = refusal("restricted_api_key", 403);
    const t = await setup(people(6), [no, undefined, no, no, no]);
    expect(await sendNotice(t.deps, CUTOFF, TEXT)).toEqual({ ending: "failures", sentNow: 1, refusedNow: 4, unknownNow: 0 });
    expect((await rows()).filter((r) => r.refusal === "restricted_api_key")).toHaveLength(4);
    await sendNotice(t.deps, CUTOFF, TEXT);
    expect(t.holders().sort()).toEqual(people(6));
  });

  it("writes to nobody when the first email, to Petter, is not taken", async () => {
    const t = await setup(people(2));
    const mail = t.deps.mail;
    t.deps.mail = async (m, k) => (m.to === PETTER ? refusal("daily_quota_exceeded", 429) : mail(m, k));
    expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "quota", sentNow: 0 });
    expect(t.holders()).toEqual([]);
  });

  describe("addresses Resend never takes, the oldest first and spread out", () => {
    const mixed = (n: number, bad: number[]) => Array.from({ length: n }, (_, i) => `${bad.includes(i) ? "bad" : "person"}${i}@customer.test`);
    const good = (all: string[]) => all.filter((e) => !e.startsWith("bad")).sort();

    it("free plan: everyone else is reached in as many days as the room asks for", async () => {
      quiet();
      const all = mixed(150, [0, 1, 2, 3, 25, 45, 99]);
      const t = await setup(all, [], { daily: 0 });
      const perDay: number[] = [];
      for (let day = 0; day < 4; day++) {
        perDay.push((await sendNotice(t.deps, CUTOFF, TEXT)).sentNow);
        t.nextDay();
      }
      // 70 of the day's 100, less the email to Petter and the refusals, which this stand-in counts too.
      expect(perDay).toEqual([63, 68, 12, 0]);
      expect(t.holders().sort()).toEqual(good(all));
      expect(t.petter().at(-1)!.subject).toBe("The account notice: finished, except 7 that Resend refused");
    }, 60_000);

    it("paid plan, with a restart halfway", async () => {
      quiet();
      const all = mixed(60, [0, 1, 2, 9, 15, 31]);
      const t = await setup(all, [], PAID);
      t.deps.stopping = () => t.holders().length >= 30;
      expect((await sendNotice(t.deps, CUTOFF, TEXT)).ending).toBe("restart");
      t.deps.stopping = () => false;
      expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "done", sentNow: 24 });
      expect(t.holders().sort()).toEqual(good(all));
    }, 60_000);

    it("many in a row stop the run, but the next one goes on behind them", async () => {
      quiet();
      const all = mixed(16, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
      const t = await setup(all);
      expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "failures", refusedNow: 10, sentNow: 0 });
      expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "done", sentNow: 4 });
    });
  });

  it("a mail service that is down stops the run after three, and never the same three twice", async () => {
    quiet();
    const t = await setup(people(8));
    t.down(true);
    expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "failures", unknownNow: 3 });
    expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "failures", unknownNow: 6 });
    t.down(false);
    expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "done", sentNow: 8 });
    expect(t.holders().sort()).toEqual(people(8));
  });

  it("stops before a restart", async () => {
    const t = await setup(people(3));
    t.deps.stopping = () => t.holders().length >= 1;
    expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "restart", sentNow: 1 });
  });
});

describe("a crash between the send and the record", () => {
  /** Accepted by Resend, but the row could not be updated: what a killed process leaves behind. */
  async function crashed() {
    const t = await setup(people(2));
    const execute = t.deps.db.execute;
    let broken = true;
    t.deps.db.execute = async (q) => {
      if (broken && t.holders().length === 1) { broken = false; throw new Error("connection lost"); }
      return execute(q);
    };
    expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "error", sentNow: 0 });
    expect(await rows()).toMatchObject([{ sent_at: null, provider_message_id: null, refusal: null }]);
    return t;
  }

  it("within the day: tried again with the same key, delivered once, first message id recorded", async () => {
    const t = await crashed();
    t.later(22 * HOUR);
    await sendNotice(t.deps, CUTOFF, TEXT);
    expect(t.holders().sort()).toEqual(people(2));
    expect((await rows()).every((r) => r.sent_at && r.provider_message_id)).toBe(true);
  });

  it("after the key may have expired: never sent again, and reported as unclear", async () => {
    const t = await crashed();
    t.later(23 * HOUR);
    expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "done", sentNow: 1 });
    expect(t.holders().sort()).toEqual(people(2));
    const last = t.petter().at(-1)!;
    expect(last.subject).toBe("The account notice: 1 unclear, look them up in Resend");
    expect(last.text).toContain("forward the notice to them yourself:\nperson0@customer.test\n");
  });

  it("with a changed text: never sent again, because the key would not cover it", async () => {
    const t = await crashed();
    await sendNotice(t.deps, CUTOFF, text(RAW.replace("approved", "corrected")));
    expect(t.holders().sort()).toEqual(people(2));
    // The record still says which text that person may have got.
    expect((await rows())[0]).toMatchObject({ sent_at: null, text_sha256: TEXT.sha256 });
  });

  it("a lost answer counts as unknown, and the retry does not deliver twice", async () => {
    const t = await setup(people(2), ["accepted, then the answer is lost"], { daily: 0 });
    expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "done", sentNow: 1, unknownNow: 1 });
    // Not "finished": the subject says what to do, and by when.
    expect(t.petter().at(-1)!.subject).toBe("The account notice: 1 unclear, run send again before 31 December at 09:00");
    // It goes first, and may use the room kept for other emails.
    await addUser("new@customer.test", "2026-01-01T00:00:00Z");
    for (let i = 0; i < 70; i++) await t.deps.mail({ to: PETTER, subject: "", text: "" }, `other-${i}`);
    expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "daily_room", sentNow: 1 });
    expect(t.holders().sort()).toEqual(people(2));
    expect(t.petter().at(-1)!.subject).toBe("The account notice: stopped, 1 left");
    t.nextDay();
    await sendNotice(t.deps, CUTOFF, TEXT);
    expect(t.holders().sort()).toEqual(["new@customer.test", ...people(2)]);
    expect(t.petter().at(-1)!.subject).toBe("The account notice: finished");
  });

  describe("the answer is lost, then the retry is refused", () => {
    it.each([["daily_quota_exceeded", 429], ["monthly_quota_exceeded", 429], ["rate_limit_exceeded", 429], ["restricted_api_key", 403], ["validation_error", 422]] as const)("%s (%i): still unclear, same key, delivered once", async (name, status) => {
      quiet();
      const t = await setup(people(1), ["accepted, then the answer is lost"]);
      const keys: string[] = [];
      const mail = t.deps.mail;
      t.deps.mail = async (m, k) => { if (m.to !== PETTER) keys.push(k); return mail(m, k); };
      await sendNotice(t.deps, CUTOFF, TEXT);
      const open = "The account notice: 1 unclear, run send again before 31 December at 09:00";
      expect(t.petter().at(-1)!.subject).toBe(open);
      t.later(HOUR);
      t.refuseAll(refusal(name, status));
      expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ sentNow: 0, refusedNow: 0, unknownNow: 1 });
      expect(t.petter().at(-1)!.subject).toBe(open);
      expect(await rows()).toMatchObject([{ sent_at: null, refusal: null }]);
      t.later(HOUR);
      t.refuseAll(null);
      expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "done", sentNow: 1 });
      expect(t.holders()).toEqual(people(1));
      expect(keys).toHaveLength(3);
      expect(new Set(keys).size).toBe(1);
      expect(t.petter().at(-1)!.subject).toBe("The account notice: finished");
    });

    it("refused until the key runs out: left for a person to look up, never sent again", async () => {
      quiet();
      const t = await setup(people(1), ["accepted, then the answer is lost"]);
      await sendNotice(t.deps, CUTOFF, TEXT);
      t.refuseAll(refusal("restricted_api_key", 403));
      t.later(22 * HOUR);
      await sendNotice(t.deps, CUTOFF, TEXT);
      t.refuseAll(null);
      t.later(HOUR);
      expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ ending: "done", sentNow: 0 });
      expect(t.holders()).toEqual(people(1));
      expect(t.petter().at(-1)!.subject).toBe("The account notice: 1 unclear, look them up in Resend");
      expect(t.petter().at(-1)!.text).toContain("\nperson0@customer.test\n");
    });

    it("a refusal of the first try is still a refusal, and gets a new key", async () => {
      quiet();
      const t = await setup(people(1), [refusal("restricted_api_key", 403), "accepted, then the answer is lost"]);
      expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ refusedNow: 1 });
      t.later(HOUR);
      // The new key is now the unclear one.
      expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ unknownNow: 1 });
      t.refuseAll(refusal("validation_error", 422));
      expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ refusedNow: 0, unknownNow: 1 });
      t.refuseAll(null);
      await sendNotice(t.deps, CUTOFF, TEXT);
      expect(t.holders()).toEqual(people(1));
    });
  });

  it("a conflict about the key is unknown, never a refusal to try again later", async () => {
    const t = await setup(people(1), [refusal("invalid_idempotent_request", 409)]);
    expect(await sendNotice(t.deps, CUTOFF, TEXT)).toMatchObject({ refusedNow: 0, unknownNow: 1 });
    t.later(48 * HOUR);
    await sendNotice(t.deps, CUTOFF, TEXT);
    expect(t.holders()).toEqual([]);
  });
});

it("logs no address, no account id and no text, also when a send fails", async () => {
  const lines: string[] = [];
  for (const level of ["info", "warn", "error"] as const)
    vi.spyOn(log, level).mockImplementation(((...a: unknown[]) => { lines.push(JSON.stringify(a)); }) as never);
  const t = await setup(people(3), [refusal("validation_error", 422)]);
  const call = api(t.deps);
  await call({ action: "test" });
  await sendTest(t.deps, CUTOFF, TEXT);
  await sendNotice(t.deps, CUTOFF, TEXT);
  const ids = (await db.query<{ id: string }>("SELECT id FROM users")).rows.map((r) => r.id);
  expect(lines.length).toBeGreaterThan(2);
  for (const secret of [...ids, "customer.test", "approved text", PETTER]) expect(lines.join("\n")).not.toContain(secret);
});

it("closing an account mentions the notice only to someone we tried to write to", () => {
  const kept = (accountNotices: number) => buildClosureSummary({ contentRedacted: 0, legalHoldSkipped: 0, accountNotices });
  expect(JSON.stringify(kept(0))).not.toContain("notice");
  expect(kept(1).retained).toContain("account_notices (user_id, provider_message_id, refusal)");
});

it("block 0200 creates the same tables as the schema, and can run twice", async () => {
  await db.exec("TRUNCATE users CASCADE");
  const shape = async () => (await db.query(
    `SELECT table_name, column_name, data_type, character_maximum_length, is_nullable FROM information_schema.columns WHERE table_name LIKE 'account_notice%' ORDER BY 1, 2`)).rows;
  const fromSchema = await shape();
  expect(fromSchema).toHaveLength(13);
  await db.exec("DROP TABLE account_notices, account_notice_codes");
  const { tx } = recordingExecutor(db);
  await runMigration0200_accountNotices(tx);
  await runMigration0200_accountNotices(tx);
  expect(await shape()).toEqual(fromSchema);
  await addUser("one@customer.test", "2026-01-01T00:00:00Z");
  const insert = `INSERT INTO account_notices (notice, user_id, text_sha256, attempted_at) SELECT '${NOTICE}', id, 'x', now() FROM users`;
  await db.exec(insert);
  await expect(db.exec(insert)).rejects.toThrow(/duplicate key/);
});
