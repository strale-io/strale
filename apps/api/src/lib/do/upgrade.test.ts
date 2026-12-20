import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildUpgradeBlock } from "./upgrade.js";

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

  it("shows no prices rather than guessed ones when the catalogue is unavailable", () => {
    expect(buildUpgradeBlock("iban-validate", {}).paid_examples).toEqual([]);
  });

  it("keeps no price literals in the source", () => {
    const source = readFileSync(new URL("./upgrade.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/price:\s*"€/);
  });
});
