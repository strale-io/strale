/**
 * A bundle takes the name it screens from the register. When the register gives
 * none, the text the caller typed is all there is, and it can be a number. A
 * sanctions check of a number finds nothing and reads as clean, so it must not
 * run; a typed name is screened, and the answer says that it is unconfirmed.
 *
 * Real routes, the production steps and a real database. Every tool is a stub
 * that fails unless a test gives it an answer, and so is the facilitator.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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

const modelReply = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@anthropic-ai/sdk")>()),
  default: class { messages = { create: modelReply }; },
}));

const START = 1000;
const NO_NAME = "The text that was sent has a number in it and no clear company name, so nothing was screened or looked up. " +
  "Send the registered name with its legal form and without a register number. If the number is part of the name and the name is still not used, check that name with sanctions-check";
const NO_NAME_AT_ALL = "No name was found, so nothing was screened or looked up. Send the registered name of the company";
const NO_PERSON_NAME = "No name was found, so nothing was screened or looked up. Send a resume that has the person's name in it, or check the name with sanctions-check and pep-check";
const SKIPPED = { skipped: true, reason: NO_NAME, no_name: true };
const NARRATIVE = "risk-narrative-generate";
const NAME_CHECKS = ["lei-lookup", "gleif-l2-ubo-lookup", "sanctions-check", "adverse-media-check"];
const CLEAN = { is_sanctioned: false };
/** Runs the real summary tool, with a stubbed model. */
const REAL = {};
const TYPES = ["kyb-essentials", "kyb-complete", "invoice-verify"] as const;

/** The registers that take a name or a number in one field, with a number as customers write it. */
const REGISTERS: Record<string, string> = {
  de: "HRB 12345 B", at: "FN 93363 z", ie: "249885", es: "A15075062", ch: "CHE-123.456.789",
  us: "12-3456789", ca: "123456789RC0001", sg: "197200078R",
};

/** What a register answers when it finds the company. Singapore's tool names it in other fields until PR 1319 is in. */
const FOUND: Record<string, Record<string, unknown>> = { sg: { uen: "197200078R", entity_name: "Example Trading Ltd", legal_name: "Example Trading Ltd" } };
const recordOf = (country: string) => FOUND[country] ?? { company_name: "Example Trading Ltd" };

