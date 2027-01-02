/**
 * The test runner keeps a passing answer as the tool's public example. Only a
 * tool that may show a stored answer (example-output-policy.ts) gets one.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const writes: Array<Record<string, unknown>> = [];
let stored: Record<string, unknown>;
vi.mock("../db/index.js", () => ({
  getDb: () => ({
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ id: "row", outputSchema: stored }] }) }) }),
    update: () => ({ set: (values: Record<string, unknown>) => ({ where: async () => void writes.push(values) }) }),
  }),
}));

let capture: typeof import("./test-runner.js")["captureExampleOutput"];
beforeAll(async () => {
  const { registerDataAccess } = await import("./data-access.js");
  const { registerPersonalDataLabel } = await import("./example-output-policy.js");
  const tool = (slug: string, acquisition_method: "computed" | "primary_source", personal: boolean) => {
    registerDataAccess(slug, { lane: "not_applicable", acquisition_method });
    registerPersonalDataLabel(slug, personal);
  };
  tool("computes", "computed", false);
  tool("computes-on-people", "computed", true);
  tool("fetches", "primary_source", false);
  ({ captureExampleOutput: capture } = await import("./test-runner.js"));
}, 60_000);
beforeEach(() => {
  writes.length = 0;
  stored = { type: "object" };
});

describe("captureExampleOutput", () => {
  it.each(["fetches", "computes-on-people", "a-tool-nobody-described"])("stores nothing for %s", async (slug) => {
    await capture(slug, { name: "whatever the source said" });
    expect(writes).toEqual([]);
  });

  it("still stores the answer of a tool that only computes", async () => {
    await capture("computes", { ok: true });
    expect(writes).toMatchObject([{ outputSchema: { type: "object", example: { ok: true } } }]);
  });

  it("never replaces an example that is there", async () => {
    stored = { type: "object", example: { ok: false } };
    await capture("computes", { ok: true });
    expect(writes).toEqual([]);
  });
});
