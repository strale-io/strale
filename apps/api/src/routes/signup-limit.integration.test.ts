/**
 * The two limits on POST /v1/signup, against a real Postgres.
 *
 * One new account per IP address per UTC day, and a separate, larger limit on
 * attempts. The claims here are about row locks, rollback and a connection that
 * dies half way, so a mocked database could not fail them. Requests go through
 * `app.request`, the whole stack, as in account-lifecycle.integration.test.ts.
 *
 * The date is pinned so that a run around midnight UTC cannot move to a new
 * window between two requests, and so that "the next day" can be tested.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import postgres from "postgres";

import { useTestDatabase } from "../test-support/integration-db.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_signup_limit_placeholder";
  process.env.AUDIT_HMAC_SECRET ??= "signup-limit-integration-secret-32-chars";
  process.env.ADMIN_SECRET ??= "signup-limit-integration-admin-secret-32-chars";
}

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

// `.test` domains resolve nowhere, so the mail-exchanger gate gets a stand-in.
vi.mock("node:dns/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:dns/promises")>();
  return { ...actual, default: actual, resolveMx: async (d: string) => [{ exchange: `mx.${d}`, priority: 10 }] };
});

/** The number the founder's change settled on; written out so a change to it is a decision. */
const ATTEMPTS = 10;
const DAY = 86_400;

interface Refusal {
  error_code: string;
  message: string;
  details: { fix: string; limit: number; window: string; resets_at: string; retry_after_seconds: number };
}

