/**
 * What a bundle costs when no check on what the caller sent returned a result,
 * but a step that needs nothing from the caller did: a national price index,
 * the authority of a country, a rate to EUR, a conversion on default values.
 *
 * Real routes, the production steps and a real database. Every tool is a stub
 * that fails unless a test gives it an answer, and so is the facilitator.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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
  process.env.AUDIT_HMAC_SECRET ??= "bundle-subject-secret-at-least-32-chars-0000";
  process.env.ADMIN_SECRET ??= "bundle-subject-admin-secret-at-least-32-chars";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_bundle_subject_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_bundle_subject_placeholder";
  process.env.X402_RECEIVING_ADDRESS ??= "0x0000000000000000000000000000000000000001";
  process.env.X402_NETWORK ??= "base";
}

const settleSpy = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ valid: true, settlementId: "bundle-subject-settlement" })));
vi.mock("../lib/x402-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/x402-gateway.js")>()),
  isX402Configured: () => true,
  verifyX402PaymentOnly: async () => ({ valid: true, verified: { payload: {}, requirements: {} } }),
  settleX402Payment: settleSpy,
}));

const START = 1000;
const SUMMARY = "risk-narrative-generate";
const NOTHING = "no step produced usable output";
const GENERAL = "only general information came back; no check returned a result about what was sent";

interface Case {
  slug: string;
  inputs: Record<string, unknown>;
  /** The step that needs nothing from the caller, its answer, and what it was given when it ran. */
  general: string;
  answer: Record<string, unknown>;
  given: Record<string, unknown> | null;
  /** One check on what the caller sent, and its answer. */
  check: string;
  result: Record<string, unknown>;
}

