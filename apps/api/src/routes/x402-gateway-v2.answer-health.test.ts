/**
 * An answer sold at POST /x402/:slug gets the same health checks as one sold
 * from a wallet: the answer check (piggyback) and the circuit breaker's
 * success or failure signal, and an open breaker refuses the call before the
 * payment is verified.
 *
 * Real route, claim, settlement-intent, recording, breaker and answer-check
 * code over the real schema (PGlite). Only the facilitator, the executor and
 * the receipt builder are stubs, so nothing leaves the process.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

const state = vi.hoisted(() => ({
  db: undefined as unknown,
  executor: vi.fn(),
  verify: vi.fn(),
  settle: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
  events: [] as string[],
  /** Set to make every health recorder fail: rejected promise, or a throw. */
  recorderFault: null as null | "reject" | "throw",
  breakerFault: false,
  /** The tool's own time budget for a paid call, or null for none. */
  budgetMs: null as number | null,
  /** The time a call of this tool gets when it has no budget of its own. */
  defaultSeconds: 30,
  /** Executors registered by the capability files a test imports. */
  registered: new Map<string, (input: Record<string, unknown>) => Promise<unknown>>(),
  recorded: { success: 0, failure: 0, answer: 0 },
}));

vi.mock("../db/index.js", () => ({ getDb: () => state.db }));
vi.mock("../lib/x402-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/x402-gateway.js")>()),
  isX402Configured: () => true,
  verifyX402PaymentOnly: state.verify,
  settleX402Payment: state.settle,
  extractPayerAddress: () => null,
  extractChainAuthorization: () => null,
}));
vi.mock("../capabilities/index.js", () => ({
  getExecutor: () => state.executor,
  registerCapability: (name: string, fn: (input: Record<string, unknown>) => Promise<unknown>) => { state.registered.set(name, fn); },
}));
vi.mock("../capabilities/guarded-executor.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../capabilities/guarded-executor.js")>()),
  assertGuardedAllow: vi.fn(async () => undefined),
}));
vi.mock("../lib/receipt/settle.js", () => ({ settleExecutionReceipt: vi.fn(async () => undefined) }));
vi.mock("../lib/do/timeout.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/do/timeout.js")>()),
  x402CallBudgetMs: () => state.budgetMs,
  defaultTimeoutSeconds: () => state.defaultSeconds,
}));
vi.mock("../lib/log.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/log.js")>()),
  logError: state.logError,
  logWarn: state.logWarn,
}));

/** Count the call, then fail it on demand or run the real recorder. */
function faulty<A extends unknown[]>(kind: "success" | "failure" | "answer", real: (...a: A) => Promise<void>) {
  return (...args: A): Promise<void> => {
    state.recorded[kind]++;
    state.events.push(`record-${kind}`);
    if (state.recorderFault === "throw") throw new Error("recorder down");
    if (state.recorderFault === "reject") return Promise.reject(new Error("recorder down"));
    return real(...args);
  };
}
vi.mock("../lib/circuit-breaker.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/circuit-breaker.js")>();
  return {
    ...real,
    peekCircuitBreaker: async (slug: string) => {
      if (state.breakerFault) throw new Error("health table unavailable");
      return real.peekCircuitBreaker(slug);
    },
    recordSuccess: faulty("success", real.recordSuccess),
    recordFailure: faulty("failure", real.recordFailure),
  };
});
vi.mock("../lib/piggyback-monitor.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/piggyback-monitor.js")>();
  return { ...real, recordPiggybackResult: faulty("answer", real.recordPiggybackResult) };
});

const { realSchemaDb } = await import("../test-helpers/real-schema-pglite.js");
const schema = await import("../db/schema.js");
const { inputRefusal } = await import("../lib/capability-refusal.js");
await import("../capabilities/tax-id-validate.js");
const { x402GatewayV2, __resetX402CacheForTests } = await import("./x402-gateway-v2.js");

let pg: PGlite;
const bound: unknown[] = [];

