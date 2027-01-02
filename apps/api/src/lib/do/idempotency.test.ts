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
