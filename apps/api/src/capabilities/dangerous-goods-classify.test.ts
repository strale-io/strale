import { describe, expect, it } from "vitest";
import { getExecutor } from "./index.js";
import { DANGEROUS_GOODS_AS_OF } from "./dangerous-goods-classify.js";

// Pins corrected entries to 49 CFR 172.101 (eCFR, as of 2026-12-17, read 2026-12-21).
// https://www.ecfr.gov/current/title-49/subtitle-B/chapter-I/subchapter-C/part-172/subpart-B/section-172.101

interface Entry {
  un_number: string; proper_shipping_name: string; class: string; division: string;
  subsidiary_risks: string[]; packing_group: string; labels: string[]; limited_quantity: boolean;
  marine_pollutant: boolean; special_provisions: string;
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
  it("UN1987 (Alcohols n.o.s., no exception for PG I) is not limited quantity", async () => {
    expect((await entry("UN1987")).limited_quantity).toBe(false);
  });
});

// Every value corrected on 2026-12-23, from RID 2025 chapter 3.2 Table A (packing groups, labels,
// column 7a limited quantities) and 49 CFR 172.101 with its Appendix B (marine pollutants).
// Sources: the note above DANGEROUS_GOODS.
const CORRECTED: [string, Partial<Entry>][] = [
  ["UN0004", { packing_group: "N/A" }],
  ["UN0012", { limited_quantity: true }],
  ["UN0337", { limited_quantity: false }],
  ["UN1005", { marine_pollutant: true }],
  ["UN1011", { limited_quantity: false }],
  ["UN1017", { marine_pollutant: true }],
  ["UN1072", { limited_quantity: false }],
  ["UN1075", { limited_quantity: false }],
  ["UN1077", { limited_quantity: false }],
  ["UN1120", { packing_group: "II or III" }],
  ["UN1133", { packing_group: "I, II or III" }],
  ["UN1139", { packing_group: "I, II or III" }],
  ["UN1170", { packing_group: "II or III" }],
  ["UN1208", { marine_pollutant: true }],
  ["UN1210", { packing_group: "I, II or III" }],
  ["UN1263", { packing_group: "I, II or III" }],
  ["UN1267", { packing_group: "I, II or III", limited_quantity: true }],
  ["UN1268", { packing_group: "I, II or III" }],
  ["UN1274", { packing_group: "II or III" }],
  ["UN1300", { packing_group: "I, II or III", limited_quantity: false }],
  ["UN1307", { packing_group: "II or III" }],
  ["UN1863", { packing_group: "I, II or III" }],
  ["UN1866", { packing_group: "I, II or III" }],
  ["UN1987", { packing_group: "I, II or III" }],
  ["UN1993", { packing_group: "I, II or III", limited_quantity: false }],
  ["UN1999", { packing_group: "II or III" }],
  ["UN1325", { packing_group: "II or III" }],
  ["UN1381", { marine_pollutant: true }],
  ["UN1402", { packing_group: "I or II" }],
  ["UN3101", { limited_quantity: true }],
  ["UN3107", { limited_quantity: true }],
  ["UN3109", { limited_quantity: true }],
  ["UN1544", { packing_group: "I, II or III" }],
  ["UN1583", { packing_group: "I, II or III" }],
  ["UN1613", { marine_pollutant: true }],
  ["UN1654", { limited_quantity: true }],
  ["UN1851", { packing_group: "II or III" }],
  ["UN2206", { packing_group: "II or III", limited_quantity: true }],
  ["UN2588", { packing_group: "I, II or III" }],
  ["UN2810", { packing_group: "I, II or III" }],
  ["UN2811", { packing_group: "I, II or III" }],
  ["UN3373", { labels: [] }],
  ["UN2908", { labels: [] }],
  ["UN2910", { labels: [], limited_quantity: false }],
  ["UN2911", { labels: [], limited_quantity: false }],
  ["UN1789", { packing_group: "II or III" }],
  ["UN1824", { packing_group: "II or III" }],
  ["UN2031", { proper_shipping_name: "Nitric acid, other than red fuming", packing_group: "I or II" }],
  ["UN2794", { packing_group: "N/A" }],
  ["UN2795", { packing_group: "N/A" }],
  ["UN1760", { packing_group: "I, II or III" }],
  ["UN1759", { packing_group: "I, II or III" }],
  ["UN1950", { division: "2.1 or 2.2", labels: ["2.1 or 2.2"] }],
  ["UN1951", { limited_quantity: true }],
  ["UN2315", { limited_quantity: true }],
  ["UN3334", { packing_group: "N/A" }],
  ["UN3335", { packing_group: "N/A" }],
  ["UN3363", { proper_shipping_name: "Dangerous goods in articles, machinery or apparatus" }],
  ["UN3496", { limited_quantity: false }],
  ["UN3536", { labels: ["9"] }],
];

