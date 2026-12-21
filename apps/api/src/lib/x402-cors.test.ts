import { describe, expect, it, vi } from "vitest";

// app.ts pulls the whole route graph; stub only what needs a built workspace.
vi.mock("../routes/mcp.js", async () => {
  const { Hono } = await import("hono");
  return { mcpRoute: new Hono() };
});

describe("x402 browser preflight", () => {
  it("allows the payment headers on OPTIONS /x402/:slug", async () => {
    const { app } = await import("../app.js");
    const res = await app.request("http://localhost/x402/vat-validate", {
      method: "OPTIONS",
      headers: {
        Origin: "https://agent.example",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,payment-signature,x-payment,payment",
      },
    });
    expect(res.status).toBeLessThan(300);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const allowed = (res.headers.get("Access-Control-Allow-Headers") ?? "").toLowerCase();
    for (const h of ["content-type", "payment-signature", "x-payment", "payment"]) {
      expect(allowed).toContain(h);
    }
    expect(res.headers.get("Access-Control-Allow-Methods") ?? "").toContain("POST");
  });

  it("lets a browser read the payment response headers", async () => {
    const { app } = await import("../app.js");
    const res = await app.request("http://localhost/x402/catalog", {
      headers: { Origin: "https://agent.example" },
    });
    const exposed = (res.headers.get("Access-Control-Expose-Headers") ?? "").toLowerCase();
    for (const h of ["payment-required", "payment-response", "x-payment-response"]) {
      expect(exposed).toContain(h);
    }
  });
});
