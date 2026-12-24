/**
 * The five bundles repaired by startup block 0196, on both rails: every check
 * gets the input it reads, and the caller pays only when a check answered.
 *
 * Real routes, the catalogue's steps, a real database. repo-health-check,
 * pre-merge-check and api-quality-check run their real tools; only the network
 * and the model answer from this file. The invoice-verify bundles run the real
 * invoice-validate, and invoice-process the real currency-convert; their other
 * tools call paid suppliers and are stubs, which record what each one was sent.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import yaml from "js-yaml";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { useTestDatabase } from "../test-support/integration-db.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { SOLUTIONS, type SolutionDef } from "../db/solution-catalogue.js";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { BUNDLE_REPAIRS_0196 } from "../startup-migrations/data/bundle-repairs-0196.js";
import {
  capabilities, solutions, solutionSteps, transactions, users, walletReservations, wallets, walletTransactions, x402SettlementIntents,
} from "../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "bundle-repairs-secret-at-least-32-chars-0000";
  process.env.ADMIN_SECRET ??= "bundle-repairs-admin-secret-at-least-32-chars";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_bundle_repairs_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_bundle_repairs_placeholder";
  process.env.X402_RECEIVING_ADDRESS ??= "0x0000000000000000000000000000000000000001";
  process.env.X402_NETWORK ??= "base";
}

const model = vi.hoisted(() => vi.fn());
vi.mock("../lib/anthropic-client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/anthropic-client.js")>()),
  createAnthropicClient: () => ({ messages: { create: model } }),
}));
const settleSpy = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ valid: true, settlementId: "bundle-repairs-settlement" })));
vi.mock("../lib/x402-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/x402-gateway.js")>()),
  isX402Configured: () => true,
  verifyX402PaymentOnly: async () => ({ valid: true, verified: { payload: {}, requirements: {} } }),
  settleX402Payment: settleSpy,
}));

type Json = Record<string, any>;
const START = 1000;
const CATALOGUE = [...SOLUTIONS, ...(buildAllKybSolutions() as SolutionDef[])];
const product = (slug: string) => CATALOGUE.find((s) => s.slug === slug)!;
const example = (slug: string) => product(slug).exampleInput as Json;
const INVOICE_BUNDLES = ["sg", "us", "ca", "au", "de"].map((c) => `invoice-verify-${c}`);
/** What the tool says it takes: the executor reads which inputs it requires from here. */
const inputSchemaOf = (slug: string) =>
  (yaml.load(readFileSync(resolve(import.meta.dirname, `../../../../manifests/${slug}.yaml`), "utf8")) as Json).input_schema;

/** What the world outside answers. A test changes one entry to make that part fail. */
let web: Record<string, (url: string, init?: RequestInit) => Response> = {};
let modelAnswers: Record<string, string> = {};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const PACKAGE = JSON.stringify({ dependencies: { accepts: "1.3.8", hono: "4.0.0" } });
const README = "# Example\n\nconst api_key = 'abcd1234efgh5678';\n";
const REPO = { stargazers_count: 5, forks_count: 1, open_issues_count: 0, license: { spdx_id: "MIT" }, created_at: "2020-01-01", pushed_at: "2026-12-01" };
const down = () => json({}, 503);

function resetWorld() {
  web = {
    "api.github.com": (url) =>
      url.endsWith("/readme") ? new Response(README)
        : url.includes("/commits") ? json([{ commit: { message: "fix", author: { date: "2026-12-01" } } }])
          : url.includes("/contributors") ? json([{ login: "a", contributions: 3 }])
            : url.endsWith("/languages") ? json({ JavaScript: 1 }) : json(REPO),
    "raw.githubusercontent.com": (url) => (url.endsWith("/package.json") ? new Response(PACKAGE) : new Response("", { status: 404 })),
    "registry.npmjs.org": () => json({ "dist-tags": { latest: "9.9.9" } }),
    "api.osv.dev": (url, init) =>
      url.endsWith("/querybatch") ? json({ results: JSON.parse(String(init!.body)).queries.map(() => ({})) }) : json({ id: "x" }),
  };
  // Keyed by the opening words of each tool's prompt.
  modelAnswers = {
    "Analyze this GitHub repository": '{"activity_level":"active","maintenance_health_score":80,"summary":"ok"}',
    "Review this code diff": '{"summary":"adds a route","risk_level":"high","issues":[],"approval_recommendation":"request_changes"}',
    "Generate API documentation": '{"markdown":"# My API","endpoints_documented":[],"total_endpoints":1}',
    "Generate test cases": '{"test_cases":[{"name":"limit 0","category":"boundary"}],"total_cases":1}',
  };
}

