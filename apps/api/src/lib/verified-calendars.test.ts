/**
 * The list of checked calendars against the bundled holiday table: every day of
 * every year on it, so an entry cannot be added without its official dates, nor
 * a table updated past them.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import data from "./verified-calendars.json" with { type: "json" };
import { businessCalendar, holidayCoverage, publicHolidays } from "./public-holidays.js";
import {
  checkedCountriesText, districtsByState, NOT_CHECKED, officialCheck, VERIFIED_CALENDARS, VERIFIED_CALENDARS_AS_OF, VERIFIED_COUNTRIES, verifiedCalendar, verifiedDistricts, verifiedRegions, verifiedSummary, verifiedYears,
  type VerifiedCalendar,
} from "./verified-calendars.js";
import { readTextManifests } from "./manifest-text-sync.js";
import { judgeListed, UNCONFIRMED_WEEKEND, WEEKEND_SINCE } from "../capabilities/business-day-check.js";

const label = (c: VerifiedCalendar) => `${c.country}${c.regions ? `-${c.regions.join("/")}` : ""} ${c.from}-${c.to}`;
const datesOf = (perYear: Readonly<Record<string, string>> | undefined) =>
  Object.entries(perYear ?? {}).flatMap(([year, days]) => days.split(" ").map((d) => `${year}-${d}`));
const isWeekday = (date: string) => ![0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());

/** Every day on which the table's answer is not the official one. */
function differences(c: VerifiedCalendar): string[] {
  const closed = new Set(datesOf(c.closed));
  const open = new Set(datesOf(c.open_weekend));
  const regional = new Set(datesOf(c.regional));
  const wrong: string[] = [];
  for (const region of c.regions ?? [undefined]) {
    for (let year = c.from; year <= c.to; year++) {
      const calendar = businessCalendar(c.country, [year])!;
      for (let d = new Date(Date.UTC(year, 0, 1)); d.getUTCFullYear() === year; d = new Date(d.getTime() + 86_400_000)) {
        const date = d.toISOString().slice(0, 10);
        if (c.unsettled?.[date]) continue; // refused, whatever the table says
        const verdict = judgeListed(c, date, calendar, holidayCoverage(c.country)!.regions, region).is;
        const official = closed.has(date) || (!isWeekday(date) && !open.has(date)) ? "off" : "working";
        // Without a region, a day only some regions keep is asked about; that is never a wrong answer.
        const right = verdict === official ? !regional.has(date) : verdict === "region" && !region && !closed.has(date);
        if (!right) wrong.push(`${region ?? c.country} ${date}: official ${regional.has(date) ? "regional" : official}, table ${verdict}`);
      }
    }
  }
  return wrong;
}

