/**
 * The four bundles repaired by startup block 0196, on both rails: every check
 * gets the input it reads, and the caller pays only when a check answered.
 *
 * Real routes, the catalogue's steps, a real database. repo-health-check,
 * pre-merge-check and api-quality-check run their real tools; only the network
 * and the model answer from this file. invoice-verify-sg runs stubs, because its
 * tools call paid suppliers; the stubs record what each one was sent.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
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
const example = (slug: string) => SOLUTIONS.find((s) => s.slug === slug)!.exampleInput as Json;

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

/** What each invoice-verify-sg stub was sent, and what it answers. */
let sent: Record<string, Json> = {};
let answers: Record<string, Json> = {};

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

it("these tests cover every bundle the block repairs", () => {
  expect(BUNDLE_REPAIRS_0196.map((b) => b.slug).sort()).toEqual(["api-quality-check", "invoice-verify-sg", "pre-merge-check", "repo-health-check"]);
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
    for (const { capabilitySlug } of SOLUTIONS.find((s) => s.slug === "invoice-verify-sg")!.steps) {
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
    const product = SOLUTIONS.find((s) => s.slug === slug)!;
    bundle = `bundle-repairs-${randomUUID().slice(0, 8)}`;
    stepSlugs = product.steps.map((s) => s.capabilitySlug);
    [userId, solutionId] = [randomUUID(), randomUUID()];
    apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(capabilities).values(stepSlugs.map((s) => ({
      slug: s, name: s, description: "Seeded by the bundle repairs test.", category: "security", priceCents: 5,
      isActive: true, visible: true, lifecycleState: "active", avgLatencyMs: 50, inputSchema: { type: "object" }, outputSchema: { type: "object" },
    })));
    await db.insert(solutions).values({
      id: solutionId, slug: bundle, name: product.name, description: product.description, category: product.category, priceCents: product.priceCents,
      componentSumCents: product.componentSumCents, valueTier: product.valueTier, maintenanceLevel: product.maintenanceLevel, geography: product.geography,
      inputSchema: product.inputSchema, isActive: true, x402Enabled: true,
    });
    await db.insert(solutionSteps).values(product.steps.map((step) => ({ solutionId, ...step })));
    await db.insert(users).values({ id: userId, email: `bundle-repairs-${userId}@example.test`, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) });
    const { openWallet } = await import("../lib/wallet-service.js");
    walletId = (await db.transaction((tx) => openWallet(tx, { userId, grantCents: START, type: "trial_credit", description: "bundle repairs test" }))).id;
    (await import("./x402-gateway-v2.js")).__resetX402CacheForTests();
    return product.priceCents;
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

  describe("invoice-verify-sg", () => {
    const REGISTERED = "EXAMPLE TRADING PTE. LTD.";
    const INPUT = { ...example("invoice-verify-sg"), company_name: "Example Trading", sender_email: "billing@example.com", sender_url: "https://example.com", invoice_data: { total: 1 } };
    const allAnswer = () => Object.fromEntries(SOLUTIONS.find((s) => s.slug === "invoice-verify-sg")!.steps.map((s) => [s.capabilitySlug, { answered: true }]));

    it("every check gets the input it reads, and the screening gets the registered name", async () => {
      answers = { ...allAnswer(), "singapore-company-data": { company_name: REGISTERED, status: "Registered" } };
      await run("invoice-verify-sg", INPUT, { status: "completed", steps: answers });
      expect(sent).toMatchObject({
        "singapore-company-data": { company_name: "Example Trading" },
        "iban-validate": { iban: INPUT.iban },
        "bank-bic-lookup": { bic: INPUT.bic },
        "sanctions-check": { name: REGISTERED },
        "adverse-media-check": { entity_name: REGISTERED },
        "invoice-validate": { invoice: { total: 1 } },
        "domain-reputation": { domain: "example.com" },
        "whois-lookup": { domain: "example.com" },
        "email-validate": { email: "billing@example.com" },
        "dns-lookup": { domain: "example.com" },
        "redirect-trace": { url: "https://example.com" },
        "risk-narrative-generate": { context: "invoice_fraud", check_results: { "sanctions-check": { answered: true } } },
      });
    }, 60_000);

    it("one check failing leaves the others, and the summary sees the failure", async () => {
      answers = { ...allAnswer(), "singapore-company-data": { company_name: REGISTERED } };
      delete answers["bank-bic-lookup"];
      await run("invoice-verify-sg", INPUT, { status: "partial", steps: { ...answers, "bank-bic-lookup": FAILED } });
      expect(sent["risk-narrative-generate"]!.check_results["bank-bic-lookup"]).toMatchObject(FAILED);
    }, 60_000);

    it("costs nothing when no check answered", async () => {
      await run("invoice-verify-sg", INPUT, { status: "failed", steps: { "singapore-company-data": FAILED, "bank-bic-lookup": FAILED, "risk-narrative-generate": SKIPPED } });
    }, 60_000);
  });
});