/** What each stub of the invoice-verify bundles was sent, and what it answers. */
let sent: Record<string, Json> = {};
let answers: Record<string, Json> = {};

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

it("these tests cover every bundle the block repairs", () => {
  expect(BUNDLE_REPAIRS_0196.map((b) => b.slug).sort()).toEqual(["api-quality-check", "invoice-process", "invoice-verify-sg", "pre-merge-check", "repo-health-check"]);
});

describeMaybe("the bundles repaired by block 0196", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let userId = "", walletId = "", apiKey = "", solutionId = "", bundle = "";
  let stepSlugs: string[] = [];

  beforeAll(async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-placeholder");
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    const { registerCapability } = await import("../capabilities/index.js");
    await import("../capabilities/github-repo-analyze.js");
    await import("../capabilities/dependency-audit.js");
    await import("../capabilities/license-compatibility-check.js");
    await import("../capabilities/secret-scan.js");
    await import("../capabilities/diff-review.js");
    await import("../capabilities/workflow-security-audit.js");
    await import("../capabilities/openapi-validate.js");
    await import("../capabilities/api-docs-generate.js");
    await import("../capabilities/test-case-generate.js");
    await import("../capabilities/invoice-validate.js");
    await import("../capabilities/currency-convert.js");
    for (const { capabilitySlug } of ["invoice-process", ...INVOICE_BUNDLES].flatMap((slug) => product(slug).steps)) {
      if (["invoice-validate", "currency-convert"].includes(capabilitySlug)) continue;
      registerCapability(capabilitySlug, async (input) => {
        sent[capabilitySlug] = input;
        if (!answers[capabilitySlug]) throw new Error("The register is closed.");
        return { output: answers[capabilitySlug], provenance: { source: "test", fetched_at: new Date().toISOString() } };
      });
    }
    ({ app } = await import("../app.js"));
  }, 120_000);
  afterAll(async () => { vi.unstubAllEnvs(); await client.end(); });

  beforeEach(() => {
    resetWorld();
    sent = {};
    answers = {};
    settleSpy.mockClear();
    model.mockReset().mockImplementation(async ({ messages }: { messages: { content: string }[] }) => {
      const found = Object.keys(modelAnswers).find((k) => messages[0]!.content.includes(k));
      if (!found) throw new Error("the model was asked something this test does not know");
      return { model: "test", stop_reason: "end_turn", content: [{ type: "text", text: modelAnswers[found] }] };
    });
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      const href = String(url instanceof Request ? url.url : url);
      const answer = web[new URL(href).hostname];
      if (!answer) return href.startsWith("http://localhost") ? realFetch(url, init) : down();
      return answer(href, init);
    });
  });

  /** The catalogue's steps, under a slug of its own. */
  async function seed(slug: string) {
    const def = product(slug);
    bundle = `bundle-repairs-${randomUUID().slice(0, 8)}`;
    stepSlugs = def.steps.map((s) => s.capabilitySlug);
    [userId, solutionId] = [randomUUID(), randomUUID()];
    apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(capabilities).values(stepSlugs.map((s) => ({
      slug: s, name: s, description: "Seeded by the bundle repairs test.", category: "security", priceCents: 5,
      isActive: true, visible: true, lifecycleState: "active", avgLatencyMs: 50, inputSchema: inputSchemaOf(s), outputSchema: { type: "object" },
    })));
    await db.insert(solutions).values({
      id: solutionId, slug: bundle, name: def.name, description: def.description, category: def.category, priceCents: def.priceCents,
      componentSumCents: def.componentSumCents, valueTier: def.valueTier, maintenanceLevel: def.maintenanceLevel, geography: def.geography,
      inputSchema: def.inputSchema, isActive: true, x402Enabled: true,
    });
    await db.insert(solutionSteps).values(def.steps.map((step) => ({ solutionId, ...step })));
    await db.insert(users).values({ id: userId, email: `bundle-repairs-${userId}@example.test`, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) });
    const { openWallet } = await import("../lib/wallet-service.js");
    walletId = (await db.transaction((tx) => openWallet(tx, { userId, grantCents: START, type: "trial_credit", description: "bundle repairs test" }))).id;
    (await import("./x402-gateway-v2.js")).__resetX402CacheForTests();
    return def.priceCents;
  }
  afterEach(async () => {
    vi.unstubAllGlobals();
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
    const body = (await res.json()) as Json;
    expect(body.result, JSON.stringify(body)).toBeDefined();
    return body.result as Json;
  };
  const byX402 = async (inputs: object) => {
    const res = await app.request(`http://localhost/x402/solutions/${bundle}`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-PAYMENT": `bundle-repairs-${randomUUID()}` }, body: JSON.stringify(inputs),
    });
    return { status: res.status, body: (await res.json()) as Json };
  };
  const balance = async () => (await db.select({ cents: wallets.balanceCents }).from(wallets).where(eq(wallets.id, walletId)))[0]!.cents;

  /** Runs the bundle on both rails and checks the money on each; returns the wallet rail's step results. */
  async function run(slug: string, inputs: object, expected: { status: "completed" | "partial" | "failed"; steps: Json }) {
    const price = await seed(slug);
    const charged = expected.status !== "failed";
    const result = await byWallet(inputs);
    expect(result.steps, JSON.stringify(result.errors)).toMatchObject(expected.steps);
    expect(result).toMatchObject({ status: expected.status, price_cents: charged ? price : 0 });
    if (expected.status === "completed") expect(result.errors ?? []).toEqual([]);
    expect(await balance()).toBe(charged ? START - price : START);
    const paid = await byX402(inputs);
    expect(paid.status, JSON.stringify(paid.body)).toBe(charged ? 200 : 502);
    expect(settleSpy).toHaveBeenCalledTimes(charged ? 1 : 0);
    if (charged) expect(JSON.stringify(paid.body)).toContain(stepSlugs[0]);
    else expect(paid.body.error).toContain("No payment was taken.");
    return result.steps as Json;
  }

  const FAILED = { error: expect.any(String) };
  const SKIPPED = { skipped: true };

  describe("repo-health-check", () => {
    const INPUT = example("repo-health-check");

    it("all four checks answer, each about the repository", async () => {
      const steps = await run("repo-health-check", INPUT, {
        status: "completed",
        steps: {
          "github-repo-analyze": { repo: INPUT.repo, license: "MIT", files: { readme: "read", package_json: "read", requirements_txt: "not_checked" } },
          "dependency-audit": { ecosystem: "npm", declared_dependencies: 2 },
          "license-compatibility-check": { compatible: true, use_case: "commercial", licenses_analyzed: [expect.objectContaining({ spdx_id: "MIT" })] },
          "secret-scan": { clean: false, total_findings: 1, lines_scanned: 3 },
        },
      });
      expect(steps["dependency-audit"].dependencies.map((d: Json) => d.name)).toEqual(["accepts", "hono"]);
    }, 60_000);

    it("a package.json that declares nothing sends the audit to requirements.txt", async () => {
      web["raw.githubusercontent.com"] = (url) => new Response(url.endsWith("/package.json") ? '{"name":"docs","scripts":{}}' : "flask==2.0\n");
      web["pypi.org"] = () => json({ info: { version: "3.0" } });
      await run("repo-health-check", INPUT, {
        status: "completed",
        steps: {
          "github-repo-analyze": { files: { package_json: "no_dependencies", requirements_txt: "read" } },
          "dependency-audit": { ecosystem: "pypi", declared_dependencies: 1 },
        },
      });
    }, 60_000);

    it.each([
      ["package.json alone", ["package.json"], { ecosystem: "npm", declared_dependencies: 2 }],
      ["requirements.txt alone", ["requirements.txt"], { ecosystem: "pypi", declared_dependencies: 1 }],
      ["both files", ["package.json", "requirements.txt"], { ecosystem: "npm", declared_dependencies: 2 }],
      ["neither file", [], SKIPPED],
    ])("with %s, nothing is listed as missing", async (_l, files, audit) => {
      const content: Record<string, string> = { "package.json": PACKAGE, "requirements.txt": "flask==2.0\n" };
      web["raw.githubusercontent.com"] = (url) => {
        const file = files.find((name) => url.endsWith(`/${name}`));
        return file ? new Response(content[file]) : new Response("", { status: 404 });
      };
      web["pypi.org"] = () => json({ info: { version: "3.0" } });
      await run("repo-health-check", INPUT, { status: "completed", steps: { "dependency-audit": audit, "license-compatibility-check": { compatible: true } } });
    }, 60_000);

    it("a package.json that declares nothing, alone, gets no audit rather than a failed one", async () => {
      const files = web["raw.githubusercontent.com"]!;
      web["raw.githubusercontent.com"] = (url) => (url.endsWith("/package.json") ? new Response('{"name":"docs"}') : files(url));
      await run("repo-health-check", INPUT, {
        status: "completed",
        steps: { "github-repo-analyze": { files: { package_json: "no_dependencies", requirements_txt: "not_found" } }, "dependency-audit": SKIPPED },
      });
    }, 60_000);

    it("one check failing leaves the others, and says which failed", async () => {
      web["api.osv.dev"] = down;
      await run("repo-health-check", INPUT, {
        status: "partial",
        steps: { "dependency-audit": FAILED, "license-compatibility-check": { compatible: true }, "secret-scan": { total_findings: 1 } },
      });
    }, 60_000);

    it("a repository without a dependency file or README gets no audit and no scan, not a clean one", async () => {
      web["raw.githubusercontent.com"] = () => new Response("", { status: 404 });
      const github = web["api.github.com"]!;
      web["api.github.com"] = (url) => (url.endsWith("/readme") ? json({}, 404) : github(url));
      await run("repo-health-check", INPUT, {
        status: "completed",
        steps: {
          "github-repo-analyze": { files: { readme: "not_found", package_json: "not_found", requirements_txt: "not_found" } },
          "dependency-audit": SKIPPED,
          "secret-scan": SKIPPED,
          "license-compatibility-check": { compatible: true },
        },
      });
    }, 60_000);

    it.each([["with a use case", INPUT], ["without one", { repo: INPUT.repo }]])("costs nothing when GitHub does not answer (%s)", async (_l, inputs) => {
      web["api.github.com"] = down;
      await run("repo-health-check", inputs, { status: "failed", steps: { "github-repo-analyze": FAILED, "dependency-audit": SKIPPED, "secret-scan": SKIPPED } });
    }, 60_000);
  });

  describe("pre-merge-check", () => {
    const INPUT = example("pre-merge-check");

    it("all five checks answer when their inputs are sent", async () => {
      await run("pre-merge-check", INPUT, {
        status: "completed",
        steps: {
          "diff-review": { approval_recommendation: "request_changes", diff_stats: { files_changed: 1, lines_added: 4 } },
          "secret-scan": { clean: true },
          "dependency-audit": { ecosystem: "npm", declared_dependencies: 1 },
          "license-compatibility-check": { use_case: "commercial", compatible: true },
          "workflow-security-audit": { findings_count: expect.any(Number) },
        },
      });
    }, 60_000);

    it("the secret scan reads the diff itself", async () => {
      await run("pre-merge-check", { diff: `${INPUT.diff}\n+const password = "abcd1234efgh";` }, {
        status: "completed", steps: { "secret-scan": { clean: false, total_findings: 1 } },
      });
    }, 60_000);

    it("with only a diff, the three checks that need a file say they were skipped", async () => {
      await run("pre-merge-check", { diff: INPUT.diff }, {
        status: "completed",
        steps: {
          "diff-review": { risk_level: "high" }, "secret-scan": { clean: true },
          "dependency-audit": SKIPPED, "license-compatibility-check": SKIPPED, "workflow-security-audit": SKIPPED,
        },
      });
    }, 60_000);

    it("a use case without licenses gives the license check nothing to judge, so it is skipped and nothing failed", async () => {
      const steps = await run("pre-merge-check", { diff: INPUT.diff, use_case: "commercial" }, {
        status: "completed",
        steps: { "diff-review": { risk_level: "high" }, "secret-scan": { clean: true }, "dependency-audit": SKIPPED, "license-compatibility-check": SKIPPED },
      });
      expect(steps["license-compatibility-check"].reason).toBe("The input 'licenses' was not provided");
    }, 60_000);

    it("requirements_txt is audited too", async () => {
      web["pypi.org"] = () => json({ info: { version: "3.0" } });
      await run("pre-merge-check", { diff: INPUT.diff, requirements_txt: "flask==2.0\n" }, {
        status: "completed", steps: { "dependency-audit": { ecosystem: "pypi", outdated_count: 1 } },
      });
    }, 60_000);

    it("one check failing leaves the others", async () => {
      modelAnswers["Review this code diff"] = "no";
      await run("pre-merge-check", INPUT, {
        status: "partial", steps: { "diff-review": FAILED, "secret-scan": { clean: true }, "workflow-security-audit": { findings_count: expect.any(Number) } },
      });
    }, 60_000);

    it("costs nothing when no check could answer", async () => {
      await run("pre-merge-check", { diff: "\n" }, { status: "failed", steps: { "diff-review": FAILED, "secret-scan": FAILED } });
    }, 60_000);
  });

  describe("api-quality-check", () => {
    const INPUT = example("api-quality-check");
    const prompts = () => model.mock.calls.map(([call]) => (call as { messages: { content: string }[] }).messages[0]!.content);

    it("all three checks answer, the test cases about the endpoint described", async () => {
      await run("api-quality-check", INPUT, {
        status: "completed",
        steps: {
          "openapi-validate": { valid: true, endpoint_count: 1 },
          "api-docs-generate": { markdown: "# My API", source_type: "openapi" },
          "test-case-generate": { total_cases: 1 },
        },
      });
      expect(prompts().find((p) => p.includes("Generate test cases"))).toContain(INPUT.endpoint_description);
      expect(prompts().find((p) => p.includes("Generate API documentation"))).toContain('"title":"My API"');
    }, 60_000);

    it("without an endpoint description, no test cases are written", async () => {
      await run("api-quality-check", { spec: INPUT.spec }, {
        status: "completed", steps: { "openapi-validate": { valid: true }, "api-docs-generate": { total_endpoints: 1 }, "test-case-generate": SKIPPED },
      });
      expect(prompts().some((p) => p.includes("Generate test cases"))).toBe(false);
    }, 60_000);

    it("one check failing leaves the others", async () => {
      modelAnswers["Generate test cases"] = "no";
      await run("api-quality-check", INPUT, {
        status: "partial", steps: { "openapi-validate": { valid: true }, "api-docs-generate": { total_endpoints: 1 }, "test-case-generate": FAILED },
      });
    }, 60_000);

    it("costs nothing when no check could answer", async () => {
      modelAnswers = { "Generate API documentation": "no", "Generate test cases": "no" };
      await run("api-quality-check", { ...INPUT, spec: "not a spec" }, {
        status: "failed", steps: { "openapi-validate": FAILED, "api-docs-generate": FAILED, "test-case-generate": FAILED },
      });
    }, 60_000);
  });

  describe("invoice-process", () => {
    const URL_ONLY = { url: "https://example.com/invoice.pdf" };
    // An invoice in the target currency needs no exchange rate, so the real tool answers without the network.
    const read = (currency: string) => ({
      "invoice-extract": { vendor_name: "Example Seller", vendor_vat: "DE123456789", iban: "DE00 0000", currency, total_amount: 119 },
      "vat-validate": { valid: true }, "iban-validate": { valid: true },
    });

    it.each([["left out", URL_ONLY], ["blank", { ...URL_ONLY, target_currency: " " }]])("the total is converted to EUR when the target currency is %s", async (_l, inputs) => {
      answers = read("EUR");
      await run("invoice-process", inputs, {
        status: "completed", steps: { ...answers, "currency-convert": { amount: 119, from: "EUR", to: "EUR", converted_amount: 119 } },
      });
    }, 60_000);

    it("a target currency that was sent is used", async () => {
      answers = read("SEK");
      await run("invoice-process", { ...URL_ONLY, target_currency: "SEK" }, {
        status: "completed", steps: { "currency-convert": { amount: 119, from: "SEK", to: "SEK", converted_amount: 119 } },
      });
    }, 60_000);

    it("one check failing leaves the others", async () => {
      answers = read("EUR");
      delete (answers as Json)["vat-validate"];
      await run("invoice-process", URL_ONLY, { status: "partial", steps: { "vat-validate": FAILED, "iban-validate": { valid: true }, "currency-convert": { to: "EUR" } } });
    }, 60_000);

    it("costs nothing when the invoice cannot be read: the default currency alone is nothing to convert", async () => {
      await run("invoice-process", URL_ONLY, {
        status: "failed", steps: { "invoice-extract": FAILED, "vat-validate": SKIPPED, "iban-validate": SKIPPED, "currency-convert": SKIPPED },
      });
    }, 60_000);
  });

  /** One correct invoice per seller country. Every name and number is made up; the ABN is the tax office's example. */
  const invoice = (over: Json): Json => ({
    invoice_number: "INV-1", invoice_date: "2026-12-01", due_date: "2026-12-31", vendor_name: "Example Seller", buyer_name: "Example Buyer", buyer_address: "2 Example Street",
    line_items: [{ description: "Work", quantity: 1, unit_price: 100, line_total: 100 }], ...over,
  });
  const taxed = (rate: number) => ({ subtotal: 100, tax_rate: rate, tax_amount: rate * 100, total: 100 + rate * 100 });
  const INVOICES: Record<string, Json> = {
    sg: invoice({ currency: "SGD", vendor_address: "1 Example Road, Singapore 048616", vendor_vat: "M90000001A", amounts: taxed(0.09) }),
    us: invoice({ currency: "USD", vendor_address: "1 Example Street, Austin, TX 78701, USA", amounts: { subtotal: 100, total: 100 } }),
    ca: invoice({ currency: "CAD", vendor_address: "1 Example Street, Toronto, ON M5V 2T6, Canada", vendor_vat: "123456789RT0001", amounts: taxed(0.13) }),
    au: invoice({ currency: "AUD", vendor_address: "1 Example Street, Sydney NSW 2000, Australia", vendor_vat: "51 824 753 556", amounts: taxed(0.1) }),
    de: invoice({ currency: "EUR", vendor_address: "Hauptstr. 1, 10115 Berlin, Germany", vendor_vat: "DE12", amounts: taxed(0.19) }),
  };
  /** Every stub answers; a register's answer holds a name and the identifier that its record gate reads, as a real record does. */
  const allStubsAnswer = (slug: string) =>
    Object.fromEntries(
      product(slug).steps
        .filter((s) => s.capabilitySlug !== "invoice-validate")
        .map((s) => [s.capabilitySlug, { answered: true, ...(s.gateCondition ? { company_name: "Example Seller", [s.gateCondition.field]: "EXAMPLE-1" } : {}) }]),
    );

  describe("the invoice check of the invoice-verify bundles, with the real tool", () => {
    const send = (code: string) => ({ ...example(`invoice-verify-${code}`), invoice_data: INVOICES[code] });
    const seen = () => sent["risk-narrative-generate"]!.check_results["invoice-validate"] as Json;

    it.each(["sg", "us", "ca", "au"])("a correct invoice from %s is valid, also to the step that sums up the risk", async (code) => {
      answers = allStubsAnswer(`invoice-verify-${code}`);
      const invoiceStep = { valid: true, errors: [], eu_compliant: null, seller_country: code.toUpperCase() };
      const steps = await run(`invoice-verify-${code}`, send(code), { status: "completed", steps: { "invoice-validate": invoiceStep } });
      expect(steps["invoice-validate"].skipped_rules).toHaveLength(3);
      expect(seen()).toMatchObject(invoiceStep);
    }, 60_000);

    it("an invoice from Germany with a bad VAT number still fails the check", async () => {
      answers = allStubsAnswer("invoice-verify-de");
      const steps = await run("invoice-verify-de", send("de"), {
        status: "completed", steps: { "invoice-validate": { valid: false, eu_compliant: false, seller_country: "DE", skipped_rules: [] } },
      });
      expect(steps["invoice-validate"].errors).toEqual([{ field: "vendor_vat", issue: "Invalid VAT number format: 'DE12'. Expected EU format with 2-letter country prefix." }]);
      expect(seen().valid).toBe(false);
    }, 60_000);
  });

  describe("invoice-verify-sg", () => {
    const REGISTERED = "EXAMPLE TRADING PTE. LTD.";
    const INPUT = { ...example("invoice-verify-sg"), company_name: "Example Trading", sender_email: "billing@example.com", sender_url: "https://example.com", invoice_data: INVOICES.sg };
    const RECORD = { company_name: REGISTERED, uen: "EXAMPLE-1" };
    const allAnswer = () => ({ ...allStubsAnswer("invoice-verify-sg"), "singapore-company-data": RECORD });

    it("every check gets the input it reads, and the screening gets the registered name", async () => {
      answers = allAnswer();
      await run("invoice-verify-sg", INPUT, { status: "completed", steps: { ...answers, "invoice-validate": { valid: true, seller_country: "SG" } } });
      expect(sent).toMatchObject({
        "singapore-company-data": { company_name: "Example Trading" },
        "iban-validate": { iban: INPUT.iban },
        "bank-bic-lookup": { bic: INPUT.bic },
        "sanctions-check": { name: REGISTERED },
        "adverse-media-check": { entity_name: REGISTERED },
        "domain-reputation": { domain: "example.com" },
        "whois-lookup": { domain: "example.com" },
        "email-validate": { email: "billing@example.com" },
        "dns-lookup": { domain: "example.com" },
        "redirect-trace": { url: "https://example.com" },
        "risk-narrative-generate": { context: "invoice_fraud", check_results: { "sanctions-check": { answered: true } } },
      });
    }, 60_000);

    it("one check failing leaves the others, and the summary sees the failure", async () => {
      answers = allAnswer();
      delete answers["bank-bic-lookup"];
      await run("invoice-verify-sg", INPUT, { status: "partial", steps: { ...answers, "bank-bic-lookup": FAILED } });
      expect(sent["risk-narrative-generate"]!.check_results["bank-bic-lookup"]).toMatchObject(FAILED);
    }, 60_000);

    it.each([
      ["and no other check could answer", () => ({})],
      ["though every other check could answer", () => ({ ...allAnswer(), "singapore-company-data": undefined as unknown as Json })],
    ])("costs nothing when the register is closed, %s: the other checks do not run", async (_l, others) => {
      answers = others();
      await run("invoice-verify-sg", INPUT, {
        status: "failed", steps: { "singapore-company-data": FAILED, "bank-bic-lookup": SKIPPED, "invoice-validate": SKIPPED, "risk-narrative-generate": SKIPPED },
      });
      expect(Object.keys(sent)).toEqual(["singapore-company-data"]);
    }, 60_000);
  });
});
