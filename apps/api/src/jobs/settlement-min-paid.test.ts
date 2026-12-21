import { describe, expect, it } from "vitest";
import { minPaidAtomic } from "./settlement-reconciler.js";

describe("minPaidAtomic: the least USDC that counts as paid us", () => {
  it("is the exact converted price when no USD figure is stored", () => {
    expect(minPaidAtomic({ priceCents: 5, priceUsd: null })).toBe(54000n);
  });
  it.each([
    { priceCents: 0, priceUsd: null },
    { priceCents: -3, priceUsd: null },
    { priceCents: 0, priceUsd: "0.0000" },
    { priceCents: 0, priceUsd: "NaN" },
  ])("never drops below one atomic unit ($priceCents, $priceUsd)", (i) => {
    expect(minPaidAtomic(i)).toBeGreaterThanOrEqual(1n);
  });
  it("uses the lower of the stored USD figure (less rounding slack) and the exact price", () => {
    expect(minPaidAtomic({ priceCents: 5, priceUsd: "0.0300" })).toBe(29900n);
  });
});
