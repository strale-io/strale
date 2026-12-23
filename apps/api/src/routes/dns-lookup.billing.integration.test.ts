/**
 * What a domain lookup costs, on both rails (DEC-20261223-B: Petter, "charge
 * the normal €0.03 when a domain lookup finds only mail or name-server
 * records").
 *
 * The real routes, the real dns-lookup executor and a real database. Only the
 * DNS answers are scripted and the facilitator is a spy, so no query leaves the
 * machine and no USDC moves.
 *
 * dns-lookup is a free-tier tool: a caller with an API key is never debited for
 * it, and the €0.03 is taken over x402. The wallet cases below therefore run
 * the same executor twice: as a paid row, to prove the debit rule, and as the
 * free-tier row it is in production, to prove that stays free.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import {
  capabilities, transactions, users, walletReservations, wallets, walletTransactions, x402SettlementIntents,
} from "../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "dns-billing-secret-at-least-32-chars-0000";
  process.env.ADMIN_SECRET ??= "dns-billing-admin-secret-at-least-32-chars";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_dns_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_dns_placeholder";
  process.env.X402_RECEIVING_ADDRESS ??= "0x0000000000000000000000000000000000000001";
  process.env.X402_NETWORK ??= "base";
}

/** Answers per record type of the domain; a type left out has no records (NODATA). */
const net = vi.hoisted(() => ({ answers: {} as Record<string, unknown[] | string> }));

vi.mock("node:dns/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:dns/promises")>();
  const types = { resolve4: "A", resolve6: "AAAA", resolveMx: "MX", resolveNs: "NS", resolveTxt: "TXT", resolveCname: "CNAME" };
  class Resolver {
    constructor() {
      for (const [fn, type] of Object.entries(types)) {
        Object.assign(this, { [fn]: async (name: string) => {
          const answer = name === DOMAIN ? net.answers[type] ?? "ENODATA" : "ENOTFOUND";
          if (typeof answer === "string") throw Object.assign(new Error(`query ${answer}`), { code: answer });
          return answer;
        } });
      }
    }
    cancel() {}
  }
  return { ...actual, default: { ...actual, Resolver }, Resolver };
});

const settleSpy = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ valid: true, settlementId: "dns-billing-settlement" })));
vi.mock("../lib/x402-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/x402-gateway.js")>()),
  isX402Configured: () => true,
  verifyX402PaymentOnly: async () => ({ valid: true, verified: { payload: {}, requirements: {} } }),
  settleX402Payment: settleSpy,
}));

const DOMAIN = "mail-only.example.com";
const MX = [{ priority: 10, exchange: "mx.example.net" }];
const PRICE = 3;
const START = 100;
const NOTHING_FOUND = `No DNS records found for "${DOMAIN}". Domain may not exist.`;
const allTypes = (answer: string) => Object.fromEntries(["A", "AAAA", "MX", "NS", "TXT", "CNAME"].map((t) => [t, answer]));

