import { afterAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { useTestDatabase } from "../../test-support/integration-db.js";
const DATABASE_URL_TEST = useTestDatabase();
const suite = DATABASE_URL_TEST ? describe : describe.skip;
const { getDb, closeDbPool, withDatabase } = await import("../../db/index.js");
const { collectPayerSources } = await import("./payer-sources.js");
const { discreteWeeks } = await import("./commercial.js");
class Rollback extends Error {}

// The week of Monday 7 December 2026 (UTC). Stockholm is one hour ahead, so
// its own Monday starts at 23:00 UTC on Sunday: the calls around both edges
// show which boundary counts.
const WEEK_END = new Date("2026-12-14T00:00:00.000Z");

suite("payers by source on disposable Postgres", () => {
  afterAll(async () => { await closeDbPool(); });
  it("counts cash by UTC week, without refunded calls, given credit or our own traffic", async () => {
    await expect(getDb().transaction(async (tx) => {
      await withDatabase(tx, async () => {
        // Only these two weeks are read, and everything here is rolled back.
        await tx.execute(sql`DELETE FROM dispute_requests WHERE transaction_id IN (SELECT id FROM transactions WHERE created_at >= '2026-11-30' AND created_at < '2026-12-15')`);
        await tx.execute(sql`DELETE FROM transactions WHERE created_at >= '2026-11-30' AND created_at < '2026-12-15'`);
        await tx.execute(sql`UPDATE users SET created_at = '2026-01-01T00:00:00Z' WHERE created_at >= '2026-11-30' AND created_at < '2026-12-15'`);
        const user = async (email: string, src: string | null, createdAt: string) => {
          const [row] = await tx.execute(sql`INSERT INTO users(email,api_key_hash,key_prefix,signup_src,created_at)
            VALUES (${email},${`hash-${email}`},'prefix',${src},${createdAt}) RETURNING id`);
          const id = (row as { id: string }).id;
          const [w] = await tx.execute(sql`INSERT INTO wallets(user_id,balance_cents) VALUES (${id},0) RETURNING id`);
          return { id, wallet: (w as { id: string }).id };
        };
        const ledger = (wallet: string, type: string, cents: number, at: string) =>
          tx.execute(sql`INSERT INTO wallet_transactions(wallet_id,amount_cents,type,created_at) VALUES (${wallet},${cents},${type},${at})`);
        const paid = (o: { user?: string; payer?: string; cents: number; at: string; status?: string; error?: string; meta?: object }) =>
          tx.execute(sql`INSERT INTO transactions(status,input,error,price_cents,user_id,x402_payer_hash,payment_method,client_meta,created_at)
            VALUES (${o.status ?? "completed"},'{}',${o.error ?? null},${o.cents},${o.user ?? null},${o.payer ?? null},${o.payer ? "x402" : "wallet"},${JSON.stringify(o.meta ?? {})}::jsonb,${o.at})`);

        // Wallet buyers over x402.
        await paid({ payer: "payer-old", cents: 50, at: "2026-12-02T10:00:00Z", meta: { src: "x402scan" } });
        await paid({ payer: "payer-old", cents: 700, at: "2026-12-08T10:00:00Z", meta: { src: "x402scan", ua: "node" } });
        await paid({ payer: "payer-new", cents: 200, at: "2026-12-09T10:00:00Z", meta: { ua: "python-requests/2.31", src: "private note" } });
        // 23:30 UTC on Sunday is Monday in Stockholm, and still last week here.
        await paid({ payer: "payer-edge", cents: 11, at: "2026-12-13T23:30:00Z", meta: { ua: "axios/1.7" } });
        // Inside the week's last millisecond.
        await paid({ payer: "payer-edge", cents: 2, at: "2026-12-13T23:59:59.999500Z", meta: { ua: "axios/1.7" } });
        await paid({ payer: "payer-edge", cents: 999, at: "2026-12-14T00:00:00Z" });
        await paid({ payer: "payer-early", cents: 13, at: "2026-12-06T23:30:00Z", meta: { referer: "https://www.x402scan.com/a?email=jane@example.test" } });
        // Failed, so never charged.
        await paid({ payer: "payer-failed", cents: 400, at: "2026-12-09T11:00:00Z", status: "failed", error: "Request timed out after 30000ms" });

        // An account that topped up €10 with no bonus and used Composio.
        const buyer = await user("buyer@customer.test", "search-engine", "2026-12-08T08:00:00Z");
        await ledger(buyer.wallet, "top_up", 1000, "2026-12-08T09:00:00Z");
        await paid({ user: buyer.id, cents: 100, at: "2026-12-08T10:00:00Z", meta: { client_header: "composio-strale/0.3.1" } });
        // A top-up paid back in full before the next call: that call is no longer cash.
        const refunded = await user("refunded@customer.test", "x", "2026-12-01T08:00:00Z");
        await ledger(refunded.wallet, "top_up", 1000, "2026-12-01T09:00:00Z");
        await ledger(refunded.wallet, "trial_credit", 200, "2026-12-01T09:00:00Z");
        await ledger(refunded.wallet, "credit_reversal", -1000, "2026-12-08T09:00:00Z");
        await paid({ user: refunded.id, cents: 90, at: "2026-12-09T10:00:00Z" });
        // Welcome credit only, first call 25 hours after signing up.
        const trial = await user("trial@customer.test", null, "2026-12-09T08:00:00Z");
        await ledger(trial.wallet, "trial_credit", 200, "2026-12-09T08:00:00Z");
        await paid({ user: trial.id, cents: 60, at: "2026-12-10T09:00:00Z" });
        // Who paid before turns on the first top-up: one account topped up and then called, with a second top-up later,
        // the other spent welcome credit in the earlier week and topped up only in this one.
        const regular = await user("regular@customer.test", null, "2026-11-01T08:00:00Z");
        await ledger(regular.wallet, "top_up", 1000, "2026-12-02T09:00:00Z");
        await ledger(regular.wallet, "top_up", 1000, "2026-12-09T09:00:00Z");
        await paid({ user: regular.id, cents: 30, at: "2026-12-03T10:00:00Z", meta: { client_header: "strale-cli/1" } });
        await paid({ user: regular.id, cents: 30, at: "2026-12-09T10:00:00Z", meta: { client_header: "strale-cli/1" } });
        const starter = await user("starter@customer.test", null, "2026-11-01T08:00:00Z");
        await ledger(starter.wallet, "top_up", 1000, "2026-12-08T09:00:00Z");
        await paid({ user: starter.id, cents: 20, at: "2026-12-03T10:00:00Z", meta: { client_header: "strale-a2a/1" } });
        await paid({ user: starter.id, cents: 20, at: "2026-12-09T10:00:00Z", meta: { client_header: "strale-a2a/1" } });
        // Signed up less than a day before the report: not judged yet.
        await user("fresh@customer.test", "github", "2026-12-13T20:00:00Z");
        // Ours.
        const own = await user("harness@strale.internal", "github", "2026-12-09T08:00:00Z");
        await ledger(own.wallet, "top_up", 100000, "2026-12-09T08:00:00Z");
        await paid({ user: own.id, cents: 50000, at: "2026-12-09T09:00:00Z" });

        const { last, before } = await collectPayerSources(WEEK_END, new Date("2026-12-14T08:00:00Z"));
        expect(last).toMatchObject({
          from: "2026-12-07T00:00:00.000Z", to: "2026-12-13T23:59:59.999Z",
          cash_cents: 1063, billed_cents: 1213, cash_without_top_cents: 363, unattributed_cents: 0,
          payers: 6, new_payers: 4, returning_payers: 2, returning_cents: 730,
          signups: 3, signups_judged: 2, signups_called: 1,
          attempts: 10, failed_our_side: 1, failed_unclassified: 0,
        });
        expect(last.sources).toEqual([
          { source: "x402 (x402scan)", payers: 1, new_payers: 0, cents: 700 },
          { source: "x402 (other tag)", payers: 1, new_payers: 1, cents: 200 },
          { source: "Composio", payers: 1, new_payers: 1, cents: 100 },
          { source: "Strale command line", payers: 1, new_payers: 0, cents: 30 },
          { source: "A2A", payers: 1, new_payers: 1, cents: 20 },
          { source: "x402 (directory unknown, client axios)", payers: 1, new_payers: 1, cents: 13 },
        ]);
        expect(last.signup_sources).toEqual([
          { source: "search-engine", signups: 1, payers: 1, cents: 100 },
          { source: "not recorded", signups: 1, payers: 2, cents: 50 },
          { source: "github", signups: 1, payers: 0, cents: 0 },
        ]);
        expect(before).toMatchObject({ cash_cents: 93, payers: 3, signups: 1, signups_judged: 1, signups_called: 0 });
        expect(before.sources).toEqual([
          { source: "x402 (x402scan)", payers: 2, new_payers: 2, cents: 63 },
          { source: "Strale command line", payers: 1, new_payers: 1, cents: 30 },
        ]);
        expect(JSON.stringify({ last, before })).not.toMatch(/payer-|customer\.test|private note|jane|user:v1|x402:v1/);

        // The same cash the rest of the summary gives for that week.
        const weeks = await discreteWeeks(2, WEEK_END);
        expect(weeks.status === "unavailable" ? null : weeks.value.find((w) => w.startsOn === "2026-12-07")?.cashCents).toBe(last.cash_cents);
      });
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  });
});
