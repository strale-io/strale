/**
 * What KYB Complete and Invoice Verify cost when their checks return nothing.
 *
 * Both end with a step that only summarises the other steps' results. A bundle
 * is not charged for that summary alone.
 *
 * Real routes, the production steps, the real summary tool and a real database.
 * The checks are stubs that fail unless a test gives them an answer, the model
 * is a spy, and so is the facilitator.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import {
  capabilities, solutions, solutionSteps, transactions, users, walletReservations, wallets, walletTransactions, x402SettlementIntents,
} from "../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "bundle-summary-secret-at-least-32-chars-0000";
  process.env.ADMIN_SECRET ??= "bundle-summary-admin-secret-at-least-32-chars";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_bundle_summary_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_bundle_summary_placeholder";
  process.env.X402_RECEIVING_ADDRESS ??= "0x0000000000000000000000000000000000000001";
  process.env.X402_NETWORK ??= "base";
}

const NARRATIVE = { risk_level: "medium", risk_score: 40, summary: "Most checks could not be completed.", flags: [], passed_checks: [], data_sources_consulted: [] };
const model = vi.hoisted(() => vi.fn());
vi.mock("../lib/anthropic-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/anthropic-client.js")>()),
  createAnthropicClient: () => ({ messages: { create: model } }),
}));

const settleSpy = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ valid: true, settlementId: "bundle-summary-settlement" })));
vi.mock("../lib/x402-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/x402-gateway.js")>()),
  isX402Configured: () => true,
  verifyX402PaymentOnly: async () => ({ valid: true, verified: { payload: {}, requirements: {} } }),
  settleX402Payment: settleSpy,
}));

const SUMMARY = "risk-narrative-generate";
const PRICE = 250;
const START = 1000;
const REQUIRED = { org_number: "984851006" };
const ALL_INPUTS = {
  ...REQUIRED, vat_number: "NO984851006MVA", domain: "example.com", contact_name: "Test Person", contact_email: "contact@example.com",
  iban: "NO9386011117947", bic: "DNBANOKK", sender_domain: "example.com", sender_email: "billing@example.com", sender_url: "https://example.com", invoice_data: { total: 1 },
};
const MAIL_ONLY = { domain: "example.com", a_records: [], aaaa_records: [], mx_records: [{ priority: 10, exchange: "mx.example.net" }], ns_records: [], txt_records: [], cname_records: [] };

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe.each(["kyb-complete-no", "invoice-verify-no"])("%s", (productSlug) => {
  const product = buildAllKybSolutions().find((s) => s.slug === productSlug)!;
  const stepSlugs = product.steps.map((s) => s.capabilitySlug);
  // The production steps, under a slug of its own.
  const BUNDLE = `summary-billing-${randomUUID().slice(0, 8)}`;
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let userId = "", walletId = "", apiKey = "", solutionId = "";
  let answers: Record<string, Record<string, unknown>> = {};
  /** `meta.audit` of the last wallet answer. */
  let audit: Record<string, unknown> = {};

  beforeAll(async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-placeholder");
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    const { registerCapability } = await import("../capabilities/index.js");
    await import("../capabilities/risk-narrative-generate.js");
    for (const slug of stepSlugs.filter((s) => s !== SUMMARY)) {
      registerCapability(slug, async () => {
        if (!answers[slug]) throw new Error("The register is closed.");
        return { output: answers[slug], provenance: { source: "test", fetched_at: new Date().toISOString() } };
      });
    }
    ({ app } = await import("../app.js"));
  }, 120_000);
  afterAll(async () => { vi.unstubAllEnvs(); await client.end(); });

  async function seed(given: typeof answers) {
    answers = given;
    model.mockReset().mockResolvedValue({ model: "test", stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(NARRATIVE) }] });
    settleSpy.mockClear();
    [userId, solutionId] = [randomUUID(), randomUUID()];
    apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(capabilities).values(stepSlugs.map((slug) => ({
      slug, name: slug, description: "Seeded by the bundle summary test.", category: "compliance", priceCents: 5,
      isActive: true, visible: true, lifecycleState: "active", avgLatencyMs: 50, inputSchema: { type: "object" }, outputSchema: { type: "object" },
    })));
    await db.insert(solutions).values({
      id: solutionId, slug: BUNDLE, name: product.name, description: product.description, category: product.category, priceCents: PRICE,
      componentSumCents: product.componentSumCents, valueTier: product.valueTier, maintenanceLevel: product.maintenanceLevel, geography: product.geography,
      inputSchema: product.inputSchema, isActive: true, x402Enabled: true,
    });
    await db.insert(solutionSteps).values(product.steps.map((step) => ({ solutionId, ...step })));
    await db.insert(users).values({ id: userId, email: `bundle-summary-${userId}@example.test`, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) });
    const { openWallet } = await import("../lib/wallet-service.js");
    walletId = (await db.transaction((tx) => openWallet(tx, { userId, grantCents: START, type: "trial_credit", description: "bundle summary test" }))).id;
    (await import("./x402-gateway-v2.js")).__resetX402CacheForTests();
  }
  afterEach(async () => {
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

  const byWallet = async (inputs: object) => {
    const res = await app.request(`http://localhost/v1/solutions/${BUNDLE}/execute`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` }, body: JSON.stringify({ inputs }),
    });
    const body = await res.json() as any;
    expect(body.result, JSON.stringify(body)).toBeDefined();
    audit = body.meta.audit;
    return body.result;
  };
  const byX402 = async (inputs: object) => {
    const res = await app.request(`http://localhost/x402/solutions/${BUNDLE}`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-PAYMENT": `bundle-summary-${randomUUID()}` }, body: JSON.stringify(inputs),
    });
    return { status: res.status, body: await res.json() as any };
  };
  const balance = async () => (await db.select({ cents: wallets.balanceCents }).from(wallets).where(eq(wallets.id, walletId)))[0]!.cents;

  /** Whether the last wallet run reads as refunded: in the answer, and in the stored record. */
  const refunded = async () => {
    const [row] = await db.select({ trail: transactions.auditTrail }).from(transactions).where(eq(transactions.solutionSlug, BUNDLE));
    return [audit.refunded, (row!.trail as Record<string, unknown>).refunded];
  };

  it.each([["every input", ALL_INPUTS], ["only the required input", REQUIRED]])("wallet, %s: costs nothing when every check failed", async (_label, inputs) => {
    await seed({});
    const result = await byWallet(inputs);
    expect(await balance()).toBe(START);
    expect(result).toMatchObject({ status: "failed", price_cents: 0, wallet_balance_cents: START, details: { charged: false, reason: "no step produced usable output" } });
    expect(result.details.next_step).toMatch(/^This run was refunded/);
    const [row] = await db.select({ status: transactions.status, price: transactions.priceCents }).from(transactions).where(eq(transactions.solutionSlug, BUNDLE));
    expect(row).toEqual({ status: "failed", price: 0 });
    expect(await refunded()).toEqual([true, true]);
  }, 60_000);

  it.each([["every input", ALL_INPUTS], ["only the required input", REQUIRED]])("x402, %s: settles nothing when every check failed", async (_label, inputs) => {
    await seed({});
    const { status, body } = await byX402(inputs);
    expect(settleSpy).not.toHaveBeenCalled();
    expect(status, JSON.stringify(body)).toBe(502);
    expect(body.error).toBe("Solution failed — no steps produced output. No payment was taken.");
  }, 60_000);

  it("the summary does not run, and says why, when no check returned a result", async () => {
    await seed({});
    const result = await byWallet(ALL_INPUTS);
    expect(result.steps[SUMMARY]).toEqual({ skipped: true, reason: "No other step returned a result to summarise" });
    expect(model).not.toHaveBeenCalled();
  }, 60_000);

  it("nor when a check answered with an error and a status code", async () => {
    await seed({ "norwegian-company-data": { error: "The register is closed", status: 503 } });
    const result = await byWallet(REQUIRED);
    expect(result.steps[SUMMARY]).toMatchObject({ skipped: true });
    expect(model).not.toHaveBeenCalled();
    expect(await balance()).toBe(START);
  }, 60_000);

  it("wallet: says so too when the steps were skipped and none failed", async () => {
    const skipped = { skipped: true, reason: "nothing to look up" };
    await seed({ "norwegian-company-data": skipped, "no-bankruptcy-check": skipped });
    const result = await byWallet(REQUIRED);
    // The register step ran and gave no name, so the checks of a name are listed as not done.
    const noName = stepSlugs.filter((slug) => (result.steps[slug] as { no_name?: true }).no_name);
    expect(noName).toEqual(expect.arrayContaining(["sanctions-check", "adverse-media-check"]));
    expect([...result.errors].sort()).toEqual(noName.map((slug) => `${slug}: ${(result.steps[slug] as { reason: string }).reason}`).sort());
    expect(result).toMatchObject({ price_cents: 0, details: { charged: false, retryable: false, next_step: expect.stringMatching(/^This run was refunded; .*under 'errors' first\.$/) } });
    expect(await balance()).toBe(START);
  }, 60_000);

  it("a summary beside a domain lookup without an address costs nothing either, and says so", async () => {
    await seed({ "dns-lookup": MAIL_ONLY });
    const result = await byWallet(ALL_INPUTS);
    // The register gave no name, so the summary text comes from the fixed rules and not from the model.
    expect(result.steps[SUMMARY].summary).toContain("No name was found to check, so these checks did not run: ");
    expect(result.steps[SUMMARY].summary).not.toContain(NARRATIVE.summary);
    expect(result).toMatchObject({ price_cents: 0, details: { charged: false } });
    expect(result.details.reason).toContain("the domain has no A or AAAA address");
    expect(await balance()).toBe(START);
    expect(await refunded()).toEqual([true, true]);
    const { status, body } = await byX402(ALL_INPUTS);
    expect(status).toBe(502);
    expect(body.error).toMatch(/no A or AAAA address.*No payment was taken\.$/);
    expect(settleSpy).not.toHaveBeenCalled();
  }, 60_000);

  it.each([
    ["stopped by a gate", () => db.update(solutionSteps).set({ gateCondition: { field: "status", equals: "active" } })
      .where(and(eq(solutionSteps.solutionId, solutionId), eq(solutionSteps.capabilitySlug, "norwegian-company-data")))],
    ["with a step Strale withheld", () => db.update(capabilities).set({ lifecycleState: "suspended" }).where(eq(capabilities.slug, "no-bankruptcy-check"))],
  ])("the audit record of a run %s says refunded, although a check answered", async (_label, change) => {
    await seed({ "norwegian-company-data": { company_name: "Example AS", status: "active" } });
    await change();
    const result = await byWallet(REQUIRED);
    expect(result.steps["norwegian-company-data"]).toMatchObject({ company_name: "Example AS" });
    expect(result.price_cents).toBe(0);
    expect(await balance()).toBe(START);
    expect(await refunded()).toEqual([true, true]);
  }, 60_000);

  it("both rails charge the full price as before when one check returned a result", async () => {
    await seed({ "norwegian-company-data": { company_name: "Example AS", status: "active" } });
    const result = await byWallet(REQUIRED);
    // The sanctions check failed, so the summary text comes from the fixed rules and not from the model.
    expect(result.steps[SUMMARY].summary).toMatch(/These checks could not be completed: .*sanctions check/);
    expect(result.steps[SUMMARY].summary).not.toContain(NARRATIVE.summary);
    expect(result).toMatchObject({ status: "partial", price_cents: PRICE });
    expect(result.details).not.toHaveProperty("charged");
    expect(await balance()).toBe(START - PRICE);
    expect(await refunded()).toEqual([false, false]);
    const { status, body } = await byX402(REQUIRED);
    expect(status, JSON.stringify(body)).toBe(200);
    expect(settleSpy).toHaveBeenCalledTimes(1);
    expect(model).toHaveBeenCalledTimes(2);
  }, 60_000);
});