/** drizzle over PGlite, with postgres-js's row-array result from `execute`. */
function asPostgresJs(db: any): any {
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "execute") return async (q: unknown) => (await target.execute(q)).rows;
      if (prop === "transaction") return (fn: (tx: unknown) => unknown) => target.transaction((tx: unknown) => fn(asPostgresJs(tx)));
      const value = target[prop];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

// One slug per test: the answer check caches its suite id per slug.
let n = 0;
let slug = "";

beforeAll(async () => {
  pg = await realSchemaDb();
  state.db = asPostgresJs(drizzle(pg, { schema, logger: { logQuery: (_q, params) => { bound.push(...params); } } }));
}, 60_000);
afterAll(async () => { await pg.close(); });

beforeEach(async () => {
  vi.clearAllMocks();
  __resetX402CacheForTests();
  Object.assign(state, { events: [], recorderFault: null, breakerFault: false, budgetMs: null, defaultSeconds: 30, recorded: { success: 0, failure: 0, answer: 0 } });
  bound.length = 0;
  slug = `answer-health-${++n}`;
  await pg.query(
    `INSERT INTO capabilities (slug, name, description, category, price_cents, input_schema, output_schema,
       output_field_reliability, is_active, visible, x402_enabled, marketplace_eligible, lifecycle_state,
       capability_type, transparency_tag, x402_method)
     VALUES ($1, 'Test tool', 'Test tool', 'utility', 5, $2, $3, $4, true, true, true, true, 'active',
       'deterministic', 'algorithmic', 'POST')`,
    [slug,
      JSON.stringify({ type: "object", properties: { value: { type: "string" } }, required: ["value"] }),
      JSON.stringify({ type: "object", properties: { answer: { type: "string" } }, required: ["answer"] }),
      JSON.stringify({ answer: "guaranteed" })],
  );
  state.verify.mockImplementation(async () => { state.events.push("verify"); return { valid: true, verified: { payload: {}, requirements: {} } }; });
  state.settle.mockImplementation(async () => { state.events.push("settle"); return { valid: true, settlementId: `settled-${slug}` }; });
  answers({ answer: "done" });
});

