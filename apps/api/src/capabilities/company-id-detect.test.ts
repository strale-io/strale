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

  it("reads ten plain digits as Swedish, unless they start with the zeros of a Polish KRS number", async () => {
    for (const id of ["5567037485", "5593957979", "9696000000"]) {
      const out = await detect(id);
      expect(out.best_match, id).toMatchObject({ country_code: "SE", id_type: "org_number", confidence: "medium" });
      expect(out.ambiguous, id).toBe(false);
      // The Polish tax number has ten digits too, so it stays in the list.
      expect(out.all_matches.map((m) => m.id_type), id).toEqual(["org_number", "nip"]);
    }
    const krs = await detect("0000019193");
    expect(krs.all_matches.find((m) => m.id_type === "krs")).toMatchObject({ country_code: "PL", confidence: "medium" });
    expect(countries(krs)).not.toContain("SE");
  });

  it("returns every country that fits ten plain digits and picks none of two", async () => {
    const out = await detect("0404616494");
    expect(countries(out)).toEqual(["BE", "PL"]);
    expect(countries(await detect("1000123456"))).toEqual(["BE", "PL", "SE"]);
    expect((await detect("1000123456")).best_match).toBeNull();
    expect(out.best_match).toBeNull();
    expect(out.ambiguous).toBe(true);
  });

  it("knows Belgian numbers that start with 1, and older ones written without the leading 0", async () => {
    expect((await detect("1000.123.456")).best_match).toMatchObject({ country_code: "BE", confidence: "high" });
    expect(countries(await detect("1000123456"))).toContain("BE");
    expect((await detect("404.616.494")).best_match).toMatchObject({ country_code: "BE" });
    const nine = await detect("443061841");
    expect(countries(nine)).toEqual(["BE", "FR", "LT", "NO", "PT"]);
    expect(nine.all_matches.find((m) => m.country_code === "BE")).toMatchObject({ confidence: "low" });
    expect(countries(await detect("5593957979"))).not.toContain("BE");
  });

  it("keeps a telling format as the single best match", async () => {
    expect((await detect("559395-7979")).best_match).toMatchObject({ country_code: "SE", confidence: "high" });
    expect((await detect("HRB 86891")).best_match).toMatchObject({ country_code: "DE", confidence: "high" });
    expect((await detect("SC002180")).best_match).toMatchObject({ country_code: "GB", confidence: "high" });
    expect((await detect("CHE-100.155.212")).best_match).toMatchObject({ country_code: "CH", confidence: "high" });
  });

  it("reads lower case and a leading FN", async () => {
    expect((await detect("sc002180")).best_match).toMatchObject({ country_code: "GB" });
    expect((await detect("che-100.155.212")).best_match).toMatchObject({ country_code: "CH" });
    for (const id of ["150913f", "150913 f", "FN 150913f", "FN150913F", "fn 150913 f"]) {
      expect((await detect(id)).best_match, id).toMatchObject({ country_code: "AT", id_type: "fn_number" });
    }
  });

  it("picks neither Lithuania nor the UK for seven digits", async () => {
    const out = await detect("1234567");
    expect(countries(out)).toEqual(["GB", "LT"]);
    expect(out.best_match).toBeNull();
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
