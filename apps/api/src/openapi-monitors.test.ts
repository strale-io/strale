import { afterEach, describe, expect, it, vi } from "vitest";
import { routeCoverage } from "./openapi-route-coverage.js";
import { monitorsRoute } from "./routes/monitors.js";

afterEach(() => { delete process.env.STRALE_MONITORS_ENABLED; });

/** openapi.ts reads the switch when it loads, as the server does at boot. */
async function publicDocument(value: string | undefined) {
  if (value === undefined) delete process.env.STRALE_MONITORS_ENABLED;
  else process.env.STRALE_MONITORS_ENABLED = value;
  vi.resetModules();
  return (await import("./openapi.js")).openApiSpec;
}

describe("paid monitors in the public OpenAPI document", () => {
  it.each([undefined, "internal:00000000-0000-4000-8000-00000000000a", "false"])("says nothing about monitors when the switch is %s", async (value) => {
    const spec = await publicDocument(value);
    expect(JSON.stringify(spec)).not.toMatch(/\/v1\/monitors|monthly_cap_cents/);
    expect(spec.tags.map((t: { name: string }) => t.name)).not.toContain("monitors");
  });

  it("describes every monitor route once launched, and only routes that exist", async () => {
    const spec = await publicDocument("true");
    const paths = Object.fromEntries(Object.entries(spec.paths).filter(([p]) => p.startsWith("/v1/monitors")));
    const routes = monitorsRoute.routes
      .map((r) => ({ method: r.method, path: `/v1${r.path}` }))
      .filter((r) => r.method !== "ALL"); // the gate
    expect(new Set(routes.map((r) => `${r.method} ${r.path}`)).size).toBe(8);
    expect(routeCoverage(routes, paths, [])).toEqual({ nonexistent: [], undocumented: [], staleExclusions: [] });
    expect(spec.tags.map((t: { name: string }) => t.name)).toContain("monitors");
    expect(Object.keys(spec.paths)).toContain("/v1/do"); // added to the document, not instead of it
  });
});