/** What each entry holds: its closed and unsettled days counted, and a hash of every date by the list it is on. */
const fingerprint = (c: VerifiedCalendar) => {
  const lists = [datesOf(c.closed), datesOf(c.open_weekend), datesOf(c.regional), Object.keys(c.unsettled ?? {})].map((l) => [...l].sort());
  const hash = createHash("sha256").update(lists.map((l) => l.join(",")).join("|")).digest("hex").slice(0, 12);
  return `${lists[0].length} closed, ${lists[3].length} unsettled, ${hash}`;
};
// Change a line only with the source of the added, moved or removed day at hand: the comparison with
// the table skips unsettled days, so nothing else notices when one is dropped.
const HELD: Readonly<Record<string, string>> = {
  "AT 2026-2027": "19 closed, 6 unsettled, f9d3105ad6ec",
  "AU-NSW 2026-2027": "18 closed, 33 unsettled, 2ea3255fffe8",
  "AU-QLD 2026-2027": "17 closed, 91 unsettled, e43eecc0b1dc",
  "AU-SA 2026-2027": "18 closed, 4 unsettled, ae419a998d41",
  "AU-WA 2026-2027": "18 closed, 5 unsettled, d9f19790e61d",
  "AU-Brisbane 2026-2027": "19 closed, 2 unsettled, 84f06abcad4e",
  "AU-Cairns 2026-2027": "19 closed, 2 unsettled, cb19fa82c4da",
  "AU-Central Coast NSW 2026-2027": "18 closed, 2 unsettled, 73c0cd226e59",
  "AU-Gold Coast 2026-2027": "19 closed, 2 unsettled, 9ee3a89b13c3",
  "AU-Ipswich 2026-2027": "19 closed, 2 unsettled, cabd08d52e96",
  "AU-Logan 2026-2027": "19 closed, 2 unsettled, 2cdbeec8ed5f",
  "AU-Moreton Bay 2026-2027": "19 closed, 2 unsettled, 2cdbeec8ed5f",
  "AU-Newcastle 2026-2027": "18 closed, 2 unsettled, 73c0cd226e59",
  "AU-Redland 2026-2027": "19 closed, 2 unsettled, 2cdbeec8ed5f",
  "AU-Sydney 2026-2027": "18 closed, 2 unsettled, 73c0cd226e59",
  "AU-Townsville 2026-2027": "19 closed, 2 unsettled, 085c3f4ac4f7",
  "AU-Wollongong 2026-2027": "18 closed, 2 unsettled, 73c0cd226e59",
  "BE 2026-2027": "15 closed, 5 unsettled, 467bacb3d376",
  "BR 2022-2030": "93 closed, 16 unsettled, 7df9c75eb6c4",
  "CA 2026-2027": "18 closed, 4 unsettled, ae831bab7de6",
  "CN 2026-2027": "37 closed, 0 unsettled, 0562d2b71a45",
  "CY 2026-2027": "22 closed, 4 unsettled, 3588a1f0701e",
  "CZ 2026-2027": "20 closed, 0 unsettled, cef01933b07b",
  "DE 2026-2027": "12 closed, 4 unsettled, e82b4df1496a",
  "DE-BE 2026-2027": "13 closed, 4 unsettled, ab88c9cbdef9",
  "DE-BW 2026-2027": "17 closed, 4 unsettled, 17a6a79e1f0d",
  "DE-BY 2026-2027": "17 closed, 4 unsettled, 17a6a79e1f0d",
  "DE-HE 2026-2027": "14 closed, 4 unsettled, 703376890094",
  "DK 2026-2027": "16 closed, 4 unsettled, 25402020a7b7",
  "EE 2026-2027": "16 closed, 0 unsettled, 72849f0eb412",
  "ES 2026-2027": "14 closed, 23 unsettled, a420d2aef6b9",
  "ES-AN 2026-2027": "20 closed, 4 unsettled, b4a2c158713b",
  "ES-AR 2026-2027": "21 closed, 4 unsettled, 0ce8251b94dc",
  "ES-AS 2026-2027": "21 closed, 4 unsettled, b861c9aefc54",
  "ES-CB 2026-2027": "21 closed, 4 unsettled, e735c88c2463",
  "ES-CL 2026-2027": "21 closed, 4 unsettled, 0ce8251b94dc",
  "ES-CM 2026-2027": "21 closed, 4 unsettled, 485eeaddd87f",
  "ES-CT 2026-2027": "18 closed, 7 unsettled, 5cf3fc60671a",
  "ES-EX 2026-2026": "11 closed, 2 unsettled, 2d9e587d9830",
  "ES-GA 2026-2026": "10 closed, 2 unsettled, cd67c4c9043c",
  "ES-IB 2026-2027": "20 closed, 4 unsettled, e38a5714fded",
  "ES-MC 2026-2027": "21 closed, 4 unsettled, 56143c4e73eb",
  "ES-MD 2026-2026": "10 closed, 2 unsettled, 17429781b494",
  "ES-PV 2026-2026": "10 closed, 2 unsettled, 04d140ef9ad2",
  "ES-RI 2026-2027": "21 closed, 4 unsettled, 515a0fdfcb79",
  "ES-VC 2026-2026": "11 closed, 2 unsettled, 7a9cc6cfd296",
  "FI 2026-2027": "17 closed, 0 unsettled, 671928bf962e",
  "FR 2021-2030": "87 closed, 10 unsettled, 6518dfc96c88",
  "FR-57/6AE 2021-2030": "94 closed, 10 unsettled, 0cad0fa170d9",
  "GB 2021-2029": "57 closed, 0 unsettled, 19436a580b75",
  "GB-ENG 2021-2029": "75 closed, 0 unsettled, 62c91221cb16",
  "GB-NIR 2021-2029": "93 closed, 0 unsettled, e82e8a839a9e",
  "GB-SCT 2021-2029": "57 closed, 46 unsettled, 5c265adfe3b1",
  "GB-WLS 2021-2029": "75 closed, 0 unsettled, 62c91221cb16",
  "GR 2026-2026": "10 closed, 2 unsettled, 45f36f9fb0db",
  "HK 2024-2027": "57 closed, 0 unsettled, a2f383d4c6d8",
  "HR 2026-2027": "17 closed, 0 unsettled, a7ea7e3eec07",
  "IE 2026-2027": "17 closed, 12 unsettled, 4a63dd6b539b",
  "IS 2026-2027": "20 closed, 4 unsettled, 03479b934429",
  "IT 2026-2027": "14 closed, 2 unsettled, 38623deb557f",
  "JP 2021-2027": "117 closed, 12 unsettled, 704a0874d201",
  "LT 2026-2027": "19 closed, 0 unsettled, 66b8c45d955c",
  "LU 2026-2027": "13 closed, 6 unsettled, 28eb34777d82",
  "LV 2026-2027": "20 closed, 5 unsettled, ce3b053fcee7",
  "MO 2024-2027": "30 closed, 58 unsettled, d3c9c10213a4",
  "MT 2026-2027": "22 closed, 0 unsettled, dbbc0859142a",
  "MX 2026-2027": "12 closed, 6 unsettled, e44cc170ded7",
  "NL 2026-2027": "11 closed, 4 unsettled, d1d432d44177",
  "NO 2026-2027": "14 closed, 2 unsettled, b4494f96cba4",
  "NZ 2026-2027": "22 closed, 0 unsettled, 7626393c854f",
  "NZ-AUK 2026-2027": "24 closed, 0 unsettled, cb006225a9c6",
  "NZ-CAN 2026-2027": "22 closed, 6 unsettled, 4e1ff42d53bd",
  "NZ-CIT 2026-2027": "24 closed, 0 unsettled, b4fc5f60edae",
  "NZ-HKB 2026-2027": "24 closed, 0 unsettled, 571edd1c0857",
  "NZ-MBH 2026-2027": "24 closed, 0 unsettled, 46a021d1c413",
  "NZ-NSN 2026-2027": "24 closed, 0 unsettled, c3e5155a12d0",
  "NZ-OTA 2026-2027": "22 closed, 2 unsettled, 693951b915b5",
  "NZ-STL 2026-2027": "24 closed, 0 unsettled, 7fb1edcb0295",
  "NZ-South Canterbury 2026-2027": "24 closed, 0 unsettled, 3b81c44317e0",
  "NZ-TKI 2026-2027": "24 closed, 0 unsettled, f0a06ec206cc",
  "NZ-WGN 2026-2027": "24 closed, 0 unsettled, 73d161e1dc95",
  "NZ-WTC 2026-2027": "22 closed, 4 unsettled, 86e7a0fdf697",
  "PL 2026-2027": "16 closed, 2 unsettled, 353260ede72a",
  "PT 2026-2027": "17 closed, 7 unsettled, f9d89e273ab7",
  "RO 2026-2027": "20 closed, 4 unsettled, 88cc42630455",
  "SE 2025-2028": "39 closed, 0 unsettled, fb9f6e49117e",
  "SG 2026-2027": "18 closed, 0 unsettled, 04a1d1e8da12",
  "SI 2026-2027": "12 closed, 1 unsettled, f52c479fed7b",
  "SK 2027-2027": "8 closed, 0 unsettled, 2a521392ea5b",
  "US 2021-2030": "101 closed, 15 unsettled, b284cb73181b",
  "ZA 2026-2027": "21 closed, 0 unsettled, 816351627ef9",
};

