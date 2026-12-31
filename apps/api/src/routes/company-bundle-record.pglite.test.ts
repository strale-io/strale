/**
 * A company check is sold on the company record. When the register gives none
 * (it is down, or it does not know the number), the other checks cannot carry
 * the bundle's price: the run stops, the buyer reads why, and pays nothing on
 * either rail.
 *
 * Every bundle on the catalogue whose first step is a company register, through
 * the real wallet and x402 routes on the real schema. Every tool is a stub that
 * answers; the registers do what each test says. No network.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import { Hono } from "hono";
import type { PGlite } from "@electric-sql/pglite";
import * as schema from "../db/schema.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { requestContext } from "../middleware/request-context.js";
import type { AppEnv } from "../types.js";
import { realSchemaDb } from "../test-helpers/real-schema-pglite.js";
import { BUNDLES_WITHOUT_RECORD_GATE, SOLUTIONS } from "../db/solution-catalogue.js";
import { COMPANY_RECORD_FIELD, NO_COMPANY_RECORD, buildAllKybSolutions } from "../db/kyb-solution-builders.js";

const held = vi.hoisted(() => ({ db: null as unknown }));
const CLAIM = vi.hoisted(() => "44444444-4444-4444-4444-444444444444");
vi.mock("../db/index.js", () => ({ getDb: () => held.db }));
vi.mock("../capabilities/guarded-executor.js", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  assertGuardedAllow: async () => undefined,
}));
vi.mock("../lib/x402-gateway.js", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  verifyX402PaymentOnly: async () => ({ valid: true, verified: { payload: {}, requirements: {} } }),
  extractPayerAddress: () => null,
}));
vi.mock("../lib/x402-payment-claims.js", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  claimX402Payment: async () => CLAIM,
  findCachedX402Response: async () => null,
  beginX402Execution: async () => undefined,
  releaseX402Claim: async () => undefined,
  x402PaymentBoundElsewhere: () => false,
}));
// The Swiss tool registers a chain of sources, which would come before its stub.
vi.mock("../lib/data-provider.js", async (original) => ({ ...(await original<Record<string, unknown>>()), registerChain: () => undefined }));
// More calls a second than one key may make.
vi.mock("../lib/rate-limit.js", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  rateLimitByKey: () => async (_c: unknown, next: () => Promise<void>) => next(),
}));
const settle = vi.hoisted(() => vi.fn(async () => ({ valid: true, settlementId: "0xplaceholder" })));
vi.mock("../lib/x402-settle.js", () => ({ settleX402Execution: settle }));

process.env.EUR_USD_RATE = "1.08";
process.env.X402_NETWORK = "base-sepolia";
process.env.X402_WALLET_ADDRESS = "0x2222222222222222222222222222222222222222";

const { getExecutor, registerCapability } = await import("../capabilities/index.js");
const REAL: Record<string, NonNullable<ReturnType<typeof getExecutor>>> = {};
const REGISTERS = ["swedish", "au", "greek", "norwegian", "danish", "canadian", "uk"].map((c) => `${c}-company-data`);
for (const slug of [...REGISTERS, "beneficial-ownership-lookup"]) {
  await import(`../capabilities/${slug}.ts`);
  REAL[slug] = getExecutor(slug)!;
}
const realTool = async (slug: string, input: Record<string, unknown>) => (await REAL[slug](input)).output;
// These tell a number from a name in one field (lib/typed-register-number.ts).
for (const country of ["german", "austrian", "irish", "spanish", "us", "singapore"]) await import(`../capabilities/${country}-company-data.ts`);
await import("../capabilities/providers/swiss-company-data.js");
process.env.ABN_LOOKUP_GUID ??= "test";
process.env.COMPANIES_HOUSE_API_KEY ??= "test";
process.env.GEMI_API_KEY ??= "test";
const { __resetX402CacheForTests, x402GatewayV2 } = await import("./x402-gateway-v2.js");
const { solutionExecuteRoute } = await import("./solution-execute.js");

const KEY = "sk_live_" + "cd".repeat(32);
const app = new Hono<AppEnv>()
  .use("*", requestContext())
  .route("/v1/solutions", solutionExecuteRoute)
  .route("/x402", x402GatewayV2);

const CATALOGUE = [...SOLUTIONS, ...buildAllKybSolutions()];
type Bundle = (typeof CATALOGUE)[number];
const firstStep = (b: Bundle) => [...b.steps].sort((x, y) => x.stepOrder - y.stepOrder)[0];
const isRegister = (slug: string) => slug.endsWith("-company-data");

const SEEDED = CATALOGUE.filter((b) => isRegister(firstStep(b).capabilitySlug));
/** All but the ones that start with a register and have no gate, each with its reason there. */
const BUNDLES = SEEDED.filter((b) => !BUNDLES_WITHOUT_RECORD_GATE.has(b.slug));
const bundle = (slug: string) => SEEDED.find((b) => b.slug === slug)!;

const VALUES: Record<string, unknown> = {
  address: "Example Street 1, 111 22 Stockholm",
  sender_email: "billing@example.com",
  sender_url: "https://example.com",
  invoice_data: { invoice_number: "1", total: 100 },
  contact_name: "Example Person",
  contact_email: "person@example.com",
  domain: "example.com",
  iban: "SE3550000000054910000003",
  bic: "ESSESESS",
  vat_number: "SE556012579001",
};
const schemaOf = (b: Bundle) => b.inputSchema as { properties: Record<string, unknown>; required?: string[] };
const inputsFor = (b: Bundle, fields: string[]) =>
  Object.fromEntries(fields.map((f) => [f, (b.exampleInput as Record<string, unknown>)?.[f] ?? VALUES[f] ?? "Example"]));