describeMaybe("POST /v1/signup limits against a real database", () => {
  let client: ReturnType<typeof postgres>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let hashIp: (ip: string) => string;

  const RUN = randomUUID().slice(0, 8);
  const emailFor = (label: string) => `signup-${RUN}-${label}@limits.test`;
  const seededTransactions: string[] = [];
  const usedBuckets = new Set<string>();

  // The counters outlive the process, so each run takes its own addresses.
  const SEED = (Number.parseInt(RUN.slice(0, 6), 16) % 30_000) * 64;
  let ipCounter = 0;
  function freshIp(): string {
    const n = SEED + ++ipCounter;
    return track(`46.${Math.floor(n / 65_536) % 128}.${Math.floor(n / 256) % 256}.${n % 256}`);
  }
  function track(ip: string): string {
    usedBuckets.add(hashIp(ip));
    return ip;
  }

  const signup = (ip: string, body: unknown) =>
    app.request("http://localhost/v1/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": `${ip}, 198.51.100.1` },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  /** The channel's own gate: one completed free call from this address. */
  async function madeAFreeCall(ip: string): Promise<void> {
    const [row] = await client`
      INSERT INTO transactions (status, is_free_tier, price_cents, input, audit_trail)
      VALUES ('completed', true, 0, '{}'::jsonb,
              jsonb_build_object('request_context', jsonb_build_object('ipHash', ${hashIp(ip)}::text)))
      RETURNING id`;
    seededTransactions.push(row!.id as string);
  }

  const accounts = async (...labels: string[]) =>
    Number((await client`SELECT count(*)::int AS n FROM users WHERE email = ANY(${labels.map(emailFor)})`)[0]!.n);

  const dailyKey = (ip: string) => `signup-account:${hashIp(ip)}`;
  const today = () => new Date(Math.floor(Date.now() / (DAY * 1000)) * DAY * 1000).toISOString();
  async function dailyCount(ip: string): Promise<number> {
    const rows = await client`
      SELECT count FROM rate_limit_counters WHERE bucket_key = ${dailyKey(ip)} AND window_start = ${today()}::timestamptz`;
    return Number(rows[0]?.count ?? 0);
  }

  /** Wait until a sign-up is queued behind somebody else's hold on the day's row. */
  async function untilOneWaits(): Promise<void> {
    for (let i = 0; i < 200; i++) {
      const [w] = await client`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%rate_limit_counters%'`;
      if (Number(w!.n) > 0) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("no sign-up ever waited for the day's row");
  }

  async function expectDailyRefusal(res: Response): Promise<Refusal> {
    expect(res.status).toBe(429);
    const body = (await res.json()) as Refusal;
    const midnight = Date.parse(today()) + DAY * 1000;
    expect(body.error_code).toBe("rate_limited");
    // The limit is this endpoint's: POST /v1/auth/register has its own.
    expect(body.message).toBe(
      "This IP address has already created an account today. POST /v1/signup creates one new account per IP address per day (UTC).",
    );
    expect(body.details).toMatchObject({ limit: 1, window: "day", resets_at: new Date(midnight).toISOString() });
    expect(body.details.fix).toContain("POST /v1/auth/recover");
    expect(body.details.fix).toContain(
      `To use POST /v1/signup again from this IP address, retry after ${new Date(midnight).toISOString()}.`,
    );
    const wait = Number(res.headers.get("Retry-After"));
    expect(wait).toBe(Math.ceil((midnight - Date.now()) / 1000));
    expect(body.details.retry_after_seconds).toBe(wait);
    return body;
  }

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 6 });
    ({ app } = await import("../app.js"));
    ({ hashIp } = await import("../lib/middleware.js"));
  }, 120_000);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
  });

  afterEach(async () => {
    vi.useRealTimers();
    const rows = await client`SELECT id FROM users WHERE email LIKE ${`signup-${RUN}-%`}`;
    const ids = rows.map((r) => r.id as string);
    if (ids.length > 0) {
      await client`DELETE FROM wallet_transactions WHERE wallet_id IN (SELECT id FROM wallets WHERE user_id = ANY(${ids}))`;
      await client`DELETE FROM wallets WHERE user_id = ANY(${ids})`;
      await client`DELETE FROM trial_grants WHERE user_id = ANY(${ids})`;
      await client`DELETE FROM users WHERE id = ANY(${ids})`;
    }
    if (seededTransactions.length > 0) {
      await client`DELETE FROM transactions WHERE id = ANY(${seededTransactions.splice(0)})`;
    }
    for (const hash of usedBuckets) {
      await client`DELETE FROM rate_limit_counters WHERE bucket_key LIKE ${`signup%:${hash}`}`;
    }
    usedBuckets.clear();
  });

  afterAll(async () => {
    await client.end();
  });

  // ── A mistake does not cost the day's account ─────────────────────────────

  it("lets an agent sign up the same day after a bad email, no free call yet and a taken address", async () => {
    const ip = freshIp();
    const other = freshIp();
    await madeAFreeCall(other);
    expect((await signup(other, { email: emailFor("taken") })).status).toBe(201);

    expect((await signup(ip, "{not json")).status).toBe(400);
    expect((await signup(ip, { email: "not-an-email" })).status).toBe(400);
    expect((await signup(ip, { email: emailFor("walk") })).status).toBe(403);
    await madeAFreeCall(ip);
    expect((await signup(ip, { email: emailFor("taken") })).status).toBe(409);
    expect(await dailyCount(ip)).toBe(0);

    const created = await signup(ip, { email: emailFor("walk") });
    expect(created.status).toBe(201);
    expect(created.headers.get("X-RateLimit-Limit")).toBe("1");
    expect(created.headers.get("X-RateLimit-Remaining")).toBe("0");
    expect(await dailyCount(ip)).toBe(1);

    await expectDailyRefusal(await signup(ip, { email: emailFor("walk-second") }));
    expect(await accounts("walk", "walk-second")).toBe(1);
  });

  it("does not take the old version's count of requests for an account", async () => {
    // Before this limit `signup:<hash>` counted every request, refused ones too.
    const ip = freshIp();
    await madeAFreeCall(ip);
    await client`INSERT INTO rate_limit_counters (bucket_key, window_start, count, updated_at)
                 VALUES (${`signup:${hashIp(ip)}`}, ${today()}::timestamptz, 1, now())`;
    expect((await signup(ip, { email: emailFor("deploy-day") })).status).toBe(201);
    await expectDailyRefusal(await signup(ip, { email: emailFor("deploy-day-second") }));
  });

  it("tells an address that used its account today nothing about other emails", async () => {
    const ip = freshIp();
    await madeAFreeCall(ip);
    expect((await signup(ip, { email: emailFor("mine") })).status).toBe(201);
    // A registered address, an unknown one and a malformed one: one answer.
    const texts = [];
    for (const email of [emailFor("mine"), emailFor("unknown"), "not-an-email"]) {
      texts.push((await expectDailyRefusal(await signup(ip, { email }))).message);
    }
    expect(new Set(texts).size).toBe(1);
  });

  it("gives the address a new account the next UTC day, not before", async () => {
    const ip = freshIp();
    await madeAFreeCall(ip);
    expect((await signup(ip, { email: emailFor("day-one") })).status).toBe(201);
    const midnight = Date.parse(today()) + DAY * 1000;
    vi.setSystemTime(midnight - 1000);
    await expectDailyRefusal(await signup(ip, { email: emailFor("day-two") }));
    vi.setSystemTime(midnight);
    expect((await signup(ip, { email: emailFor("day-two") })).status).toBe(201);
  });

  // ── One account, whatever happens at the same time ────────────────────────

  it("creates exactly one account from simultaneous valid requests", async () => {
    const ip = freshIp();
    await madeAFreeCall(ip);
    const labels = ["race-a", "race-b", "race-c", "race-d", "race-e"];
    const answers = await Promise.all(labels.map((l) => signup(ip, { email: emailFor(l) })));
    expect(answers.map((r) => r.status).sort()).toEqual([201, 429, 429, 429, 429]);
    for (const refused of answers.filter((r) => r.status === 429)) await expectDailyRefusal(refused);
    expect(await accounts(...labels)).toBe(1);
    expect(await dailyCount(ip)).toBe(1);
  });

  it("waits for a sign-up in progress, and is refused when that one is committed", async () => {
    const ip = freshIp();
    await madeAFreeCall(ip);
    let waiting: Promise<Response>;
    await client.begin(async (tx) => {
      await tx`INSERT INTO rate_limit_counters (bucket_key, window_start, count, updated_at)
               VALUES (${dailyKey(ip)}, ${today()}::timestamptz, 1, now())`;
      waiting = Promise.resolve(signup(ip, { email: emailFor("behind-commit") }));
      await untilOneWaits();
    });
    await expectDailyRefusal(await waiting!);
    expect(await accounts("behind-commit")).toBe(0);
  });

  it("gets the day's account when the sign-up in progress crashes before it commits", async () => {
    const ip = freshIp();
    await madeAFreeCall(ip);
    // Another process holds the day's row in an open transaction, and is killed.
    const holder = spawn(process.execPath, ["--input-type=module", "-e", `
      import postgres from "postgres";
      const [url, key, start] = process.argv.slice(1);
      await postgres(url, { max: 1 }).begin(async (tx) => {
        await tx\`INSERT INTO rate_limit_counters (bucket_key, window_start, count, updated_at)
                 VALUES (\${key}, \${start}::timestamptz, 1, now())\`;
        process.stdout.write("holding");
        await new Promise((r) => setTimeout(r, 60_000));
      });`, DATABASE_URL_TEST!, dailyKey(ip), today()], { stdio: ["ignore", "pipe", "inherit"] });
    try {
      await once(holder.stdout, "data");
      const waiting = Promise.resolve(signup(ip, { email: emailFor("behind-crash") }));
      await untilOneWaits();
      holder.kill("SIGKILL");
      expect((await waiting).status).toBe(201);
      expect(await dailyCount(ip)).toBe(1);
    } finally {
      holder.kill("SIGKILL");
    }
  });

  // ── An error after the day's place is taken ───────────────────────────────

  /** Run `body` while every insert into `table` that matches `when` fails in the database. */
  async function whileWritesFail(table: string, when: string, body: () => Promise<void>): Promise<void> {
    const name = `signup_limit_block_${RUN}`;
    await client.unsafe(`CREATE FUNCTION ${name}() RETURNS trigger AS $fn$
      BEGIN RAISE EXCEPTION 'injected failure'; END; $fn$ LANGUAGE plpgsql`);
    await client.unsafe(`CREATE TRIGGER ${name} BEFORE INSERT ON ${table} FOR EACH ROW ${when} EXECUTE FUNCTION ${name}()`);
    try {
      await body();
    } finally {
      await client.unsafe(`DROP TRIGGER IF EXISTS ${name} ON ${table}`);
      await client.unsafe(`DROP FUNCTION IF EXISTS ${name}()`);
    }
  }

  it("gives the day back when creating the account fails half way", async () => {
    const ip = freshIp();
    await madeAFreeCall(ip);
    await whileWritesFail("wallets", "", async () => {
      expect((await signup(ip, { email: emailFor("half") })).status).toBe(500);
    });
    expect(await accounts("half")).toBe(0);
    expect(await dailyCount(ip)).toBe(0);
    expect((await signup(ip, { email: emailFor("half") })).status).toBe(201);
  });

  it("creates no account when the day's count cannot be written", async () => {
    const ip = freshIp();
    await madeAFreeCall(ip);
    await whileWritesFail("rate_limit_counters", `WHEN (NEW.bucket_key = '${dailyKey(ip)}')`, async () => {
      const res = await signup(ip, { email: emailFor("no-store") });
      expect(res.status).toBe(503);
      expect(res.headers.get("Retry-After")).toMatch(/^\d+$/);
      expect(((await res.json()) as Refusal).message).toMatch(/no account was created/i);
    });
    expect(await accounts("no-store")).toBe(0);
    expect((await signup(ip, { email: emailFor("no-store") })).status).toBe(201);
  });

  // ── Attempts ──────────────────────────────────────────────────────────────

  it("stops an address after ten attempts, says so, and creates nothing", async () => {
    const ip = freshIp();
    await madeAFreeCall(ip);
    const known = freshIp();
    await madeAFreeCall(known);
    expect((await signup(known, { email: emailFor("probed") })).status).toBe(201);

    // The worst case: every attempt asks whether an address has an account.
    for (let i = 0; i < ATTEMPTS; i++) {
      const res = await signup(ip, { email: emailFor("probed") });
      expect(res.status).toBe(409);
      expect(res.headers.get("X-RateLimit-Limit")).toBe(String(ATTEMPTS));
      expect(res.headers.get("X-RateLimit-Remaining")).toBe(String(ATTEMPTS - 1 - i));
    }
    for (const email of [emailFor("probed"), emailFor("late")]) {
      const res = await signup(ip, { email });
      expect(res.status).toBe(429);
      const body = (await res.json()) as Refusal;
      const midnight = new Date(Date.parse(today()) + DAY * 1000).toISOString();
      expect(body.message).toMatch(/10 sign-up attempts/i);
      expect(body.message).not.toMatch(/already created an account/i);
      expect(body.details).toMatchObject({ limit: ATTEMPTS, window: "day", resets_at: midnight });
      expect(body.details.fix).toContain(midnight);
      expect(Number(res.headers.get("Retry-After"))).toBe(body.details.retry_after_seconds);
    }
    expect(await accounts("late")).toBe(0);
    expect(await dailyCount(ip)).toBe(0);
  });

  it("admits ten of many simultaneous attempts and stops counting there", async () => {
    const ip = freshIp();
    const answers = await Promise.all(Array.from({ length: 16 }, () => signup(ip, { email: "not-an-email" })));
    expect(answers.filter((r) => r.status === 400)).toHaveLength(ATTEMPTS);
    expect(answers.filter((r) => r.status === 429)).toHaveLength(16 - ATTEMPTS);
    const rows = await client`SELECT count FROM rate_limit_counters WHERE bucket_key LIKE ${`signup%:${hashIp(ip)}`}`;
    expect(rows.map((r) => Number(r.count))).toEqual([ATTEMPTS]);
  });

  it("counts attempts from one IPv6 /64 together", async () => {
    const prefix = `2001:db8:${RUN.slice(0, 4)}:${RUN.slice(4, 8)}`;
    const { trialRateBucket } = await import("../lib/trial-eligibility.js");
    const inPrefix = (n: number) => track(`${prefix}::${n.toString(16)}`);
    usedBuckets.add(hashIp(trialRateBucket(inPrefix(1))!));
    for (let i = 1; i <= ATTEMPTS; i++) {
      expect((await signup(inPrefix(i), { email: "not-an-email" })).status).toBe(400);
    }
    expect((await signup(inPrefix(ATTEMPTS + 1), { email: "not-an-email" })).status).toBe(429);
  });
});
