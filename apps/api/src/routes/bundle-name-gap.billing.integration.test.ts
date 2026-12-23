/**
 * A bundle takes the name it screens from the register. When the register gives
 * none, the text the caller typed is all there is, and it can be a number. A
 * sanctions check of a number finds nothing and reads as clean, so it must not
 * run; a typed name is screened, and the answer says that it is unconfirmed.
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
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import {
  capabilities, solutions, solutionSteps, transactions, users, walletReservations, wallets, walletTransactions, x402SettlementIntents,
} from "../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "name-gap-secret-at-least-32-chars-0000";
  process.env.ADMIN_SECRET ??= "name-gap-admin-secret-at-least-32-chars";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_bundle_subject_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_bundle_subject_placeholder";
  process.env.X402_RECEIVING_ADDRESS ??= "0x0000000000000000000000000000000000000001";
  process.env.X402_NETWORK ??= "base";
}

const settleSpy = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ valid: true, settlementId: "name-gap-settlement" })));
vi.mock("../lib/x402-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/x402-gateway.js")>()),
  isX402Configured: () => true,
  verifyX402PaymentOnly: async () => ({ valid: true, verified: { payload: {}, requirements: {} } }),
  settleX402Payment: settleSpy,
}));

const START = 1000;
const NO_NAME = "No name was found for the number that was sent, so nothing was screened or looked up";
const SKIPPED = { skipped: true, reason: NO_NAME, no_name: true };
const NARRATIVE = "risk-narrative-generate";
const NAME_CHECKS = ["lei-lookup", "gleif-l2-ubo-lookup", "sanctions-check", "adverse-media-check"];
const CLEAN = { is_sanctioned: false };
const TYPES = ["kyb-essentials", "kyb-complete", "invoice-verify"] as const;

/** The registers that take a name or a number in one field, with a number as customers write it. */
const REGISTERS: Record<string, string> = {
  de: "HRB 12345 B", at: "FN 93363 z", ie: "249885", es: "A15075062", ch: "CHE-123.456.789",
  us: "12-3456789", ca: "123456789RC0001", sg: "197200078R",
};

