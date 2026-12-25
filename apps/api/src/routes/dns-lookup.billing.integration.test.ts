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
 *
 * The last block runs the website-security-audit bundle: the price he approved
 * is the lookup's, so a lookup without an address must not carry a bundle.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import {
  capabilities, solutions, solutionSteps, transactions, users, walletReservations, wallets, walletTransactions, x402SettlementIntents,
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
  const answer = async (name: string, type: string) => {
    const found = name === DOMAIN ? net.answers[type] ?? "ENODATA" : "ENOTFOUND";
    if (typeof found === "string") throw Object.assign(new Error(`query ${found}`), { code: found });
    return found;
  };
  const types = { resolve4: "A", resolve6: "AAAA", resolveMx: "MX", resolveNs: "NS", resolveTxt: "TXT", resolveCname: "CNAME" };
  class Resolver {
    constructor() {
      for (const [fn, type] of Object.entries(types)) {
        Object.assign(this, { [fn]: (name: string) => answer(name, type) });
      }
    }
    cancel() {}
  }
  // The other tools of a bundle check the host with these before they connect.
  const scripted = {
    ...Object.fromEntries(Object.entries(types).map(([fn, type]) => [fn, (name: string) => answer(name, type)])),
    lookup: async (name: string) => (await answer(name, "A")).map((address) => ({ address, family: 4 })),
    Resolver,
  };
  return { ...actual, ...scripted, default: { ...actual, ...scripted } };
});

const settleSpy = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ valid: true, settlementId: "dns-billing-settlement" })));
vi.mock("../lib/x402-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/x402-gateway.js")>()),
  isX402Configured: () => true,
  verifyX402PaymentOnly: async () => ({ valid: true, verified: { payload: {}, requirements: {} } }),
  settleX402Payment: settleSpy,
}));

const DOMAIN = "mail-only.caller.test";
const MX = [{ priority: 10, exchange: "mx.example.net" }];
const PRICE = 3;
const START = 100;
const NOTHING_FOUND = `No DNS records found for "${DOMAIN}". Domain may not exist.`;
const allTypes = (answer: string) => Object.fromEntries(["A", "AAAA", "MX", "NS", "TXT", "CNAME"].map((t) => [t, answer]));

