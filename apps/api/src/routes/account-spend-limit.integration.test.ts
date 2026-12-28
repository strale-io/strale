/**
 * The account's hourly spend limit, end to end against a real Postgres: the
 * owner reads and changes it with the primary key, and every rail that refuses
 * a call over it says when it frees up, charges nothing and records nothing
 * against the tool. CI's integration-db lane; never a production DB.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { useTestDatabase } from "../test-support/integration-db.js";
import { apiKeys, capabilities, solutions, sourceHealth, solutionSteps, transactions, users, walletReservations, wallets, walletTransactions } from "../db/schema.js";
import { generateApiKey, getKeyPrefix, hashApiKey } from "../lib/auth.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "account-limit-secret-at-least-32-chars-000";
  process.env.ADMIN_SECRET ??= "account-limit-admin-at-least-32-chars-0000";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_account_limit_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_account_limit_placeholder";
}
const DATABASE_URL_TEST = useTestDatabase();
const describeDb = DATABASE_URL_TEST ? describe : describe.skip;

const PRICE = 25;
const BUNDLE_PRICE = 60;
const BALANCE = 5_000;
const MINUTE = 60_000;

describeDb("the account's hourly spend limit", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: typeof import("../app.js")["app"];
  let userId: string, walletId: string, capabilityId: string, solutionId: string;
  let slug: string, bundle: string, primary: string, secondary: string, keyId: string;
  let runs: number;

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 8 }); db = drizzle(client);
    ({ app } = await import("../app.js"));
  }, 120_000);
  afterAll(async () => { await client.end(); });

  beforeEach(async () => {
    userId = randomUUID(); walletId = randomUUID(); capabilityId = randomUUID(); solutionId = randomUUID(); keyId = randomUUID();
    primary = generateApiKey(); secondary = generateApiKey();
    slug = `acct-limit-${randomUUID().slice(0, 8)}`; bundle = `acct-bundle-${randomUUID().slice(0, 8)}`; runs = 0;
    const { registerCapability } = await import("../capabilities/index.js");
    registerCapability(slug, async () => { runs++; return { output: { ok: true }, provenance: { source: "test", fetched_at: new Date().toISOString() } }; });
    await db.insert(users).values({ id: userId, email: `${userId}@example.test`, apiKeyHash: hashApiKey(primary), keyPrefix: getKeyPrefix(primary), maxSpendPerHourCents: 100 });
    await db.insert(wallets).values({ id: walletId, userId, balanceCents: BALANCE });
    await db.insert(apiKeys).values({ id: keyId, userId, apiKeyHash: hashApiKey(secondary), keyPrefix: getKeyPrefix(secondary), label: "Service" });
    await db.insert(capabilities).values({ id: capabilityId, slug, name: "Account limit probe", description: "Synthetic account limit test", category: "developer-tools", inputSchema: { type: "object", properties: { probe: { type: "string" } } }, outputSchema: { type: "object", properties: { ok: { type: "boolean" } } }, priceCents: PRICE, isActive: true, isFreeTier: false, avgLatencyMs: 20, lifecycleState: "active", visible: true });
    await db.insert(solutions).values({ id: solutionId, slug: bundle, name: "Account limit bundle", description: "Synthetic bundle", category: "compliance", priceCents: BUNDLE_PRICE, componentSumCents: PRICE, valueTier: "standard", maintenanceLevel: "low", geography: "EU", inputSchema: { type: "object", properties: { probe: { type: "string" } } }, isActive: true });
    await db.insert(solutionSteps).values({ solutionId, capabilitySlug: slug, stepOrder: 1, inputMap: { probe: "probe" } });
  });
  afterEach(async () => {
    await db.delete(walletReservations).where(eq(walletReservations.userId, userId));
    await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
    await db.delete(transactions).where(eq(transactions.userId, userId));
    await db.delete(apiKeys).where(eq(apiKeys.userId, userId));
    await db.delete(wallets).where(eq(wallets.id, walletId));
    await db.delete(users).where(eq(users.id, userId));
    await db.delete(solutionSteps).where(eq(solutionSteps.solutionId, solutionId));
    await db.delete(solutions).where(eq(solutions.id, solutionId));
    await db.delete(sourceHealth).where(eq(sourceHealth.capabilitySlug, slug));
    await db.delete(capabilities).where(eq(capabilities.id, capabilityId));
  });

  const request = (path: string, key: string, method = "GET", body?: unknown) =>
    app.request(`http://localhost${path}`, { method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const limit = (key: string, method = "GET", body?: unknown) => request("/v1/account/spend-limit", key, method, body);
  const setLimit = (cents: unknown, key = primary) => limit(key, "PATCH", { max_spend_per_hour_cents: cents });
  const single = (key = primary) => request("/v1/do", key, "POST", { capability_slug: slug, inputs: { probe: "a" }, max_price_cents: PRICE });
  const batch = (key = primary) => request("/v1/do/batch", key, "POST", { capability_slug: slug, inputs: [{ probe: "a" }, { probe: "b" }], max_total_price_cents: 2 * PRICE });
  const solution = (key = primary) => request(`/v1/solutions/${bundle}/execute`, key, "POST", { inputs: { probe: "a" } });
  const spent = (priceCents: number, minutesAgo: number, status = "completed") =>
    db.insert(transactions).values({ userId, capabilityId, status, input: {}, priceCents, transparencyMarker: "algorithmic", createdAt: new Date(Date.now() - minutesAgo * MINUTE) });

  /** Refused, told when to come back, and nothing charged, run or held against the tool. */
  async function expectRefused(res: Response, code: string, waitMinutes: number | null, heldBefore = 0) {
    const rows = await db.select().from(transactions).where(eq(transactions.userId, userId));
    const body = await res.json() as { error_code: string; message: string; details: Record<string, any> };
    expect(res.status, JSON.stringify(body)).toBe(429);
    expect(body.error_code).toBe(code);
    if (waitMinutes === null) {
      expect(res.headers.get("Retry-After")).toBeNull();
      expect(body.details.retry_after_seconds).toBeUndefined();
      expect(body.details.fix).toMatch(/waiting does not/);
    } else {
      const seconds = Number(res.headers.get("Retry-After"));
      expect(Math.abs(seconds - waitMinutes * 60)).toBeLessThanOrEqual(20);
      expect(body.details.retry_after_seconds).toBe(seconds);
      expect(body.details.fix).toMatch(/^Retry after \d{4}-/);
    }
    expect(runs).toBe(0);
    expect(rows.every((t) => t.transparencyMarker === "algorithmic" && t.error === null)).toBe(true); // only the seeded rows
    const [wallet] = await db.select().from(wallets).where(eq(wallets.id, walletId));
    expect(wallet.balanceCents).toBe(BALANCE);
    expect(await db.select().from(walletReservations).where(eq(walletReservations.userId, userId))).toHaveLength(heldBefore);
    expect(await db.select().from(sourceHealth).where(eq(sourceHealth.capabilitySlug, slug))).toHaveLength(0);
    return { ...body, rows: rows.length };
  }

  it("lets the primary key read and change it, from the next call on", async () => {
    await spent(90, 10);
    const read = await limit(primary);
    expect(read.status).toBe(200);
    expect(read.headers.get("Cache-Control")).toBe("no-store");
    expect(await read.json()).toEqual({ max_spend_per_hour_cents: 100, spent_hour_cents: 90, min_cents: 0, max_cents: 1_000_000 });

    expect((await single()).status).toBe(429);
    const changed = await setLimit(500);
    expect(changed.status).toBe(200);
    expect(await changed.json()).toMatchObject({ max_spend_per_hour_cents: 500, spent_hour_cents: 90 });
    expect((await single()).status).toBe(200);
  });

  it("refuses an additional key, and leaves the limit alone", async () => {
    for (const res of [await limit(secondary), await setLimit(500, secondary)]) {
      expect(res.status).toBe(403);
      expect((await res.json()).error_code).toBe("primary_key_required");
    }
    const [row] = await db.select({ cap: users.maxSpendPerHourCents }).from(users).where(eq(users.id, userId));
    expect(row.cap).toBe(100);
  });

  it("changes only the caller's own account", async () => {
    const other = randomUUID();
    await db.insert(users).values({ id: other, email: `${other}@example.test`, apiKeyHash: hashApiKey(generateApiKey()), keyPrefix: "sk_live_other000" });
    try {
      expect((await setLimit(500)).status).toBe(200);
      const [row] = await db.select({ cap: users.maxSpendPerHourCents }).from(users).where(eq(users.id, other));
      expect(row.cap).toBe(10_000);
    } finally { await db.delete(users).where(eq(users.id, other)); }
  });

  // 90 of 100 spent: 40 of it 50 minutes ago, 50 of it 20 minutes ago.
  // A 25-cent call fits once the 40 leaves (10 minutes); 50 or 60 cents needs
  // the same 40 (90 - 40 = 50 left) or both (60: 40 minutes).
  it.each([
    ["POST /v1/do", () => single(), 10],
    ["POST /v1/do with an additional key", () => single(secondary), 10],
    ["POST /v1/do/batch", () => batch(), 10],
    ["a bundle", () => solution(), 40],
  ])("%s over the limit: refused, uncharged, with the wait", async (_name, call, minutes) => {
    await spent(40, 50); await spent(50, 20);
    const body = await expectRefused(await call(), "spend_cap_exceeded", minutes);
    expect(body.rows).toBe(2);
    expect(body.message).toBe(`The account's hourly spend limit (€1.00) would be exceeded. Spent in the last hour: €0.90, requested: €${(body.details.requested_cents / 100).toFixed(2)}. You were not charged.`);
    expect(body.details).toMatchObject({ spent_cents: 90, limit_cents: 100, retryable: false });
    expect(body.details.fix).toMatch(/PATCH \/v1\/account\/spend-limit.*primary key/);
  });

  it.each([["sync", 20], ["async", 60_000]])("the check under the wallet lock says the same (%s)", async (_mode, avgLatencyMs) => {
    // Calls still running are counted only by the locked check.
    await db.update(capabilities).set({ avgLatencyMs }).where(eq(capabilities.id, capabilityId));
    await spent(90, 30, "executing");
    const body = await expectRefused(await single(), "spend_cap_exceeded", 30);
    expect(body.details).toMatchObject({ spent_cents: 90, requested_cents: PRICE, limit_cents: 100 });
  });

  it("does not promise that waiting helps when one request is over the whole limit", async () => {
    expect((await setLimit(10)).status).toBe(200);
    await expectRefused(await single(), "spend_cap_exceeded", null);
    expect((await setLimit(0)).status).toBe(200); // 0 is "no paid calls", not "no limit"
    await expectRefused(await batch(), "spend_cap_exceeded", null);
  });

  it.each([["POST /v1/do", () => single(secondary)], ["POST /v1/do/batch", () => batch(secondary)], ["a bundle", () => solution(secondary)]])("%s: a key's own hourly cap is told apart and also says when it frees up", async (_name, call) => {
    await setLimit(1_000);
    await db.update(apiKeys).set({ maxSpendPerHourCents: 60 }).where(eq(apiKeys.id, keyId));
    await db.insert(walletTransactions).values({ walletId, amountCents: -40, type: "purchase", referenceId: randomUUID(), apiKeyId: keyId, createdAt: new Date(Date.now() - 45 * MINUTE) });
    const body = await expectRefused(await call(), "key_hourly_cap_exceeded", 15);
    expect(body.details).toMatchObject({ spent_cents: 40, limit_cents: 60 });
    expect(body.details.fix).toContain("PATCH /v1/api-keys/:id");
  });

  it("the wait allows for batch items that are held but not started", async () => {
    // 70 spent and 30 held, 50 asked of 100: the 40 leaving in 10 minutes is
    // enough only if the hold is forgotten; the 30 after it is needed too.
    await spent(40, 50); await spent(30, 20);
    await db.insert(walletReservations).values({ walletId, userId, amountCents: 30, mode: "hold", state: "reserved", deadlineAt: new Date(Date.now() + 10 * MINUTE) });
    const body = await expectRefused(await batch(), "spend_cap_exceeded", 40, 1);
    expect(body.details).toMatchObject({ spent_cents: 100, requested_cents: 50 });
  });

  it("names the lifetime cap when both caps block, because the hour passing would not help", async () => {
    await db.update(apiKeys).set({ maxSpendPerHourCents: 60, maxSpendTotalCents: 50 }).where(eq(apiKeys.id, keyId));
    await db.insert(walletTransactions).values({ walletId, amountCents: -40, type: "purchase", referenceId: randomUUID(), apiKeyId: keyId, createdAt: new Date(Date.now() - 45 * MINUTE) });
    await expectRefused(await single(secondary), "key_total_cap_exceeded", null);
  });

  it("a key's lifetime cap never frees up, and says so", async () => {
    await db.update(apiKeys).set({ maxSpendTotalCents: 10 }).where(eq(apiKeys.id, keyId));
    await expectRefused(await single(secondary), "key_total_cap_exceeded", null);
  });
});
