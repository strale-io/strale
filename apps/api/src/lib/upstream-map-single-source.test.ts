import { describe, it, expect } from "vitest";
import { getManifestUpstreamSlugs } from "./dependency-manifest.js";

describe("upstream to capability map (one source)", () => {
  const map = getManifestUpstreamSlugs();

  it("gates VIES only for the capability that calls VIES", () => {
    expect(map.vies).toEqual(["vat-validate"]);
    expect(map.vies).not.toContain("vat-format-validate"); // algorithmic
    expect(map.vies).not.toContain("eori-validate"); // separate EC service
  });

  it("covers every Alchemy-backed capability", () => {
    for (const slug of [
      "ens-resolve", "ens-reverse-lookup", "gas-price-check", "wallet-age-check",
      "wallet-balance-lookup", "wallet-transactions-lookup", "contract-verify-check",
    ]) {
      expect(map["alchemy-eth"]).toContain(slug);
    }
  });

  it("keeps the Dilisense family, including the fallback-served adverse media", () => {
    expect(map.dilisense).toEqual(
      expect.arrayContaining(["sanctions-check", "pep-check", "officer-pep-screen", "adverse-media-check"]),
    );
    expect(map.gleif).toEqual(["lei-lookup"]);
    expect(map.brreg).toEqual(["norwegian-company-data"]);
  });
});
