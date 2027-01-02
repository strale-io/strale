import { describe, expect, it } from "vitest";
import { internalRoutes } from "./openapi-internal-routes.js";
import { routeCoverage } from "./openapi-route-coverage.js";
import { openApiSpec } from "./openapi.js";
import { listsRoute } from "./routes/lists.js";

describe("checked lists in the public OpenAPI document", () => {
  it("describes every list route, and only routes that exist", () => {
    const paths = Object.fromEntries(Object.entries(openApiSpec.paths).filter(([p]) => p.startsWith("/v1/lists")));
    const routes = listsRoute.routes
      .map((r) => ({ method: r.method, path: `/v1${r.path}` }))
      .filter((r) => r.method !== "ALL"); // the gate
    expect(new Set(routes.map((r) => `${r.method} ${r.path}`)).size).toBe(7);
    expect(routeCoverage(routes, paths, [])).toEqual({ nonexistent: [], undocumented: [], staleExclusions: [] });
    expect(openApiSpec.tags.map((t) => t.name)).toContain("lists");
  });

  it("no longer calls any of them internal", () => {
    expect(internalRoutes.filter((r) => r.route.includes("/v1/lists"))).toEqual([]);
  });
});
