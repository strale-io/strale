import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { AppEnv } from "../../types.js";
import { replaySyncRequest } from "./idempotency.js";

// The client packages' tests read this file as the answer to a repeated key
// (Zapier, n8n, CLI, AI SDK, LangChain, CrewAI). A change of this shape breaks
// published clients: they must be able to read both.
const fixture = JSON.parse(readFileSync(new URL("./__fixtures__/replayed-call.json", import.meta.url), "utf8"));

const db = { select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ balanceCents: 100 }] }) }) }) };

describe("the answer to a repeated idempotency key", () => {
  it("does not say which of our settings made the second source answer", async () => {
    const app = new Hono<AppEnv>();
    const recorded = {
      id: "t-1", status: "completed", solutionSlug: null, deletedAt: null, idempotencyFingerprint: "f-1", priceCents: 5, latencyMs: 5,
      output: { ok: true }, provenance: { source: "b", fallback_reason: "ZEFIX_USERNAME is required." }, auditTrail: null,
    };
    app.post("/", async (c) => (await replaySyncRequest(c, db, recorded, "f-1", "swiss-company-data", "u-1"))!);
    const body = (await (await app.request("/", { method: "POST" })).json()) as Record<string, unknown>;
    expect(body.provenance).toEqual({ source: "b", fallback_reason: "The source before this one wasn't available." });
  });

  for (const status of ["completed", "failed"]) {
    const body = fixture[status];
    it(`has the first answer's "result", and the same fields at the top level, for a ${status} call`, async () => {
      const recorded = {
        id: body.transaction_id,
        status,
        solutionSlug: null,
        deletedAt: null,
        idempotencyFingerprint: "f-1",
        priceCents: body.price_cents,
        latencyMs: body.latency_ms,
        output: body.output,
        provenance: body.provenance,
        auditTrail: null,
      };
      const app = new Hono<AppEnv>();
      app.post("/", async (c) => (await replaySyncRequest(c, db, recorded, "f-1", "vat-validate", "u-1"))!);
      const res = await app.request("/", { method: "POST" });
      expect(res.status).toBe(200);
      const answer = await res.json() as Record<string, unknown>;
      expect(answer).toEqual(body);
      const { result, meta, ...flat } = answer;
      expect(result).toEqual(flat);
    });
  }
});
