import { describe, expect, it, vi } from "vitest";

// app.ts pulls the whole route graph; stub only what needs a built workspace.
vi.mock("../routes/mcp.js", async () => {
  const { Hono } = await import("hono");
  return { mcpRoute: new Hono() };
});

// Every Strale client (TS SDK, strale-mcp, CLI, ai-sdk-strale, n8n) sends
// X-Strale-Client. A browser preflight for it must be allowed, or a browser
// caller is refused before the request is sent.
async function preflight(path: string, origin: string) {
  const { app } = await import("../app.js");
  return app.request(`http://localhost${path}`, {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": path === "/v1/do" ? "POST" : "GET",
      "Access-Control-Request-Headers": "authorization,content-type,x-strale-client",
    },
  });
}

describe("API CORS preflight allows X-Strale-Client", () => {
  it("on the restricted policy (/v1/do from strale.io)", async () => {
    const res = await preflight("/v1/do", "https://strale.io");
    expect(res.status).toBeLessThan(300);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://strale.io");
    const allowed = (res.headers.get("Access-Control-Allow-Headers") ?? "").toLowerCase();
    for (const h of ["authorization", "content-type", "x-strale-client"]) expect(allowed).toContain(h);
  });

  it("on the public policy (/v1/capabilities from any origin)", async () => {
    const res = await preflight("/v1/capabilities", "https://agent.example");
    expect(res.status).toBeLessThan(300);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const allowed = (res.headers.get("Access-Control-Allow-Headers") ?? "").toLowerCase();
    expect(allowed).toContain("x-strale-client");
  });
});
