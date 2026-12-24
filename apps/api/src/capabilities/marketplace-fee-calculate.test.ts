/** marketplace-fee-calculate: eBay's rates per category and price, and a rate that is assumed says so. */
import { describe, expect, it } from "vitest";
import { getExecutor } from "./index.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import "./marketplace-fee-calculate.js";

const run = async (input: Record<string, unknown>) => (await getExecutor("marketplace-fee-calculate")!(input)).output as Record<string, any>;

describe("marketplace-fee-calculate", () => {
  // ebay.com, Selling fees (id 4822), read 2026-12-24.
  it.each([
    [undefined, 100, 14.0], ["electronics", 10, 1.66], ["electronics", 10.01, 1.76], ["electronics", 10000, 1079.15],
    ["books", 100, 15.7], ["Movies & TV", 100, 15.7], ["coins", 100, 13.65], ["bullion", 8000, 560.4],
    ["Women's Bags", 2000, 300.4], ["Women's Bags", 2001, 180.49], ["jewelry", 5000, 750.4], ["jewelry", 6000, 540.4],
    ["watches", 1000, 150.4], ["watches", 8000, 587.9], ["trading cards", 100, 13.65], ["nfts", 100, 5.4],
    ["heavy equipment", 20000, 475.4], ["guitars", 1000, 67.4], ["sneakers", 200, 16], ["sneakers", 100, 14.0],
  ])("eBay %s at $%s costs $%s", async (category, sale_price, fee) => {
    const out = await run({ marketplace: "ebay", category, sale_price });
    expect(out.total_fees).toBeCloseTo(fee, 2);
    expect(out.net_revenue).toBeCloseTo(sale_price - fee, 2);
  });

  it.each([
    ["Books & Magazines", 15.7], ["Movies & TV", 15.7], ["Music", 15.7], ["Coins & Paper Money", 13.65], ["Bullion", 14],
    ["Women's Bags & Handbags", 15.4], ["Comic Books & Memorabilia", 13.65], ["Non-Sport Trading Cards", 13.65],
    ["Sports Trading Cards", 13.65], ["Collectible Card Games", 13.65], ["Jewelry & Watches", 15.4], ["Watches, Parts & Accessories", 15.4],
    ["Art NFTs", 5.4], ["CCG NFTs", 5.4], ["Emerging NFTs", 5.4], ["Movie NFTs", 5.4], ["Music NFTs", 5.4],
    ["Non-Sport Trading Card NFTs", 5.4], ["Sport Trading Card NFTs", 5.4], ["Heavy Equipment", 3.4],
    ["Commercial Printing Presses", 3.4], ["Food Trucks, Trailers & Carts", 3.4], ["Guitars & Basses", 7.1], ["Athletic Shoes", 14],
  ])("finds the rate for %s as eBay's fee table writes it", async (category, total_fees) => {
    expect(await run({ marketplace: "ebay", category, sale_price: 100 })).toMatchObject({ rate_basis: "category", total_fees });
  });

  it("says that watches have their own rate when both are named", async () => {
    const out = await run({ marketplace: "ebay", category: "Jewelry & Watches", sale_price: 6000 });
    expect(out.total_fees).toBe(540.4);
    expect(out.breakdown_notes.join(" ")).toMatch(/Watches have their own rate/);
  });

  it("says when eBay's or Amazon's rate for other goods was used", async () => {
    expect((await run({ marketplace: "ebay", sale_price: 100, category: "books" })).rate_basis).toBe("category");
    expect((await run({ marketplace: "ebay", sale_price: 100, category: "electronics" })).rate_basis).toBe("general");
    const unknown = await run({ marketplace: "amazon", sale_price: 100, category: "furniture" });
    expect(unknown).toMatchObject({ rate_basis: "general", category: "furniture" });
    expect(unknown.breakdown_notes[0]).toMatch(/assumed because there is no rate here for 'furniture'/);
    expect((await run({ marketplace: "amazon", sale_price: 100, category: "constructor" })).total_fees).toBe(15);
    expect((await run({ marketplace: "etsy", sale_price: 100 })).rate_basis).toBe("flat");
  });

  it("does not present Amazon's rates as checked", async () => {
    const amazon = await run({ marketplace: "amazon", sale_price: 100, category: "Video Games" });
    expect(amazon).toMatchObject({ fees_checked_on: null, rate_basis: "category", total_fees: 16.8 });
    expect(amazon.breakdown_notes.join(" ")).toMatch(/not been compared/);
    expect((await run({ marketplace: "etsy", sale_price: 100 })).fees_checked_on).toBeNull();
    for (const marketplace of ["ebay", "shopify"]) {
      expect((await run({ marketplace, sale_price: 100 })).fees_checked_on, marketplace).toMatch(/^2026-/);
    }
  });

  it("keeps the Etsy and Shopify fees", async () => {
    expect((await run({ marketplace: "etsy", sale_price: 100 })).total_fees).toBe(9.95);
    expect((await run({ marketplace: "shopify", sale_price: 100 })).total_fees).toBe(3.2);
  });

  it.each([
    { marketplace: "ebay", sale_price: 100, currency: "EUR" }, { marketplace: "ebay", sale_price: "abc" },
    { marketplace: "ebay", sale_price: 0 }, { marketplace: "ebay", sale_price: "Infinity" }, { marketplace: "bol", sale_price: 10 }, { sale_price: 10 },
  ])("refuses %j, unbilled", async (input) => {
    await expect(run(input)).rejects.toSatisfy(isCapabilityRefusal);
  });
});
