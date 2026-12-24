import { describe, expect, it } from "vitest";
import { getExecutor } from "./index.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import "./company-id-detect.js";

type Match = { country_code: string; id_type: string; confidence: string };
type Output = { best_match: Match | null; all_matches: Match[]; ambiguous: boolean; detected: boolean };
async function detect(id: string): Promise<Output> {
  return (await getExecutor("company-id-detect")!({ id })).output as unknown as Output;
}
const countries = (o: Output) => [...new Set(o.all_matches.map((m) => m.country_code))].sort();

describe("company-id-detect", () => {
  it("never says high when several countries share the format", async () => {
    // One plain number per length, starting with 0 and with 5.
    for (let length = 5; length <= 14; length++) {
      for (const id of ["0123456789012345".slice(0, length), "5123456789012345".slice(0, length)]) {
        const out = await detect(id).catch(() => null);
        if (!out || countries(out).length < 2) continue;
        expect(out.all_matches.filter((m) => m.confidence === "high"), id).toEqual([]);
      }
    }
  });

  it("returns every country for ten plain digits and picks none", async () => {
    const out = await detect("0404616494");
    expect(countries(out)).toEqual(["BE", "PL", "SE"]);
    expect(out.best_match).toBeNull();
    expect(out.ambiguous).toBe(true);
  });

  it("knows Belgian numbers that start with 1, and that they have ten digits", async () => {
    expect((await detect("1000.123.456")).best_match).toMatchObject({ country_code: "BE", confidence: "high" });
    expect(countries(await detect("1000123456"))).toContain("BE");
    expect(countries(await detect("443061841"))).toEqual(["FR", "LT", "NO", "PT"]);
    expect(countries(await detect("5593957979"))).not.toContain("BE");
  });

  it("keeps a telling format as the single best match", async () => {
    expect((await detect("559395-7979")).best_match).toMatchObject({ country_code: "SE", confidence: "high" });
    expect((await detect("HRB 86891")).best_match).toMatchObject({ country_code: "DE", confidence: "high" });
    expect((await detect("SC002180")).best_match).toMatchObject({ country_code: "GB", confidence: "high" });
    expect((await detect("CHE-100.155.212")).best_match).toMatchObject({ country_code: "CH", confidence: "high" });
  });

  it("recognises an LEI by its check digits, not by its length alone", async () => {
    expect((await detect("5493001KJTIIGC8Y1R12")).best_match).toMatchObject({ id_type: "lei", confidence: "high" });
    await expect(detect("5493001KJTIIGC8Y1R13")).rejects.toSatisfy(isCapabilityRefusal);
    await expect(detect("12345678901234567890")).rejects.toSatisfy(isCapabilityRefusal);
  });

  it("refuses, unbilled, a number that fits no format", async () => {
    for (const id of ["test", "test_value", "SC1234567", "1"]) await expect(detect(id), id).rejects.toSatisfy(isCapabilityRefusal);
  });
});
