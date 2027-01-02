/**
 * POST /v1/do with an API key and a bundle's exact slug runs that bundle by the
 * solutions route's own code. Money is the point of this file: the same price,
 * the same limits and refunds as POST /v1/solutions/:slug/execute, one
 * Idempotency-Key across both routes, and nothing that runs or charges for a
 * caller who did not name the bundle or has no key.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { useTestDatabase } from "../test-support/integration-db.js";
import {
  apiKeys, batchOrders, capabilities, failedRequests, solutions, solutionSteps, transactions, users, wallets, walletReservations, walletTransactions,
} from "../db/schema.js";
import { getKeyPrefix, hashApiKey } from "../lib/auth.js";
import { remainingCallMs } from "../lib/call-cost.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "do-bundle-secret-at-least-32-chars-long-0000";
  process.env.ADMIN_SECRET ??= "do-bundle-admin-secret-at-least-32-chars-00";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_do_bundle_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_do_bundle_placeholder";
}
const DATABASE_URL_TEST = useTestDatabase();
const describeDb = DATABASE_URL_TEST ? describe : describe.skip;

const PRICE = 150;
const START = 5_000;
const LONG = 1_000_000;

type Behaviour = "ok" | "slow" | "partial" | "fail" | "slow-fail" | "gated";
type Body = Record<string, any>;

/** How every option refusal ends. A key already used may belong to a call that was charged. */
const NOT_RUN = "This request did not run and was not charged. An earlier request with the same Idempotency-Key is not affected.";

