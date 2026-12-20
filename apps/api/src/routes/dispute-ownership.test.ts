/**
 * Regression: an API key speaks only for its own account's transactions.
 *
 * Before 2026-12-20 any valid primary key could file a dispute against, or
 * read the disposition notes of, any transaction id it knew, and a malformed
 * id reached Postgres and answered 500 (audit finding: dispute IDOR). Remove
 * the `transactionBelongsTo` checks in routes/dispute.ts and the "foreign
 * transaction" cases here fail: the POST answers 202 and writes a row, the
 * GET answers 200 with the notes.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { randomUUID } from "node:crypto";
import type { AppEnv } from "../types.js";
import { disputeRoute } from "./dispute.js";
import { generateAuditToken } from "../lib/audit-token.js";
import { isTransactionId } from "../lib/transaction-id.js";
import { parseVerifyDepth } from "./verify.js";

const state = vi.hoisted(() => ({
  identity: null as any,
  db: null as any,
  owner: null as string | null,
  writes: vi.fn(),
}));
vi.mock("../lib/api-keys.js", () => ({ authenticateApiKey: async () => state.identity }));
vi.mock("../db/index.js", () => ({ getDb: () => state.db }));
vi.mock("../lib/alerting.js", () => ({ sendAlert: async () => {} }));

let app: Hono<AppEnv>;
let txnId: string;
const bearer = { Authorization: "Bearer sk_live_synthetic", "Content-Type": "application/json" };

beforeEach(() => {
  state.writes.mockClear();
  txnId = randomUUID();
  // A primary key (apiKeyId null) for account A.
  state.identity = { user: { id: randomUUID() }, apiKeyId: null };
  state.owner = randomUUID(); // the transaction belongs to someone else by default
  const q: any = {
    from: () => q, leftJoin: () => q, where: () => q, limit: () => q,
    values: () => { state.writes(); return q; }, returning: () => q,
    then: (resolve: any, reject: any) =>
      Promise.resolve([{
        id: txnId, userId: state.owner, capabilityId: null, capabilitySlug: "sanctions-check",
        submittedAt: new Date(), affectedField: null, disposition: null, dispositionAt: null,
        dispositionNotes: "internal reviewer notes",
      }]).then(resolve, reject),
  };
  state.db = { select: () => q, insert: () => q };
  app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    const logger: any = { info: () => {}, warn: () => {}, child: () => logger };
    c.set("log", logger);
    await next();
  });
  app.route("/v1/transactions", disputeRoute);
});

const post = (path: string, headers: Record<string, string> = bearer, body: unknown = { reason: "Synthetic review request" }) =>
  app.request(path, { method: "POST", headers, body: JSON.stringify(body) });

describe("POST /v1/transactions/:id/dispute", () => {
  it("refuses a key filing against another account's transaction, and writes nothing", async () => {
    const res = await post(`/v1/transactions/${txnId}/dispute`);
    expect(res.status).toBe(404);
    expect(state.writes).not.toHaveBeenCalled();
  });

  it("accepts the owner's own transaction", async () => {
    state.owner = state.identity.user.id;
    const res = await post(`/v1/transactions/${txnId}/dispute`);
    expect(res.status).toBe(202);
    expect(state.writes).toHaveBeenCalledOnce();
  });

  it("still lets a key holder who also has the signed audit link proceed on the token path", async () => {
    const { token, expiresAt } = generateAuditToken(txnId);
    const res = await post(
      `/v1/transactions/${txnId}/dispute?token=${token}&expires_at=${expiresAt}`,
      bearer,
      { reason: "Synthetic review request", contact_email: "subject@example.test" },
    );
    expect(res.status).toBe(202);
  });

  it("answers 400, not 500, for an id that is not a UUID", async () => {
    const res = await post("/v1/transactions/not-a-uuid/dispute");
    expect(res.status).toBe(400);
    expect(state.writes).not.toHaveBeenCalled();
  });
});

describe("GET /v1/transactions/:id/dispute", () => {
  it("does not show another account's disposition notes", async () => {
    const res = await app.request(`/v1/transactions/${txnId}/dispute`, { headers: bearer });
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("internal reviewer notes");
  });

  it("shows the owner their own disputes", async () => {
    state.owner = state.identity.user.id;
    const res = await app.request(`/v1/transactions/${txnId}/dispute`, { headers: bearer });
    expect(res.status).toBe(200);
  });

  it("answers 400 for an id that is not a UUID", async () => {
    const res = await app.request("/v1/transactions/wa_123/dispute", { headers: bearer });
    expect(res.status).toBe(400);
  });
});

describe("shared id and depth guards", () => {
  it("accepts UUIDs only", () => {
    expect(isTransactionId(randomUUID())).toBe(true);
    expect(isTransactionId(`wa_${randomUUID()}`)).toBe(false);
    expect(isTransactionId("1 OR 1=1")).toBe(false);
  });

  it("never lets ?depth= turn into NaN (which skipped the chain walk)", () => {
    expect(parseVerifyDepth("abc")).toBe(20);
    expect(parseVerifyDepth(undefined)).toBe(20);
    expect(parseVerifyDepth("0")).toBe(1);
    expect(parseVerifyDepth("500")).toBe(50);
    expect(parseVerifyDepth("7")).toBe(7);
  });
});