describe("dangerous-goods-classify values corrected 2026-12-23", () => {
  it("names the day of the check", () => expect(DANGEROUS_GOODS_AS_OF).toBe("2026-12-23"));
  it.each(CORRECTED)("%s", async (un, expected) => {
    expect(await entry(un)).toMatchObject(expected);
  });
  it.each([
    ["UN0081", /nitroglycerine/i, /contains ammonium nitrate/i],
    ["UN3101", /UN3111/, /temperature controlled/i],
    ["UN3107", /UN3117/, /temperature controlled/i],
    ["UN1300", /low \(15-20%\) aromatic, is a listed marine pollutant/, /^Flash point >23°C typically\.$/],
    ["UN0337", /no limited-quantity relief/i, /no significant hazard/i],
    ["UN2071", /self-sustaining decomposition/i, /non-hazardous/i],
    ["UN2807", /4\.5 m/, /2\.1m/],
    ["UN3480", /20 Wh per cell and 100 Wh per battery/, /100Wh per cell/],
    ["UN3090", /1 g lithium per cell and 2 g per battery/, /Section II: ≤1g/],
    ["UN3171", /UN3556/, /^Electric vehicles, wheelchairs, forklifts\.$/],
  ])("%s describes the rule as the source does", async (un, says, notSays) => {
    const { special_provisions } = await entry(un);
    expect(special_provisions).toMatch(says);
    expect(special_provisions).not.toMatch(notSays);
  });
  it("a limited-quantity 'true' never covers a packing group that has none", async () => {
    // PG I of these has no limited quantity in Table A; PG II and III do.
    for (const un of ["UN1300", "UN1402", "UN1544", "UN1583", "UN1759", "UN1760", "UN1987", "UN1993", "UN2031", "UN2588", "UN2810", "UN2811"]) {
      expect((await entry(un)).limited_quantity, un).toBe(false);
    }
  });
});

// The name search also reads special_provisions, so rewording a text can make an everyday word find
// nothing. These are words people look up that must keep finding their entry.
describe("dangerous-goods-classify keeps its search words", () => {
  it.each([
    ["forklift", "UN3171"], ["wheelchair", "UN3171"], ["electric vehicle", "UN3171"], ["electric vehicles", "UN3171"],
    ["consumer fireworks", "UN0336"], ["consumer fireworks", "UN0337"], ["hybrid vehicle batteries", "UN3496"],
    ["nitric acid (>70%)", "UN2031"], ["dangerous goods in machinery", "UN3363"],
    ["smoke detectors", "UN2911"], ["clinical specimens", "UN3373"], ["lachrymator", "UN1583"],
    ["respiratory sensitizer", "UN2206"], ["alcoholic beverages", "UN1170"], ["acetylene", "UN1402"],
  ])("'%s' finds %s", async (substance, un) => {
    const res = (await getExecutor("dangerous-goods-classify")!({ substance })) as { output: { matches: Entry[] } };
    expect(res.output.matches.map((m) => m.un_number)).toContain(un);
  });
});
