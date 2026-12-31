/**
 * A company bundle whose register gives no company name stops there and costs
 * nothing: the sanctions check has no name to screen, and the bundle was sold on it.
 *
 * The real routes, the steps from the catalogue and a real database: the wallet with
 * its trial credit, the hourly spend cap, a repeated Idempotency-Key, /v1/do, the
 * audit record, and x402, where a call that is not charged must not settle. The
 * tools and the payment facilitator are stubs. Which bundles stop, all of them on
 * both rails: company-bundle-record.pglite.test.ts.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { COMPANY_RECORD_FIELD, buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import {
  capabilities, solutions, solutionSteps, transactions, users, walletReservations, wallets, walletTransactions, x402SettlementIntents,
} from "../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "bundle-no-name-secret-at-least-32-chars-00";
  process.env.ADMIN_SECRET ??= "bundle-no-name-admin-secret-at-least-32-ch";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_bundle_no_name_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_bundle_no_name_placeholder";
  process.env.X402_RECEIVING_ADDRESS ??= "0x0000000000000000000000000000000000000001";
  process.env.X402_NETWORK ??= "base";
}

const settleSpy = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ valid: true, settlementId: "bundle-no-name-settlement" })));
vi.mock("../lib/x402-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/x402-gateway.js")>()),
  isX402Configured: () => true,
  verifyX402PaymentOnly: async () => ({ valid: true, verified: { payload: {}, requirements: {} } }),
  settleX402Payment: settleSpy,
}));

const REASON =
  "The company register gave us no company name, and the sanctions check needs one, so the other checks were not run. " +
  "If you know the name, run sanctions-check with it. You were not charged.";
const START = 1000;

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe.each([
  ["and the buyer sent its number", "kyb-essentials-no", { org_number: "923609016" }],
  ["and the buyer typed its number where a name can stand", "kyb-essentials-ie", { company_name: "123456" }],
])("a company bundle whose register gives no company name, %s", (_which, slug, INPUTS) => {
  const product = buildAllKybSolutions().find((s) => s.slug === slug)!;
  const stepSlugs = product.steps.map((s) => s.capabilitySlug);
  const [register, ...others] = stepSlugs as [string, ...string[]];
  // The production steps, under a slug of its own.
  const BUNDLE = `no-name-${randomUUID().slice(0, 8)}`;
  let record: Record<string, unknown> = {};
  let ran: string[] = [];
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let userId = "", walletId = "", apiKey = "", solutionId = "";

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    const { registerCapability } = await import("../capabilities/index.js");
    // Its tool says what is a number (lib/typed-register-number.ts). The stub below replaces the rest of it.
    await import("../capabilities/irish-company-data.js");
    for (const slug of stepSlugs) {
      registerCapability(slug, async () => {
        ran.push(slug);
        return { output: slug === register ? record : { answer: slug }, provenance: { source: "test", fetched_at: new Date().toISOString() } };
      });
    }
    ({ app } = await import("../app.js"));
  }, 120_000);
  afterAll(async () => { await client.end(); });

  beforeEach(async () => {
    record = { [COMPANY_RECORD_FIELD[register]!]: "123456", company_name: null, status: "active" };
    ran = [];
    settleSpy.mockClear();
    [userId, solutionId] = [randomUUID(), randomUUID()];
    apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(capabilities).values(stepSlugs.map((slug) => ({
      slug, name: slug, description: "Seeded by the bundle name test.", category: "compliance", priceCents: 5,
      isActive: true, visible: true, lifecycleState: "active", avgLatencyMs: 50, inputSchema: { type: "object" }, outputSchema: { type: "object" },
    })));
    await db.insert(solutions).values({
      id: solutionId, slug: BUNDLE, name: product.name, description: product.description, category: product.category, priceCents: product.priceCents,
      componentSumCents: product.componentSumCents, valueTier: product.valueTier, maintenanceLevel: product.maintenanceLevel, geography: product.geography,
      inputSchema: product.inputSchema, isActive: true, x402Enabled: true,
    });
    await db.insert(solutionSteps).values(product.steps.map((step) => ({ solutionId, ...step })));
    // The cap leaves room for one bundle an hour.
    await db.insert(users).values({
      id: userId, email: `no-name-${userId}@example.test`, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey), maxSpendPerHourCents: product.priceCents,
    });
    const { openWallet } = await import("../lib/wallet-service.js");
    walletId = (await db.transaction((tx) => openWallet(tx, { userId, grantCents: START, type: "trial_credit", description: "bundle name test" }))).id;
    (await import("./x402-gateway-v2.js")).__resetX402CacheForTests();
  });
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

  const send = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(`http://localhost${path}`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}`, ...headers }, body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() as any };
  };
  const byWallet = (key = `k-${randomUUID()}`, inputs: Record<string, unknown> = INPUTS) =>
    send(`/v1/solutions/${BUNDLE}/execute`, { inputs }, { "Idempotency-Key": key });
  const byDo = (key = `k-${randomUUID()}`) =>
    send("/v1/do", { capability_slug: BUNDLE, inputs: INPUTS, max_price_cents: START }, { "Idempotency-Key": key });
  const byX402 = (payment = `no-name-${randomUUID()}`) => send(`/x402/solutions/${BUNDLE}`, INPUTS, { "X-PAYMENT": payment, Authorization: "" });
  const balance = async () => (await db.select({ cents: wallets.balanceCents }).from(wallets).where(eq(wallets.id, walletId)))[0]!.cents;
  const rows = () => db.select().from(transactions).where(eq(transactions.solutionSlug, BUNDLE));
  const notRun = Object.fromEntries(others.map((slug) => [slug, { skipped: true, reason: `Not run — ${REASON}` }]));
  /** x402 says "No payment was taken." in every place where the wallet says "You were not charged." */
  const PAYMENT_REASON = REASON.replace("You were not charged.", "No payment was taken.");
  const notRunX402 = Object.fromEntries(others.map((slug) => [slug, { skipped: true, reason: `Not run — ${PAYMENT_REASON}` }]));

  it.each([
    ["null", null],
    ["an empty text", ""],
    ["a blank text", " \n"],
  ])("wallet: %s for the name stops at the register, returns its answer and why, and leaves the trial credit whole", async (_label, name) => {
    record = { ...record, company_name: name };
    const { status, body: { result, meta } } = await byWallet();
    expect(ran).toEqual([register]);
    expect(status).toBe(200);
    expect(result).toMatchObject({
      price_cents: 0, wallet_balance_cents: START, steps: { [register]: record, ...notRun },
      gated: { stopped_at: register, reason: REASON, charged: false },
    });
    expect(result).not.toHaveProperty("errors");
    expect(meta).toMatchObject({ price_cents: 0, audit: { refunded: true } });
    expect(await balance()).toBe(START);
    const ledger = await db.select({ cents: walletTransactions.amountCents, type: walletTransactions.type }).from(walletTransactions).where(eq(walletTransactions.walletId, walletId));
    expect(ledger.reduce((sum, { cents }) => sum + cents, 0)).toBe(START);
    const held = await db.select({ state: walletReservations.state }).from(walletReservations).where(eq(walletReservations.userId, userId));
    expect(held).toEqual([{ state: "released" }]);
  }, 60_000);

  it("does not use up the hourly spend cap", async () => {
    await byWallet();
    await byWallet();
    record = { ...record, company_name: "Example AS" };
    const { status, body } = await byWallet();
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.result.price_cents).toBe(product.priceCents);
    expect((await byWallet()).body.error_code).toBe("spend_cap_exceeded");
  }, 60_000);

  it.each([["solutions", byWallet], ["/v1/do", byDo]])("a repeat of the key on %s gives the same uncharged answer and asks no register", async (_label, call) => {
    const key = `k-${randomUUID()}`;
    const { body: first } = await call(key);
    // What the register says by now must not change the repeat, nor charge it.
    record = { ...record, company_name: "Example AS" };
    const { status, body: again } = await call(key);
    expect(status).toBe(200);
    expect(again.meta.idempotency_replay).toBe(true);
    const [said, saidAgain] = [first.result.output ?? first.result, again.output ?? again.result];
    expect(saidAgain).toMatchObject({ status: said.status, gated: said.gated, steps: said.steps });
    expect(said.gated).toEqual({ stopped_at: register, reason: REASON, observed: null, field: "company_name", charged: false });
    expect(again.price_cents ?? again.result.price_cents).toBe(0);
    expect(ran).toEqual([register]);
    expect(await balance()).toBe(START);
    expect(await rows()).toHaveLength(1);
  }, 60_000);

  it("the audit record says what ran, why the rest did not, and that it was refunded", async () => {
    const { body: { result } } = await byWallet();
    const [row] = await rows();
    expect(row).toMatchObject({ id: result.transaction_id, userId, priceCents: 0, input: INPUTS });
    const trail = row!.auditTrail as any;
    expect(trail).toMatchObject({ refunded: true, answer: { gated: { stopped_at: register, reason: REASON, charged: false } } });
    expect(trail.steps.map((s: any) => [s.capabilitySlug, s.status, s.error])).toEqual([
      [register, "completed", null],
      ...others.map((slug) => [slug, "skipped", `Not run — ${REASON}`]),
    ]);
    // The background job that chains the row's hash does not run here.
    await db.update(transactions).set({ complianceHashState: "complete" }).where(eq(transactions.id, row!.id));
    const { generateAuditToken } = await import("../lib/audit-token.js");
    const { token, expiresAt } = generateAuditToken(row!.id);
    const res = await app.request(`/v1/audit/${row!.id}?token=${token}&expires_at=${expiresAt}`);
    expect(res.status).toBe(200);
    expect((await res.json() as any).audit).toMatchObject({ steps_recorded: stepSlugs.length, steps_completed: 1 });
  }, 60_000);

  it("x402: settles nothing, returns the register's answer and why, and records the call without a payment", async () => {
    const { status, body } = await byX402();
    expect(ran).toEqual([register]);
    expect(settleSpy).not.toHaveBeenCalled();
    expect(status, JSON.stringify(body)).toBe(502);
    expect(body).toMatchObject({
      error: `Solution could not run: ${PAYMENT_REASON}`, failure_class: "gate_tripped", details: { retryable: false },
      steps: { [register]: record, ...notRunX402 }, errors: [],
    });
    expect(body).not.toHaveProperty("gated");
    expect(JSON.stringify(body)).not.toContain("You were not charged");
    const stored = await rows();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ priceCents: 0, userId: null, x402SettlementId: null });
    expect(await db.select().from(x402SettlementIntents).where(eq(x402SettlementIntents.slug, BUNDLE))).toEqual([]);
  }, 60_000);

  it("x402: the unspent payment sent again gets the same uncharged answer, and a third time is refused unread", async () => {
    const payment = `no-name-${randomUUID()}`;
    const [first, again, third] = [await byX402(payment), await byX402(payment), await byX402(payment)];
    expect(again).toEqual(first);
    expect(third).toMatchObject({ status: 502, body: { error: "A request with this payment is already in progress or has failed" } });
    expect(ran).toEqual([register, register]);
    expect(settleSpy).not.toHaveBeenCalled();
    expect((await rows()).map((row) => [row.priceCents, row.x402SettlementId])).toEqual([[0, null], [0, null]]);
  }, 60_000);

  it("x402: the unspent payment pays once when the register gives the name by then", async () => {
    const payment = `no-name-${randomUUID()}`;
    await byX402(payment);
    record = { ...record, company_name: "Example AS" };
    expect((await byX402(payment)).status).toBe(200);
    expect((await byX402(payment)).status).toBe(200);
    expect(settleSpy).toHaveBeenCalledTimes(1);
    expect(ran.filter((slug) => slug === "sanctions-check")).toHaveLength(1);
  }, 60_000);

  it("both rails run every check and charge the price when the register gives the name", async () => {
    record = { ...record, company_name: "Example AS" };
    const { body: { result } } = await byWallet();
    expect(result).toMatchObject({ price_cents: product.priceCents, wallet_balance_cents: START - product.priceCents });
    expect(result).not.toHaveProperty("gated");
    expect(await balance()).toBe(START - product.priceCents);
    const { status } = await byX402();
    expect(status).toBe(200);
    expect(settleSpy).toHaveBeenCalledTimes(1);
    expect(ran).toHaveLength(2 * ran.filter((slug, i) => ran.indexOf(slug) === i).length);
    expect(ran).toContain("sanctions-check");
  }, 60_000);

  it("goes on, at its price, when the caller sent the name that the sanctions check then uses", async () => {
    const { body: { result } } = await byWallet(undefined, { ...INPUTS, company_name: "Example AS" });
    expect(ran).toContain("sanctions-check");
    expect(result).toMatchObject({ price_cents: product.priceCents, steps: { "sanctions-check": { answer: "sanctions-check" } } });
    expect(result).not.toHaveProperty("gated");
  }, 60_000);
});
