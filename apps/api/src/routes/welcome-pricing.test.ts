import { beforeEach, describe, expect, it, vi } from "vitest";

// /v1/pricing used to advertise literal "0.02-0.50 over 250 offers" while the
// catalogue's real range was different; a dark (hidden) tool at 200c must not
// set the maximum either.
const rows = vi.hoisted(() => ({ value: [] as unknown[] }));
vi.mock("../db/index.js", () => ({
  getDb: () => ({ select: () => ({ from: () => ({ where: async () => rows.value }) }) }),
}));
vi.mock("../lib/free-tier.js", () => ({ getServableFreeTierCapabilities: async () => [] }));
vi.mock("../lib/platform-facts.js", () => ({ computePlatformFacts: vi.fn(), STATIC_FACTS: {} }));

const cap = (priceCents: number, over: Record<string, unknown> = {}) => ({
  priceCents, isActive: true, visible: true, lifecycleState: "active", ...over,
});

beforeEach(() => vi.resetModules());

describe("GET /v1/pricing range", () => {
  it("is derived from servable capabilities only", async () => {
    rows.value = [cap(2), cap(20), cap(75), cap(200, { visible: false }), cap(150, { isActive: false })];
    const { welcomeRoute } = await import("./welcome.js");
    const body = await (await welcomeRoute.request("/v1/pricing")).json();
    expect(body.price_range).toEqual({ min_cents: 2, max_cents: 75, description: "€0.02–€0.75 per capability execution" });
    const agg = body.offers.find((o: any) => o["@type"] === "AggregateOffer");
    expect(agg).toMatchObject({ lowPrice: "0.02", highPrice: "0.75", offerCount: 3 });
  });

  it("suggests the same top-up amounts as the wallet route", async () => {
    const { welcomeRoute } = await import("./welcome.js");
    const body = await (await welcomeRoute.request("/v1/pricing")).json();
    expect(body.top_up.suggested_amounts_eur).toEqual([10, 25, 50, 100, 250, 500]);
  });

  it("moves when the catalogue moves", async () => {
    rows.value = [cap(5), cap(300)];
    const { welcomeRoute } = await import("./welcome.js");
    const body = await (await welcomeRoute.request("/pricing")).json();
    expect(body.price_range.max_cents).toBe(300);
  });

  it("advertises no range rather than a stale one when the catalogue is empty", async () => {
    rows.value = [];
    const { welcomeRoute } = await import("./welcome.js");
    const body = await (await welcomeRoute.request("/v1/pricing")).json();
    expect(body.price_range).toBeNull();
    expect(JSON.stringify(body)).not.toMatch(/0\.50|"offerCount":250/);
  });
});
