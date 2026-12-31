/** A2A tasks/get says about a failed call what the caller was told when it failed. */
import { expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ auditTrail: {} as unknown }));
vi.mock("../lib/api-keys.js", () => ({ authenticateApiKey: async () => ({ user: { id: "user" } }) }));
vi.mock("../db/index.js", () => {
  const rows = () => [{ inputSchema: null, txn: { id: "33333333-3333-3333-3333-333333333333", status: "failed", error: "The register answered HTTP 503.", input: {}, output: null, priceCents: 0, latencyMs: 5, createdAt: new Date(), completedAt: new Date(), auditTrail: state.auditTrail } }];
  return { getDb: () => ({ select: () => ({ from: () => ({ leftJoin: () => ({ where: () => ({ limit: async () => rows() }) }) }) }) }) };
});

const { a2aRoute } = await import("./a2a.js");

it.each([
  ["a failure the tool called final", { retryable: false, next_step: "Choose another tool." }, { retryable: false, next_step: "Choose another tool." }],
  ["any other failure", {}, { retryable: true, next_step: expect.stringMatching(/^Retry/) }],
])("%s", async (_name, auditTrail, details) => {
  state.auditTrail = auditTrail;
  const res = await a2aRoute.request("http://localhost/", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer sk_live_real", "x-forwarded-for": "203.0.113.41" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tasks/get", params: { id: "33333333-3333-3333-3333-333333333333" } }),
  });
  expect((await res.json()).result.status.message.metadata.details).toMatchObject(details);
});