const BUILT = buildAllKybSolutions();
type Product = Pick<(typeof SOLUTIONS)[number], keyof (typeof BUILT)[number] & keyof (typeof SOLUTIONS)[number]>;
const HIRING = SOLUTIONS.find(({ slug }) => slug === "hr-candidate-screen")!;
const SWEDEN = SOLUTIONS.find(({ slug }) => slug === "kyc-sweden")!;
/** The bundles that screen the people a register lists. */
const OFFICER_BUNDLES = BUILT.filter(({ steps }) => steps.some(({ capabilitySlug }) => capabilitySlug === "officer-pep-screen"));
const NO_PEOPLE = "The register gave no names of the people who run the company, so nobody was screened. " +
  "Look up who runs the company, and check each person with pep-check";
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
  let client402 = 0;
  let parseAbrResponse: typeof import("../capabilities/au-company-data.js").parseAbrResponse;

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    const { getDirectExecutor, registerCapability } = await import("../capabilities/index.js");
    await import("../capabilities/risk-narrative-generate.js");
    // Loaded before the stubs below take its place: importing a tool registers it.
    ({ parseAbrResponse } = await import("../capabilities/au-company-data.js"));
    const realNarrative = getDirectExecutor(NARRATIVE)!;
    const slugs = TYPES.flatMap((type) => Object.keys(REGISTERS).flatMap((country) => productOf(type, country).steps.map((step) => step.capabilitySlug)));
    for (const slug of new Set([...slugs, "au-company-data", ...[HIRING, SWEDEN, ...OFFICER_BUNDLES].flatMap(({ steps }) => steps.map((step) => step.capabilitySlug))])) {
      registerCapability(slug, async (input) => {
        (calls[slug] ??= []).push({ ...input });
        if (answers[slug] === REAL) return realNarrative(input);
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
    // Each call from its own documentation address, or the limit per caller stops the later ones.
    const res = await app.request(`http://localhost/x402/solutions/${bundle}`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": `203.0.113.${client402++ % 250}, 198.51.100.1`, "X-PAYMENT": `name-gap-${randomUUID()}` }, body: JSON.stringify(inputs),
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

    if (country === "sg") it("a name in other fields of the register's answer is not found yet, so the number is not screened", async () => {
      const product = productOf("kyb-essentials", country);
      await seed(product, { [registerOf(product)]: recordOf(country), "sanctions-check": CLEAN, "lei-lookup": CLEAN });
      nothingScreened(product, (await byWallet({ company_name: number })).result.steps);
    }, 60_000);

    else it("the register's name is screened as before, without a remark", async () => {
      const product = productOf("kyb-essentials", country);
      await seed(product, { [registerOf(product)]: recordOf(country), "sanctions-check": CLEAN, "lei-lookup": CLEAN });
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

  it.each<[string, Product, Record<string, Record<string, unknown>>, object, string[], string]>([
    ["a résumé without a name", HIRING, { "resume-parse": { skills: ["welding"] } }, { resume_text: "Welder with ten years of experience." }, ["sanctions-check", "pep-check"], NO_PERSON_NAME],
    ["a register that takes only a number, and gives no name", SWEDEN, { "swedish-company-data": { status: "active" } }, { org_number: "5560000000" }, ["sanctions-check", "adverse-media-check"], NO_NAME_AT_ALL],
  ])("%s: each screening is listed as not done, on both rails, at the same price", async (_label, product, given, inputs, checks, reason) => {
    const price = await seed(product, { ...given, ...Object.fromEntries(checks.map((slug) => [slug, CLEAN])) });
    const { result } = await byWallet(inputs);
    const { status, body } = await byX402(inputs);
    for (const slug of checks) {
      expect(calls[slug], slug).toBeUndefined();
      for (const steps of [result.steps, body.steps]) expect(steps[slug], slug).toEqual({ skipped: true, reason, no_name: true });
    }
    for (const errors of [result.errors, body.errors]) expect(errors).toEqual(expect.arrayContaining(checks.map((slug) => `${slug}: ${reason}`)));
    expect(result).toMatchObject({ status: "partial", price_cents: price });
    expect([await balance(), status, settleSpy.mock.calls.length]).toEqual([START - price, 200, 1]);
  }, 60_000);

  it("a list of people that the caller sent reaches the officer check as a list, marked as unconfirmed", async () => {
    const product = BUILT.find(({ slug }) => slug === "kyb-complete-de")!;
    const directors = [{ name: "Alex Example", role: "director" }, "Studio 54321"];
    await seed(product, { "officer-pep-screen": { any_pep: false } });
    const inputs = { company_name: "HRB 12345", directors };
    const { result } = await byWallet(inputs);
    const { body } = await byX402(inputs);
    expect(calls["officer-pep-screen"]).toHaveLength(2);
    for (const call of calls["officer-pep-screen"]!) expect(call).toMatchObject({ officers: directors });
    for (const steps of [result.steps, body.steps]) {
      expect(steps["officer-pep-screen"]).toEqual({ any_pep: false, checked_name: {
        value: directors, confirmed_by_register: false, note: "The register did not confirm these people. The check used the list as it was sent.",
      } });
    }
    nothingScreened(product, result.steps);
  }, 60_000);

  it("a list in the place of the company's name does not get around the rule for numbers", async () => {
    const product = productOf("kyb-essentials", "de");
    await seed(product, Object.fromEntries(nameChecksOf(product).map((slug) => [slug, CLEAN])));
    const { result } = await byWallet({ company_name: ["HRB 12345"] });
    nothingScreened(product, result.steps);
  }, 60_000);

  it("the Australian register gives no name: the word that stood there before is not screened", async () => {
    const product = BUILT.find(({ slug }) => slug === "kyb-essentials-au")!;
    const register = parseAbrResponse("<response><businessEntity200506><ABN><identifierValue>51824753556</identifierValue></ABN>" +
      "<entityStatus><entityStatusCode>Active</entityStatusCode></entityStatus></businessEntity200506></response>");
    const price = await seed(product, { "au-company-data": register, "sanctions-check": CLEAN, "lei-lookup": CLEAN });
    const { result } = await byWallet({ abn: "51824753556" });
    expect(calls["sanctions-check"]).toBeUndefined();
    expect(result.steps["sanctions-check"]).toMatchObject({ skipped: true, no_name: true });
    expect(result).toMatchObject({ status: "partial", price_cents: price });
  }, 60_000);

  it("a check that runs on another value than the missing name does not claim a name", async () => {
    const product = BUILT.find(({ slug }) => slug === "kyb-essentials-no")!;
    const steps = product.steps.map((step) => step.capabilitySlug === "lei-lookup" ? { ...step, inputMap: { ...step.inputMap, lei: "$input.lei" } } : step);
    await seed({ ...product, steps }, { [registerOf(product)]: { status: "active" }, "lei-lookup": { found: true } });
    const { result } = await byWallet({ org_number: "000000000", lei: "EXAMPLE" });
    expect(calls["lei-lookup"]).toHaveLength(1);
    expect(result.steps["lei-lookup"]).toEqual({ found: true });
  }, 60_000);

  it("covers the seven countries whose register lists the people", () => {
    expect(OFFICER_BUNDLES.map(({ slug }) => slug).sort()).toEqual(["at", "de", "es", "fr", "gr", "no", "uk"].map((c) => `kyb-complete-${c}`));
  });
  describe.each(OFFICER_BUNDLES.map((product) => [product.slug, product] as const))("%s, when the register names no people", (_slug, product) => {
    it.each([["an empty list", []], ["no list", undefined]])("says that nobody was screened, and is at least medium: %s", async (_label, people) => {
      vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
      modelReply.mockReset();
      modelReply.mockResolvedValue({
        stop_reason: "end_turn", model: "resolved-model", usage: { input_tokens: 1, output_tokens: 1 },
        content: [{ type: "text", text: JSON.stringify({ risk_level: "none", risk_score: 0, summary: "No PEP matches.", flags: [], passed_checks: [], data_sources_consulted: [] }) }],
      });
      const officers = product.steps.find(({ capabilitySlug }) => capabilitySlug === "officer-pep-screen")!;
      const field = officers.inputMap.officers!.replace("$steps[0].", "");
      const others = product.steps.filter((step) => step !== product.steps[0] && step !== officers).map(({ capabilitySlug }) => [capabilitySlug, CLEAN]);
      const price = await seed(product, {
        [registerOf(product)]: { company_name: "Example Trading Ltd", status: "active", ...(people && { [field]: people }) },
        ...Object.fromEntries(others), "officer-pep-screen": { any_pep: false }, [NARRATIVE]: REAL,
      });
      const inputs = { ...product.exampleInput, contact_name: undefined, domain: "example.com" };
      const { result } = await byWallet(inputs);
      const { status, body } = await byX402(inputs);
      vi.unstubAllEnvs();
      expect(calls["officer-pep-screen"]).toBeUndefined();
      expect(modelReply).toHaveBeenCalledTimes(2);
      for (const { steps, errors } of [result, body]) {
        expect(steps["officer-pep-screen"]).toEqual({ skipped: true, reason: NO_PEOPLE, no_name: true });
        expect(errors).toEqual([`officer-pep-screen: ${NO_PEOPLE}`]);
        expect(steps[NARRATIVE]).toMatchObject({ risk_level: "medium", risk_score: 50 });
        expect(steps[NARRATIVE].summary).not.toContain("No PEP matches");
      }
      expect(result).toMatchObject({ status: "partial", price_cents: price });
      expect(status).toBe(200);
    }, 60_000);
  });

  it.each(["3M", "1&1", "Forever 21", "4711", "1234567 Canada Inc."])("a name with digits is screened: %s", async (name) => {
    await seed(productOf("kyb-essentials", "sg"), { "sanctions-check": CLEAN });
    const { result } = await byWallet({ company_name: name });
    expect(calls["sanctions-check"]).toEqual([{ name }]);
    expect(result.steps["sanctions-check"].checked_name).toMatchObject({ value: name, confirmed_by_register: false });
  }, 60_000);

  it.each(["N/A", "Unknown", "-", "NA", "TBD", "k.A.", "not provided", "unknown company", "company name", "nil", "{{company_name}}"])("a word that stands for no name is not screened: %s", async (typed) => {
    const product = productOf("kyb-essentials", "ie");
    await seed(product, { "sanctions-check": CLEAN, "lei-lookup": CLEAN });
    const { result } = await byWallet({ company_name: typed });
    for (const slug of nameChecksOf(product)) {
      expect(calls[slug], slug).toBeUndefined();
      expect(result.steps[slug], slug).toEqual({ skipped: true, reason: NO_NAME_AT_ALL, no_name: true });
    }
    expect(result.price_cents).toBe(0);
    expect(await balance()).toBe(START);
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

  const AS_SENT = "The register did not confirm this name. The check used the text as it was sent.";
  const WITHOUT_NUMBER = "The register did not confirm this name. Only part of the text that was sent was checked; a number was left out.";
  it.each<[string, string, string]>([
    ["HRB 6684 Siemens AG", "Siemens AG", WITHOUT_NUMBER],
    ["Siemens AG HRB 6684", "Siemens AG", WITHOUT_NUMBER],
    ["HRB 12345 Deutsche Bank AG", "Deutsche Bank AG", WITHOUT_NUMBER],
    ["HRB 12345 Müller GmbH", "Müller GmbH", WITHOUT_NUMBER],
    ["Acme GmbH HRB 1234", "Acme GmbH", WITHOUT_NUMBER],
    ["GSR 2000 Beteiligungs GmbH", "GSR 2000 Beteiligungs GmbH", AS_SENT],
    ["Novartis AG CHE-103.867.266", "Novartis AG", WITHOUT_NUMBER],
    ["Apple Inc EIN 94-2404110", "Apple Inc", WITHOUT_NUMBER],
    ["SAP SE, USt-ID DE143454214", "SAP SE", WITHOUT_NUMBER],
    ["Siemens\u200B AG", "Siemens AG", AS_SENT],
    // The number may be a part of the name, so nothing is left out.
    ["11880 Solutions AG", "11880 Solutions AG", AS_SENT],
    ["Studio 54321 GmbH", "Studio 54321 GmbH", AS_SENT],
    ["Example Funding Trust 2006-12", "Example Funding Trust 2006-12", AS_SENT],
  ])("a name beside a register number is screened, on both rails: %s", async (typed, name, note) => {
    const price = await seed(productOf("kyb-essentials", "de"), { "sanctions-check": CLEAN });
    const { result } = await byWallet({ company_name: typed });
    const { status, body } = await byX402({ company_name: typed });
    expect(calls["sanctions-check"]).toEqual([{ name }, { name }]);
    for (const steps of [result.steps, body.steps]) {
      expect(steps["sanctions-check"]).toEqual({ ...CLEAN, checked_name: { value: name, confirmed_by_register: false, note } });
    }
    expect([result.price_cents, status, settleSpy.mock.calls.length]).toEqual([price, 200, 1]);
  }, 60_000);

  it.each([
    ["de", "SC123456"], ["de", "FN 93363 z, Handelsgericht Wien"], ["de", "HRB Nr. 12345"], ["de", "München HRB 12345"], ["at", "HRB 12345"],
    ["us", "UEN197200078R"], ["ie", "Reg. No. 249885"], ["de", "VR 12345"], ["at", "FN 93363"],
    ["de", "HRB 12345, USt-IdNr. DE129273398"], ["de", "DE129273398 HRB 12345"], ["de", "HRB 12345 / HRA 54321"], ["ie", "Company No. 5"], ["us", "CIK 1750"],
    // What the register takes as a number, however short, and words for a type of company.
    ["ca", "1007"], ["us", "2488"], ["at", "123 a"], ["de", "VR 201 Köln"], ["us", "Domestic Limited Liability Company 1234567"],
    ["ie", "Designated Activity Company 249885"], ["sg", "Exempt Private Company Limited by Shares 197200078R"],
    ["ch", "MWST-Nr. CHE-123.456.789"], ["at", "UID-Nr. ATU12345678"], ["de", "HRB 12345 Germany"], ["de", "VR 4711 Amtsgericht Köln"], ["sg", "197200078R (Singapore)"],
    // Labels, courts and places that no list has to know.
    ["sg", "Unique Entity Number 197200078R"], ["sg", "Unique Entity Number (UEN): 197200078R"], ["us", "Federal Tax ID 94-2404110"], ["us", "Taxpayer ID: 94-2404110"],
    ["us", "CIK 320193, EIN 94-2404110"], ["ca", "GST/HST 847871746RT0001"], ["ca", "Numéro d'entreprise 847871746"], ["ca", "Ontario Corporation Number 1234567"],
    ["ch", "Unternehmens-Identifikationsnummer CHE-105.909.036"], ["ch", "CHE-105.909.036 Zürich"], ["at", "FN 93363z, HG Wien, UID ATU14189108"], ["at", "FB-Nr. 93363z"],
    ["at", "Firmenbuchnummer 1234a"], ["ie", "249885 Ireland"], ["es", "CIF núm. A39000013"], ["es", "CIF A39000013, Madrid"], ["de", "AG Hagen HRB 6684"],
    ["de", "Eingetragen beim Amtsgericht München unter HRB 6684"], ["de", "Amtsgericht München · HRB 6684"], ["de", "HRB 6684."], ["de", "\u202AHRB 6684\u202C"],
    ["de", "RCS Paris B 542 051 180"],
    // A name may stand here, but it is not clear which words are the name.
    ["de", "HRB 12345 Acme Holding"], ["de", "HRB 12345 Max Mustermann"], ["de", "HRB 12345 GmbH"], ["sg", "Acme Foods 197200078R"],
  ])("a number without a clear name is not screened, and the run is free on both rails: %s, %s", async (country, typed) => {
    const product = productOf("kyb-essentials", country);
    await seed(product, Object.fromEntries(nameChecksOf(product).map((slug) => [slug, CLEAN])));
    const { result } = await byWallet({ company_name: typed });
    const { status, body } = await byX402({ company_name: typed });
    nothingScreened(product, result.steps);
    expect(result).toMatchObject({ status: "failed", price_cents: 0, details: { charged: false } });
    expect(await balance()).toBe(START);
    expect(status, JSON.stringify(body)).toBe(502);
    expect(settleSpy).not.toHaveBeenCalled();
  }, 60_000);

  describe("the risk summary of kyb-complete-de, from the real tool", () => {
    const REGISTERED = { "german-company-data": { company_name: "Example Trading GmbH", status: "active", directors: [{ name: "Alex Example" }] } };
    const ALL_CLEAN = {
      "lei-lookup": { found: true }, "gleif-l2-ubo-lookup": { found: true }, "sanctions-check": CLEAN, "adverse-media-check": { risk_level: "low" },
      "domain-reputation": { risk_level: "low" }, "whois-lookup": { registrar: "Example" }, "ssl-check": { valid: true }, "dns-lookup": { a: ["192.0.2.1"] },
      "officer-pep-screen": { any_pep: false, all_people_screened: true }, [NARRATIVE]: REAL,
    };
    const PASSED = [
      "german company data", "lei lookup", "gleif l2 ubo lookup", "sanctions check", "adverse media check", "domain reputation", "whois lookup", "ssl check", "dns lookup", "officer pep screen",
    ];
    const answer = (passed_checks: string[], more: object = {}) => modelReply.mockResolvedValueOnce({
      stop_reason: "end_turn", model: "resolved-model", usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: "text", text: JSON.stringify({
        risk_level: "none", risk_score: 0, summary: "No risk indicators found in the sources consulted.", flags: [], passed_checks, checks_performed: 10, data_sources_consulted: [], ...more,
      }) }],
    });
    beforeEach(() => { modelReply.mockReset(); vi.stubEnv("ANTHROPIC_API_KEY", "test-key"); });
    afterEach(() => { vi.unstubAllEnvs(); });

    it("a clean run without contact details stays clean, and the checks that did not run are named", async () => {
      await seed(productOf("kyb-complete", "de"), { ...REGISTERED, ...ALL_CLEAN });
      answer(["sanctions-check", "Officer PEP check", "officer-pep-screen"]);
      const { result } = await byWallet({ company_name: "Example Trading GmbH", domain: "example.com" });
      expect(result.steps["pep-check"]).toMatchObject({ skipped: true });
      expect(result.steps[NARRATIVE]).toMatchObject({
        risk_level: "none", risk_score: 0, flags: [],
        summary: "Each of the 10 answered checks passed for entity verification. No risk indicators found in the sources consulted. These checks did not run: vat validate, pep check, email validate.",
      });
      expect([...result.steps[NARRATIVE].passed_checks].sort()).toEqual([...PASSED].sort());
    }, 60_000);

    it("what the model writes about the contact person, whom nobody checked, is not passed on", async () => {
      await seed(productOf("kyb-complete", "de"), { ...REGISTERED, ...ALL_CLEAN });
      modelReply.mockResolvedValueOnce({
        stop_reason: "end_turn", model: "resolved-model", usage: { input_tokens: 1, output_tokens: 1 },
        content: [{ type: "text", text: JSON.stringify({
          risk_level: "none", risk_score: 0, summary: "No matches on sanctions or PEP lists.", passed_checks: ["pep-check", "sanctions-check"], data_sources_consulted: [],
          flags: [{ severity: "info", finding: "PEP screening of the contact person found no match.", source_check: "pep-check" }],
        }) }],
      });
      const { result } = await byWallet({ company_name: "Example Trading GmbH", domain: "example.com" });
      expect(result.steps[NARRATIVE]).toMatchObject({ risk_level: "none", flags: [] });
      expect(result.steps[NARRATIVE].passed_checks).not.toContain("pep check");
      expect(result.steps[NARRATIVE].summary).toMatch(/^Each of the \d+ answered checks passed for entity verification\./);
    }, 60_000);

    it("a finding that mentions the check that did not run is kept, with its level", async () => {
      await seed(productOf("kyb-complete", "de"), { ...REGISTERED, ...ALL_CLEAN, "adverse-media-check": { risk_level: "high", total_hits: 7 } });
      const flags = [
        { severity: "high", finding: "Seven reports link the company to a politically exposed person.", source_check: "adverse-media-check" },
        { severity: "medium", finding: "The domain is five days old.", source_check: "whois-lookup", recommendation: "Run a PEP check on the contact person." },
      ];
      answer([], { risk_level: "high", risk_score: 80, flags });
      const { result } = await byWallet({ company_name: "Example Trading GmbH", domain: "example.com" });
      expect(result.steps[NARRATIVE]).toMatchObject({ risk_level: "high", risk_score: 80, flags });
      expect(result.steps[NARRATIVE].summary).toMatch(/^2 of the 10 answered checks flagged issues/);
      expect(result.steps[NARRATIVE].passed_checks).toHaveLength(8);
    }, 60_000);

    it("a number the register does not know is medium, not critical, when the domain is clean", async () => {
      await seed(productOf("kyb-complete", "de"), ALL_CLEAN);
      answer(["sanctions-check"]);
      const { result } = await byWallet({ company_name: "HRB 12345 B", domain: "example.com" });
      expect(result.steps[NARRATIVE]).toMatchObject({ risk_level: "medium", risk_score: 50 });
      expect(result.steps[NARRATIVE].summary).toMatch(/^The entity verification is not complete: \d+ of \d+ checks gave an answer\./);
      expect(result.steps[NARRATIVE].summary).not.toMatch(/passed|No risk/);
      expect(result.steps[NARRATIVE].summary).toContain("so these checks did not run: lei lookup, gleif l2 ubo lookup, sanctions check, adverse media check, officer pep screen.");
    }, 60_000);

    it("checks of a name the register did not confirm are not passed ones, whatever the model writes", async () => {
      await seed(productOf("kyb-complete", "de"), ALL_CLEAN);
      answer(["sanctions-check", "lei-lookup", "adverse-media-check"], { summary: "No matches on sanctions lists. No risk indicators found." });
      const { result } = await byWallet({ company_name: "Example Trading GmbH", domain: "example.com" });
      expect(result.steps["sanctions-check"].checked_name).toMatchObject({ confirmed_by_register: false });
      const { risk_level, summary, passed_checks } = result.steps[NARRATIVE];
      expect(risk_level).toBe("medium");
      expect(summary).toMatch(/^The entity verification is not complete: \d+ of \d+ checks gave an answer\./);
      expect(summary).not.toMatch(/passed|No risk|No matches/);
      expect([...passed_checks].sort()).toEqual(["dns lookup", "domain reputation", "ssl check", "whois lookup"]);
    }, 60_000);

    it("a sanctions match is still critical, with the same checks not run", async () => {
      await seed(productOf("kyb-complete", "de"), { ...REGISTERED, ...ALL_CLEAN, "sanctions-check": { is_sanctioned: true } });
      vi.stubEnv("ANTHROPIC_API_KEY", "");
      const { result } = await byWallet({ company_name: "Example Trading GmbH", domain: "example.com" });
      expect(result.steps[NARRATIVE]).toMatchObject({ risk_level: "critical", risk_score: 90 });
      expect(result.steps[NARRATIVE].summary).toMatch(/^1 of the \d+ answered checks flagged issues/);
    }, 60_000);
  });
});