const BUILT = buildAllKybSolutions();
type Product = Pick<(typeof SOLUTIONS)[number], keyof (typeof BUILT)[number] & keyof (typeof SOLUTIONS)[number]>;
const HIRING = SOLUTIONS.find(({ slug }) => slug === "hr-candidate-screen")!;
/** The three Singapore bundles exist only in the database. Their steps are the American ones, with two differences. */
function productOf(type: (typeof TYPES)[number], country: string): Product {
  const product = BUILT.find(({ slug }) => slug === `${type}-${country === "sg" ? "us" : country}`)!;
  if (country !== "sg") return product;
  return {
    ...product,
    steps: product.steps.filter((step) => step.capabilitySlug !== "gleif-l2-ubo-lookup").map((step) => ({
      ...step,
      capabilitySlug: step.capabilitySlug.replace("us-company-data", "singapore-company-data"),
      inputMap: step.capabilitySlug === "invoice-validate" ? { invoice_data: "$input.invoice_data" } : step.inputMap,
    })),
  };
}
const registerOf = (product: Product) => product.steps[0]!.capabilitySlug;
const nameChecksOf = (product: Product) => product.steps.map((step) => step.capabilitySlug).filter((slug) => NAME_CHECKS.includes(slug));

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("a bundle whose register gives no name", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let userId = "", walletId = "", apiKey = "", solutionId = "", bundle = "";
  let stepSlugs: string[] = [];
  let answers: Record<string, Record<string, unknown>> = {};
  let calls: Record<string, unknown[]> = {};
  let failure = "";

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    const { registerCapability } = await import("../capabilities/index.js");
    const slugs = TYPES.flatMap((type) => Object.keys(REGISTERS).flatMap((country) => productOf(type, country).steps.map((step) => step.capabilitySlug)));
    for (const slug of new Set([...slugs, ...HIRING.steps.map((step) => step.capabilitySlug)])) {
      registerCapability(slug, async (input) => {
        (calls[slug] ??= []).push({ ...input });
        if (!answers[slug]) throw new Error(failure);
        return { output: answers[slug], provenance: { source: "test", fetched_at: new Date().toISOString() } };
      });
    }
    ({ app } = await import("../app.js"));
  }, 120_000);
  afterAll(async () => { await client.end(); });

  async function seed(product: Product, given: typeof answers, registerSays = "The register is closed.") {
    const { steps } = product;
    stepSlugs = steps.map((s) => s.capabilitySlug);
    failure = registerSays;
    [answers, calls] = [given, {}];
    settleSpy.mockClear();
    [userId, solutionId, bundle] = [randomUUID(), randomUUID(), `name-gap-${randomUUID().slice(0, 8)}`];
    apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(capabilities).values(stepSlugs.map((name) => ({
      slug: name, name, description: "Seeded by the name gap test.", category: "compliance", priceCents: 5,
      isActive: true, visible: true, lifecycleState: "active", avgLatencyMs: 50, inputSchema: { type: "object" }, outputSchema: { type: "object" },
    })));
    await db.insert(solutions).values({
      id: solutionId, slug: bundle, name: product.name, description: product.description, category: product.category, priceCents: product.priceCents,
      componentSumCents: product.componentSumCents, valueTier: product.valueTier, maintenanceLevel: product.maintenanceLevel, geography: product.geography,
      inputSchema: product.inputSchema, isActive: true, x402Enabled: true,
    });
    await db.insert(solutionSteps).values(steps.map((step) => ({ solutionId, ...step })));
    await db.insert(users).values({ id: userId, email: `name-gap-${userId}@example.test`, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) });
    const { openWallet } = await import("../lib/wallet-service.js");
    walletId = (await db.transaction((tx) => openWallet(tx, { userId, grantCents: START, type: "trial_credit", description: "name gap test" }))).id;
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
      method: "POST", headers: { "Content-Type": "application/json", "X-PAYMENT": `name-gap-${randomUUID()}` }, body: JSON.stringify(inputs),
    });
    return { status: res.status, body: await res.json() as any };
  };
  const balance = async () => (await db.select({ cents: wallets.balanceCents }).from(wallets).where(eq(wallets.id, walletId)))[0]!.cents;

  const nothingScreened = (product: Product, steps: Record<string, unknown>) => {
    for (const slug of nameChecksOf(product)) {
      expect(calls[slug], slug).toBeUndefined();
      expect(steps[slug], slug).toEqual(SKIPPED);
    }
  };

  describe.each(Object.entries(REGISTERS))("%s", (country, number) => {
    it.each(TYPES)("%s: a number the register does not know is not screened, and the run is free", async (type) => {
      const product = productOf(type, country);
      // Each check would answer "nothing found" if it were asked.
      await seed(product, Object.fromEntries(nameChecksOf(product).map((slug) => [slug, CLEAN])));
      const { result } = await byWallet({ company_name: number });
      nothingScreened(product, result.steps);
      expect(result).toMatchObject({ status: "failed", price_cents: 0, details: { charged: false } });
      expect(result.errors).toEqual(expect.arrayContaining([`${registerOf(product)}: The register is closed.`]));
      expect(calls[NARRATIVE]).toBeUndefined();
      expect(await balance()).toBe(START);

      const { status, body } = await byX402({ company_name: number });
      expect(status, JSON.stringify(body)).toBe(502);
      expect(body.error).toMatch(/No payment was taken\.$/);
      expect(settleSpy).not.toHaveBeenCalled();
      for (const slug of nameChecksOf(product)) expect(calls[slug], slug).toBeUndefined();
    }, 60_000);

    it("a register that answers without a name: nothing is screened, and the answer says so", async () => {
      const product = productOf("kyb-essentials", country);
      const checks = nameChecksOf(product);
      const price = await seed(product, { [registerOf(product)]: { status: "active" }, ...Object.fromEntries(checks.map((slug) => [slug, CLEAN])) });
      const errors = checks.map((slug) => `${slug}: ${NO_NAME}`);
      const { result, meta } = await byWallet({ company_name: number });
      nothingScreened(product, result.steps);
      expect(result).toMatchObject({ status: "partial", price_cents: price, details: { retryable: false } });
      expect([...result.errors].sort()).toEqual([...errors].sort());
      expect(meta.audit.refunded).toBe(false);
      expect(await balance()).toBe(START - price);

      const { status, body } = await byX402({ company_name: number });
      expect(status, JSON.stringify(body)).toBe(200);
      expect([...body.errors].sort()).toEqual([...errors].sort());
      nothingScreened(product, body.steps);
      expect(settleSpy).toHaveBeenCalledTimes(1);
    }, 60_000);

    it("a typed name is screened while the register is down, and marked as unconfirmed", async () => {
      const product = productOf("kyb-essentials", country);
      const checks = nameChecksOf(product);
      const price = await seed(product, Object.fromEntries(checks.map((slug) => [slug, CLEAN])));
      const answer = { ...CLEAN, checked_name: { value: "Example Trading", confirmed_by_register: false, note: "The register did not confirm this name. The check used the text as it was sent." } };
      const { result } = await byWallet({ company_name: "Example Trading" });
      const { status, body } = await byX402({ company_name: "Example Trading" });
      for (const slug of checks) {
        expect(calls[slug], slug).toEqual([1, 2].map(() => ({ [slug === "sanctions-check" ? "name" : "company_name"]: "Example Trading" })));
        expect(result.steps[slug], slug).toEqual(answer);
        expect(body.steps[slug], slug).toEqual(answer);
      }
      expect(result).toMatchObject({ status: "partial", price_cents: price, errors: [`${registerOf(product)}: The register is closed.`] });
      expect(await balance()).toBe(START - price);
      expect(status).toBe(200);
      expect(settleSpy).toHaveBeenCalledTimes(1);
    }, 60_000);

    it("the register's name is screened as before, without a remark", async () => {
      const product = productOf("kyb-essentials", country);
      await seed(product, { [registerOf(product)]: { company_name: "Example Trading Ltd" }, "sanctions-check": CLEAN, "lei-lookup": CLEAN });
      const { result } = await byWallet({ company_name: number });
      expect(calls["sanctions-check"]).toEqual([expect.objectContaining({ name: "Example Trading Ltd" })]);
      expect(result.steps["sanctions-check"]).toEqual(CLEAN);
      expect(result.errors ?? []).not.toEqual(expect.arrayContaining([expect.stringContaining(NO_NAME)]));
    }, 60_000);
  });

  it.each([
    "No Singapore company found for UEN 197200078R.",
    "Singapore registry lookup is currently rate-limited (data.gov.sg, HTTP 429). Please retry in a few seconds.",
    "The operation was aborted due to timeout",
    "The register answered for another UEN.",
  ])("whatever the register says, the number is not screened: %s", async (message) => {
    const product = productOf("kyb-complete", "sg");
    await seed(product, { "sanctions-check": CLEAN, "adverse-media-check": CLEAN }, message);
    const { result } = await byWallet({ company_name: "197200078R" });
    nothingScreened(product, result.steps);
    expect(result.price_cents).toBe(0);
  }, 60_000);

  it("a blank name in the register's answer is no name", async () => {
    const product = productOf("kyb-essentials", "sg");
    await seed(product, { "singapore-company-data": { company_name: " ", status: "active" }, "sanctions-check": CLEAN });
    nothingScreened(product, (await byWallet({ company_name: "197200078R" })).result.steps);
  }, 60_000);

  it("a résumé without a name says so for each screening", async () => {
    await seed(HIRING, { "resume-parse": { skills: ["welding"] }, "sanctions-check": CLEAN, "pep-check": CLEAN });
    const { result } = await byWallet({ resume_text: "Welder with ten years of experience." });
    for (const slug of ["sanctions-check", "pep-check"]) {
      expect(calls[slug], slug).toBeUndefined();
      expect(result.steps[slug], slug).toEqual({ skipped: true, reason: "No name was found, so nothing was screened or looked up", no_name: true });
    }
  }, 60_000);

  it.each(["3M", "1&1", "Forever 21", "4711", "1234567 Canada Inc.", "Acme Foods 197200078R"])("a name with digits is screened: %s", async (name) => {
    await seed(productOf("kyb-essentials", "sg"), { "sanctions-check": CLEAN });
    const { result } = await byWallet({ company_name: name });
    expect(calls["sanctions-check"]).toEqual([{ name }]);
    expect(result.steps["sanctions-check"].checked_name).toMatchObject({ value: name, confirmed_by_register: false });
  }, 60_000);

  it("an answer that is only an error gets no remark, and is not charged", async () => {
    const closed = { error: "The list is closed", status: 503 };
    await seed(productOf("kyb-essentials", "sg"), { "sanctions-check": closed });
    const { result } = await byWallet({ company_name: "Example Trading" });
    expect(calls["sanctions-check"]).toHaveLength(1);
    expect(result.steps["sanctions-check"]).toEqual(closed);
    expect(result.price_cents).toBe(0);
  }, 60_000);

  it("the risk summary is told which checks had no name, when another check answered", async () => {
    const product = productOf("kyb-complete", "de");
    const price = await seed(product, { "ssl-check": { valid: true }, [NARRATIVE]: { risk_level: "medium" } });
    const { result } = await byWallet({ company_name: "HRB 12345", domain: "example.com" });
    const [given] = calls[NARRATIVE] as Array<{ check_results: Record<string, unknown> }>;
    for (const slug of nameChecksOf(product)) expect(given!.check_results[slug], slug).toEqual(SKIPPED);
    expect(result).toMatchObject({ status: "partial", price_cents: price });
  }, 60_000);
});