const VARIANTS: Array<[string, (b: Bundle) => Record<string, unknown>]> = [
  ["required inputs only", (b) => inputsFor(b, schemaOf(b).required ?? [])],
  ["every declared input", (b) => inputsFor(b, Object.keys(schemaOf(b).properties))],
  ["every declared input and a VAT number", (b) => inputsFor(b, [...Object.keys(schemaOf(b).properties), "vat_number"])],
];

let pg: PGlite;
/** What a register does when it is called. */
const down = (): never => {
  throw new Error("The register is not answering.");
};
type Answer = Record<string, unknown>;
let register: (slug: string, input: Answer) => Answer | Promise<Answer> = down;
/** What the owners tool does when it is called. */
const checked = (): Answer => ({ checked: true });
let owners: (input: Answer) => Answer | Promise<Answer> = checked;
let ran: string[] = [];
/** The name each check was given to look for, by step, in the order they ran. */
let lookedFor: Array<[slug: string, name: unknown]> = [];
const noNetwork = async (..._request: unknown[]): Promise<Response> => {
  throw new Error("no network in this test");
};
const network = vi.fn(noNetwork);

beforeAll(async () => {
  pg = await realSchemaDb();
  const db = drizzle(pg, { schema });
  type Raw = { execute: (q: never) => Promise<{ rows: unknown }> };
  // postgres-js hands back the rows themselves, PGlite an object around them.
  const unwrap = <T extends object>(d: T): T => {
    const execute = (d as unknown as Raw).execute.bind(d);
    return Object.assign(d, { execute: async (q: never) => (await execute(q)).rows });
  };
  const transaction = db.transaction.bind(db);
  held.db = Object.assign(unwrap(db), {
    transaction: (run: (tx: unknown) => Promise<unknown>) => transaction((tx) => run(unwrap(tx))),
  });
  vi.stubGlobal("fetch", network);

  for (const slug of new Set(SEEDED.flatMap((b) => b.steps.map((s) => s.capabilitySlug)))) {
    registerCapability(slug, async (input) => {
      ran.push(slug);
      if (!isRegister(slug) && ("name" in input || "company_name" in input)) lookedFor.push([slug, input.name ?? input.company_name]);
      const output = isRegister(slug) ? await register(slug, input) : slug === "beneficial-ownership-lookup" ? await owners(input) : checked();
      return { output, provenance: { source: "test", fetched_at: new Date().toISOString(), ...(isRegister(slug) && { attribution: "Source: Example Register" }) } };
    });
    await pg.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, is_active, visible,
                                 x402_enabled, marketplace_eligible, lifecycle_state)
       VALUES ($1, $1, 'd', 'compliance', '{"type":"object","properties":{}}', '{"type":"object","properties":{}}', 20, true, true, true, true, 'active')`,
      [slug],
    );
  }
  const { rows } = await pg.query<{ id: string }>(
    `INSERT INTO users (email, api_key_hash, key_prefix, max_spend_per_hour_cents) VALUES ('buyer@example.com', $1, $2, 1000000) RETURNING id`,
    [hashApiKey(KEY), getKeyPrefix(KEY)],
  );
  await pg.query(`INSERT INTO wallets (user_id, balance_cents) VALUES ($1, 1000)`, [rows[0].id]);
  for (const b of SEEDED) {
    const { rows: made } = await pg.query<{ id: string }>(
      `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier, maintenance_level,
                              geography, input_schema, example_input, example_output, is_active, x402_enabled)
       VALUES ($1, $1, 'd', $2, $3, $4, 'compliance', 'low', 'nordic', $5, '{}', '{}', true, true) RETURNING id`,
      [b.slug, b.category, b.priceCents, b.componentSumCents, JSON.stringify(b.inputSchema)],
    );
    for (const s of b.steps) {
      const gate = (s as { gateCondition?: unknown }).gateCondition;
      await pg.query(
        `INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map, gate_condition)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [made[0].id, s.capabilitySlug, s.stepOrder, s.canParallel, s.parallelGroup, JSON.stringify(s.inputMap), gate ? JSON.stringify(gate) : null],
      );
    }
  }
}, 120_000);

beforeEach(() => {
  __resetX402CacheForTests();
  ran = [];
  lookedFor = [];
  network.mockReset().mockImplementation(noNetwork);
  register = down;
  owners = checked;
});

const post = (path: string, body: unknown, headers: Record<string, string>) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

interface WalletAnswer {
  http: number;
  spent: number;
  result: { status: string; price_cents: number; errors?: string[]; steps: Record<string, unknown>; gated?: { reason: string; charged: boolean } };
}
async function byWallet(b: Bundle, inputs: Record<string, unknown>): Promise<WalletAnswer> {
  await pg.query(`UPDATE wallets SET balance_cents = 1000`);
  const res = await post(`/v1/solutions/${b.slug}/execute`, { inputs, max_price_cents: 1000 }, { authorization: `Bearer ${KEY}` });
  const body = (await res.json()) as Record<string, unknown>;
  if (!body.result) throw new Error(`${b.slug}: HTTP ${res.status} ${JSON.stringify(body).slice(0, 400)}`);
  const { rows } = await pg.query<{ balance_cents: number }>(`SELECT balance_cents FROM wallets`);
  return { http: res.status, spent: 1000 - rows[0].balance_cents, result: body.result as WalletAnswer["result"] };
}
async function byX402(b: Bundle, inputs: Record<string, unknown>) {
  settle.mockClear();
  const res = await post(`/x402/v2/solutions/${b.slug}`, inputs, { "x-payment": "placeholder" });
  return { http: res.status, settled: settle.mock.calls.length, body: (await res.json()) as Record<string, unknown> };
}

