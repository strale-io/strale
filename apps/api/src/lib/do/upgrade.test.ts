import { beforeEach, describe, expect, it, vi } from "vitest";

const dbState = { fail: false, loads: 0, sanctionsCents: 20 };
vi.mock("../../db/index.js", () => ({
  getDb: () => ({
    select: () => ({
      from: (table: unknown) => ({
        where: async () => {
          if (dbState.fail) throw new Error("db down");
          dbState.loads++;
          return String((table as { [k: symbol]: unknown })[Symbol.for("drizzle:Name")]) === "solutions"
            ? [{ slug: "kyb-essentials-uk", priceCents: 150 }]
            : [{ slug: "sanctions-check", priceCents: dbState.sanctionsCents }];
        },
      }),
    }),
  }),
}));

import { buildUpgradeBlock, getUpgradePrices, resetUpgradePricesForTest } from "./upgrade.js";

// Audit 2026-12-20: the advice on free-tier answers carried price literals,
// and 18 of 30 had drifted (sanctions-check shown at €0.02, listed at €0.20).
describe("free-tier upgrade advice", () => {
  it("prices each example from the catalogue it is given", () => {
    const prices = new Map([["sanctions-check", 20], ["vat-validate", 2], ["swift-validate", 3]]);
    const block = buildUpgradeBlock("iban-validate", {}, undefined, prices);
    const sanctions = block.paid_examples.find((e) => e.slug === "sanctions-check");
    expect(sanctions).toMatchObject({ price_cents: 20, price: "€0.20" });
    for (const e of block.paid_examples) expect(e.price).toBe(`€${(e.price_cents / 100).toFixed(2)}`);
  });

  it("drops an example whose tool is not listed", () => {
    const block = buildUpgradeBlock("iban-validate", {}, undefined, new Map([["vat-validate", 2]]));
    expect(block.paid_examples.map((e) => e.slug)).toEqual(["vat-validate"]);
  });

  it("suggests three tools after a free call that has no suggestions of its own", () => {
    const block = buildUpgradeBlock("timezone-convert", {}, undefined, new Map([["sanctions-check", 20], ["uk-company-data", 5], ["package-security-audit", 15]]));
    expect(block.paid_examples.map((e) => e.slug)).toEqual(["sanctions-check", "uk-company-data", "package-security-audit"]);
  });

  it("does not suggest whois-lookup after a call about a domain it refuses", () => {
    const prices = new Map([["whois-lookup", 2], ["domain-reputation", 5], ["ssl-check", 2], ["sanctions-check", 20]]);
    const suggested = (slug: string, input: Record<string, unknown>) =>
      buildUpgradeBlock(slug, input, undefined, prices).paid_examples.map((e) => e.slug);
    expect(suggested("email-validate", { email: "anna@example.com" })).toContain("whois-lookup");
    expect(suggested("dns-lookup", { domain: "example.com" })).toContain("whois-lookup");
    for (const [slug, input] of [
      ["email-validate", { email: "anna@mail.example.co.uk" }],
      ["email-validate", { email: "anna@example.fr" }],
      ["dns-lookup", { domain: "example.no" }],
      ["url-to-markdown", { url: "https://shop.example.co.uk/@anna" }],
    ] as const) {
      expect(suggested(slug, input), JSON.stringify(input)).not.toContain("whois-lookup");
      expect(suggested(slug, input), JSON.stringify(input)).toContain("domain-reputation");
    }
  });

  it("shows no prices rather than guessed ones when the catalogue is unavailable", () => {
    expect(buildUpgradeBlock("iban-validate", {}).paid_examples).toEqual([]);
  });

});

describe("getUpgradePrices", () => {
  beforeEach(() => {
    resetUpgradePricesForTest();
    Object.assign(dbState, { fail: false, loads: 0, sanctionsCents: 20 });
  });

  it("reads capabilities and solutions once per ten minutes, sharing a load", async () => {
    let t = 0;
    const [a, b] = await Promise.all([getUpgradePrices(() => t), getUpgradePrices(() => t)]);
    expect(a?.get("sanctions-check")).toBe(20);
    expect(b?.get("kyb-essentials-uk")).toBe(150);
    expect(dbState.loads).toBe(2); // one capabilities query + one solutions query
    dbState.sanctionsCents = 25;
    t = 9 * 60_000;
    expect((await getUpgradePrices(() => t))?.get("sanctions-check")).toBe(20);
    t = 11 * 60_000;
    expect((await getUpgradePrices(() => t))?.get("sanctions-check")).toBe(25);
  });

  it("answers null before any load succeeds and keeps the last good prices after", async () => {
    let t = 0;
    dbState.fail = true;
    expect(await getUpgradePrices(() => t)).toBeNull();
    dbState.fail = false;
    t = 30_000; // inside the one-minute retry pause: no new query
    expect(await getUpgradePrices(() => t)).toBeNull();
    expect(dbState.loads).toBe(0);
    t = 61_000;
    expect((await getUpgradePrices(() => t))?.get("sanctions-check")).toBe(20);
    dbState.fail = true;
    t = 61_000 + 11 * 60_000;
    expect((await getUpgradePrices(() => t))?.get("sanctions-check")).toBe(20);
  });
});
