/**
 * GET /v1/capabilities/<typo> offers the near misses, from listed tools only.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import { realSchemaDb } from "../test-helpers/real-schema-pglite.js";

const live = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../db/index.js", async (original) => ({
  ...(await original<typeof import("../db/index.js")>()),
  getDb: () => live.db,
}));

const { capabilitiesRoute, __resetCapabilityListCacheForTests } = await import("./capabilities.js");

let queries = 0;
type Answer = { message: string; details: { capability_slug: string; did_you_mean: string[]; fix: string } };
async function get(slug: string, init?: RequestInit) {
  queries = 0;
  return capabilitiesRoute.request(`/${slug}`, init);
}

beforeAll(async () => {
  const pglite = await realSchemaDb();
  // One listed tool, and one of each kind that must never be named.
  const tools: Array<[slug: string, active: boolean, visible: boolean, listed: boolean, state: string]> = [
    ["email-validate", true, true, true, "active"],
    ["email-validate-off", false, true, true, "deactivated"],
    ["email-validate-hidden", true, false, true, "active"],
    ["email-validate-internal", true, true, false, "active"],
    ["email-validate-new", true, true, true, "probation"],
  ];
  for (const [slug, active, visible, listed, state] of tools) {
    await pglite.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents,
                                 is_active, visible, marketplace_eligible, lifecycle_state)
       VALUES ($1, 'n', 'd', 'data', '{}', '{}', 1, $2, $3, $4, $5)`,
      [slug, active, visible, listed, state],
    );
  }
  live.db = drizzle(pglite, { logger: { logQuery: () => queries++ } });
});

describe("unknown capability slug", () => {
  it("is 404 with the listed near miss, and no other tool", async () => {
    const res = await get("email-validator");
    expect(res.status).toBe(404);
    const body = (await res.json()) as Answer;
    expect(body.message).toBe("Capability 'email-validator' not found.");
    expect(body.details.did_you_mean).toEqual(["email-validate"]);
    expect(body.details.fix).toBe("Did you mean 'email-validate'? Otherwise choose a 'capability_slug' from GET /v1/capabilities.");
    expect(queries).toBe(2);
  });

  it.each(["email-validate-off", "email-validate-hidden", "email-validate-internal", "email-validate-new"])(
    "answers %s as it answers a slug that never existed",
    async (slug) => {
      const res = await get(slug);
      expect(res.status).toBe(404);
      const body = (await res.json()) as Answer;
      expect(body.message).toBe(`Capability '${slug}' not found.`);
      expect(body.details.did_you_mean).toEqual(["email-validate"]);
    },
  );

  it("takes the names from the kept list when it is warm, with no second query", async () => {
    __resetCapabilityListCacheForTests();
    expect((await capabilitiesRoute.request("/")).status).toBe(200);
    const body = (await (await get("email-validator")).json()) as Answer;
    expect(body.details.did_you_mean).toEqual(["email-validate"]);
    expect(queries).toBe(1);
    __resetCapabilityListCacheForTests();
  });

  it("offers nothing when nothing is close", async () => {
    const body = (await (await get("zzzzzz")).json()) as Answer;
    expect(body.details.did_you_mean).toEqual([]);
    expect(body.details.fix).toBe("Choose a 'capability_slug' from GET /v1/capabilities.");
  });

  it("answers HEAD with 404 and no body", async () => {
    const res = await get("email-validator", { method: "HEAD" });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("");
  });

  it.each(["a".repeat(5000), "email%00validate"])("refuses a slug no tool could have without a query (%#)", async (slug) => {
    const res = await get(slug);
    expect(res.status).toBe(404);
    expect(((await res.json()) as Answer).message.length).toBeLessThan(150);
    expect(queries).toBe(0);
  });
});
