import { describe, expect, it } from "vitest";
import { getExecutor } from "./index.js";
import "./dangerous-goods-classify.js";

// Pins corrected entries to 49 CFR 172.101 (eCFR, as of 2026-12-17, read 2026-12-21).
// https://www.ecfr.gov/current/title-49/subtitle-B/chapter-I/subchapter-C/part-172/subpart-B/section-172.101

interface Entry {
  un_number: string; proper_shipping_name: string; class: string; division: string;
  subsidiary_risks: string[]; packing_group: string; labels: string[]; limited_quantity: boolean;
}
async function entry(un: string): Promise<Entry> {
  const res = (await getExecutor("dangerous-goods-classify")!({ un_number: un })) as { output: { match: Entry } };
  return res.output.match;
}

describe("dangerous-goods-classify corrected entries", () => {
  it("UN0012 is small-arms cartridges 1.4S, UN0005 carries the bursting charge", async () => {
    const a = await entry("UN0012");
    expect(a.proper_shipping_name).toMatch(/small arms/i);
    expect(a.division).toBe("1.4");
    expect(a.labels).toEqual([]);
    const b = await entry("UN0005");
    expect(b.proper_shipping_name).toMatch(/bursting charge/i);
    expect(b.division).toBe("1.1");
  });
  it("UN1050 is anhydrous hydrogen chloride, 2.3 with subsidiary 8", async () => {
    const e = await entry("UN1050");
    expect(e.proper_shipping_name).toBe("Hydrogen chloride, anhydrous");
    expect(e.division).toBe("2.3");
    expect(e.subsidiary_risks).toEqual(["8"]);
    expect(e.limited_quantity).toBe(false);
  });
  it("UN1448 barium permanganate (5.1, 6.1) and UN1490 potassium permanganate", async () => {
    const b = await entry("UN1448");
    expect(b.proper_shipping_name).toBe("Barium permanganate");
    expect(b.subsidiary_risks).toEqual(["6.1"]);
    const k = await entry("UN1490");
    expect(k.proper_shipping_name).toBe("Potassium permanganate");
    expect(k.subsidiary_risks).toEqual([]);
  });
  it("UN2790 is 10-80% acetic acid with no subsidiary risk; >80% is UN2789", async () => {
    const e = await entry("UN2790");
    expect(e.proper_shipping_name).toMatch(/more than 10 percent and not more than 80 percent/);
    expect(e.subsidiary_risks).toEqual([]);
    const g = await entry("UN2789");
    expect(g.proper_shipping_name).toMatch(/more than 80 percent/);
    expect(g.subsidiary_risks).toEqual(["3"]);
  });
  it("UN3101 has subsidiary 1, UN1613 has none, UN1845 has no packing group", async () => {
    expect((await entry("UN3101")).subsidiary_risks).toEqual(["1"]);
    expect((await entry("UN3101")).labels).toEqual(["5.2", "1"]);
    const c = await entry("UN1613");
    expect(c.subsidiary_risks).toEqual([]);
    expect(c.labels).toEqual(["6.1"]);
    expect((await entry("UN1845")).packing_group).toBe("N/A");
  });
  it("UN3499 scope is 0.3 Wh; UN3268 and UN2590 use current names", async () => {
    expect((await entry("UN3499")).proper_shipping_name).toMatch(/0\.3 Wh/);
    expect((await entry("UN3268")).proper_shipping_name).toBe("Safety devices, electrically initiated");
    expect((await entry("UN2590")).proper_shipping_name).toBe("Asbestos, chrysotile");
  });
  it("UN1987 (Alcohols n.o.s., PG I, no 173.150 exception in the table) is not limited quantity", async () => {
    expect((await entry("UN1987")).limited_quantity).toBe(false);
  });
});
