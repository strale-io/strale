/**
 * shipping-track names the carriers a number can belong to. Every number here
 * is made up or taken from the published format it tests (sources are in
 * shipping-track.ts).
 */
import { describe, expect, it } from "vitest";
import { getExecutor } from "./index.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import "./shipping-track.js";

type Candidate = { name: string; code: string; confidence: string; tracking_url: string | null; check_digit_valid: boolean | null; country_code?: string };
type Output = { detected_carriers: Candidate[]; best_match: Candidate | null; ambiguous: boolean; carrier_count: number; note: string; universal_tracking_urls: string[] };

async function track(tracking_number: unknown): Promise<Output> {
  const result = await getExecutor("shipping-track")!({ tracking_number });
  return result.output as unknown as Output;
}
const summary = (o: Output) => Object.fromEntries(o.detected_carriers.map((c) => [c.code, c.confidence]));

describe("shipping-track", () => {
  it("reads the country at the end of a postal number", async () => {
    // Serial 47312482 with check digit 9 is the worked example in UPU S10-12, clause 5.4.
    const cases: [string, string, string][] = [
      ["RR473124829US", "usps", "USPS"],
      ["RR473124829GB", "royalmail", "Royal Mail"],
      ["RR473124829SE", "postnord", "PostNord"],
      ["CP473124829DK", "postnord", "PostNord"],
      ["RR473124829FR", "postal-service", "National postal service (France)"],
      ["EE473124829KR", "postal-service", "National postal service (South Korea)"],
    ];
    for (const [number, code, name] of cases) {
      const out = await track(number);
      expect(out.detected_carriers, number).toHaveLength(1);
      expect(out.best_match, number).toMatchObject({ code, name, confidence: "high", check_digit_valid: true, country_code: number.slice(-2) });
    }
  });

  it("follows the two special cases of the postal check digit", async () => {
    // Remainder 1 gives 10, written 0. Remainder 0 gives 11, written 5.
    expect((await track("RR000000005US")).best_match?.confidence).toBe("high");
    expect((await track("RR003000000US")).best_match?.confidence).toBe("high");
  });

  it("does not vouch for a postal number whose check digit is wrong", async () => {
    const out = await track("RR473124828GB");
    expect(summary(out)).toEqual({ royalmail: "low" });
    expect(out.detected_carriers[0].check_digit_valid).toBe(false);
    expect(out.best_match).toBeNull();
  });

  it("confirms a USPS number by its check digit", async () => {
    // The worked example in USPS Publication 199.
    const out = await track("9212 3912 3456 7812 3456 70");
    expect(out.best_match).toMatchObject({ code: "usps", confidence: "high", check_digit_valid: true });
    expect(out.detected_carriers.slice(1).every((c) => c.confidence === "low")).toBe(true);

    const typo = await track("9212391234567812345671");
    expect(typo.best_match).toBeNull();
    expect(summary(typo).usps).toBe("low");
  });

  it("gives high confidence for the prefix UPS documents as its own", async () => {
    expect((await track("1Z9999999999999999")).best_match).toMatchObject({ code: "ups", confidence: "high" });
  });

  it("names both DHL companies for the piece numbers they share, and picks neither", async () => {
    for (const number of ["JJD0099999999", "JJD000390001234567890", "JVGL0999999990"]) {
      const out = await track(number);
      expect(summary(out), number).toEqual({ dhl: "medium", "dhl-ecommerce": "medium" });
      expect(out.best_match, number).toBeNull();
      expect(out.ambiguous, number).toBe(true);
    }
  });

  it("knows USPS retail numbers, and keeps USPS for its older barcodes", async () => {
    // Channel identifier 95, "USPS Retail": Publication 199, Appendix J, Table 2.
    expect((await track("9505 5000 0000 0000 0000 08")).best_match).toMatchObject({ code: "usps", confidence: "high", check_digit_valid: true });
    expect(summary(await track("9505500000000000000001")).usps).toBe("low");
    expect(summary(await track("9101123456789000000013")).usps).toBe("low");
    expect(summary(await track("03071790000523483741")).usps).toBe("low");
    expect((await track("70123456789012345678")).best_match).toMatchObject({ code: "usps", confidence: "medium" });
  });

  it("gives letters from Denmark medium confidence, since PostNord no longer handles them", async () => {
    expect((await track("RR473124829DK")).best_match).toMatchObject({ code: "postnord", confidence: "medium" });
    expect((await track("CP473124829DK")).best_match).toMatchObject({ code: "postnord", confidence: "high" });
  });

  it("returns every carrier that fits a plain number, and picks none of them", async () => {
    const nine = await track("123456789");
    expect(summary(nine)).toEqual({ ups: "low", tnt: "low" });
    expect(nine.best_match).toBeNull();
    expect(nine.ambiguous).toBe(true);

    const twelve = await track("123456789012");
    expect(summary(twelve)).toEqual({ ups: "low", fedex: "low", gls: "low", "dhl-paket": "low" });
    expect(twelve.best_match).toBeNull();

    // DPD and DHL eCommerce UK both describe 14 digits.
    const fourteen = await track("12345678901234");
    expect(summary(fourteen)).toEqual({ dpd: "low", "dhl-ecommerce": "low", "dhl-paket": "low" });
    expect(fourteen.best_match).toBeNull();
    expect(summary(await track("73891051146")).dhl).toBe("low");
  });

  it("never says high for a match on length alone", async () => {
    for (let length = 9; length <= 34; length++) {
      const out = await track("1".repeat(length));
      expect(out.detected_carriers.filter((c) => c.confidence === "high"), `${length} digits`).toEqual([]);
    }
  });

  it("points at one carrier with medium confidence when only its published format fits", async () => {
    expect((await track("1234567890")).best_match).toMatchObject({ code: "dhl", confidence: "medium" });
    expect((await track("TBA123456789012")).best_match).toMatchObject({ code: "amazon", confidence: "medium" });
  });

  it("picks no carrier for 13 plain digits, which have no published check digit", async () => {
    const out = await track("1234567890123");
    expect(summary(out)).toEqual({ postnord: "low", "dhl-paket": "low" });
    expect(out.best_match).toBeNull();
    expect(out.ambiguous).toBe(true);
  });

  it("does not read a TNT number as a confirmed postal number", async () => {
    // The example in TNT's ExpressConnect Tracking guide.
    const out = await track("GE256867154NL");
    expect(out.detected_carriers.map((c) => c.code)).toContain("tnt");
    expect(out.detected_carriers.some((c) => c.confidence === "high")).toBe(false);
  });

  it("says that the parcel is not looked up", async () => {
    expect((await track("1Z9999999999999999")).note).toContain("not looked up");
  });

  it("refuses, unbilled, a number that fits no carrier", async () => {
    for (const bad of ["test", "test_value", "RR473124829ZZ", "12345", "", { a: 1 }]) {
      await expect(track(bad), String(bad)).rejects.toSatisfy(isCapabilityRefusal);
    }
  });
});