/** The outcome of one run on both rails, as the buyer sees it. */
async function sell(b: Bundle, inputs: Record<string, unknown>) {
  return { wallet: await byWallet(b, inputs), x402: await byX402(b, inputs) };
}
const vendor = bundle("vendor-onboard");
const dueDiligence = bundle("enhanced-due-diligence");
const NO_NUMBER =
  "No `company_number` was sent, so the company record was not looked up in the UK company register. The other checks used the company name you sent.";
/** The same words in both, but for the one that takes companies of any country and asks only the UK register. */
const UK_ONLY =
  "This check looks up company numbers in the UK company register only. It gave us no complete company record, so the other checks were not run. You were not charged.";
const reasonOf = (b: Bundle) => (b === dueDiligence ? UK_ONLY : NO_COMPANY_RECORD);
/** A register that failed gives its own reason; the ones above are for a register that answered without a record. */
const gaveNoResult = (slug: string, why = "The register is not answering") =>
  `${slug} gave no result (${why}), so the remaining checks were not run. You were not charged.`;

describe("a company check without a company record", { timeout: 300_000 }, () => {
  it("is charged on neither rail, whatever else the buyer sent, and runs no other check", async () => {
    const wrong: string[] = [];
    for (const [label, inputs] of VARIANTS) {
      for (const b of BUNDLES) {
        // Its required inputs leave out the company number; see the tests of this bundle below.
        if (b === dueDiligence && inputs === VARIANTS[0][1]) continue;
        ran = [];
        const { wallet, x402 } = await sell(b, inputs(b));
        const others = ran.filter((slug) => !isRegister(slug));
        if (wallet.spent || x402.settled || others.length || wallet.result.gated?.reason !== gaveNoResult(firstStep(b).capabilitySlug)) {
          wrong.push(`${b.slug}, ${label}: wallet ${wallet.spent}, x402 settled ${x402.settled}, also ran ${others.join(" ") || "nothing"}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("tells the buyer why, that nothing was charged, and that a register that is down may answer later", async () => {
    const reason = gaveNoResult("swedish-company-data");
    const { wallet, x402 } = await sell(vendor, { company_name: "Example AB", org_number: "556012-5790" });
    expect(wallet).toMatchObject({
      http: 200,
      spent: 0,
      result: {
        status: "failed",
        price_cents: 0,
        errors: ["swedish-company-data: The register is not answering."],
        gated: { stopped_at: "swedish-company-data", reason, charged: false },
        details: { retryable: true, next_step: expect.stringContaining("This run was refunded; retry") },
        steps: { "sanctions-check": { skipped: true, reason: `Not run — ${reason}` } },
      },
    });
    expect(x402).toMatchObject({
      http: 502,
      settled: 0,
      body: {
        error: "Solution could not run: swedish-company-data gave no result (The register is not answering), so the remaining checks were not run. No payment was taken.",
        errors: ["swedish-company-data: The register is not answering."],
        failure_class: "gate_tripped",
        details: { retryable: true },
      },
    });
  });

  it.each([
    ["a Norwegian number", "923609016"],
    ["a Polish ten-digit number", "5260001246"],
    ["a mistyped number", "556012-5791"],
  ])("vendor-onboard refuses %s before any call, with the real Swedish tool", async (_label, org_number) => {
    register = realTool;
    const { wallet, x402 } = await sell(vendor, { company_name: "Example AS", org_number });
    expect(network).not.toHaveBeenCalled();
    expect(ran).toEqual(["swedish-company-data", "swedish-company-data"]);
    expect(wallet).toMatchObject({ spent: 0, result: { gated: { charged: false }, details: { retryable: false } } });
    expect(wallet.result.errors![0]).toContain("is not a valid Swedish organisationsnummer");
    expect(x402).toMatchObject({ http: 502, settled: 0, body: { details: { retryable: false } } });
  });
});

describe("a register that answers without a company record", { timeout: 300_000 }, () => {
  it.each([
    ["an empty text", ""],
    ["a blank text", " \n"],
  ])("is charged on neither rail when the identifier is %s and the status says active", async (_label, blank) => {
    register = (slug) => ({ company_name: "Unknown", status: "active", [COMPANY_RECORD_FIELD[slug]]: blank });
    const wrong: string[] = [];
    for (const b of BUNDLES) {
      ran = [];
      const { wallet, x402 } = await sell(b, VARIANTS[1][1](b));
      const others = ran.filter((slug) => !isRegister(slug));
      if (wallet.spent || x402.settled || others.length || wallet.result.gated?.charged !== false || wallet.result.gated.reason !== reasonOf(b)) {
        wrong.push(`${b.slug}: wallet ${wallet.spent}, x402 settled ${x402.settled}, also ran ${others.join(" ") || "nothing"}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  const MAINTENANCE = { message: "The service is closed for maintenance." };
  const real = BUNDLES.filter((b) => firstStep(b).capabilitySlug !== "swedish-company-data" && firstStep(b).capabilitySlug in REAL);
  it.each([
    ["{}", {}],
    ["[]", []],
    ["a maintenance message", MAINTENANCE],
  ])("is charged on neither rail when the real tool gets HTTP 200 with %s", async (_label, record) => {
    // The Canadian register wraps its records in a list, the Australian one answers in XML.
    network.mockImplementation(async (...request: unknown[]) =>
      String(request[0]).includes("abr.business.gov.au")
        ? new Response("<response><businessEntity201408></businessEntity201408></response>")
        : Response.json(String(request[0]).includes("ised-isde") ? [record] : record));
    register = realTool;
    expect(new Set(real.map((b) => firstStep(b).capabilitySlug)).size).toBe(6);
    const wrong: string[] = [];
    for (const b of real) {
      network.mockClear();
      const { wallet, x402 } = await sell(b, VARIANTS[1][1](b));
      if (wallet.spent || x402.settled || !network.mock.calls.length || !wallet.result.gated) {
        wrong.push(`${b.slug}: wallet ${wallet.spent}, x402 settled ${x402.settled}, ${JSON.stringify(wallet.result.errors)}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe("a company check with a company record", { timeout: 300_000 }, () => {
  const PEOPLE = [{ name: "Example Person" }];
  const FULL = { company_name: "Example AB", vat_number: "SE556012579001", directors: PEOPLE, legal_representatives: PEOPLE };
  const NO_PEOPLE =
    "The register gave no names of the people who run the company, so none of them was screened. Look up who runs the company, and check each person with pep-check";
  const noVat = "vat-validate: The company register gave no VAT number, so this check did not run. If you know the VAT number, run vat-validate with it";
  /**
   * The bundles that stop when the register gives no name: their sanctions check
   * takes the name from the register, and they have no input for it. In the
   * others the buyer types it: see TYPED.
   */
  const BY_NUMBER = ["se", "no", "dk", "fi", "uk", "fr", "nl", "be", "it", "pl", "pt", "hr", "gr", "au"];
  const STOPS_WITHOUT_NAME = [
    ...["kyb-essentials", "kyb-complete", "invoice-verify"].flatMap((kind) => BY_NUMBER.map((country) => `${kind}-${country}`)),
    "kyc-sweden", "kyc-norway", "kyc-denmark", "kyc-finland", "verify-us-company", "vendor-risk-assess",
  ];
  /**
   * The bundles whose buyer types the company, with a text there that the
   * register reads as a number and one that it reads as a name. Each of them, and
   * of the two that ask for a name beside a number, stops when it has a number only.
   */
  const NAME_OR_NUMBER: Record<string, [number: string, name: string]> = {
    de: ["HRB 12345", "1&1 AG"], at: ["FN 12345 z", "Example 2024 GmbH"], ie: ["123456", "Studio 54 Limited"],
    es: ["A12345678", "Example 21 SA"], ch: ["CHE-123.456.789", "Route 66 Example AG"], us: ["0000012345", "3M Company"],
    ca: ["1234567", "1234567 Ontario Inc."], sg: ["199912345Z", "7-Eleven Example Pte. Ltd."],
  };
  const TYPED: Array<[slug: string, number: string, name: string, more?: Record<string, string>]> = [
    ...Object.entries(NAME_OR_NUMBER).flatMap(([country, [number, name]]) =>
      ["kyb-essentials", "kyb-complete", "invoice-verify"].map((kind): [string, string, string] => [`${kind}-${country}`, number, name])),
    ["vendor-onboard", "556000-0001", "Example 24 AB"],
    ["enhanced-due-diligence", "01234567", "Example 24 Ltd", { country_code: "GB", company_number: "01234567" }],
  ];
  const NO_COMPANY_NAME =
    "The company register gave us no company name, and the sanctions check needs one, so the other checks were not run. " +
    "If you know the name, run sanctions-check with it.";
  const withoutName = (blank: unknown) => (slug: string) =>
    ({ [COMPANY_RECORD_FIELD[slug]]: "1", company_name: blank, vat_number: blank, directors: [] });

  /** What a run has to list when the register gives only its identifier and a name: each value but the name that the bundle has no input for. */
  const missingFor = (b: Bundle) =>
    b.steps.flatMap((s) => {
      const field = Object.values(s.inputMap).map((ref) => /^\$steps\[0\]\.(\w+)$/.exec(ref)?.[1]).find((f) => f && !(f in schemaOf(b).properties));
      if (!field || field === "company_name") return [];
      return field === "vat_number" ? [noVat] : [`${s.capabilitySlug}: ${NO_PEOPLE}`];
    });

  it("runs every check, costs its price and lists nothing when the record has what they need", async () => {
    register = (slug) => ({ ...FULL, [COMPANY_RECORD_FIELD[slug]]: "1" });
    for (const b of BUNDLES) {
      ran = [];
      const { wallet, x402 } = await sell(b, VARIANTS[1][1](b));
      const steps = b.steps.map((s) => s.capabilitySlug);
      expect([...ran].sort(), b.slug).toEqual([...steps, ...steps].sort());
      expect(wallet, b.slug).toMatchObject({ spent: b.priceCents, result: { status: "completed" } });
      expect(wallet.result, b.slug).not.toHaveProperty("errors");
      expect(x402.settled, b.slug).toBe(1);
      expect(x402.body, b.slug).not.toHaveProperty("errors");
    }
  });

  it.each([
    ["nothing", null],
    ["a blank text", " "],
  ])("stops at the register, charges nothing and hands over its answer in these 48 bundles, when it gives %s for a name", async (_label, blank) => {
    register = withoutName(blank);
    const stopped: string[] = [];
    for (const b of BUNDLES) {
      ran = [];
      const { wallet, x402 } = await sell(b, VARIANTS[1][1](b));
      const first = firstStep(b).capabilitySlug;
      // Its identifier is the name itself, so without one it has no record.
      if (COMPANY_RECORD_FIELD[first] === "company_name") {
        expect(wallet, b.slug).toMatchObject({ spent: 0, result: { gated: { reason: NO_COMPANY_RECORD } } });
        continue;
      }
      if (!wallet.result.gated) {
        expect(ran.filter((slug) => slug === "sanctions-check"), b.slug).toHaveLength(2);
        expect(x402, b.slug).toMatchObject({ http: 200, settled: 1 });
        continue;
      }
      stopped.push(b.slug);
      const reason = `${NO_COMPANY_NAME} You were not charged.`;
      const stepsWith = (why: string) => Object.fromEntries(b.steps.map((s) =>
        [s.capabilitySlug, s === firstStep(b) ? withoutName(blank)(first) : { skipped: true, reason: `Not run — ${why}` }]));
      expect(ran, b.slug).toEqual([first, first]);
      expect(wallet, b.slug).toMatchObject({
        http: 200, spent: 0,
        result: { price_cents: 0, steps: stepsWith(reason), gated: { stopped_at: first, field: "company_name", observed: blank, reason, charged: false } },
      });
      expect(x402, b.slug).toMatchObject({
        http: 502, settled: 0,
        body: { error: `Solution could not run: ${NO_COMPANY_NAME} No payment was taken.`, failure_class: "gate_tripped", steps: stepsWith(`${NO_COMPANY_NAME} No payment was taken.`) },
      });
    }
    expect(stopped.sort()).toEqual([...STOPS_WITHOUT_NAME].sort());
    expect(stopped).toHaveLength(48);
  });

  it("goes on in those 48 bundles, at full price, when the buyer sent the name that the sanctions check then uses", async () => {
    register = withoutName(null);
    for (const slug of STOPS_WITHOUT_NAME) {
      const b = bundle(slug);
      ran = [];
      const { wallet, x402 } = await sell(b, { ...VARIANTS[1][1](b), company_name: "Example AB" });
      expect(ran, slug).toContain("sanctions-check");
      expect(wallet, slug).toMatchObject({ spent: b.priceCents, result: { steps: { "sanctions-check": { checked: true } } } });
      expect(x402, slug).toMatchObject({ http: 200, settled: 1 });
    }
  });

  it("stops, uncharged, in the 26 other bundles when the register gives no name and the buyer typed a number for one", async () => {
    register = withoutName(null);
    expect([...TYPED.map(([slug]) => slug), ...STOPS_WITHOUT_NAME].sort()).toEqual(BUNDLES.map((b) => b.slug).sort());
    const wrong: string[] = [];
    for (const [slug, number, , more] of TYPED) {
      const b = bundle(slug);
      const first = firstStep(b).capabilitySlug;
      ran = [];
      const { wallet, x402 } = await sell(b, { ...VARIANTS[1][1](b), ...more, company_name: number });
      // Its identifier is the name itself, so without one it has no record.
      const spain = COMPANY_RECORD_FIELD[first] === "company_name";
      const reason = spain ? NO_COMPANY_RECORD : `${NO_COMPANY_NAME} You were not charged.`;
      if (wallet.spent || x402.settled || ran.join() !== `${first},${first}` || wallet.result.gated?.reason !== reason ||
        x402.body.error !== `Solution could not run: ${reason.replace("You were not charged.", "No payment was taken.")}`) {
        wrong.push(`${slug}: wallet ${wallet.spent}, x402 settled ${x402.settled}, ran ${ran.join(" ")}, ${wallet.result.gated?.reason}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("stops, uncharged, in them too when the number came as a JSON number", async () => {
    register = withoutName(null);
    const wrong: string[] = [];
    for (const [slug, , , more] of TYPED) {
      ran = [];
      const { wallet, x402 } = await sell(bundle(slug), { ...VARIANTS[1][1](bundle(slug)), ...more, company_name: 1234567 });
      if (wallet.spent || x402.settled || ran.includes("sanctions-check")) wrong.push(`${slug}: wallet ${wallet.spent}, x402 settled ${x402.settled}, ran ${ran.join(" ")}`);
    }
    expect(wrong).toEqual([]);
  });

  it("goes on in them, at full price, when the buyer typed a name, also one with digits", async () => {
    register = withoutName(null);
    for (const [slug, , name, more] of TYPED) {
      const b = bundle(slug);
      if (COMPANY_RECORD_FIELD[firstStep(b).capabilitySlug] === "company_name") continue;
      ran = [];
      const { wallet, x402 } = await sell(b, { ...VARIANTS[1][1](b), ...more, company_name: name });
      expect(ran.filter((step) => step === "sanctions-check"), slug).toHaveLength(2);
      expect(wallet, slug).toMatchObject({ spent: b.priceCents });
      expect(x402, slug).toMatchObject({ http: 200, settled: 1 });
    }
  });

  it("goes on in them, at full price, when the buyer typed a number and the register gives the name", async () => {
    register = (slug) => ({ ...FULL, [COMPANY_RECORD_FIELD[slug]]: slug === "spanish-company-data" ? "Example SA" : "1" });
    for (const [slug, number, , more] of TYPED) {
      const b = bundle(slug);
      const { wallet, x402 } = await sell(b, { ...VARIANTS[1][1](b), ...more, company_name: number });
      expect(wallet, slug).toMatchObject({ spent: b.priceCents });
      expect(x402, slug).toMatchObject({ http: 200, settled: 1 });
    }
  });

  it.each<[string, (number: string) => string]>([
    ["another company's name", () => "Wrong Company AB"],
    ["a register number", (number) => number],
  ])("looks for the company that the register named, when the buyer typed %s", async (_label, typedFor) => {
    const wrong: string[] = [];
    for (const b of BUNDLES) {
      const first = firstStep(b).capabilitySlug;
      const named = "Registered Example SA";
      // The people have a name of their own, so without them only the company is looked for.
      register = () => ({ [COMPANY_RECORD_FIELD[first]]: "1", company_name: named, directors: [], legal_representatives: [] });
      const [, number = "1", , more] = TYPED.find(([slug]) => slug === b.slug) ?? [];
      const { contact_name: _person, ...inputs } = VARIANTS[1][1](b);
      lookedFor = [];
      const { wallet, x402 } = await sell(b, { ...inputs, ...more, ...("company_name" in schemaOf(b).properties && { company_name: typedFor(number) }) });
      if (!lookedFor.some(([slug]) => slug === "sanctions-check") || wallet.spent !== b.priceCents || x402.settled !== 1) wrong.push(`${b.slug}: not screened, or not sold`);
      for (const [slug, name] of lookedFor) if (name !== named) wrong.push(`${b.slug}: ${slug} looked for ${name}`);
    }
    expect([...new Set(wrong)]).toEqual([]);
  });

  const MISMATCH = "company_name_mismatch";
  const recordOf = (b: Bundle, steps: unknown) => (steps as Record<string, Record<string, unknown>>)[firstStep(b).capabilitySlug];

  it("says so on both rails, and in the stored run, when the typed name is not the register's, in the two bundles that ask for both", async () => {
    const named = "REGISTERED EXAMPLE LTD";
    register = (slug) => ({ ...FULL, [COMPANY_RECORD_FIELD[slug]]: "1", company_name: named });
    const told: string[] = [];
    for (const b of BUNDLES) {
      const [, , , more] = TYPED.find(([slug]) => slug === b.slug) ?? [];
      const { wallet, x402 } = await sell(b, { ...VARIANTS[1][1](b), ...more, ...("company_name" in schemaOf(b).properties && { company_name: "Wrong Company Ltd" }) });
      expect(wallet, b.slug).toMatchObject({ spent: b.priceCents });
      expect(x402, b.slug).toMatchObject({ http: 200, settled: 1 });
      const said = recordOf(b, wallet.result.steps)[MISMATCH];
      expect(recordOf(b, x402.body.steps)[MISMATCH], b.slug).toEqual(said);
      if (!said) continue;
      told.push(b.slug);
      expect(said).toEqual({ typed_name: "Wrong Company Ltd", register_name: named, note: expect.stringContaining(`use "${named}", not "Wrong Company Ltd"`) });
      // The record and the notice its source asks for are still there, and nothing counts as failed.
      const notices = [{ tool: firstStep(b).capabilitySlug, attribution: "Source: Example Register" }];
      expect(wallet.result).toMatchObject({ provenance: { attributions: notices } });
      expect(x402.body).toMatchObject({ _meta: { provenance: { attributions: notices } } });
      expect(recordOf(b, wallet.result.steps)).toMatchObject({ company_name: named });
      expect(wallet.result).toMatchObject({ status: "completed" });
      const { rows } = await pg.query<{ output: unknown }>(`SELECT output FROM transactions WHERE solution_slug = $1 AND user_id IS NOT NULL ORDER BY created_at DESC LIMIT 1`, [b.slug]);
      expect(recordOf(b, rows[0].output)[MISMATCH]).toEqual(said);
    }
    expect(told.sort()).toEqual(["enhanced-due-diligence", "vendor-onboard"]);
  });

  it("stores and sells the run when a long typed name is cut at an emoji", async () => {
    register = (slug) => ({ ...FULL, [COMPANY_RECORD_FIELD[slug]]: "1", company_name: "REGISTERED EXAMPLE LTD" });
    for (const slug of ["enhanced-due-diligence", "vendor-onboard"]) {
      const b = bundle(slug);
      // The row that the real claim of a payment leaves for the finished run.
      await pg.query(`DELETE FROM transactions WHERE id = $1`, [CLAIM]);
      await pg.query(`INSERT INTO transactions (id, solution_slug, status, input, price_cents, payment_method) VALUES ($1, $2, 'executing', '{}', 0, 'x402')`, [CLAIM, slug]);
      const { wallet, x402 } = await sell(b, { ...VARIANTS[1][1](b), company_name: `${"x".repeat(299)}😀${"y".repeat(50)}` });
      const said = expect.objectContaining({ typed_name: `${"x".repeat(299)}…` });
      expect(wallet, slug).toMatchObject({ http: 200, spent: b.priceCents });
      expect(x402, slug).toMatchObject({ http: 200, settled: 1 });
      expect(recordOf(b, wallet.result.steps)[MISMATCH]).toEqual(said);
      expect(recordOf(b, x402.body.steps)[MISMATCH]).toEqual(said);
      const { rows } = await pg.query<{ output: unknown; payment_method: string }>(
        `SELECT output, payment_method FROM transactions WHERE solution_slug = $1 AND status = 'completed' AND output::text LIKE '%xxx…%' ORDER BY payment_method`, [slug]);
      expect(rows.map((row) => row.payment_method), slug).toEqual(["wallet", "x402"]);
      for (const { output } of rows) expect(JSON.stringify(output)).toContain(`"typed_name":"${"x".repeat(299)}…"`);
    }
  });

  it("says nothing when the typed name is the register's in another spelling", async () => {
    register = (slug) => ({ ...FULL, [COMPANY_RECORD_FIELD[slug]]: "1", company_name: "REGISTERED EXAMPLE LTD" });
    for (const slug of ["enhanced-due-diligence", "vendor-onboard"]) {
      const b = bundle(slug);
      const { wallet, x402 } = await sell(b, { ...VARIANTS[1][1](b), company_name: "Registered Example Limited" });
      expect(recordOf(b, wallet.result.steps), slug).not.toHaveProperty(MISMATCH);
      expect(recordOf(b, x402.body.steps), slug).not.toHaveProperty(MISMATCH);
    }
  });

  it("lists each check that had to do without the register's people or VAT number, on both rails, at the full price", async () => {
    register = (slug) => ({ company_name: "Example AB", vat_number: null, directors: [], [COMPANY_RECORD_FIELD[slug]]: "1" });
    let withGaps = 0;
    for (const b of BUNDLES) {
      const errors = missingFor(b);
      const { wallet, x402 } = await sell(b, VARIANTS[1][1](b));
      expect([...(wallet.result.errors ?? [])].sort(), b.slug).toEqual([...errors].sort());
      expect(x402.body.errors ?? [], b.slug).toEqual(wallet.result.errors ?? []);
      for (const line of errors) {
        const skipped = { [line.split(": ")[0]]: { skipped: true, reason: line.slice(line.indexOf(": ") + 2) } };
        expect(wallet.result.steps, b.slug).toMatchObject(skipped);
        expect(x402.body.steps, b.slug).toMatchObject(skipped);
      }
      // The price of a partial run is the full price, on both rails.
      expect(wallet, b.slug).toMatchObject({ spent: b.priceCents, result: { status: errors.length ? "partial" : "completed" } });
      expect(wallet.result, b.slug).not.toHaveProperty("gated");
      expect(x402, b.slug).toMatchObject({ http: 200, settled: 1 });
      if (errors.length) withGaps++;
    }
    expect(withGaps).toBeGreaterThan(10);
  });

  it("says that the Spanish list of people was unavailable when the register's own answer says so", async () => {
    const b = BUNDLES.find(({ slug }) => slug === "kyb-complete-es")!;
    register = (slug) => ({ ...FULL, legal_representatives: null, tier_2_available: false, [COMPANY_RECORD_FIELD[slug]]: "1" });
    const { wallet, x402 } = await sell(b, VARIANTS[1][1](b));
    const errors = [expect.stringMatching(/^officer-pep-screen: The register's list .* was temporarily unavailable, .* again later with spanish-company-data/)];
    expect(wallet).toMatchObject({ spent: b.priceCents, result: { status: "partial", errors } });
    expect(x402).toMatchObject({ settled: 1, body: { errors } });
  });

  it("does not list a check for which the buyer left out an optional input", async () => {
    register = (slug) => ({ ...FULL, vat_number: null, [COMPANY_RECORD_FIELD[slug]]: "1" });
    const optional = BUNDLES.filter((b) =>
      "vat_number" in schemaOf(b).properties && !schemaOf(b).required?.includes("vat_number") && b.steps.some((s) => s.inputMap.vat_number === "$steps[0].vat_number"));
    expect(optional.length).toBeGreaterThan(20);
    for (const b of optional) {
      const { wallet, x402 } = await sell(b, VARIANTS[0][1](b));
      const steps = { "vat-validate": { skipped: true, reason: "All required inputs were not provided" } };
      expect(wallet, b.slug).toMatchObject({ spent: b.priceCents, result: { status: "completed", steps } });
      expect(x402.body, b.slug).not.toHaveProperty("errors");
    }
  });
});

describe("enhanced-due-diligence, where the company number is optional", { timeout: 300_000 }, () => {
  const named = { company_name: "Example Ltd", country_code: "GB" };
  const others = ["adverse-media-check", "beneficial-ownership-lookup", "sanctions-check"];

  it.each([
    ["no number", named],
    ["null for the number", { ...named, company_number: null }],
  ])("runs on %s, costs its price, and says that no company record was looked up", async (_label, inputs) => {
    const { wallet, x402 } = await sell(dueDiligence, inputs);
    expect([...ran].sort()).toEqual([...others, ...others].sort());
    expect([...lookedFor].sort()).toEqual([...others, ...others].sort().map((slug) => [slug, named.company_name]));
    const steps = { "uk-company-data": { skipped: true, reason: NO_NUMBER }, "sanctions-check": { checked: true } };
    expect(wallet).toMatchObject({ http: 200, spent: dueDiligence.priceCents, result: { status: "completed", steps } });
    expect(wallet.result).not.toHaveProperty("gated");
    expect(x402).toMatchObject({ http: 200, settled: 1, body: { steps } });
  });

  it.each<[string, unknown]>([
    ["a UK company number", "01234567"],
    ["a UK company number as a JSON number", 1234567],
    ["a blank text", " "],
    ["a list", ["Example Ltd"]],
    ["an object", { name: "Example Ltd" }],
    ["true", true],
  ])("stops without a number when the name is %s, runs nothing, costs nothing and says why", async (_label, company_name) => {
    const why = "We could not read a company name in `company_name`, so no check was run. " +
      "Send the company's name there as text; a UK company number goes in `company_number`.";
    const { wallet, x402 } = await sell(dueDiligence, { ...named, company_name });
    expect(ran).toEqual([]);
    const notRun = (end: string) => Object.fromEntries(others.map((slug) => [slug, { skipped: true, reason: `Not run — ${why} ${end}` }]));
    expect(wallet).toMatchObject({
      spent: 0,
      result: { price_cents: 0, steps: notRun("You were not charged."), gated: { reason: `${why} You were not charged.`, charged: false } },
    });
    expect(x402).toMatchObject({
      http: 502, settled: 0,
      body: { error: `Solution could not run: ${why} No payment was taken.`, failure_class: "gate_tripped", steps: notRun("No payment was taken."), details: { retryable: false } },
    });
    // The usual line says that the other checks used the name, which they did not.
    for (const steps of [wallet.result.steps, x402.body.steps]) expect(JSON.stringify(steps)).not.toContain("The other checks used");
  });

  it("goes on without a number for a company whose name opens with one", async () => {
    const { wallet, x402 } = await sell(dueDiligence, { company_name: "1234567 Ontario Inc.", country_code: "CA" });
    expect(wallet).toMatchObject({ spent: dueDiligence.priceCents, result: { status: "completed" } });
    expect(x402.settled).toBe(1);
  });

  it.each([
    ["a number, while the register is down", "00000001"],
    ["an empty text as the number", ""],
  ])("stops on %s, and costs nothing", async (_label, company_number) => {
    const { wallet, x402 } = await sell(dueDiligence, { ...named, company_number });
    expect(ran).toEqual(["uk-company-data", "uk-company-data"]);
    expect(wallet).toMatchObject({ spent: 0, result: { status: "failed", gated: { reason: gaveNoResult("uk-company-data"), charged: false } } });
    expect(x402).toMatchObject({ http: 502, settled: 0, body: { failure_class: "gate_tripped" } });
  });

  it("gives the UK register the number with the country the buyer sent", async () => {
    const asked: unknown[] = [];
    register = (_slug, input) => {
      asked.push(input);
      return { company_number: "00000001" };
    };
    await sell(dueDiligence, { company_name: "Example Ltd", country_code: "SE", company_number: "00000001" });
    expect(asked).toEqual(Array(2).fill({ company_number: "00000001", country_code: "SE" }));
  });

  it("looks up the owners by name when no number was sent", async () => {
    const asked: unknown[] = [];
    owners = (input) => {
      asked.push(input);
      return checked();
    };
    const { wallet, x402 } = await sell(dueDiligence, named);
    expect(asked).toEqual(Array(2).fill({ company_name: named.company_name, jurisdiction: named.country_code }));
    expect(wallet).toMatchObject({ spent: dueDiligence.priceCents, result: { status: "completed" } });
    expect(x402.settled).toBe(1);
  });

  it.each([["with a number", { company_number: "00000001" }], ["without one", {}]])(
    "says that owners are covered for UK companies only, for another country %s",
    async (_label, number) => {
      register = () => ({ company_number: "00000001" });
      owners = (input) => realTool("beneficial-ownership-lookup", input);
      const { wallet, x402 } = await sell(dueDiligence, { company_name: "Example AB", country_code: "SE", ...number });
      const steps = { "beneficial-ownership-lookup": { supported_jurisdiction: false, message: expect.stringContaining("UK companies only") } };
      expect(wallet.result).toMatchObject({ status: "completed", steps });
      expect(x402.body).toMatchObject({ steps });
      expect(network).not.toHaveBeenCalled();
    },
  );

  it("asks for the owners of the company that the register step found, however the number was written", async () => {
    register = realTool;
    owners = (input) => realTool("beneficial-ownership-lookup", input);
    const asked = new Set<string>();
    network.mockImplementation(async (...request) => {
      const { pathname } = new URL(String(request[0]));
      asked.add(pathname);
      return pathname.startsWith("/company/00123456")
        ? Response.json({ company_name: "EXAMPLE LTD", company_number: "00123456", company_status: "active", items: [] })
        : new Response("", { status: 404 });
    });
    const { wallet, x402 } = await sell(dueDiligence, { company_name: "Example", country_code: "GB", company_number: "123456" });
    const same = { company_name: "EXAMPLE LTD", company_number: "00123456" };
    const steps = { "uk-company-data": same, "beneficial-ownership-lookup": same };
    expect(wallet.result).toMatchObject({ status: "completed", steps });
    expect(x402.body).toMatchObject({ steps });
    expect([...asked].sort()).toEqual(["", "/officers", "/persons-with-significant-control"].map((path) => `/company/00123456${path}`));
  });

  it.each(["org_number", "registration_number", "companyNumber", "number"])(
    "refuses a number sent as %s before any check, and names the field it reads",
    async (name) => {
      const inputs = { ...named, [name]: "00000001" };
      const error = `You sent '${name}'; this check reads 'company_number' (UK company number). Send a UK company number there, or leave '${name}' out to run without the company register check.`;
      await pg.query(`UPDATE wallets SET balance_cents = 1000`);
      const wallet = await post(`/v1/solutions/${dueDiligence.slug}/execute`, { inputs }, { authorization: `Bearer ${KEY}` });
      expect(wallet.status).toBe(400);
      expect(await wallet.json()).toMatchObject({ error_code: "invalid_request", message: error, details: { charged: false } });
      expect((await pg.query(`SELECT balance_cents FROM wallets`)).rows).toEqual([{ balance_cents: 1000 }]);
      expect(await byX402(dueDiligence, inputs)).toMatchObject({ http: 400, settled: 0, body: { error, charged: false } });
      expect(ran).toEqual([]);
    },
  );

  it.each<[string, () => Response | Promise<Response>]>([
    ["the first x402 path", () => post(`/x402/solutions/${dueDiligence.slug}`, { ...named, org_number: "00000001" }, { "x-payment": "placeholder" })],
    ["x402 with GET", () => app.request(
      `/x402/v2/solutions/${dueDiligence.slug}?${new URLSearchParams({ ...named, org_number: "00000001" })}`,
      { headers: { "x-payment": "placeholder" } },
    )],
  ])("refuses a misnamed number on %s too", async (_label, call) => {
    settle.mockClear();
    const res = await call();
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: expect.stringMatching(/^You sent 'org_number'; this check reads 'company_number'/), charged: false });
    expect(settle).not.toHaveBeenCalled();
    expect(ran).toEqual([]);
  });

  it("a required number that cannot be used is not a number left out", async () => {
    const { wallet, x402 } = await sell(vendor, { company_name: "Example AB", org_number: [] });
    expect(ran).toEqual([]);
    expect(wallet).toMatchObject({ spent: 0, result: { gated: { reason: gaveNoResult("swedish-company-data", "All required inputs were not provided") } } });
    expect(x402).toMatchObject({ http: 502, settled: 0 });
  });
});

describe("prospect-profile, where three of the four checks read the website", { timeout: 300_000 }, () => {
  it("gives the three website checks without an SEC record, at its price, and names the SEC check as failed", async () => {
    const { wallet, x402 } = await sell(bundle("prospect-profile"), { company: "Example Inc", url: "https://example.com" });
    const failed = ["us-company-data: The register is not answering."];
    const steps = {
      "us-company-data": { error: "The register is not answering." },
      "tech-stack-detect": { checked: true },
      "seo-audit": { checked: true },
      "domain-reputation": { checked: true },
    };
    expect(wallet).toMatchObject({ spent: bundle("prospect-profile").priceCents, result: { status: "partial", errors: failed, steps } });
    expect(x402).toMatchObject({ http: 200, settled: 1, body: { errors: failed, steps } });
  });
});