const EMPTY = { a_records: [], aaaa_records: [], mx_records: [], ns_records: [], txt_records: [], cname_records: [] };
const BILLED: Array<[string, Record<string, unknown[] | string>, Record<string, unknown>]> = [
  ["only mail servers", { MX }, { ...EMPTY, mx_records: MX }],
  ["only name servers", { NS: ["ns1.example.net"] }, { ...EMPTY, ns_records: ["ns1.example.net"] }],
  ["only TXT", { TXT: [["v=spf1 -all"]] }, { ...EMPTY, txt_records: ["v=spf1 -all"], has_spf: true }],
];
const UNBILLED: Array<[string, Record<string, unknown[] | string>, RegExp]> = [
  ["the domain does not exist", allTypes("ENOTFOUND"), /^No DNS records found for "mail-only\.example\.com"\. Domain may not exist\.$/],
  ["the domain exists with no record of any kind", {}, /^No DNS records found for "mail-only\.example\.com"\. Domain may not exist\.$/],
  ["it has mail servers but the address query timed out", { MX, A: "ETIMEOUT" }, /DNS A query.*\(ETIMEOUT\)/],
  ["it has name servers but the mail query timed out", { NS: ["ns1.example.net"], MX: "ETIMEOUT" }, /DNS MX query.*\(ETIMEOUT\)/],
  ["nothing answered at all", allTypes("ETIMEOUT"), /DNS A query.*\(ETIMEOUT\)/],
];

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("what a dns-lookup call costs", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let capabilityId = "", userId = "", walletId = "", apiKey = "";

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    await import("../capabilities/dns-lookup.js");
    ({ app } = await import("../app.js"));
  }, 120_000);
  afterAll(async () => { await client.end(); });

  async function seed(isFreeTier: boolean) {
    capabilityId = randomUUID();
    userId = randomUUID();
    apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(capabilities).values({
      id: capabilityId, slug: "dns-lookup", name: "DNS Lookup", description: "Seeded by the dns-lookup billing test.",
      category: "web-intelligence", priceCents: PRICE, isFreeTier, isActive: true, visible: true, lifecycleState: "active", avgLatencyMs: 50,
      inputSchema: { type: "object", required: ["domain"], properties: { domain: { type: "string" } } },
      outputSchema: { type: "object" }, x402Enabled: true, x402PriceUsd: 0.04,
    });
    await db.insert(users).values({ id: userId, email: `dns-${userId}@example.test`, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) });
    const { openWallet } = await import("../lib/wallet-service.js");
    walletId = (await db.transaction((tx) => openWallet(tx, { userId, grantCents: START, type: "trial_credit", description: "dns billing test" }))).id;
    (await import("./x402-gateway-v2.js")).__resetX402CacheForTests();
  }

  afterEach(async () => {
    settleSpy.mockClear();
    await db.delete(x402SettlementIntents).where(eq(x402SettlementIntents.slug, "dns-lookup"));
    await db.delete(walletReservations).where(eq(walletReservations.userId, userId));
    await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
    await db.delete(transactions).where(eq(transactions.capabilityId, capabilityId));
    await db.delete(wallets).where(eq(wallets.id, walletId));
    await db.delete(users).where(eq(users.id, userId));
    await db.delete(capabilities).where(eq(capabilities.id, capabilityId));
  });

  const headers = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` });
  const byWallet = () => app.request("http://localhost/v1/do", {
    method: "POST", headers: headers(),
    body: JSON.stringify({ capability_slug: "dns-lookup", inputs: { domain: DOMAIN }, max_price_cents: 100 }),
  });
  // A payment header is unique per request; a repeated one is answered from the first call's row.
  const byX402 = () => app.request("http://localhost/x402/dns-lookup", {
    method: "POST", headers: { "Content-Type": "application/json", "X-PAYMENT": `dns-auth-${randomUUID()}` },
    body: JSON.stringify({ domain: DOMAIN }),
  });
  const balance = async () => (await db.select({ cents: wallets.balanceCents }).from(wallets).where(eq(wallets.id, walletId)))[0]!.cents;
  const rows = () => db.select({ status: transactions.status, price: transactions.priceCents, error: transactions.error })
    .from(transactions).where(eq(transactions.capabilityId, capabilityId));

  describe.each(BILLED)("%s", (_label, answers, expected) => {
    it("wallet: returns the records and debits the price", async () => {
      await seed(false);
      net.answers = answers;
      const res = await byWallet();
      const body = await res.json() as any;
      expect(res.status, JSON.stringify(body)).toBe(200);
      expect(body.result).toMatchObject({ status: "completed", price_cents: PRICE, output: { domain: DOMAIN, ...expected } });
      expect(await balance()).toBe(START - PRICE);
    }, 60_000);

    it("wallet, as the free-tier tool it is: returns the records and debits nothing", async () => {
      await seed(true);
      net.answers = answers;
      const res = await byWallet();
      const body = await res.json() as any;
      expect(res.status, JSON.stringify(body)).toBe(200);
      expect(body.result).toMatchObject({ status: "completed", price_cents: 0, output: { domain: DOMAIN, ...expected } });
      expect(await balance()).toBe(START);
    }, 60_000);

    it("x402: returns the records and settles once, at the price", async () => {
      await seed(true);
      net.answers = answers;
      const res = await byX402();
      const body = await res.json() as any;
      expect(res.status, JSON.stringify(body)).toBe(200);
      expect(body.output ?? body.result?.output ?? body).toMatchObject({ domain: DOMAIN, ...expected });
      expect(settleSpy).toHaveBeenCalledTimes(1);
      expect(await rows()).toMatchObject([{ status: "completed", price: PRICE }]);
    }, 60_000);
  });

  describe.each(UNBILLED)("%s", (_label, answers, error) => {
    it("wallet: refuses and debits nothing", async () => {
      await seed(false);
      net.answers = answers;
      const res = await byWallet();
      const body = await res.json() as any;
      expect(res.status, JSON.stringify(body)).toBe(500);
      expect(body.details.error).toMatch(error);
      expect(await balance()).toBe(START);
      expect((await rows()).map((r) => r.status)).toEqual(["failed"]);
    }, 60_000);

    it("x402: refuses and settles nothing", async () => {
      await seed(true);
      net.answers = answers;
      const res = await byX402();
      const body = await res.json() as any;
      expect(res.status).not.toBe(200);
      expect(body.error).toMatch(error);
      expect(settleSpy).not.toHaveBeenCalled();
      expect((await rows()).map((r) => r.status)).toEqual(["failed"]);
    }, 60_000);
  });

  it("the transaction lookup shows the refusal the caller was given, with their own domain in it", async () => {
    await seed(false);
    net.answers = {};
    const refusal = await (await byWallet()).json() as any;
    const res = await app.request(`http://localhost/v1/transactions/${refusal.details.transaction_id}`, { headers: headers() });
    const body = await res.json() as any;
    expect(refusal.details.error).toBe(NOTHING_FOUND);
    expect(body.error ?? body.transaction?.error).toBe(NOTHING_FOUND);
    // The audit record can be shared by link, so the domain stays masked there.
    expect(JSON.stringify(body.audit_trail ?? body.transaction?.audit_trail)).not.toContain(DOMAIN);
  }, 60_000);
});
