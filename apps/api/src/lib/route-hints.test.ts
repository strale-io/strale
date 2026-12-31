/**
 * The 404 for a guessed address: same shape as before, plus a next step whose
 * every address is real.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Any database use in the 404 path fails the request.
const db = vi.hoisted(() => ({ calls: 0 }));
vi.mock("../db/index.js", () => ({
  getDb: () => {
    db.calls++;
    throw new Error("the 404 path touched the database");
  },
}));

const { app } = await import("../app.js");
const { ROUTE_HINTS, DOCS_URL, TOOL_LIST, noRouteDetails, shownInput } = await import("./route-hints.js");

/** Is "METHOD /path" registered? Middleware ("*") does not count. */
function registered(use: string): boolean {
  const [method, path] = use.split(" ");
  const pattern = path.replace(/\{(\w+)\}/g, ":$1");
  return app.routes.some((r) => r.path === pattern && (r.method === method || (r.method === "ALL" && path === "/mcp")));
}

const addresses = [TOOL_LIST, ...ROUTE_HINTS.flatMap((h) => [h.use, ...(h.useItem ? [h.useItem] : [])])];

describe("route hints", () => {
  it.each([...new Set(addresses)])("%s is a route on the app", (use) => {
    expect(registered(use)).toBe(true);
  });

  it("the documentation address is a page the website builds", () => {
    expect(DOCS_URL).toBe("https://strale.io/docs");
    expect(existsSync(resolve(import.meta.dirname, "../../../web/src/pages/docs/index.astro"))).toBe(true);
  });

  it("the check catches an address that does not exist", () => {
    expect(registered("GET /v1/tools")).toBe(false);
    expect(registered("POST /v1/capabilities")).toBe(false);
  });

  it.each([
    ["/v1/tools", "GET /v1/capabilities"],
    ["/v1/tools/", "GET /v1/capabilities"],
    ["/v1/Tools/iban-validate", "GET /v1/capabilities/{slug}"],
    ["/v1/capability", "GET /v1/capabilities"],
    ["/v1/execute", "POST /v1/do"],
    ["/v1/search", "POST /v1/suggest"],
    ["/tools", "GET /v1/capabilities"],
    ["/v1/mcp", "POST /mcp"],
  ])("%s is pointed at %s", (path, use) => {
    expect(noRouteDetails(path)).toMatchObject({ try: use, fix: `Use ${use}. The documentation is at ${DOCS_URL}.` });
  });

  it.each([
    ["/v1/do/batch", "POST /v1/do/batch"],
    ["/v1/wallet/topup", "POST /v1/wallet/topup"],
    ["/v1/wallet/top-up", "POST /v1/wallet/topup"],
    ["/v1/suggest/typeahead", "GET /v1/suggest/typeahead"],
  ])("the real route under a guess, %s, is pointed at %s", (path, use) => {
    expect(registered(use)).toBe(true);
    expect(noRouteDetails(path)).toMatchObject({ try: use });
  });

  it.each(["/v1/do/anything", "/v1/wallet/history", "/v1/search/companies"])(
    "%s, below a guess with no items, gets the general answer",
    (path) => {
      expect(noRouteDetails(path)).not.toHaveProperty("try");
    },
  );

  it("a path that only starts like a guess gets the general answer", () => {
    expect(noRouteDetails("/v1/toolsmith")).toEqual({
      fix: `See ${DOCS_URL}, or list the tools with ${TOOL_LIST}.`,
      docs_url: DOCS_URL,
      tool_list: TOOL_LIST,
    });
  });
});

describe("the 404 answer", () => {
  it("keeps its status, code and message, and adds the next step without touching the database", async () => {
    // Importing the app starts one background refresh; let it finish first.
    await new Promise((done) => setTimeout(done, 100));
    db.calls = 0;
    const res = await app.request("/v1/tools");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      error_code: "not_found",
      message: "No route matches GET /v1/tools",
      details: noRouteDetails("/v1/tools"),
    });
    expect(db.calls).toBe(0);
  });

  it("answers HEAD with 404 and no body", async () => {
    const res = await app.request("/v1/tools", { method: "HEAD" });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("");
  });

  it("repeats a long or unprintable path cut short and cleaned", async () => {
    const res = await app.request(`/nothing%0A%00/${"a".repeat(5000)}`);
    const { message } = (await res.json()) as { message: string };
    expect(message.length).toBeLessThan(250);
    expect(message).not.toMatch(/[\u0000-\u001f]/);
    expect(shownInput("a\nb\u0000c")).toBe("a?b?c");
  });
});