const CASES: Case[] = [
  {
    slug: "invoice-process", inputs: { url: "https://example.com/invoice.pdf", target_currency: "SEK" },
    general: "currency-convert", answer: { amount: 1, from: "USD", to: "SEK", converted_amount: 10 }, given: null,
    check: "invoice-extract", result: { vendor_name: "Example AB", total_amount: 100, currency: "EUR" },
  },
  {
    slug: "nl-property-check", inputs: { postcode: "1012JS", huisnummer: "1", city: "Amsterdam" },
    general: "nl-housing-price-index", answer: { index: 140 }, given: { months: "12" },
    check: "nl-housing-stats", result: { municipality: "Amsterdam", dwellings: 1 },
  },
  {
    slug: "gdpr-audit", inputs: { url: "https://example.com", country_code: "SE" },
    general: "data-protection-authority-lookup", answer: { authority: "IMY" }, given: { country_code: "SE" },
    check: "cookie-scan", result: { cookies: [] },
  },
  {
    slug: "sepa-readiness", inputs: { iban: "NO9386011117947", vat_number: "NO984851006MVA", source_currency: "SEK" },
    general: "exchange-rate", answer: { from: "SEK", to: "EUR", rate: 0.09 }, given: { from: "SEK", to: "EUR" },
    check: "iban-validate", result: { valid: true },
  },
];

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("a bundle is not charged for an answer about nothing the caller sent", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let userId = "", walletId = "", apiKey = "", solutionId = "", bundle = "";
  let stepSlugs: string[] = [];
  let answers: Record<string, Record<string, unknown>> = {};
  let calls: Record<string, unknown[]> = {};

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    const { registerCapability } = await import("../capabilities/index.js");
    const slugs = CASES.flatMap(({ slug }) => SOLUTIONS.find((s) => s.slug === slug)!.steps.map((step) => step.capabilitySlug));
    for (const slug of new Set([...slugs, SUMMARY])) {
      registerCapability(slug, async (input) => {
        (calls[slug] ??= []).push({ ...input });
        if (!answers[slug]) throw new Error("The register is closed.");
        return { output: answers[slug], provenance: { source: "test", fetched_at: new Date().toISOString() } };
      });
    }
    ({ app } = await import("../app.js"));
  }, 120_000);
  afterAll(async () => { await client.end(); });

  async function seed({ slug }: Case, given: typeof answers, withSummary = false) {
    const product = SOLUTIONS.find((s) => s.slug === slug)!;
    const last = product.steps.at(-1)!;
    const steps = [...product.steps, ...(withSummary
      ? [{ ...last, capabilitySlug: SUMMARY, stepOrder: last.stepOrder + 1, canParallel: false, parallelGroup: null, inputMap: { check_results: "$all_results" } }] : [])];
    stepSlugs = steps.map((s) => s.capabilitySlug);
    [answers, calls] = [given, {}];
    settleSpy.mockClear();
    [userId, solutionId, bundle] = [randomUUID(), randomUUID(), `subject-billing-${randomUUID().slice(0, 8)}`];
    apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(capabilities).values(stepSlugs.map((name) => ({
      slug: name, name, description: "Seeded by the bundle subject test.", category: "compliance", priceCents: 5,
      isActive: true, visible: true, lifecycleState: "active", avgLatencyMs: 50, inputSchema: { type: "object" }, outputSchema: { type: "object" },
    })));
    await db.insert(solutions).values({
      id: solutionId, slug: bundle, name: product.name, description: product.description, category: product.category, priceCents: product.priceCents,
      componentSumCents: product.componentSumCents, valueTier: product.valueTier, maintenanceLevel: product.maintenanceLevel, geography: product.geography,
      inputSchema: product.inputSchema, isActive: true, x402Enabled: true,
    });
    await db.insert(solutionSteps).values(steps.map((step) => ({ solutionId, ...step })));
    await db.insert(users).values({ id: userId, email: `bundle-subject-${userId}@example.test`, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) });
    const { openWallet } = await import("../lib/wallet-service.js");
    walletId = (await db.transaction((tx) => openWallet(tx, { userId, grantCents: START, type: "trial_credit", description: "bundle subject test" }))).id;
    (await import("./x402-gateway-v2.js")).__resetX402CacheForTests();
    return product.priceCents;
  }
  afterEach(async () => {
    await db.delete(x402SettlementIntents).where(eq(x402SettlementIntents.slug, bundle));
    await db.delete(walletReservations).where(eq(walletReservations.userId, userId));
    await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
    await db.delete(transactions).where(eq(transactions.solutionSlug, bundle));
    await db.delete(solutionSteps).where(eq(solutionSteps.solutionId, solutionId));
    await db.delete(solutions).where(eq(solutions.id, solutionId));
    await db.delete(wallets).where(eq(wallets.id, walletId));
    await db.delete(users).where(eq(users.id, userId));
    await db.delete(capabilities).where(inArray(capabilities.slug, stepSlugs));
  });

  const byWallet = async (inputs: object) => {
    const res = await app.request(`http://localhost/v1/solutions/${bundle}/execute`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` }, body: JSON.stringify({ inputs }),
    });
    const body = await res.json() as any;
    expect(body.result, JSON.stringify(body)).toBeDefined();
    return body;
  };
  const byX402 = async (inputs: object) => {
    const res = await app.request(`http://localhost/x402/solutions/${bundle}`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-PAYMENT": `bundle-subject-${randomUUID()}` }, body: JSON.stringify(inputs),
    });
    return { status: res.status, body: await res.json() as any };
  };
  const balance = async () => (await db.select({ cents: wallets.balanceCents }).from(wallets).where(eq(wallets.id, walletId)))[0]!.cents;

  describe.each(CASES)("$slug", (bundleCase) => {
    const { inputs, general, answer, given, check, result } = bundleCase;
    const reason = given ? GENERAL : NOTHING;

    it("wallet: costs nothing when every check on what was sent failed", async () => {
      await seed(bundleCase, { [general]: answer });
      const body = await byWallet(inputs);
      expect(calls[general]).toEqual(given ? [given] : undefined);
      expect(body.result.steps[general]).toMatchObject(given ? answer : { skipped: true, reason: "An earlier step returned no value for 'from', 'amount'" });
      expect(body.result).toMatchObject({ price_cents: 0, wallet_balance_cents: START, details: { charged: false, reason } });
      expect(body.meta.audit.refunded).toBe(true);
      expect(await balance()).toBe(START);
      const [row] = await db.select({ status: transactions.status, price: transactions.priceCents, trail: transactions.auditTrail })
        .from(transactions).where(eq(transactions.solutionSlug, bundle));
      expect(row).toMatchObject({ status: given ? "completed" : "failed", price: 0, trail: { refunded: true } });
    }, 60_000);

    it("x402: settles nothing when every check on what was sent failed", async () => {
      await seed(bundleCase, { [general]: answer });
      const { status, body } = await byX402(inputs);
      expect(settleSpy).not.toHaveBeenCalled();
      expect(status, JSON.stringify(body)).toBe(502);
      expect(body.error).toMatch(/No payment was taken\.$/);
    }, 60_000);

    it("both rails charge the full price as before when one check answered", async () => {
      const price = await seed(bundleCase, { [general]: answer, [check]: result });
      const body = await byWallet(inputs);
      expect(body.result.steps[general]).toMatchObject(answer);
      expect(body.result.price_cents).toBe(price);
      expect(body.meta.audit.refunded).toBe(false);
      expect(await balance()).toBe(START - price);
      const { status, body: paid } = await byX402(inputs);
      expect(status, JSON.stringify(paid)).toBe(200);
      expect(settleSpy).toHaveBeenCalledTimes(1);
    }, 60_000);
  });

  it("invoice-process converts the amount and currency on the invoice, and nothing when one is missing", async () => {
    const [invoice] = CASES;
    await seed(invoice!, { "currency-convert": invoice!.answer, "invoice-extract": invoice!.result });
    await byWallet(invoice!.inputs);
    expect(calls["currency-convert"]).toEqual([{ from: "EUR", amount: 100, to: "SEK" }]);
    [answers["invoice-extract"], calls] = [{ ...invoice!.result, currency: null }, {}];
    const { result } = await byWallet(invoice!.inputs);
    expect(calls["currency-convert"]).toBeUndefined();
    expect(result.steps["currency-convert"]).toEqual({ skipped: true, reason: "An earlier step returned no value for 'from'" });
    expect(result.price_cents).toBeGreaterThan(0);
  }, 60_000);

  it("a summary does not run on general information, and runs on a check's answer", async () => {
    const property = CASES.find((c) => c.slug === "nl-property-check")!;
    await seed(property, { [property.general]: property.answer, [SUMMARY]: { risk_level: "low" } }, true);
    expect((await byWallet(property.inputs)).result).toMatchObject({ price_cents: 0, steps: { [SUMMARY]: { skipped: true } } });
    expect(calls[SUMMARY]).toBeUndefined();
    answers[property.check] = property.result;
    expect((await byWallet(property.inputs)).result.steps[SUMMARY]).toEqual({ risk_level: "low" });
  }, 60_000);

  it("sepa-readiness quotes no rate when the currency is left out for EUR", async () => {
    const sepa = CASES.find((c) => c.slug === "sepa-readiness")!;
    const price = await seed(sepa, { "exchange-rate": sepa.answer, "iban-validate": { valid: true }, "vat-validate": { valid: true } });
    const { result } = await byWallet({ iban: sepa.inputs.iban, vat_number: sepa.inputs.vat_number });
    expect(calls["exchange-rate"]).toBeUndefined();
    expect(result.steps["exchange-rate"]).toEqual({ skipped: true, reason: "All required inputs were not provided" });
    expect(result.price_cents).toBe(price);
  }, 60_000);
});
