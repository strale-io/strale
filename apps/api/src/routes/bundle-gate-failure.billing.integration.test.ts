/**
 * What a bundle costs when the step its other steps depend on fails.
 *
 * website-launch-check and page-seo-check first ask whether the site answers,
 * and stop uncharged when it does not. A site that redirects to a private
 * address made that step fail instead of answer, so the other steps ran and
 * one that answered was enough to charge the full price (review of #1321).
 *
 * Real routes, the production steps and gates, the real first step and a real
 * database. The site, the later steps and the facilitator are stubs.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import {
  capabilities, solutions, solutionSteps, transactions, users, walletReservations, wallets, walletTransactions, x402SettlementIntents,
} from "../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "bundle-gate-secret-at-least-32-chars-000000";
  process.env.ADMIN_SECRET ??= "bundle-gate-admin-secret-at-least-32-chars";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_bundle_gate_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_bundle_gate_placeholder";
  process.env.X402_RECEIVING_ADDRESS ??= "0x0000000000000000000000000000000000000001";
  process.env.X402_NETWORK ??= "base";
}

const dns = vi.hoisted(() => ({ resolve4: vi.fn(), resolve6: vi.fn() }));
vi.mock("dns/promises", () => ({ default: dns }));

const settleSpy = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ valid: true, settlementId: "bundle-gate-settlement" })));
vi.mock("../lib/x402-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/x402-gateway.js")>()),
  isX402Configured: () => true,
  verifyX402PaymentOnly: async () => ({ valid: true, verified: { payload: {}, requirements: {} } }),
  settleX402Payment: settleSpy,
}));

const START = 1000;
const INPUT = { url: "https://site.test/" };

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe.each(["website-launch-check", "page-seo-check"])("%s", (productSlug) => {
  const product = SOLUTIONS.find((s) => s.slug === productSlug)!;
  const stepSlugs = product.steps.map((s) => s.capabilitySlug);
  const gateSlug = product.steps.find((s) => s.gateCondition)!.capabilitySlug;
  const laterSlugs = stepSlugs.filter((s) => s !== gateSlug);
  // The production steps, under a slug of its own.
  const BUNDLE = `gate-billing-${randomUUID().slice(0, 8)}`;
  const later = vi.fn();
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let userId = "", walletId = "", apiKey = "", solutionId = "";

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    const { registerCapability } = await import("../capabilities/index.js");
    await import("../capabilities/uptime-check.js");
    await import("../capabilities/url-health-check.js");
    for (const slug of laterSlugs) {
      registerCapability(slug, async () => {
        later(slug);
        return { output: { answer: slug }, provenance: { source: "test", fetched_at: new Date().toISOString() } };
      });
    }
    ({ app } = await import("../app.js"));
  }, 120_000);
  afterAll(async () => { await client.end(); });

  beforeEach(async () => {
    later.mockClear();
    settleSpy.mockClear();
    dns.resolve4.mockResolvedValue(["93.184.216.34"]);
    dns.resolve6.mockResolvedValue([]);
    [userId, solutionId] = [randomUUID(), randomUUID()];
    apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(capabilities).values(stepSlugs.map((slug) => ({
      slug, name: slug, description: "Seeded by the bundle gate test.", category: "web", priceCents: 5,
      isActive: true, visible: true, lifecycleState: "active", avgLatencyMs: 50, inputSchema: { type: "object" }, outputSchema: { type: "object" },
    })));
    await db.insert(solutions).values({
      id: solutionId, slug: BUNDLE, name: product.name, description: product.description, category: product.category, priceCents: product.priceCents,
      componentSumCents: product.componentSumCents, valueTier: product.valueTier, maintenanceLevel: product.maintenanceLevel, geography: product.geography,
      inputSchema: product.inputSchema, isActive: true, x402Enabled: true,
    });
    await db.insert(solutionSteps).values(product.steps.map((step) => ({ solutionId, ...step })));
    await db.insert(users).values({ id: userId, email: `bundle-gate-${userId}@example.test`, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) });
    const { openWallet } = await import("../lib/wallet-service.js");
    walletId = (await db.transaction((tx) => openWallet(tx, { userId, grantCents: START, type: "trial_credit", description: "bundle gate test" }))).id;
    (await import("./x402-gateway-v2.js")).__resetX402CacheForTests();
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await db.delete(x402SettlementIntents).where(eq(x402SettlementIntents.slug, BUNDLE));
    await db.delete(walletReservations).where(eq(walletReservations.userId, userId));
    await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
    await db.delete(transactions).where(eq(transactions.solutionSlug, BUNDLE));
    await db.delete(solutionSteps).where(eq(solutionSteps.solutionId, solutionId));
    await db.delete(solutions).where(eq(solutions.id, solutionId));
    await db.delete(wallets).where(eq(wallets.id, walletId));
    await db.delete(users).where(eq(users.id, userId));
    await db.delete(capabilities).where(inArray(capabilities.slug, stepSlugs));
  });

  const site = (answer: () => Response) => vi.stubGlobal("fetch", vi.fn(async () => answer()));
  const privateRedirect = () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/" } });
  const byWallet = async () => {
    const res = await app.request(`http://localhost/v1/solutions/${BUNDLE}/execute`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` }, body: JSON.stringify({ inputs: INPUT }),
    });
    const body = await res.json() as any;
    expect(body.result, JSON.stringify(body)).toBeDefined();
    return body;
  };
  const byX402 = async () => {
    const res = await app.request(`http://localhost/x402/solutions/${BUNDLE}`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-PAYMENT": `bundle-gate-${randomUUID()}` }, body: JSON.stringify(INPUT),
    });
    return { status: res.status, body: await res.json() as any };
  };
  const balance = async () => (await db.select({ cents: wallets.balanceCents }).from(wallets).where(eq(wallets.id, walletId)))[0]!.cents;

  it("wallet: a redirect to a private address stops the run, costs nothing and says why", async () => {
    site(privateRedirect);
    const { result, meta } = await byWallet();
    expect(later).not.toHaveBeenCalled();
    expect(await balance()).toBe(START);
    expect(result).toMatchObject({ status: "failed", price_cents: 0, wallet_balance_cents: START, gated: { stopped_at: gateSlug, charged: false } });
    expect(result.gated.reason).toMatch(new RegExp(`^${gateSlug} gave no result \\(.*restricted address.*\\), so the remaining checks were not run\\. You were not charged\\.$`));
    expect(result.steps[laterSlugs[0]!]).toMatchObject({ skipped: true });
    expect(meta.audit.refunded).toBe(true);
    const [row] = await db.select({ price: transactions.priceCents }).from(transactions).where(eq(transactions.solutionSlug, BUNDLE));
    expect(row).toEqual({ price: 0 });
  }, 60_000);

  it("x402: a redirect to a private address stops the run, settles nothing and says why", async () => {
    site(privateRedirect);
    const { status, body } = await byX402();
    expect(later).not.toHaveBeenCalled();
    expect(settleSpy).not.toHaveBeenCalled();
    expect(status, JSON.stringify(body)).toBe(502);
    expect(body.error).toMatch(new RegExp(`${gateSlug} gave no result \\(.*restricted address.*No payment was taken\\.$`));
  }, 60_000);

  it("both rails: a first step Strale has withdrawn stops the run too, instead of running the rest for nothing", async () => {
    site(() => new Response(null, { status: 200 }));
    await db.update(capabilities).set({ lifecycleState: "suspended" }).where(eq(capabilities.slug, gateSlug));
    const { result } = await byWallet();
    expect(result).toMatchObject({ price_cents: 0, gated: { stopped_at: gateSlug, charged: false } });
    expect(await balance()).toBe(START);
    await byX402();
    expect(settleSpy).not.toHaveBeenCalled();
    expect(later).not.toHaveBeenCalled();
  }, 60_000);

  it("both rails still run every step and charge the full price when the site answers", async () => {
    site(() => new Response(null, { status: 200 }));
    const { result } = await byWallet();
    expect(result).toMatchObject({ price_cents: product.priceCents });
    expect(result).not.toHaveProperty("gated");
    expect(await balance()).toBe(START - product.priceCents);
    const { status, body } = await byX402();
    expect(status, JSON.stringify(body)).toBe(200);
    expect(settleSpy).toHaveBeenCalledTimes(1);
    expect(later.mock.calls.map(([slug]) => slug).sort()).toEqual([...laterSlugs, ...laterSlugs].sort());
  }, 60_000);
});