describe("checked calendars", () => {
  it("holds the days it was checked with: none added, moved or removed", () => {
    expect(Object.fromEntries(VERIFIED_CALENDARS.map((c) => [label(c), fingerprint(c)]))).toEqual(HELD);
    const qld = verifiedCalendar("AU", 2026, "QLD")!;
    const { "2026-01-30": dropped, ...rest } = qld.unsettled!;
    expect(dropped).toBeDefined();
    expect(fingerprint({ ...qld, unsettled: rest })).not.toBe(HELD[label(qld)]);
  });

  it.each(VERIFIED_CALENDARS.map((c) => [label(c), c] as const))("%s: the table gives the official answer on every day", (_name, c) => {
    expect(differences(c)).toEqual([]);
  });

  it("notices a day the table lacks, one it has too many, and a year without dates", () => {
    const se = verifiedCalendar("SE", 2026)!;
    const only2026 = { ...se, from: 2026, to: 2026 };
    expect(differences(only2026)).toEqual([]);
    expect(differences({ ...only2026, closed: { "2026": `${se.closed["2026"]} 06-03` } })).toEqual(["SE 2026-06-03: official off, table working"]);
    expect(differences({ ...only2026, closed: { "2026": se.closed["2026"].replace("05-01 ", "") } })).toEqual(["SE 2026-05-01: official working, table off"]);
    expect(differences({ ...only2026, closed: {} }).length).toBeGreaterThan(5);
    // The countries whose missing closing days led to this list: Bangladesh Bank's circulars, and Nigeria's declared days.
    const closing = (country: string, days: string) => ({ ...only2026, country, closed: { "2026": days } });
    expect(differences(closing("BD", "03-19 05-26 05-27 05-31 07-01 10-20 10-21 12-31"))).toContain("BD 2026-03-19: official off, table working");
    expect(differences(closing("NG", "05-27 05-28"))).toContain("NG 2026-05-27: official off, table working");
  });

  it("has a source, a link and official dates for every year, and one entry per place and year", () => {
    const places = new Set<string>();
    for (const c of VERIFIED_CALENDARS) {
      expect(c.source.length, label(c)).toBeGreaterThan(15);
      expect(c.url, label(c)).toMatch(/^https?:\/\/\S+$/);
      expect(c.basis, label(c)).not.toBe("");
      const years = Array.from({ length: c.to - c.from + 1 }, (_, i) => String(c.from + i));
      for (const [y, url] of Object.entries(c.urls ?? {})) {
        expect(years, label(c)).toContain(y);
        expect(url, label(c)).toMatch(/^https:\/\/\S+$/);
      }
      expect(Object.keys(c.closed), label(c)).toEqual(years);
      for (const date of [...datesOf(c.closed), ...datesOf(c.open_weekend), ...datesOf(c.regional), ...Object.keys(c.unsettled ?? {})]) {
        expect(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10), label(c)).toBe(date);
        expect(years, `${label(c)} ${date}`).toContain(date.slice(0, 4));
      }
      expect(datesOf(c.closed).filter((d) => !isWeekday(d) || c.unsettled?.[d]), label(c)).toEqual([]);
      for (const y of years) expect(c.closed[y].split(" ").length, `${label(c)} ${y}`).toBeGreaterThan(4);
      const regions = holidayCoverage(c.country)!.regions;
      for (const place of c.regions ?? ["*"]) {
        if (place !== "*") expect(regions, label(c)).toContain(c.state ?? place);
        for (const y of years) {
          expect(places.has(`${c.country} ${place} ${y}`), `${label(c)} twice`).toBe(false);
          places.add(`${c.country} ${place} ${y}`);
        }
      }
    }
  });

  // Found dead on 2026-12-23, when each was printed in paid answers. The pages themselves are read by a person, not by this test.
  it("prints none of the links that were found dead", () => {
    const links = VERIFIED_CALENDARS.flatMap((c) => [c.url, ...Object.values(c.urls ?? {})]);
    for (const dead of [
      "https://www.ema.europa.eu/en/documents/other/european-union-member-state-public-holidays-recorded-ctis-2027_en.pdf",
      "https://www.berlin.de/sen/inneres/buerger-und-staat/feiertage/",
      "https://www.stmi.bayern.de/suv/bayern/feiertage/",
    ]) expect(links).not.toContain(dead);
  });

  /**
   * Dutch Good Friday was answered as a day off while 5 May was refused because
   * the employer decides, which holds for both. An entry that refuses a day has
   * to name the holidays it does not refuse, so that each is held against the
   * same reasons; and one holiday may not be both.
   */
  it("treats a holiday by one rule in an entry: refused in every year, or named as settled", () => {
    // Refused in one year for a reason of that year alone.
    const ONE_YEAR = [
      "CA 2027-12-27", "CA 2027-12-28", // Christmas on a weekend: the substitute days are not announced
      "SI 2026-04-27", // left out of one of the two lists for 2026
      "ES-CT 2027-03-29", // Easter Monday, not kept in the Aran valley in 2027
      // A holiday on a Saturday: federal offices close on the Friday, the Federal Reserve Banks do not
      "US 2021-06-18", "US 2021-12-24", "US 2021-12-31", "US 2023-11-10", "US 2026-07-03", "US 2027-06-18", "US 2027-12-24", "US 2027-12-31", "US 2028-11-10",
      // 2 January, a bank holiday in Scotland only; the table has 3 January 2022, one in England too, under the same name
      "GB-SCT 2021-01-04", "GB-SCT 2022-01-04", "GB-SCT 2023-01-03", "GB-SCT 2024-01-02", "GB-SCT 2025-01-02", "GB-SCT 2026-01-02",
      "GB-SCT 2027-01-04", "GB-SCT 2028-01-04", "GB-SCT 2029-01-02",
    ];
    const names = (c: VerifiedCalendar, date: string) =>
      businessCalendar(c.country, [Number(date.slice(0, 4))])!.days
        .filter((d) => d.date === date && (d.regions === null || (c.state ? [c.state] : c.regions)?.some((r) => d.regions!.includes(r))))
        .map((d) => d.name.replace(/ \((observed|substituted from .*)\)$/, ""));
    const unnamed: string[] = [];
    const both: string[] = [];
    for (const c of VERIFIED_CALENDARS) {
      expect(c.settled !== undefined, `${label(c)}: settled goes with unsettled`).toBe(c.unsettled !== undefined);
      if (!c.settled) continue;
      const place = `${c.country}${c.regions ? `-${c.regions.join("/")}` : ""}`;
      const used = datesOf(c.closed).flatMap((d) => names(c, d).map((name) => ({ d, name })));
      unnamed.push(...used.filter((u) => !c.settled!.includes(u.name)).map((u) => `${place} ${u.d} ${u.name}`));
      expect(c.settled.filter((s) => !used.some((u) => u.name === s)), `${place}: settled, but no closed day`).toEqual([]);
      both.push(...Object.keys(c.unsettled!).filter((d) => names(c, d).some((n) => c.settled!.includes(n))).map((d) => `${place} ${d}`));
    }
    expect(unnamed).toEqual([]);
    expect(both.sort()).toEqual([...ONE_YEAR].sort());
    expect(verifiedCalendar("NL", 2026)!.settled).not.toContain("Good Friday");
  });

  it("holds no country whose weekend is not confirmed, nor a year before its weekend took effect", () => {
    for (const c of VERIFIED_CALENDARS) {
      expect(UNCONFIRMED_WEEKEND.has(c.country), c.country).toBe(false);
      expect(`${c.from}-01-01` >= (WEEKEND_SINCE[c.country] ?? ""), label(c)).toBe(true);
    }
  });

  // The rule that a day the state leaves open is a working day in a district not named for it holds only for days that
  // are open because districts differ. Any other reason (an evening off, a bank holiday) must be open in the district too.
  it("settles for a district only the days on which districts differ", () => {
    const districts = VERIFIED_CALENDARS.filter((c) => c.state);
    expect(districts.flatMap((c) => c.regions)).toEqual(verifiedDistricts("AU"));
    for (const c of districts) {
      const state = verifiedCalendar(c.country, c.from, c.state)!;
      expect([c.from, c.to], label(c)).toEqual([state.from, state.to]);
      const own = datesOf(c.closed).filter((d) => !datesOf(state.closed).includes(d));
      expect(own, `${label(c)}: its own days are the state's plus local`).toEqual(Object.keys(c.local ?? {}));
      expect(datesOf(state.closed).filter((d) => !datesOf(c.closed).includes(d)), label(c)).toEqual([]);
      for (const [date, why] of Object.entries(state.unsettled!)) {
        const local = /in (some districts|one district|the Brisbane area) only/.test(why);
        expect(c.unsettled?.[date] !== undefined, `${label(c)} ${date} (${why})`).toBe(!local);
      }
      for (const date of Object.keys(c.local ?? {})) expect(state.unsettled, `${label(c)} ${date}`).toHaveProperty([date]);
    }
  });

  it("groups the districts by state, in the region description too", async () => {
    const all = "Queensland: Brisbane, Cairns, Gold Coast, Ipswich, Logan, Moreton Bay, Redland, Townsville; New South Wales: Central Coast NSW, Newcastle, Sydney, Wollongong";
    expect(districtsByState("AU")).toBe(all);
    expect(verifiedDistricts("AU").every((d) => all.includes(d))).toBe(true);
    expect(districtsByState("GB")).toBe("");
    // A state added without a name would drop its districts from every list.
    expect(districtsByState("AU").split(/: |, |; /)).toHaveLength(verifiedDistricts("AU").length + 2);
    const manifest = await (await readTextManifests()).find((m) => m.slug === "business-day-check")!.load();
    expect(JSON.stringify(manifest.input_schema)).toContain(all);
    expect(checkedCountriesText("business-day-check")).toContain(all);
  });

  it("is dated", () => {
    expect(data.read).toBe(VERIFIED_CALENDARS_AS_OF);
  });
});