describeDb("POST /v1/do with a bundle's exact slug", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: typeof import("../app.js")["app"];
  let behaviour: Behaviour = "ok";
  let runs = 0;
  let budgets: number[] = [];
  const first = `dobundle-a-${randomUUID().slice(0, 8)}`;
  const second = `dobundle-b-${randomUUID().slice(0, 8)}`;
  let userId = "", walletId = "", solutionId = "", bundle = "", apiKey = "";

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 8 });
    db = drizzle(client);
    const { registerCapability } = await import("../capabilities/index.js");
    const provenance = () => ({ source: "do-bundle-test", fetched_at: new Date().toISOString() });
    registerCapability(first, async () => {
      runs++;
      budgets.push(remainingCallMs(LONG));
      if (behaviour === "slow" || behaviour === "slow-fail") await new Promise((r) => setTimeout(r, 500));
      if (behaviour === "fail" || behaviour === "slow-fail") throw new Error("upstream down");
      return { output: { found: behaviour !== "gated" }, provenance: provenance() };
    });
    registerCapability(second, async () => {
      if (behaviour === "partial" || behaviour === "fail" || behaviour === "slow-fail") throw new Error("upstream down");
      return { output: { score: 7 }, provenance: provenance() };
    });
    for (const slug of [first, second]) {
      await db.insert(capabilities).values({
        slug, name: slug, description: "Seeded by the /v1/do bundle test.", category: "developer-tools",
        inputSchema: { type: "object" }, outputSchema: { type: "object" }, priceCents: 10,
        isActive: true, avgLatencyMs: 50, lifecycleState: "active", visible: true,
      });
    }
    ({ app } = await import("../app.js"));
  }, 120_000);

  afterAll(async () => {
    await db.delete(capabilities).where(inArray(capabilities.slug, [first, second]));
    await client.end();
  });

  beforeEach(async () => {
    behaviour = "ok"; runs = 0; budgets = [];
    [userId, solutionId, bundle] = [randomUUID(), randomUUID(), `do-bundle-${randomUUID().slice(0, 8)}`];
    apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(users).values({ id: userId, email: `do-bundle-${userId}@example.test`, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) });
    const { openWallet } = await import("../lib/wallet-service.js");
    walletId = (await db.transaction((tx) => openWallet(tx, { userId, grantCents: START, type: "trial_credit", description: "do bundle test" }))).id;
    await db.insert(solutions).values({
      id: solutionId, slug: bundle, name: "Do bundle probe", description: "Seeded by the /v1/do bundle test.", category: "compliance",
      priceCents: PRICE, componentSumCents: 20, valueTier: "standard", maintenanceLevel: "low", geography: "EU",
      inputSchema: { type: "object", properties: { probe: { type: "string" } }, required: ["probe"] }, isActive: true,
    });
    await db.insert(solutionSteps).values([
      { solutionId, capabilitySlug: first, stepOrder: 1, inputMap: { probe: "$input.probe" }, gateCondition: { field: "found", equals: false, reason: "Nothing found." } },
      { solutionId, capabilitySlug: second, stepOrder: 2, inputMap: { probe: "$input.probe" } },
    ]);
  });

  afterEach(async () => {
    await db.delete(batchOrders).where(eq(batchOrders.userId, userId));
    await db.delete(walletReservations).where(eq(walletReservations.userId, userId));
    await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
    await db.delete(transactions).where(eq(transactions.userId, userId));
    await db.delete(apiKeys).where(eq(apiKeys.userId, userId));
    await db.delete(wallets).where(eq(wallets.id, walletId));
    // The unmet-demand row is written without waiting, so it can land late.
    await vi.waitFor(async () => {
      await db.delete(failedRequests).where(eq(failedRequests.userId, userId));
      await db.delete(users).where(eq(users.id, userId));
    });
    await db.delete(solutionSteps).where(eq(solutionSteps.solutionId, solutionId));
    await db.delete(solutions).where(eq(solutions.id, solutionId));
  });

  async function post(path: string, body: Body, opts: { key?: string; as?: string | null } = {}) {
    const as = opts.as === undefined ? apiKey : opts.as;
    const res = await app.request(`http://localhost${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(as ? { Authorization: `Bearer ${as}` } : {}), ...(opts.key ? { "Idempotency-Key": opts.key } : {}) },
      body: JSON.stringify(body),
    });
    return { status: res.status, headers: res.headers, body: (await res.json()) as Body };
  }
  /** With a new Idempotency-Key unless the test names one: a bundle needs it here. */
  const viaDo = (extra: Body = {}, opts: { key?: string; as?: string | null } = {}) =>
    post("/v1/do", { capability_slug: bundle, inputs: { probe: "a" }, max_price_cents: 500, ...extra }, { key: `k-${randomUUID()}`, ...opts });
  const viaSolutions = (extra: Body = {}, opts: { key?: string; as?: string | null } = {}) =>
    post(`/v1/solutions/${bundle}/execute`, { inputs: { probe: "a" }, max_price_cents: 500, ...extra }, opts);
  const rows = () => db.select().from(transactions).where(eq(transactions.userId, userId));
  const balance = async () => (await db.select({ b: wallets.balanceCents }).from(wallets).where(eq(wallets.id, walletId)))[0]!.b;
  async function expectUntouched(cents = START) {
    expect(runs).toBe(0);
    expect(await rows()).toHaveLength(0);
    expect(await balance()).toBe(cents);
    expect(await db.select().from(walletReservations).where(eq(walletReservations.userId, userId))).toHaveLength(0);
  }

  it("runs the bundle, charges its price once and answers in the shape of /v1/do", async () => {
    const { status, headers, body } = await viaDo();
    expect(status).toBe(200);
    expect(body.result).toMatchObject({
      status: "completed", capability_used: bundle, solution_slug: bundle, price_cents: PRICE, wallet_balance_cents: START - PRICE,
      output: { solution_slug: bundle, status: "completed", steps: { [first]: { found: true }, [second]: { score: 7 } }, step_count: 2 },
      provenance: { source: `strale-bundle:${bundle}` },
    });
    expect(typeof body.result.latency_ms).toBe("number");
    expect(body.meta.audit).toMatchObject({ solutionSlug: bundle, stepsSucceeded: 2, refunded: false });
    expect(headers.get("X-Cost-Cents")).toBe(String(PRICE));
    expect(headers.get("X-Credits-Remaining")).toBe(String(START - PRICE));
    expect(runs).toBe(1);
    expect(await balance()).toBe(START - PRICE);
    const [row] = await rows();
    expect(row).toMatchObject({ id: body.result.transaction_id, solutionSlug: bundle, capabilityId: null, status: "completed", priceCents: PRICE });
    const reservations = await db.select().from(walletReservations).where(eq(walletReservations.transactionId, row!.id));
    expect(reservations.map((r) => r.state)).toEqual(["captured"]);
  });

  it("the transaction id from /v1/do opens the stored result", async () => {
    const { body } = await viaDo();
    const res = await app.request(`http://localhost/v1/transactions/${body.result.transaction_id}`, { headers: { Authorization: `Bearer ${apiKey}` } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ type: "solution", solution_slug: bundle, status: "completed", price_cents: PRICE, output: { [second]: { score: 7 } } });
  });

  it.each<[Behaviour, number]>([["ok", PRICE], ["partial", PRICE], ["gated", 0], ["fail", 0]])(
    "charges a run that is %s the same on both routes (%i cents)", async (kind, charged) => {
      behaviour = kind;
      const solutionsAnswer = await viaSolutions();
      expect(solutionsAnswer.status).toBe(200);
      expect(await balance()).toBe(START - charged);
      const doAnswer = await viaDo();
      expect(await balance()).toBe(START - 2 * charged);
      const stored = await rows();
      expect(stored.map((r) => [r.status, r.priceCents])).toEqual(Array(2).fill([kind === "fail" ? "failed" : "completed", charged]));
      if (kind === "fail") {
        expect(doAnswer.status).toBe(500);
        expect(doAnswer.body.error_code).toBe("execution_failed");
        expect(doAnswer.body.message).toContain("You were not charged.");
        expect(doAnswer.body.details).toMatchObject({ solution_slug: bundle, wallet_balance_cents: START, charged: false });
        expect(stored.map((r) => r.id)).toContain(doAnswer.body.details.transaction_id);
        expect(doAnswer.body.details.errors).toEqual(solutionsAnswer.body.result.details.errors);
        expect(doAnswer.body.details.gated).toMatchObject({ stopped_at: first, charged: false });
        expect(doAnswer.body.details.gated).toEqual(solutionsAnswer.body.result.gated);
        return;
      }
      // Everything the solutions route says about the bundle is in `output`.
      const { transaction_id, latency_ms, price_cents, wallet_balance_cents, ...said } = solutionsAnswer.body.result;
      expect(doAnswer.status).toBe(200);
      expect(doAnswer.body.result.price_cents).toBe(charged);
      expect(doAnswer.body.result.output).toEqual(said);
      expect(said.status).toBe(kind === "partial" ? "partial" : "completed");
      if (kind === "gated") expect(doAnswer.body.result.output.gated).toMatchObject({ stopped_at: first, charged: false });
    });

  describe("max_price_cents is a hard ceiling", () => {
    it.each([PRICE - 1, PRICE - 0.4, 0.5])("a ceiling of %s refuses before anything runs, on both routes", async (max) => {
      for (const call of [viaDo, viaSolutions]) {
        const { status, body } = await call({ max_price_cents: max });
        expect(status).toBe(402);
        expect(body.error_code).toBe("budget_exceeded");
        expect(body.details).toMatchObject({ solution_slug: bundle, actual_price_cents: PRICE, max_price_cents: max });
      }
      await expectUntouched();
    });

    it("a ceiling equal to the price runs, and /v1/do still requires one", async () => {
      expect((await viaDo({ max_price_cents: undefined })).status).toBe(400);
      await expectUntouched();
      expect((await viaDo({ max_price_cents: PRICE })).status).toBe(200);
    });
  });

  it.each([[{ inputs: {} }], [{ inputs: undefined }], [{ inputs: "a" }], [{ inputs: ["a"] }]])("refuses %j with a 400 and no charge", async (extra) => {
    const { status, body } = await viaDo(extra);
    expect(status).toBe(400);
    expect(body.error_code).toBe("invalid_request");
    // The bundle's own answer about its inputs, not "this is a bundle".
    expect(body.message).toMatch(/inputs|probe/i);
    expect(body.message).not.toContain("is a solution");
    await expectUntouched();
  });

  it.each([[{ require_fresh: true }, "require_fresh"], [{ max_latency_ms: 2000 }, "max_latency_ms"], [{ max_total_price_cents: PRICE - 1 }, "max_total_price_cents"]])(
    "refuses %j, which a bundle cannot honour, on both routes instead of running and charging", async (extra, name) => {
      for (const call of [viaDo, viaSolutions]) {
        const { status, body } = await call(extra);
        expect(status).toBe(400);
        expect(body.message).toContain(`'${name}' is not supported for a`);
        expect(body.message).toContain(NOT_RUN);
      }
      await expectUntouched();
    });

  // "true" and 1 used to mean a run, and a charge.
  const unclear = [
    { dry_run: "true" }, { dry_run: "false" }, { dry_run: 1 }, { dry_run: {} }, { require_fresh: "true" }, { max_latency_ms: "2000" }, { max_latency_ms: 0 },
  ];
  it.each(unclear)("refuses %j on both routes and for a tool, and charges nothing", async (extra) => {
    const answers = [await viaDo(extra), await viaSolutions(extra), await viaDo({ ...extra, capability_slug: second })];
    for (const { status, body } of answers) {
      expect([status, body.error_code, body.details?.charged]).toEqual([400, "invalid_request", false]);
      expect(body.message).toMatch(new RegExp(`^'${Object.keys(extra)[0]}' must be `));
      expect(body.message.endsWith(` ${NOT_RUN}`)).toBe(true);
    }
    await expectUntouched();
  });

  // Ignored, it meant a run and a charge.
  it.each([true, "true", 1])("refuses 'dryRun': %j and names 'dry_run'", async (dryRun) => {
    for (const { status, body } of [await viaDo({ dryRun }), await viaSolutions({ dryRun }), await viaDo({ dryRun, capability_slug: second })]) {
      expect([status, body.error_code, body.details?.charged]).toEqual([400, "invalid_request", false]);
      expect(body.message).toBe(`'dryRun' is not an option here; its name is 'dry_run'. ${NOT_RUN}`);
      expect(body.details.fix).toContain("'dry_run'");
    }
    await expectUntouched();
  });

  it("runs when these options are sent as null or false, which ask for nothing", async () => {
    const off = { dry_run: false, require_fresh: false, max_latency_ms: null, max_total_price_cents: null, dryRun: false };
    for (const call of [viaDo, viaSolutions]) expect((await call(off)).status).toBe(200);
    expect((await viaSolutions({ dry_run: null })).status).toBe(200);
    expect(await balance()).toBe(START - 3 * PRICE);
  });

  it.each([{ dry_run: true }, { dryRun: true }, { max_price_cents: 1 }])("refuses %j inside 'inputs', where nothing reads it", async (option) => {
    for (const call of [viaDo, viaSolutions]) {
      const { status, body } = await call({ inputs: { probe: "a", ...option } });
      expect([status, body.details?.confused_keys]).toEqual([400, Object.keys(option)]);
    }
    await expectUntouched();
  });

  describe("spending limits", () => {
    it("the account's hourly cap refuses a bundle and counts one already bought", async () => {
      await db.update(users).set({ maxSpendPerHourCents: PRICE * 2 - 1 }).where(eq(users.id, userId));
      expect((await viaSolutions()).status).toBe(200);
      const { status, body } = await viaDo();
      expect([status, body.error_code]).toEqual([429, "spend_cap_exceeded"]);
      expect(body.details).toMatchObject({ spent_cents: PRICE, requested_cents: PRICE });
      expect(await balance()).toBe(START - PRICE);
      expect(runs).toBe(1);
    });

    it("an additional key's own limit applies", async () => {
      const agentKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
      await db.insert(apiKeys).values({ userId, label: "Agent", apiKeyHash: hashApiKey(agentKey), keyPrefix: getKeyPrefix(agentKey), maxSpendTotalCents: PRICE });
      expect((await viaDo({}, { as: agentKey })).status).toBe(200);
      const refused = await viaDo({}, { as: agentKey });
      expect(refused.status).toBe(429);
      expect(runs).toBe(1);
      expect(await balance()).toBe(START - PRICE);
    });

    it("concurrent calls on both routes cannot pass the cap together", async () => {
      behaviour = "slow";
      await db.update(users).set({ maxSpendPerHourCents: PRICE }).where(eq(users.id, userId));
      const statuses = (await Promise.all([viaDo(), viaSolutions(), viaDo()])).map((r) => r.status).sort();
      expect(statuses).toEqual([200, 429, 429]);
      expect(await balance()).toBe(START - PRICE);
    });

    it("a wallet that cannot pay is refused before anything runs", async () => {
      await db.update(wallets).set({ balanceCents: PRICE - 1 }).where(eq(wallets.id, walletId));
      const { status, body } = await viaDo();
      expect([status, body.error_code]).toEqual([402, "insufficient_balance"]);
      expect(runs).toBe(0);
      expect(await balance()).toBe(PRICE - 1);
    });
  });

  describe("one Idempotency-Key, whichever route sends it", () => {
    it.each([["/v1/do", "/v1/do"], ["/v1/do", "solutions"], ["solutions", "/v1/do"]])("first on %s, again on %s: one run, one charge, the same result", async (a, b) => {
      const key = `k-${randomUUID()}`;
      const call = (route: string) => (route === "/v1/do" ? viaDo : viaSolutions)({}, { key });
      const one = await call(a);
      const two = await call(b);
      expect([one.status, two.status]).toEqual([200, 200]);
      expect(two.body.meta.idempotency_replay).toBe(true);
      const again = two.body.result ?? two.body;
      expect(again.transaction_id).toBe(one.body.result.transaction_id);
      expect(again.price_cents).toBe(PRICE);
      expect((again.output ?? again).steps).toEqual((one.body.result.output ?? one.body.result).steps);
      expect(runs).toBe(1);
      expect(await rows()).toHaveLength(1);
      expect(await balance()).toBe(START - PRICE);
    });

    it("a replay on /v1/do has the first answer's result, and the same fields at the top level", async () => {
      const key = `k-${randomUUID()}`;
      const { body: one } = await viaDo({}, { key });
      const { body } = await viaDo({}, { key });
      expect(body).toMatchObject({
        transaction_id: one.result.transaction_id, status: "completed", capability_used: bundle, price_cents: PRICE,
        latency_ms: one.result.latency_ms, wallet_balance_cents: START - PRICE,
        output: { solution_slug: bundle, status: "completed", steps: one.result.output.steps },
        provenance: { source: `strale-bundle:${bundle}` }, meta: { idempotency_replay: true, audit: { solutionSlug: bundle } },
      });
      // The time is that of the recorded end, a moment before the first answer's own.
      // A bundle's record does not hold step_count; its steps are all listed.
      const { step_count: _count, ...output } = one.result.output;
      expect(body.result).toMatchObject({ ...one.result, output, provenance: { source: one.result.provenance.source } });
      expect(Object.keys(body.result)).toEqual(expect.arrayContaining(Object.keys(one.result)));
    });

    it("a replay still says that a run was partial", async () => {
      behaviour = "partial";
      const key = `k-${randomUUID()}`;
      await viaSolutions({}, { key });
      expect((await viaDo({}, { key })).body).toMatchObject({ status: "completed", price_cents: PRICE, output: { status: "partial" } });
    });

    it("a replay of a run that was stopped and refunded shows no price", async () => {
      behaviour = "gated";
      const key = `k-${randomUUID()}`;
      expect((await viaDo({}, { key })).body.result.price_cents).toBe(0);
      expect((await viaDo({}, { key })).body).toMatchObject({
        status: "completed", price_cents: 0, output: { gated: { stopped_at: first, reason: "Nothing found.", charged: false } },
      });
      expect(await balance()).toBe(START);
    });

    it.each<Behaviour>(["ok", "partial", "gated", "fail"])("a replay of a run that is %s says the same about it on both routes", async (kind) => {
      behaviour = kind;
      const key = `k-${randomUUID()}`;
      await viaDo({}, { key });
      const { transaction_id, latency_ms, price_cents, ...said } = (await viaSolutions({}, { key })).body.result;
      const { body } = await viaDo({}, { key });
      expect(body.output).toEqual(said);
      expect(body).toMatchObject({ transaction_id, latency_ms, price_cents });
      const { result, meta: _meta, ...flat } = body;
      expect(result).toEqual(flat);
      expect(result.status).toBe(kind === "fail" ? "failed" : "completed");
      // The reasons are in it, so that a refunded run does not read as a success.
      if (kind === "gated" || kind === "fail") expect(body.output.gated.charged).toBe(false);
      if (kind === "partial" || kind === "fail") expect(body.output.details.errors.length).toBeGreaterThan(0);
    });

    it("a failed run is replayed as failed and free, and is not run again", async () => {
      behaviour = "fail";
      const key = `k-${randomUUID()}`;
      expect((await viaDo({}, { key })).status).toBe(500);
      behaviour = "ok";
      const { status, body } = await viaDo({}, { key });
      expect(status).toBe(200);
      expect(body).toMatchObject({ status: "failed", price_cents: 0, output: { status: "failed" }, meta: { idempotency_replay: true } });
      expect(runs).toBe(1);
      expect(await balance()).toBe(START);
    });

    it("two at once on different routes run once and charge once", async () => {
      behaviour = "slow";
      const key = `k-${randomUUID()}`;
      const answers = await Promise.all([viaDo({}, { key }), viaSolutions({}, { key })]);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(answers.find((r) => r.status === 409)!.body.error_code).toBe("request_in_progress");
      expect(runs).toBe(1);
      expect(await balance()).toBe(START - PRICE);
    });

    it("a key spent on other inputs, a single tool or a batch is refused, in both directions", async () => {
      const [forBundle, forTool, forBatch] = [0, 1, 2].map(() => `k-${randomUUID()}`);
      const tool = (key: string) => post("/v1/do", { capability_slug: second, inputs: {}, max_price_cents: 500 }, { key });
      expect((await viaDo({}, { key: forBundle })).status).toBe(200);
      expect((await tool(forTool!)).status).toBe(200);
      const [cap] = await db.select({ id: capabilities.id }).from(capabilities).where(eq(capabilities.slug, second));
      await db.insert(batchOrders).values({
        userId, capabilityId: cap!.id, idempotencyKey: forBatch!, idempotencyFingerprint: "x".repeat(64), itemCount: 1,
        unitPriceCents: 10, quotedTotalCents: 10, maxTotalPriceCents: 10, itemReservationIds: [],
      });
      const before = await balance();
      const refused = [
        await viaDo({ inputs: { probe: "other" } }, { key: forBundle }),
        await tool(forBundle!),
        await viaDo({}, { key: forTool }),
        await viaDo({}, { key: forBatch }),
      ];
      expect(refused.map((r) => [r.status, r.body.error_code])).toEqual(Array(4).fill([409, "idempotency_key_reused"]));
      expect(runs).toBe(1);
      expect(await balance()).toBe(before);
    });
  });

  describe("a bundle needs an Idempotency-Key on /v1/do", () => {
    it("is refused without one before anything runs, with what to send and the other endpoint", async () => {
      const { status, body } = await viaDo({}, { key: undefined });
      expect([status, body.error_code]).toEqual([400, "invalid_request"]);
      expect(body.message).toContain("Nothing ran and you were not charged.");
      expect(body.details.solution_slug).toBe(bundle);
      expect(body.details.fix).toContain("unique value for each run");
      expect(body.details.fix).toContain("If no answer comes, repeat the call with the same value");
      expect(body.details.fix).toContain(`POST /v1/solutions/${bundle}/execute`);
      await expectUntouched();
    });

    it("a dry run, a tool and the bundle's own endpoint do not", async () => {
      expect((await viaDo({ dry_run: true }, { key: undefined })).body).toMatchObject({ dry_run: true, price_cents: PRICE });
      await expectUntouched();
      expect((await viaDo({ capability_slug: second }, { key: undefined })).status).toBe(200);
      expect((await viaSolutions()).status).toBe(200);
    });
  });

  it.each([["with", true], ["without", false]])("a tool's key is refused for a bundle on both routes, %s a fingerprint on its row", async (_what, fingerprinted) => {
    const key = `k-${randomUUID()}`;
    await viaDo({ capability_slug: second }, { key });
    if (!fingerprinted) await db.update(transactions).set({ idempotencyFingerprint: null }).where(eq(transactions.userId, userId));
    const [run] = await rows();
    for (const call of [viaDo, viaSolutions]) {
      const { status, body } = await call({}, { key });
      expect([status, body.error_code, body.details.conflicting_transaction_id]).toEqual([409, "idempotency_key_reused", run!.id]);
    }
    expect(runs).toBe(0);
    // A tool's name with such a key is answered as before: refused only if the row can tell.
    const other = await viaDo({ capability_slug: first }, { key });
    expect([other.status, other.body.transaction_id]).toEqual(fingerprinted ? [409, undefined] : [200, run!.id]);
    // The tool itself is still replayed, as before, also if a bundle has the same slug.
    try {
      for (const slug of [bundle, second]) {
        await db.update(solutions).set({ slug }).where(eq(solutions.id, solutionId));
        expect((await viaDo({ capability_slug: second }, { key })).body).toMatchObject({ transaction_id: run!.id, output: { score: 7 } });
      }
    } finally {
      await db.update(solutions).set({ slug: bundle }).where(eq(solutions.id, solutionId));
    }
    expect(await balance()).toBe(START - 10);
  });

  describe.each(["/v1/do", "solutions"])("dry_run on %s", (route) => {
    const call = (extra: Body = {}, opts: { key?: string } = {}) => (route === "/v1/do" ? viaDo : viaSolutions)({ dry_run: true, ...extra }, opts);
    it("quotes the bundle and writes nothing", async () => {
      const { status, body } = await call();
      expect(status).toBe(200);
      expect(body).toEqual({
        dry_run: true, would_execute: bundle, price_cents: PRICE,
        wallet_balance_cents: START, available_cents: START, held_cents: 0, wallet_sufficient: true,
      });
      await expectUntouched();
    });

    it("does not use up an Idempotency-Key, and quotes again under one that bought a run", async () => {
      const key = `k-${randomUUID()}`;
      expect((await call({}, { key })).body).toMatchObject({ dry_run: true, price_cents: PRICE });
      await expectUntouched();
      const bought = await call({ dry_run: false }, { key });
      expect(bought.status).toBe(200);
      expect(bought.body.result.price_cents).toBe(PRICE);
      expect((await call({}, { key })).body).toMatchObject({ dry_run: true, wallet_balance_cents: START - PRICE });
      expect(runs).toBe(1);
      expect(await rows()).toHaveLength(1);
      expect(await balance()).toBe(START - PRICE);
    });

    it("says what would stop the call: the ceiling, the inputs, the cap", async () => {
      expect((await call({ max_price_cents: PRICE - 1 })).status).toBe(402);
      expect((await call({ inputs: {} })).status).toBe(400);
      await db.update(users).set({ maxSpendPerHourCents: PRICE - 1 }).where(eq(users.id, userId));
      const capped = await call();
      expect([capped.status, capped.body.error_code]).toEqual([429, "spend_cap_exceeded"]);
      await db.update(users).set({ maxSpendPerHourCents: PRICE }).where(eq(users.id, userId));
      expect((await call()).body).toMatchObject({ dry_run: true, wallet_sufficient: true });
      await expectUntouched();
    });

    it("quotes an account whose balance is too low, and says so", async () => {
      await db.update(wallets).set({ balanceCents: PRICE - 1 }).where(eq(wallets.id, walletId));
      const { status, body } = await call();
      expect(status).toBe(200);
      expect(body).toMatchObject({ dry_run: true, price_cents: PRICE, available_cents: PRICE - 1, wallet_sufficient: false });
      await expectUntouched(PRICE - 1);
    });
  });

  it("timeout_seconds does not cut a bundle's steps, on /v1/do as on the solutions route", async () => {
    await viaDo({ timeout_seconds: 5 });
    await viaSolutions();
    expect(budgets).toEqual([LONG, LONG]);
  });

  it("a caller that stops waiting is charged once and collects the result with the same key", async () => {
    behaviour = "slow";
    const { serve } = await import("@hono/node-server");
    const server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" });
    try {
      await vi.waitFor(() => expect(server.address()).toBeTruthy());
      const { port } = server.address() as { port: number };
      const key = `k-${randomUUID()}`;
      const send = (signal?: AbortSignal) => fetch(`http://127.0.0.1:${port}/v1/do`, {
        method: "POST", signal,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}`, "Idempotency-Key": key },
        body: JSON.stringify({ capability_slug: bundle, inputs: { probe: "a" }, max_price_cents: PRICE }),
      });
      const gone = new AbortController();
      const abandoned = send(gone.signal).catch((err: Error) => err.name);
      await vi.waitFor(() => expect(runs).toBe(1), 5_000);
      gone.abort();
      expect(await abandoned).toBe("AbortError");
      const early = await send();
      expect([early.status, ((await early.json()) as Body).error_code]).toEqual([409, "request_in_progress"]);
      const collected = await vi.waitFor(async () => {
        const res = await send();
        expect(res.status).toBe(200);
        return (await res.json()) as Body;
      }, { timeout: 5_000, interval: 200 });
      expect(collected).toMatchObject({ status: "completed", price_cents: PRICE, output: { steps: { [second]: { score: 7 } } } });
      expect(runs).toBe(1);
      expect(await balance()).toBe(START - PRICE);
    } finally {
      server.close();
    }
  });

  describe("a key already spent on a bundle", () => {
    it.each([["free", true], ["paid", false]])("is refused for a %s tool", async (_, isFreeTier) => {
      await db.update(capabilities).set({ isFreeTier }).where(eq(capabilities.slug, first));
      try {
        const key = `k-${randomUUID()}`;
        await viaDo({}, { key });
        const [run] = await rows();
        const { status, body } = await viaDo({ capability_slug: first }, { key });
        expect([status, body.error_code]).toEqual([409, "idempotency_key_reused"]);
        expect(body.details.conflicting_transaction_id).toBe(run!.id);
        expect(runs).toBe(1);
        expect(await balance()).toBe(START - PRICE);
      } finally {
        await db.update(capabilities).set({ isFreeTier: false }).where(eq(capabilities.slug, first));
      }
    });
  });

  describe("/a2a, which stops waiting before a long run is done", () => {
    const realFetch = globalThis.fetch;
    const realTimeout = AbortSignal.timeout;
    let wait = 90_000;
    let inner: (() => Response) | null = null;
    beforeEach(() => {
      wait = 90_000; inner = null;
      // The proxied call goes to the app itself, and its 90 seconds become `wait`.
      vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => realTimeout.call(AbortSignal, ms === 90_000 ? wait : ms));
      globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        if (!String(url).includes("/v1/do")) return realFetch(url, init);
        const run = app.request("http://localhost/v1/do", { method: "POST", headers: init!.headers, body: init!.body });
        const cut = new Promise<never>((_, no) => init!.signal!.addEventListener("abort", () => no(init!.signal!.reason)));
        const res = await Promise.race([run, cut]);
        return inner ? inner() : res;
      }) as typeof fetch;
    });
    afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });

    const send = async (skillId: string, key?: string) =>
      (await post("/a2a", { jsonrpc: "2.0", id: 1, method: "message/send", params: { skillId, message: { messageId: "m-1", parts: [{ kind: "data", data: { probe: "a" } }] } } }, { key })).body;

    it("a slug that is not text never runs a bundle, here or on /v1/do", async () => {
      await send([bundle] as never);
      expect((await viaDo({ capability_slug: [bundle] })).status).toBe(400);
      await expectUntouched();
    });

    it.each([[{ a: 1 }], [["x"]], [5]])("a task that is not text is a 400 and charges nothing (%j)", async (task) => {
      const { status, body } = await viaDo({ capability_slug: undefined, task } as never);
      expect({ status, message: body.message }).toEqual({ status: 400, message: "'task' must be text." });
      await expectUntouched();
    });

    it("a task that is not text does not stop a call that names its tool", async () => {
      const { status } = await viaDo({ task: { a: 1 } } as never);
      expect(status).toBe(200);
    });

    it("a bundle without an Idempotency-Key is refused before anything runs", async () => {
      const { result } = await send(bundle);
      expect(result.status.state).toBe("failed");
      expect(result.status.message.parts[0].text).toContain("Nothing ran and you were not charged.");
      expect(result.status.details.fix).toContain("Idempotency-Key");
      await expectUntouched();
    });

    it("a bundle that outlasts the wait is never 'retry': the same key collects it, charged once", async () => {
      behaviour = "slow"; wait = 150;
      const key = `k-${randomUUID()}`;
      const { error } = await send(bundle, key);
      expect(error.message).toContain("may still finish");
      expect(error.message).toContain("charged");
      expect(error.data.details).toMatchObject({ retryable: false, outcome: "unknown" });
      expect(error.data.details.next_step).toContain("same Idempotency-Key");
      expect(error.data.details.next_step).toContain("/v1/transactions");
      expect(JSON.stringify(error)).not.toMatch(/backoff/i);
      wait = 90_000;
      const early = (await send(bundle, key)).result;
      expect(early.status.state).toBe("failed");
      expect(early.status.message.parts[0].text).toContain("same Idempotency-Key");
      const done = await vi.waitFor(async () => {
        const { result } = await send(bundle, key);
        expect(result.status.state).toBe("completed");
        return result;
      }, { timeout: 5_000, interval: 200 });
      expect(done.artifacts[0].parts[0].data.steps[second]).toEqual({ score: 7 });
      expect(runs).toBe(1);
      expect(await rows()).toHaveLength(1);
      expect(await balance()).toBe(START - PRICE);
    });

    it.each([["bundle"], ["tool"]])("a %s that failed after the wait ended is collected as failed, with no result", async (kind) => {
      behaviour = "slow-fail"; wait = 150;
      const key = `k-${randomUUID()}`;
      const skill = kind === "bundle" ? bundle : first;
      expect((await send(skill, key)).error.data.details.outcome).toBe("unknown");
      wait = 90_000;
      await vi.waitFor(async () => expect((await rows()).map((r) => r.status)).toEqual(["failed"]), { timeout: 5_000, interval: 100 });
      const { result } = await send(skill, key);
      expect(result.id).toBe((await rows())[0]!.id);
      expect(result.status.state).toBe("failed");
      expect(result.status.details).toMatchObject({ charged: false });
      expect(result.status.details.fix).toContain("new Idempotency-Key");
      expect(result.status.message.parts[0].text).toContain("you were not charged");
      expect(result.artifacts).toBeUndefined();
      expect(runs).toBe(1);
      expect(await balance()).toBe(START);
    });

    it("a tool cut off without a key: a repeat is named as a new purchase", async () => {
      behaviour = "slow"; wait = 150;
      const { error } = await send(first);
      expect(error.data.details).toMatchObject({ retryable: false, outcome: "unknown" });
      expect(error.data.details.next_step).toContain("a repeat is a new purchase");
      await vi.waitFor(async () => expect((await rows()).map((r) => r.status)).toEqual(["completed"]), 5_000);
      expect(await balance()).toBe(START - 10);
    });

    it("a gateway error in place of an answer is an unknown outcome too", async () => {
      inner = () => new Response("bad gateway", { status: 502 });
      const { error } = await send(bundle, `k-${randomUUID()}`);
      expect(error.data.details).toMatchObject({ retryable: false, outcome: "unknown" });
    });

    it("a slow tool that goes to the background answers at once with its id, and no retry advice", async () => {
      await db.update(capabilities).set({ avgLatencyMs: 60_000 }).where(eq(capabilities.slug, first));
      try {
        const { result } = await send(first);
        expect(result.status.state).toBe("working");
        expect((await rows())[0]!.id).toBe(result.id);
        expect(JSON.stringify(result)).not.toMatch(/retry/i);
        await vi.waitFor(async () => expect((await rows())[0]!.status).toBe("completed"), 5_000);
      } finally {
        await db.update(capabilities).set({ avgLatencyMs: 50 }).where(eq(capabilities.slug, first));
      }
    });

    it("without an API key, a bundle gets the answer it had, by its slug or its card id", async () => {
      for (const id of [bundle, `solution-${bundle}`]) {
        const body = (await post("/a2a", { jsonrpc: "2.0", id: 1, method: "message/send", params: { skillId: id, message: { parts: [{ kind: "data", data: { probe: "a" } }] } } }, { as: null })).body;
        expect(body.result.status.state).toBe("failed");
        expect(body.result.status.details.solution_slug).toBe(bundle);
      }
      await expectUntouched();
    });

    it("takes the id the agent card gives a bundle, which /v1/do does not", async () => {
      const card = await send(`solution-${bundle}`, `k-${randomUUID()}`);
      expect(card.result.metadata).toMatchObject({ capability_used: bundle, price_cents: PRICE });
      expect((await viaDo({ capability_slug: `solution-${bundle}` })).status).toBe(404);
      expect(runs).toBe(1);
    });
  });

  describe("only an exact slug from a caller with a key", () => {
    it.each([
      ["upper case", (s: string) => s.toUpperCase()], ["one letter more", (s: string) => `${s}x`], ["a leading space", (s: string) => ` ${s}`],
    ] as const)("a slug that is only close is not found: %s", async (_what, change) => {
      const { status, body } = await viaDo({ capability_slug: change(bundle) });
      expect([status, body.error_code]).toEqual([404, "not_found"]);
      await expectUntouched();
    });

    it("the slug or name as words in 'task' never picks the bundle", async () => {
      for (const task of [bundle, "Do bundle probe", `run ${bundle}`]) {
        const { body } = await post("/v1/do", { task, inputs: { probe: "a" }, max_price_cents: 500 });
        expect(body.result?.capability_used).not.toBe(bundle);
        expect(body.details?.solution_slug).toBeUndefined();
      }
      expect((await rows()).filter((r) => r.solutionSlug !== null)).toEqual([]);
    });

    it("a switched-off bundle is not found", async () => {
      await db.update(solutions).set({ isActive: false }).where(eq(solutions.id, solutionId));
      const { status, body } = await viaDo();
      expect([status, body.error_code]).toEqual([404, "not_found"]);
      await expectUntouched();
    });

    it("a live tool with the same slug wins over the bundle", async () => {
      await db.update(solutions).set({ slug: second }).where(eq(solutions.id, solutionId));
      const { status, body } = await post("/v1/do", { capability_slug: second, inputs: {}, max_price_cents: 500 });
      expect(status).toBe(200);
      expect(body.result).toMatchObject({ capability_used: second, price_cents: 10, output: { score: 7 } });
      expect(runs).toBe(0);
    });

    it.each([[{}], [{ "X-PAYMENT": "anything" }]])("without a key the answer is the one it was (%j)", async (payment) => {
      const res = await app.request("http://localhost/v1/do", {
        method: "POST", headers: { "Content-Type": "application/json", ...payment },
        body: JSON.stringify({ capability_slug: bundle, inputs: { probe: "a" }, max_price_cents: 500 }),
      });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error_code: "invalid_request",
        message: `'${bundle}' is a solution (a bundle of checks), not a single capability. POST /v1/do runs capabilities only.`,
        details: {
          solution_slug: bundle,
          fix: `Run it with POST /v1/solutions/${bundle}/execute. GET /v1/solutions/${bundle} lists its price and inputs.`,
        },
      });
      await expectUntouched();
    });
  });
});
