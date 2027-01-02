import { describe, expect, it } from "vitest";
import { LIST_MAX_FILE_BYTES, LIST_MAX_STORED_PER_ACCOUNT } from "./lib/lists/config.js";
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

  it("tells an upload what makes a repeat, how many lists fit and how large a file may be", () => {
    const upload = openApiSpec.paths["/v1/lists" as keyof typeof openApiSpec.paths] as unknown as { post: { parameters: { name: string; description: string }[]; responses: Record<string, { description: string }> } };
    expect(upload.post.parameters.find((p) => p.name === "Idempotency-Key")!.description).toContain("same file, check, column and max_total_price_cents");
    expect(upload.post.responses["409"]!.description).toContain(`${LIST_MAX_STORED_PER_ACCOUNT} lists stored`);
    expect(upload.post.responses["413"]!.description).toContain(String(LIST_MAX_FILE_BYTES));
  });

  it("no longer calls any of them internal", () => {
    expect(internalRoutes.filter((r) => r.route.includes("/v1/lists"))).toEqual([]);
  });
});