const EMPTY = { a_records: [], aaaa_records: [], mx_records: [], ns_records: [], txt_records: [], cname_records: [] };
const BILLED: Array<[string, Record<string, unknown[] | string>, Record<string, unknown>]> = [
  ["only mail servers", { MX }, { ...EMPTY, mx_records: MX }],
  ["only name servers", { NS: ["ns1.example.net"] }, { ...EMPTY, ns_records: ["ns1.example.net"] }],
];
const NO_ADDRESS = (type: string) => new RegExp(`^"mail-only\\.caller\\.test" exists but has no address: No DNS records found of type A or AAAA\\. It has ${type} records\\.$`);
const UNBILLED: Array<[string, Record<string, unknown[] | string>, RegExp]> = [
  ["the domain does not exist", allTypes("ENOTFOUND"), /^No DNS records found for "mail-only\.caller\.test"\. Domain may not exist\.$/],
  ["the domain exists with no record of any kind", {}, /^No DNS records found for "mail-only\.caller\.test"\. Domain may not exist\.$/],
  ["it has only TXT records", { TXT: [["v=spf1 -all"]] }, NO_ADDRESS("TXT")],
  ["it is an alias with no records behind it", { CNAME: ["alias.example.net"] }, NO_ADDRESS("CNAME")],
  ["it is an alias of a name that does not exist", { ...allTypes("ENOTFOUND"), CNAME: ["gone.example.net"] }, NO_ADDRESS("CNAME")],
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

describeMaybe("a bundle whose only result is a domain lookup", () => {
  const BUNDLE_PRICE = 45;
  const CENTS = 200;
  // The production steps, under a slug of its own.
  const BUNDLE = `dns-billing-audit-${randomUUID().slice(0, 8)}`;
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let userId = "", walletId = "", apiKey = "", solutionId = "", capabilityIds: string[] = [];

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    await Promise.all([
      import("../capabilities/dns-lookup.js"), import("../capabilities/ssl-check.js"),
      import("../capabilities/header-security-check.js"), import("../capabilities/tech-stack-detect.js"),
    ]);
    ({ app } = await import("../app.js"));
  }, 120_000);
  afterAll(async () => { await client.end(); });

  beforeEach(async () => {
    const { SOLUTIONS } = await import("../db/solution-catalogue.js");
    const audit = SOLUTIONS.find((s) => s.slug === "website-security-audit")!;
    [userId, solutionId] = [randomUUID(), randomUUID()];
    apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    capabilityIds = [];
    for (const { capabilitySlug: slug } of audit.steps) {
      const id = randomUUID();
      capabilityIds.push(id);
      await db.insert(capabilities).values({
        id, slug, name: slug, description: "Seeded by the dns-lookup billing test.", category: "web-intelligence", priceCents: PRICE,
        isActive: true, visible: true, lifecycleState: "active", avgLatencyMs: 50, inputSchema: { type: "object" }, outputSchema: { type: "object" },
      });
    }
    await db.insert(solutions).values({
      id: solutionId, slug: BUNDLE, name: audit.name, description: audit.description, category: audit.category, priceCents: BUNDLE_PRICE,
      componentSumCents: audit.componentSumCents, valueTier: audit.valueTier, maintenanceLevel: audit.maintenanceLevel, geography: audit.geography,
      inputSchema: audit.inputSchema, isActive: true, x402Enabled: true, x402PriceUsd: 0.5,
    });
    await db.insert(solutionSteps).values(audit.steps.map((step) => ({ solutionId, ...step })));
    await db.insert(users).values({ id: userId, email: `dns-${userId}@example.test`, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) });
    const { openWallet } = await import("../lib/wallet-service.js");
    walletId = (await db.transaction((tx) => openWallet(tx, { userId, grantCents: CENTS, type: "trial_credit", description: "dns billing test" }))).id;
    (await import("./x402-gateway-v2.js")).__resetX402CacheForTests();
  });
  afterEach(async () => {
    settleSpy.mockClear();
    await db.delete(x402SettlementIntents).where(eq(x402SettlementIntents.slug, BUNDLE));
    await db.delete(walletReservations).where(eq(walletReservations.userId, userId));
    await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
    await db.delete(transactions).where(eq(transactions.solutionSlug, BUNDLE));
    await db.delete(solutionSteps).where(eq(solutionSteps.solutionId, solutionId));
    await db.delete(solutions).where(eq(solutions.id, solutionId));
    await db.delete(wallets).where(eq(wallets.id, walletId));
    await db.delete(users).where(eq(users.id, userId));
    for (const id of capabilityIds) await db.delete(capabilities).where(eq(capabilities.id, id));
  });

  const byWallet = () => app.request(`http://localhost/v1/solutions/${BUNDLE}/execute`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ inputs: { url: `https://${DOMAIN}` } }),
  });
  const byX402 = () => app.request(`http://localhost/x402/solutions/${BUNDLE}`, {
    method: "POST", headers: { "Content-Type": "application/json", "X-PAYMENT": `dns-auth-${randomUUID()}` },
    body: JSON.stringify({ url: `https://${DOMAIN}` }),
  });
  const balance = async () => (await db.select({ cents: wallets.balanceCents }).from(wallets).where(eq(wallets.id, walletId)))[0]!.cents;
  const usable = (steps: Record<string, { error?: string }>) => Object.keys(steps).filter((slug) => !steps[slug]!.error);

  it("wallet: a domain with only mail servers returns the lookup and is refunded", async () => {
    net.answers = { MX };
    const { result } = await (await byWallet()).json() as any;
    expect(usable(result.steps), JSON.stringify(result)).toEqual(["dns-lookup"]);
    expect(result.steps["dns-lookup"].mx_records).toEqual(MX);
    expect(result.price_cents).toBe(0);
    expect(await balance()).toBe(CENTS);
    const reasons = (await db.select({ text: walletTransactions.description }).from(walletTransactions).where(eq(walletTransactions.walletId, walletId))).map((r) => r.text).join();
    expect(reasons).toContain("no A or AAAA address");
    expect(reasons).not.toContain("all steps failed");
  }, 60_000);

  it("x402: a domain with only mail servers settles nothing and says why", async () => {
    net.answers = { MX };
    const res = await byX402();
    const body = await res.json() as any;
    expect(usable(body.steps), JSON.stringify(body)).toEqual(["dns-lookup"]);
    expect(res.status).toBe(502);
    expect(body.error).toMatch(/no A or AAAA address.*No payment was taken\.$/);
    expect(settleSpy).not.toHaveBeenCalled();
  }, 60_000);

  it("both rails still charge when the lookup found an address and the other checks failed", async () => {
    // A documentation address: the other tools refuse to connect to it.
    net.answers = { A: ["192.0.2.1"] };
    const { result } = await (await byWallet()).json() as any;
    expect(usable(result.steps), JSON.stringify(result)).toEqual(["dns-lookup"]);
    expect(await balance()).toBe(CENTS - BUNDLE_PRICE);
    const res = await byX402();
    expect(res.status).toBe(200);
    expect(settleSpy).toHaveBeenCalledTimes(1);
  }, 60_000);
});