function answers(output: unknown) {
  state.executor.mockImplementation(async () => {
    state.events.push("execute");
    return { output, provenance: { source: "test", fetched_at: "2026-12-23T00:00:00.000Z" } };
  });
}
function fails(error: unknown) {
  state.executor.mockImplementation(async () => { state.events.push("execute"); throw error; });
}
const call = (opts: { payment?: string | null; body?: unknown } = {}) =>
  x402GatewayV2.request(`/v2/${slug}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(opts.payment === null ? {} : { "X-Payment": opts.payment ?? `payment-${slug}` }) },
    body: JSON.stringify(opts.body ?? { value: "test" }),
  });
const rows = async (sql: string) => (await pg.query<Record<string, any>>(sql, [slug])).rows;
const health = () => rows("SELECT * FROM source_health WHERE capability_slug = $1");
const checks = () => rows("SELECT passed, failure_reason, actual_output FROM test_results WHERE capability_slug = $1");
const calls = () => rows("SELECT t.* FROM transactions t JOIN capabilities c ON c.id = t.capability_id WHERE c.slug = $1");
/** Lets the un-awaited recorders finish; PGlite runs queries one at a time. */
async function settled() {
  for (let i = 0; i < 25; i++) { await new Promise((r) => setTimeout(r, 1)); await pg.query("SELECT 1"); }
}
const facts = () => rows("SELECT success, failure_class, fault, counts_against_capability AS counts FROM capability_invocations WHERE capability_slug = $1");
async function openTheBreaker(nextRetry = "now() + interval '20 minutes'") {
  await pg.query(
    `INSERT INTO source_health (capability_slug, state, consecutive_failures, total_failures, opened_at, next_retry_at)
     VALUES ($1, 'open', 3, 3, now(), ${nextRetry})`, [slug]);
}

describe("POST /x402/:slug records what the answer says about the tool", () => {
  it("a good answer: one passed check and one breaker success, after the settlement", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    await settled();
    expect(await checks()).toEqual([{ passed: true, failure_reason: null, actual_output: { answer: "done" } }]);
    expect(await health()).toMatchObject([{ state: "closed", total_successes: 1, total_failures: 0 }]);
    expect(state.recorded).toEqual({ success: 1, failure: 0, answer: 1 });
    expect(state.events.slice(0, 3)).toEqual(["verify", "execute", "settle"]);
    // DEC-20260504-A: every statement of the call, the recorders' included.
    expect(bound.length).toBeGreaterThan(0);
    expect(bound.filter((p) => p instanceof Date || Buffer.isBuffer(p))).toEqual([]);
  });

  it("an answer that breaks the tool's own schema is recorded as failed, and the buyer still gets it", async () => {
    answers({ something_else: 1 });
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ something_else: 1, _meta: { payment: { settlement_id: `settled-${slug}` } } });
    await settled();
    expect(await checks()).toMatchObject([{ passed: false, failure_reason: "Output does not match output_schema; Guaranteed fields missing: answer" }]);
  });

  it("an empty answer counts as a failure of the tool and is not settled", async () => {
    answers(null);
    const res = await call();
    expect(res.status).toBe(400);
    await settled();
    expect(await health()).toMatchObject([{ total_failures: 1, consecutive_failures: 1 }]);
    expect(await checks()).toEqual([]);
    expect(state.settle).not.toHaveBeenCalled();
    expect(bound.filter((p) => p instanceof Date || Buffer.isBuffer(p))).toEqual([]);
  });

  it("three upstream failures in a row open the breaker, and the fourth buyer is refused unpaid", async () => {
    fails(new Error("registry returned HTTP 503"));
    for (const p of ["a", "b", "c"]) { expect((await call({ payment: `${slug}-${p}` })).status).toBe(400); await settled(); }
    expect(await health()).toMatchObject([{ state: "open", consecutive_failures: 3 }]);
    expect((await call({ payment: `${slug}-d` })).status).toBe(503);
    expect(state.executor).toHaveBeenCalledTimes(3);
    expect(state.settle).not.toHaveBeenCalled();
  });

  it.each([
    ["a refusal by type", () => inputRefusal("Pick one company.", "value", "Send a registration number.")],
    ["a house-style input message", () => new Error("'value' must be a two-letter country code.")],
    ["a dead page the caller chose", () => new Error("URL returned HTTP 404")],
  ])("%s never counts against the tool", async (_name, error) => {
    fails(error());
    expect((await call()).status).toBe(400);
    await settled();
    expect(state.executor).toHaveBeenCalledTimes(1);
    expect(await health()).toEqual([]);
    expect(await checks()).toEqual([]);
  });

  it.each([
    ["past its own time budget does not count, as on the wallet rail", 5, 30, 0],
    ["inside its own time budget counts, whatever the default is", 60_000, 0.005, 1],
    ["past the default time does not count when it has no budget of its own", null, 0.005, 0],
    ["inside the default time counts when it has no budget of its own", null, 30, 1],
  ])("a call that failed %s", async (_name, budgetMs, defaultSeconds, failures) => {
    Object.assign(state, { budgetMs, defaultSeconds });
    state.executor.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 20));
      throw new Error("registry returned HTTP 503");
    });
    expect((await call()).status).toBe(400);
    await settled();
    expect(state.recorded).toEqual({ success: 0, failure: failures, answer: 0 });
  });

  it("input refused before execution records nothing", async () => {
    expect((await call({ body: {} })).status).toBe(400);
    await settled();
    expect(state.executor).not.toHaveBeenCalled();
    expect(state.recorded).toEqual({ success: 0, failure: 0, answer: 0 });
  });

  it("a replay of a paid call is not recorded twice", async () => {
    await call();
    const replay = await call();
    expect(await replay.json()).toMatchObject({ answer: "done", _meta: { replayed: true } });
    await settled();
    expect(state.recorded).toEqual({ success: 1, failure: 0, answer: 1 });
    expect(await checks()).toHaveLength(1);
  });

  it("a declined settlement sold nothing, so nothing is recorded", async () => {
    state.settle.mockResolvedValue({ valid: false, error: "declined" });
    expect((await call()).status).toBe(402);
    await settled();
    expect(state.recorded).toEqual({ success: 0, failure: 0, answer: 0 });
  });
});

describe("inputs that do not match the tool's schema say nothing about the tool", () => {
  /** A real tool, no stub: pure pattern matching, so nothing leaves the process. */
  async function useTaxIdValidate() {
    state.executor.mockImplementation(state.registered.get("tax-id-validate")!);
    await pg.query("UPDATE capabilities SET input_schema = $2, output_schema = $3, output_field_reliability = $4 WHERE slug = $1", [slug,
      JSON.stringify({ type: "object", required: ["tax_id"], properties: { tax_id: { type: "string" }, country_code: { type: "string" } } }),
      JSON.stringify({ type: "object", properties: { valid: { type: "boolean" } }, required: ["valid"] }),
      JSON.stringify({ valid: "guaranteed" })]);
    __resetX402CacheForTests();
  }

  it("the call runs and fails unpaid, no failure is counted, and the next buyer is served", async () => {
    await useTaxIdValidate();
    for (const p of ["a", "b", "c"]) {
      expect((await call({ payment: `${slug}-${p}`, body: { tax_id: 123 } })).status).toBe(400);
      await settled();
    }
    expect(state.executor).toHaveBeenCalledTimes(3); // attribution only: not refused
    expect(state.recorded).toEqual({ success: 0, failure: 0, answer: 0 });
    expect(await health()).toEqual([]);
    expect(await facts()).toEqual(Array(3).fill({ success: false, failure_class: "caller_input_invalid", fault: "caller", counts: false }));
    expect(state.settle).not.toHaveBeenCalled();

    const res = await call({ body: { tax_id: "SE556703748501" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ valid: true });
  });

  it("an unusable answer to such a call does not count either", async () => {
    answers({ error: "could not read the value" });
    expect((await call({ body: { value: 123 } })).status).toBe(400);
    await settled();
    expect(await health()).toEqual([]);
    expect(await facts()).toMatchObject([{ success: false, counts: false }]);
  });
});

describe("a broken tool is still caught, and never on one call alone", () => {
  const broken = () => fails(new TypeError("Cannot read properties of undefined (reading 'rows')"));

  it("one failure is counted and leaves the breaker closed; the second in a row opens it", async () => {
    broken();
    await call({ payment: `${slug}-a` });
    await settled();
    expect(await health()).toMatchObject([{ state: "closed", consecutive_failures: 1, next_retry_at: null }]);
    expect(await facts()).toMatchObject([{ counts: true }]);
    await call({ payment: `${slug}-b` });
    await settled();
    expect(await health()).toMatchObject([{ state: "open", consecutive_failures: 2, backoff_minutes: 30 }]);
    expect((await call({ payment: `${slug}-c` })).status).toBe(503);
    expect(state.executor).toHaveBeenCalledTimes(2);
    expect(bound.filter((p) => p instanceof Date || Buffer.isBuffer(p))).toEqual([]);
  });

  it("a served call in between starts the count again", async () => {
    broken();
    await call({ payment: `${slug}-a` });
    await settled();
    answers({ answer: "done" });
    await call({ payment: `${slug}-b` });
    await settled();
    broken();
    await call({ payment: `${slug}-c` });
    await settled();
    expect(await health()).toMatchObject([{ state: "closed", consecutive_failures: 1, total_failures: 2 }]);
  });
});

describe("a failing recorder never reaches the buyer or the payment", () => {
  it.each(["reject", "throw"] as const)("%s: same answer, same settlement, failure logged", async (fault) => {
    state.recorderFault = fault;
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ answer: "done", _meta: { payment: { settlement_id: `settled-${slug}` } } });
    await settled();
    expect(state.settle).toHaveBeenCalledTimes(1);
    expect(await calls()).toMatchObject([{ status: "completed", x402_settlement_id: `settled-${slug}` }]);
    const labels = state.logError.mock.calls.map(([label]) => label);
    expect(labels).toEqual(expect.arrayContaining(["circuit-breaker-record-success", "piggyback-record"]));
  });

  it("a failed call keeps its answer when the failure recorder is down", async () => {
    state.recorderFault = "throw";
    fails(new Error("registry returned HTTP 503"));
    const res = await call();
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error_code: "execution_failed" });
    await settled();
    expect(state.logError.mock.calls.map(([label]) => label)).toContain("circuit-breaker-record-failure");
  });
});

describe("an open breaker refuses an x402 call before the payment is verified", () => {
  it("clear 503: nothing verified, claimed, executed or settled", async () => {
    await openTheBreaker();
    const res = await call();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      error_code: "capability_unavailable",
      message: `Capability '${slug}' is temporarily suspended due to repeated failures. No payment was taken.`,
      details: {
        circuit_state: "open", next_retry_at: expect.stringMatching(/^\d{4}-.*Z$/), retryable: true,
        next_step: expect.stringMatching(/^Retry after \d{4}-.*Z with a freshly signed payment\.$/),
      },
    });
    expect(state.events).toEqual([]);
    expect(await calls()).toEqual([]);
  });

  it("a free tool is refused too, and is recorded when it runs", async () => {
    await pg.query("UPDATE capabilities SET price_cents = 0 WHERE slug = $1", [slug]);
    expect((await call({ payment: null })).status).toBe(200);
    await settled();
    expect(state.recorded).toEqual({ success: 1, failure: 0, answer: 1 });
    await pg.query("DELETE FROM source_health WHERE capability_slug = $1", [slug]);
    await openTheBreaker();
    const refused = await call({ payment: null });
    expect(refused.status).toBe(503);
    expect((await refused.json()).details.next_step).not.toContain("payment");
    expect(state.executor).toHaveBeenCalledTimes(1);
  });

  it("a request without a payment still gets its 402 quote", async () => {
    await openTheBreaker();
    expect((await call({ payment: null })).status).toBe(402);
  });

  it("a buyer can still collect an answer already paid for", async () => {
    await call();
    await settled();
    await pg.query("DELETE FROM source_health WHERE capability_slug = $1", [slug]);
    await openTheBreaker();
    const replay = await call();
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ answer: "done", _meta: { replayed: true } });
    expect(state.executor).toHaveBeenCalledTimes(1);
    expect(state.settle).toHaveBeenCalledTimes(1);
  });

  it("once the retry time has passed, a good call goes through and closes it", async () => {
    await openTheBreaker("now() - interval '1 minute'");
    expect((await call()).status).toBe(200);
    await settled();
    expect(await health()).toMatchObject([{ state: "closed", consecutive_failures: 0 }]);
  });

  it("a payment that does not verify leaves the breaker as it was", async () => {
    await openTheBreaker("now() - interval '1 minute'");
    const before = await health();
    state.verify.mockResolvedValue({ valid: false, error: "invalid signature" });
    expect((await call()).status).toBe(402);
    await settled();
    expect(await health()).toEqual(before);
    expect(state.executor).not.toHaveBeenCalled();
  });

  it("once the retry time has passed, one failure reopens it for longer", async () => {
    await openTheBreaker("now() - interval '1 minute'");
    fails(new Error("registry returned HTTP 503"));
    expect((await call()).status).toBe(400);
    await settled();
    expect(await health()).toMatchObject([{ state: "open", backoff_minutes: 10 }]);
    expect((await call({ payment: `${slug}-next` })).status).toBe(503);
  });

  it("an unreadable breaker does not block the sale, and is logged", async () => {
    state.breakerFault = true;
    expect((await call()).status).toBe(200);
    expect(state.logError.mock.calls.map(([label]) => label)).toContain("circuit-breaker-check-failed");
  });
});

describe("a tool that lacks one of our settings", () => {
  const RAW = "SERPER_API_KEY is required. Sign up at https://serper.dev (free tier: 2,500 queries/month).";
  const logged = () => state.logWarn.mock.calls.filter(([label]) => label === "x402-tool-setting");

  it("tells the buyer it is not their input and not charged, logs the real reason, and counts as our failure", async () => {
    fails(new Error(RAW));
    const res = await call();
    const body = await res.json() as Record<string, unknown>;
    expect(body).toMatchObject({
      error: "This tool isn't available right now. This isn't caused by your input, and you were not charged.",
      error_code: "execution_failed", charged: false, details: { retryable: true },
    });
    expect(JSON.stringify(body)).not.toMatch(/SERPER|serper/);
    expect(state.settle).not.toHaveBeenCalled();
    await settled();
    expect(logged()).toEqual([["x402-tool-setting", RAW, { slug }]]);
    expect(JSON.stringify(await calls())).not.toMatch(/SERPER|serper/);
    expect(await facts()).toMatchObject([{ success: false, failure_class: "provider_rejected", counts: true }]);
  });

  it("logs nothing of the kind for another failure", async () => {
    fails(new Error("Upstream returned HTTP 503"));
    await call();
    expect(logged()).toEqual([]);
  });
});

describe("bundles: POST /x402/solutions/:slug", () => {
  async function sellBundle() {
    const solution = `bundle-${slug}`;
    await pg.query(
      `WITH s AS (INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier, maintenance_level, geography, input_schema, is_active, x402_enabled)
         VALUES ($1, 'Test bundle', 'Test bundle', 'utility', 5, 5, 'basic', 'low', 'global', $2, true, true) RETURNING id)
       INSERT INTO solution_steps (solution_id, capability_slug, step_order, input_map) SELECT id, $3, 1, $4 FROM s`,
      [solution, JSON.stringify({ type: "object", properties: { value: { type: "string" } }, required: ["value"] }),
        slug, JSON.stringify({ value: "$input.value" })]);
    return x402GatewayV2.request(`/v2/solutions/${solution}`, {
      method: "POST", headers: { "content-type": "application/json", "X-Payment": `payment-${solution}` }, body: JSON.stringify({ value: "test" }),
    });
  }

  // The wallet bundle rail (routes/solution-execute.ts) runs the same
  // executeSolution and records neither signal; each step writes a
  // per-tool invocation fact instead, which the quality floor reads.
  it("a step writes its invocation fact, and no breaker signal or answer check", async () => {
    const res = await sellBundle();
    expect(res.status).toBe(200);
    await settled();
    expect(await rows("SELECT rail FROM capability_invocations WHERE capability_slug = $1")).toEqual([{ rail: "solution_step" }]);
    expect(state.recorded).toEqual({ success: 0, failure: 0, answer: 0 });
  });

  it("a step that lacks one of our settings: a plain sentence in the answer and the record, the reason in the log", async () => {
    const raw = "COMPANIES_HOUSE_API_KEY is required. Register for free at https://developer.company-information.service.gov.uk/";
    fails(new Error(raw));
    const text = await (await sellBundle()).text();
    expect(text).toContain("This tool isn't available right now. This isn't caused by your input.");
    expect(text).not.toContain("COMPANIES_HOUSE");
    await settled();
    expect(state.logWarn.mock.calls).toContainEqual(["solution-step-setting", raw, { capability_slug: slug }]);
    const stored = (await pg.query("SELECT output, error, audit_trail FROM transactions WHERE solution_slug = $1", [`bundle-${slug}`])).rows;
    expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored)).not.toContain("COMPANIES_HOUSE");
  });
});