describe("what the tools say about the list", () => {
  it("names every checked country once in the summary", () => {
    const summary = verifiedSummary();
    for (const cc of VERIFIED_COUNTRIES) expect(summary.split(/\W+/).filter((w) => w === cc), cc).toHaveLength(1);
    expect(summary).toContain("AU (only NSW, QLD, SA, WA)");
    expect(verifiedYears("SE")).toBe("2025-2028");
    expect(verifiedRegions("ES", 2027)).not.toContain("EX");
  });

  it("says that an unchecked list can be short, and that a missing date is not a working day", () => {
    expect(NOT_CHECKED).toContain("against an official list");
    for (const [cc, year] of [["BD", 2026], ["SE", 2029], ["AU", 2026]] as const) {
      const check = officialCheck(cc, year);
      expect(check).toMatchObject({ checked: false, source: null, source_url: null, checked_on: null });
      expect(check.note).toMatch(/can be shorter than the official one: a date missing from it is not in our list, which does not show that it is a working day/);
    }
    expect(officialCheck("AU", 2026).note).toContain("NSW, QLD, SA, WA");
  });

  it("names the source of a checked list, and the dates it leaves open", () => {
    expect(officialCheck("SE", 2026)).toMatchObject({ checked: true, source: expect.stringContaining("Riksbank"), checked_on: "2026-12-23", unsettled_dates: [] });
    expect(officialCheck("NL", 2027)).toMatchObject({ checked: true, unsettled_dates: ["2027-03-26", "2027-05-05"] });
    // The two lists of a country can be on two pages: the link is the one for the year asked about.
    expect(officialCheck("CA", 2026).source_url).toContain("canada.ca");
    expect(officialCheck("CA", 2027).source_url).toContain("bankofcanada.ca");
    expect(officialCheck("IT", 2027).note).toContain("patron-saint days are not included");
    expect(officialCheck("US", 2026).note).toContain("Days kept in some regions only were not checked");
    expect(officialCheck("PL", 2026).note).not.toMatch(/regions|Listed here|missing here/);
  });

  // The Friday after Ascension is a day off for Danish banks only, so it is left open; Ash Wednesday an optional day Brazil's banks open on.
  it("names every weekday on which a returned list and its official one differ", () => {
    expect(officialCheck("DK", 2026).unsettled_dates).toEqual(["2026-05-15", "2026-12-31"]);
    expect(officialCheck("BR", 2026).note).toMatch(/Listed here and not on the official list: 2026-02-18,/);
    for (const c of VERIFIED_CALENDARS.filter((v) => !v.regions)) {
      for (let year = c.from; year <= c.to; year++) {
        const { note, unsettled_dates } = officialCheck(c.country, year);
        const listed = new Set(publicHolidays(c.country, year)!.filter((h) => h.global && isWeekday(h.date)).map((h) => h.date));
        const official = new Set(datesOf(c.closed).filter((d) => d.startsWith(String(year))));
        const apart = [...new Set([...listed, ...official])].filter((d) => listed.has(d) !== official.has(d) && !unsettled_dates.includes(d));
        expect(apart.filter((d) => !note.includes(d)), `${c.country} ${year}`).toEqual([]);
      }
    }
  });

  it.each(["business-day-check", "holiday-calendar", "public-holiday-lookup"])("%s: the manifest names the same countries", async (slug) => {
    const manifest = await (await readTextManifests()).find((m) => m.slug === slug)!.load();
    // Written by scripts/holidays/write-checked-countries.ts; run it after changing the list.
    expect(manifest.limitations.find((l) => l.title === "Checked countries and years")?.text).toBe(checkedCountriesText(slug));
  });

  it("shows a real check in the manifest's example answer", async () => {
    const manifest = await (await readTextManifests()).find((m) => m.slug === "public-holiday-lookup")!.load();
    const { example } = manifest.output_schema as { example?: { official_check?: unknown } };
    expect(example?.official_check).toEqual(officialCheck("SE", 2027));
  });
});
