/**
 * The mail check's SQL, the page Microsoft returns to and the watcher, on a real
 * Postgres in a schema of their own.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { useTestDatabase } from "../../test-support/integration-db.js";

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;
const SCHEMA = "mail_check_it";

const held = vi.hoisted(() => ({ db: undefined as unknown, alerts: [] as string[] }));
vi.mock("../../db/index.js", async (original) => ({ ...(await original<object>()), getDb: () => held.db }));
vi.mock("../alert-once.js", () => ({ alertOnce: async (_key: string, _ms: number, o: { subject: string; body: string }) => held.alerts.push(`${o.subject}\n${o.body}`) }));

const { runMigration0218_mailCheck } = await import("../../startup-migrations/blocks/0218-mail-check.js");
const { databaseStore: store } = await import("./store.js");
const { hashState } = await import("./sign-in.js");
const { mailCheckRoute } = await import("../../routes/mail-check.js");
const { tick } = await import("../../jobs/mail-check-watch.js");

const DAY = "2027-01-11";
const RESULT = { readThrough: "2027-01-11T06:10:00.000Z", drafts: 1, decisions: 2, skipped: 3, summarySent: true };

describeMaybe("the mail check's tables", () => {
  let client: ReturnType<typeof postgres>;

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4, connection: { search_path: SCHEMA }, onnotice: () => {} });
    held.db = drizzle(client);
    await client.unsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`);
    await runMigration0218_mailCheck(held.db as never);
    await runMigration0218_mailCheck(held.db as never);
  });
  beforeEach(async () => {
    held.alerts = [];
    await client`TRUNCATE mail_check_runs, mail_check_messages, mail_check_spend, mail_check_signin`;
  });
  afterAll(async () => {
    await client?.unsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await client?.end();
  });

  it("lets one run through at a time and takes over one that was cut off", async () => {
    const both = await Promise.all([store.begin(DAY), store.begin(DAY)]);
    expect(both.filter((id) => id !== null)).toHaveLength(1);
    await client`UPDATE mail_check_runs SET beat_at = now() - interval '20 minutes'`;
    const next = await store.begin(DAY);
    expect(next).not.toBeNull();
    expect(await client`SELECT status, error_code FROM mail_check_runs ORDER BY id LIMIT 1`).toMatchObject([{ status: "failed", error_code: "cut_off" }]);
    expect(await store.fail(next!, DAY, "ai_unavailable")).toBe(2);
    expect(await store.doneOn(DAY)).toBe(false);
  });

  it("remembers where it got to", async () => {
    expect([await store.readThrough(), await store.lastSummaryAt()]).toEqual([null, null]);
    await store.finish((await store.begin(DAY))!, RESULT);
    expect(await store.readThrough()).toBe(RESULT.readThrough);
    expect(Date.parse((await store.lastSummaryAt())!)).toBeGreaterThan(Date.now() - 60_000);
    expect(await store.doneOn(DAY)).toBe(true);
  });

  it("keeps a message's state and removes it after 90 days, listed in a summary or not", async () => {
    await store.mark("a", "drafting");
    await store.mark("a", "drafted");
    await store.markReported(["a", "b"]);
    await store.mark("c", "unread");
    expect(Object.fromEntries(await store.messages(["a", "b", "c", "d"]))).toEqual({
      a: { state: "drafted", reported: true }, b: { state: "listed", reported: true }, c: { state: "unread", reported: false },
    });
    await client`UPDATE mail_check_messages SET reported_at = now() - interval '91 days' WHERE message_key = 'a'`;
    await store.cleanUp();
    expect([...(await store.messages(["a", "b", "c"])).keys()].sort()).toEqual(["b", "c"]);
    // Deleted from the mailbox before the next run: no summary ever lists it.
    await client`UPDATE mail_check_messages SET first_seen_at = now() - interval '91 days'`;
    await store.cleanUp();
    expect([...(await store.messages(["a", "b", "c"])).keys()]).toEqual(["b"]);
  });

  it("never lets calls made at the same time pass the cap", async () => {
    const taken = await Promise.all(Array.from({ length: 10 }, () => store.take("2027-01", 300, 1_000)));
    expect(taken.filter(Boolean)).toHaveLength(3);
    await store.settle("2027-01", 300, 50);
    expect(await store.take("2027-01", 300, 1_000)).toBe(true);
    expect(await store.take("2027-01", 300, 1_000)).toBe(false);
    expect(await store.take("2027-02", 1_001, 1_000)).toBe(false);
    expect(await client`SELECT held_micro_eur::int AS held, spent_micro_eur::int AS spent FROM mail_check_spend`).toMatchObject([{ held: 900, spent: 50 }]);
  });

  it("takes one code for the open link, hands it over once, and shows nothing of it", async () => {
    const state = "s".repeat(43);
    const code = `1.made-up.${"c".repeat(40)}`;
    const visit = (s: string, c: string) => mailCheckRoute.request(`/signed-in?${new URLSearchParams({ state: s, code: c })}`);
    expect((await visit(state, code)).status).toBe(400); // no link open

    await store.openLink(hashState(state), new Date(Date.now() - 1_000).toISOString());
    expect((await visit(state, code)).status).toBe(400); // run out

    await store.openLink(hashState(state), new Date(Date.now() + 60_000).toISOString());
    expect((await visit("x".repeat(43), code)).status).toBe(400);
    expect((await visit(state, "<script>alert(1)</script> and more")).status).toBe(400);
    expect(await store.takeCode(hashState(state))).toBeNull();

    const ok = await visit(state, code);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(await ok.text()).not.toContain("made-up");
    expect((await visit(state, code)).status).toBe(400); // only once

    expect(await store.takeCode(hashState(state))).toBe(code);
    expect(await store.takeCode(hashState(state))).toBeNull();
  });

  it("keeps the newest sign-in beside an open link", async () => {
    await store.saveToken("sealed-1");
    await store.openLink("h", new Date().toISOString());
    await store.saveToken("sealed-2");
    expect(await store.token()).toBe("sealed-2");
  });

  it("raises a missed check, and stays silent when it is off, new or on time", async () => {
    await tick();
    await store.noteOff(DAY);
    await store.noteOff(DAY);
    expect(await client`SELECT count(*)::int AS n FROM mail_check_runs`).toMatchObject([{ n: 1 }]);
    await client`UPDATE mail_check_runs SET started_at = now() - interval '9 days'`;
    await tick();
    const first = (await store.begin(DAY))!;
    await tick();
    await store.finish(first, RESULT);
    await tick();
    expect(held.alerts).toEqual([]);

    await client`UPDATE mail_check_runs SET started_at = now() - interval '31 hours', finished_at = now() - interval '30 hours' WHERE status = 'ok'`;
    await store.fail((await store.begin(DAY))!, DAY, "mailbox_http_503");
    await tick();
    expect(held.alerts).toHaveLength(1);
    expect(held.alerts[0]).toMatch(/not finished for 30 hours[\s\S]*mailbox_http_503/);

    await store.noteOff(DAY);
    await tick();
    expect(held.alerts).toHaveLength(1);
  });
});
