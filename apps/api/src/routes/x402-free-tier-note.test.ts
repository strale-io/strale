// The x402 challenge for a free-tier capability says, in the JSON body only,
// that the tool also runs free at POST /v1/do. The PAYMENT-REQUIRED header,
// the price and the payment requirements stay exactly as for any other tool.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";

const state = vi.hoisted(() => ({ isFreeTier: true }));

vi.mock("../db/index.js", async () => {
  const db = {
    select: () => ({ from: () => ({ where: () => {
      const rows = [{
        id: "22222222-2222-2222-2222-222222222222", slug: "email-validate", name: "Email validate", description: "Checks an email address",
        priceCents: 3, isActive: true, visible: true, x402Enabled: true, marketplaceEligible: true, lifecycleState: "active",
        inputSchema: { type: "object", properties: { email: { type: "string" } }, required: ["email"] },
        outputSchema: null, x402Method: "POST", capabilityType: "deterministic", transparencyTag: "algorithmic",
        processesPersonalData: false, personalDataCategories: [], isFreeTier: state.isFreeTier,
      }];
      return Object.assign(Promise.resolve(rows), { limit: async () => rows });
    } }) }),
  };
  return { getDb: () => db };
});
vi.mock("../lib/rate-limit.js", () => ({ markVerifiedX402Payer: () => {}, rateLimitByIp: () => async (_c: unknown, next: () => Promise<void>) => next() }));
vi.mock("../lib/x402-gateway.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/x402-gateway.js")>(),
  isX402Configured: () => true,
  extractPaymentHeader: () => null,
}));

import { X402_FREE_TIER_NOTE, x402GatewayV2, __resetX402CacheForTests } from "./x402-gateway-v2.js";

const challenge = () => new Hono().route("/x402", x402GatewayV2).request("/x402/v2/email-validate", {
  method: "POST", headers: { "content-type": "application/json" }, body: "{}",
});
const decodeHeader = (res: Response) => JSON.parse(Buffer.from(res.headers.get("PAYMENT-REQUIRED") ?? "", "base64").toString("utf8"));

beforeEach(() => {
  process.env.X402_WALLET_ADDRESS = "0x2222222222222222222222222222222222222222";
  __resetX402CacheForTests();
});

describe("x402 v2 challenge for a free-tier capability", () => {
  it("says in the JSON body that the tool is free at POST /v1/do, and leaves the header and price alone", async () => {
    state.isFreeTier = true;
    const free = await challenge();
    expect(free.status).toBe(402);
    const freeBody = await free.json();
    expect(freeBody.error).toMatch(/^Payment required\. /);
    expect(freeBody.error).toContain(X402_FREE_TIER_NOTE);
    expect(X402_FREE_TIER_NOTE).toContain("POST https://api.strale.io/v1/do");
    const freeHeader = decodeHeader(free);
    expect(JSON.stringify(freeHeader)).not.toContain("/v1/do");

    __resetX402CacheForTests();
    state.isFreeTier = false;
    const paid = await challenge();
    const paidBody = await paid.json();
    expect(paidBody.error).not.toContain(X402_FREE_TIER_NOTE);
    // Same header and same payment terms either way.
    expect(decodeHeader(paid)).toEqual(freeHeader);
    expect(paidBody.accepts).toEqual(freeBody.accepts);
  });
});
