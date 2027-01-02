import { DrizzleQueryError } from "drizzle-orm/errors";
import { readFileSync } from "node:fs";
import { brotliDecompressSync } from "node:zlib";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import yaml from "js-yaml";
import { getExecutor } from "./index.js";
import "./us-product-recall-search.js";
import { ALL_ISO_IDENTIFIERS } from "./lib/iso-3166.js";
import { KINDS, searchCompany } from "./lib/cpsc-match.js";
import { readCompany, titleCompanies } from "./lib/cpsc-names.js";
import { getRegister, readRecall, resetRegister, type Recall } from "./lib/cpsc-register.js";
import { isPlatformRefusal } from "../lib/circuit-breaker.js";
import { outcomeFromError } from "../lib/execution-outcome.js";

const { logWarn, logInfo } = vi.hoisted(() => ({ logWarn: vi.fn(), logInfo: vi.fn() }));
vi.mock("../lib/log.js", async (original) => ({ ...(await original<typeof import("../lib/log.js")>()), logWarn, log: { info: logInfo } }));

/** The saved copy, as the database keeps it (the real one: us-product-recall-search.integration.test.ts). */
const store = vi.hoisted(() => ({ row: null as any, read: null as null | (() => Promise<any>), save: null as null | (() => Promise<any>) }));
vi.mock("../lib/source-copies.js", () => ({
  readSourceCopy: async () => (store.read ? store.read() : store.row && { ...store.row }),
  saveSourceCopy: async (_source: string, copy: any, mostLost: number | null) => {
    if (store.save) return store.save();
    if (store.row && (store.row.readAt >= copy.readAt || (mostLost !== null && store.row.records - mostLost > copy.records))) return false;
    store.row = { ...copy, fewer: null };
    return true;
  },
  noteFewer: async (_source: string, fewer: any) => { if (store.row) store.row.fewer = fewer; },
}));
const emptyStore = () => { store.row = store.read = store.save = null; };

type Row = Record<string, any>;
/**
 * The real register as the CPSC sent it on 2026-12-23, all 10,144 recalls, so
 * that the counts below are the ones a buyer gets. Kept: number, dates, title
 * and the four lists of names; recalls 10467 and 9806 also have the rest.
 */
const REGISTER: Row[] = JSON.parse(brotliDecompressSync(readFileSync(new URL("./__fixtures__/cpsc-register-2026-12-23.json.br", import.meta.url))).toString());
const NOW = Date.parse("2026-12-24T08:00:00Z");
const HOUR = 3_600_000;

/** The tool's own 11-second wait only runs out where a test moves the clock, so a busy machine fails no test. */
const CLOCK: Parameters<typeof vi.useFakeTimers>[0] = { toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW };
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const calls: string[] = [];
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const between = (url: string, rows: Row[]) => {
  const { RecallDateStart: from = "", RecallDateEnd: to = "9999" } = Object.fromEntries(new URL(url).searchParams);
  return rows.filter((r) => String(r.RecallDate).slice(0, 10) >= from && String(r.RecallDate).slice(0, 10) <= to);
};
type Reply = (url: string) => Response | Promise<Response>;
const serve = (reply: Reply) => vi.stubGlobal("fetch", vi.fn(async (url: unknown) => { calls.push(String(url)); return reply(String(url)); }));
const whole = (rows: Row[]): Reply => (url) => json(between(url, rows));
const run = async (input: Row) => (await getExecutor("us-product-recall-search")!(input)).output as Row;
/** Waits with the clock standing still, which vi.waitFor moves on. */
const until = async (check: () => boolean | Promise<boolean>) => { while (!(await check())) await new Promise((r) => setImmediate(r)); };
const ids = (out: Row) => out.recalls.map((r: Row) => r.recall_id);

beforeEach(() => { emptyStore(); calls.length = 0; logWarn.mockClear(); logInfo.mockClear(); vi.useFakeTimers(CLOCK); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("searching the real register", () => {
  let recalls: Recall[];
  beforeAll(async () => {
    vi.useFakeTimers(CLOCK);
    resetRegister();
    serve(whole(REGISTER));
    recalls = (await getRegister()).recalls;
  });
  // Every search below is answered from the copy read once above.
  beforeEach(() => serve(() => { throw new Error("no search may ask the source"); }));
  afterAll(() => resetRegister());

  const counts = (name: string) => {
    const matches = [...searchCompany(name, recalls)!.matches.values()];
    return KINDS.map((kind) => matches.filter((m) => m.match === kind).length);
  };

  it("finds, for every company as listed, the recall that lists it", () => {
    const missed: string[] = [], seen = new Set<string>();
    for (const recall of recalls) {
      for (const { name } of recall.parties) {
        if (seen.has(name)) continue;
        seen.add(name);
        if (searchCompany(name, [recall])?.matches.get(recall)?.match !== "company") missed.push(name);
      }
    }
    expect(seen.size).toBe(10_298);
    // Only a legal form, so it is refused as a name.
    expect(missed).toEqual(["Limited"]);
  });

  // Read out of the entries with patterns of this test's own, not the tool's.
  const FORM = String.raw`(?:Inc|LLC|L\.L\.C|Ltd|Corp|Corporation|Co|Company|L\.?P|GmbH|AB|AG)\b\.?`;
  const NAME = String.raw`(\p{Lu}[^,;()]*?(?:,? ${FORM})*)(?=,? of \p{Lu}|[,;()]|$)`;
  const OWNERS = [
    String.raw`\b(?:[Dd]ivisions?|[Ss]ubsidiary|[Aa]ffiliate|[Uu]nit|[Mm]ember|[Pp]art|brand(?: name)?|company) of (?:[Tt]he )?${NAME}`,
    String.raw`\b(?:owned|operated|acquired) by (?:[Tt]he )?${NAME}`,
    String.raw`\b(?:owner of|owns)(?: the| subsidiary)* (\p{Lu}[^,;()]*?)(?: (?:brands?|trademark))?(?=[,;()]|$)`,
    String.raw`\ban? (\p{Lu}[^;()]*?),? (?:division|subsidiary|company|Company|brand)\b(?! of)`,
  ].map((p) => new RegExp(p, "gu"));
  const unfound = (patterns: RegExp[]) => {
    const names = new Set<string>(), missed = new Set<string>();
    for (const recall of recalls) for (const { name: entry } of recall.parties) for (const pattern of patterns) for (const [, name] of entry.matchAll(pattern)) {
      if (names.has(`${name}|${entry}`)) continue;
      names.add(`${name}|${entry}`);
      let kind: string | undefined;
      try { kind = searchCompany(name, [recall])?.matches.get(recall)?.match; } catch { /* refused */ }
      if (kind !== "company" && kind !== "similar_name") missed.add(`${name} <= ${entry}`);
    }
    return { names: names.size, missed: [...missed] };
  };

  it("finds every owner that an entry names", () => {
    expect(unfound(OWNERS)).toEqual({ names: 218, missed: [] });
  });

  it("finds every name in brackets", () => {
    const { names, missed } = unfound([/\(([^()]*[^()\s])\s*(?:\)|$)/gu]);
    expect(names).toBe(474);
    const texts = [...new Set(missed.map((m) => m.split(" <= ")[0]))].sort();
    // "(control valve)", "(out of business)": what it made or what became of it, never with a capital.
    expect(texts.filter((t) => !/\p{Lu}/u.test(t))).toHaveLength(50);
    expect(texts.filter((t) => /\p{Lu}/u.test(t))).toEqual([
      // Two brands in one bracket, each found alone, and a sentence whose companies are.
      "Arcoaire, Comfortmaker", "Note: The original importer, Sevylor Inc., was recently acquired by Stearns Inc.",
      // Dates, and a name that is a legal form.
      "1985 - May 2009", "May 2009 - present", "LP",
      // Places.
      "America", "Canada", "China", "Dongguan", "El Paso, Texas", "Foshan", "Guangzhou", "H.K.", "HK", "Hong Kong", "Japan", "Jiaxing",
      "Long Beach, California", "North America", "Puerto Rico", "SZ", "ShenZhen", "Shenzhen", "Suzhou", "Thailand", "Tianjin", "U.S.", "U.S.A.",
      "UK", "US", "USA", "United States", "Xiamen", "Zhangzhou", "Zheijiang", "Zhejiang", "Zhongshan", "Zhuhai", "formerly of Fairfield",
    ].sort());
    for (const [name, id] of [["Arcoaire", "Arcoaire, C"], ["Comfortmaker", "Arcoaire, C"], ["Sevylor Inc.", "Note: The original importer"]]) {
      const recall = recalls.find((r) => r.parties.some((p) => p.name.includes(id)))!;
      expect(searchCompany(name, [recall])!.matches.get(recall)?.match, name).toBe("similar_name");
    }
  });

  // [name, company, similar_name, title_only, sales_information]
  it.each<[string, number, number, number, number]>([
    // Capitals, "and" for "&", apostrophes and hyphens left out.
    ["PROCTER AND GAMBLE COMPANY", 5, 0, 0, 0],
    ["JOHNSON AND JOHNSON", 3, 0, 0, 0],
    ["MELISSA AND DOUG, LLC", 1, 0, 0, 0],
    ["H and M", 12, 0, 1, 1],
    ["H&M", 12, 0, 1, 1],
    ["J and H International", 1, 0, 0, 0],
    ["Sams Club", 12, 1, 1, 65],
    ["BJs", 1, 10, 1, 27],
    ["Twos Company", 1, 0, 0, 0],
    ["JCPENNEY", 56, 1, 1, 43],
    ["J.C. Penney Company, Inc.", 56, 1, 1, 43],
    ["TJMAXX", 10, 0, 4, 53],
    ["T.J. Maxx", 10, 0, 4, 53],
    ["EZGO", 6, 1, 2, 4],
    ["E-Z-GO", 6, 1, 2, 4],
    ["FISHERPRICE", 57, 0, 0, 0],
    ["Fisher-Price, Inc.", 57, 0, 0, 0],
    ["A&S", 1, 0, 0, 0],
    // Legal forms before the name or inside it, and group words after it.
    ["AB Electrolux", 7, 15, 0, 0],
    ["Koninklijke Philips N.V.", 5, 13, 1, 0],
    ["ANDREAS STIHL AG & Co. KG", 1, 22, 0, 0],
    ["Kawasaki Motors Corp., U.S.A.", 46, 14, 1, 0],
    ["Robert Bosch", 0, 13, 0, 0],
    ["Robert Bosch GmbH Power Tools", 0, 13, 0, 0],
    ["Robert Bosch Holdings", 0, 13, 0, 0],
    ["Andreas Bosch Holdings", 0, 2, 0, 0],
    ["Whirlpool Corporation Kitchen Care", 18, 0, 5, 0],
    ["General Electric USA", 0, 23, 3, 0],
    ["American Standard Holdings", 0, 7, 3, 3],
    ["IKEA North America Services, LLC", 18, 41, 0, 0],
    ["LG Electronics USA, Inc.", 4, 37, 0, 0],
    ["Husqvarna Group", 0, 25, 5, 7],
    ["Polaris Industries Inc.", 120, 15, 2, 1],
    // Both sides of a dba, addresses, "a Delaware corporation", brackets.
    ["Yitahome", 1, 0, 0, 0],
    ["Yita LLC dba Yitahome", 1, 0, 0, 0],
    ["Peloton Interactive, Inc., a Delaware corporation", 5, 0, 0, 0],
    ["Peloton Interactive, Inc., 441 Ninth Avenue, New York, NY 10001", 5, 0, 0, 0],
    ["Recreational Equipment Inc. (REI)", 13, 0, 0, 70],
    ["Black and Decker (U.S.) Inc.", 35, 2, 11, 3],
    // Named only as the owner, or in brackets behind another name.
    ["Sloan Valve Company", 0, 4, 0, 0],
    ["VF Outdoor, LLC", 0, 1, 0, 0],
    ["Xylem Inc.", 0, 1, 0, 0],
    ["Xylem Water Solutions", 0, 1, 0, 0],
    ["Sloan Valve Holdings", 0, 4, 0, 0],
    ["Select Comfort Corporation", 2, 0, 0, 0],
    ["Hillenbrand Industries", 0, 1, 0, 0],
    // Cut only where a company is left: the register has none called "Hospital" or "Toy".
    ["Hospital Corporation of America", 0, 0, 0, 0],
    ["Toy Corporation of America", 0, 0, 0, 0],
    ["Whirlpool Corporation of America", 0, 18, 5, 0],
    ["Honda Motor Company of America", 0, 51, 0, 0],
    ["Kroger Co., The", 6, 0, 0, 22],
    // Only by a final s another name, unless it is an 's: "Recalled by JCS" is not JC Sales, but "Dayton's" is Dayton.
    ["JCS", 1, 2, 0, 0],
    ["JC", 1, 51, 4, 28],
    ["Coasters", 1, 6, 0, 0],
    ["Dayton", 4, 1, 1, 0],
    ["Dayton's", 4, 0, 0, 0],
    ["Kohl", 7, 2, 3, 75],
    ["Kohls", 7, 2, 3, 75],
    ["KROGER CO/THE", 6, 0, 0, 22],
    ["Kroger Co The", 6, 0, 0, 22],
    ["Home Depot Inc/The", 51, 9, 9, 310],
    ["Procter & Gamble Co/The", 5, 0, 0, 0],
    ["TORO CO/THE", 28, 0, 0, 2],
    ["GAP INC/THE", 4, 1, 0, 2],
    ["CLOROX CO/THE", 2, 1, 0, 0],
    // A hyphen inside a name does not begin "- a division of".
    ["Chick-fil-A", 1, 0, 0, 0],
    ["CHICK-FIL-A INC", 1, 0, 0, 0],
    ["Black & Decker - Division of Stanley", 35, 2, 11, 3],
    // The town and state behind a dba are no names, nor is a state in brackets. "Franklin" and "Lakewood" are companies here too.
    ["Qwzx LLC d/b/a Qwzy, Franklin, TN", 0, 0, 0, 0],
    ["Qwzx LLC dba Qwzy, Towson, Md.", 0, 0, 0, 0],
    ["Qwzx LLC dba Qwzy, Lakewood, NJ", 0, 0, 0, 0],
    ["Qwzx LLC dba Qwzy, Lakewood, N.J. 08701, USA", 0, 0, 0, 0],
    ["Qwzx LLC dba Qwzy, Lakewood, NJ 08701 USA", 0, 0, 0, 0],
    ["Qwzx LLC dba Qwzy, Lakewood, New Jersey 08701 U.S.A.", 0, 0, 0, 0],
    ["Qwzx LLC dba Qwzy, Franklin, Ontario, Canada", 0, 0, 0, 0],
    ["Qwzx LLC dba Qwzy, Franklin, Ontario Canada", 0, 0, 0, 0],
    // Before a country alone, the piece can be a brand.
    ["Qwzx LLC dba Qwzy, Toro, USA", 28, 0, 0, 2],
    ["Qwzx LLC, formerly of Franklin, TN", 0, 0, 0, 0],
    ["Qwzx Inc. (MD)", 0, 0, 0, 0],
    ["Qwzx Inc. (SC)", 0, 0, 0, 0],
    ["Qwzx (PA) LLC", 0, 0, 0, 0],
    ["Qwzx Holdings (DE), Inc.", 0, 0, 0, 0],
    // Sent as a name, a state or town is one.
    ["Franklin", 1, 11, 1, 6],
    ["Franklin Corporation", 1, 11, 1, 6],
    ["Qwzx LLC dba Franklin", 1, 11, 1, 6],
    ["Madison", 1, 2, 0, 3],
    ["Phoenix", 1, 2, 3, 1],
    ["Utah", 0, 2, 0, 25],
    ["Texas Instruments", 2, 0, 0, 0],
    ["Black & Decker, Division of Stanley", 35, 2, 11, 3],
    // The owner in the name sent is searched too where the name itself is no company, and what is in brackets always.
    ["Flushmate, a unit of Sloan Valve Company", 4, 0, 0, 0],
    ["Toy Division of Hasbro, Inc.", 0, 18, 0, 0],
    ["GE", 15, 24, 6, 0],
    ["GE (General Electric)", 15, 34, 6, 0],
    ["ge (general electric)", 15, 34, 6, 0],
    // Not a name where the text has capitals: 11 recalls list Carrier.
    ["Qwzx (carrier)", 0, 0, 0, 0],
    // A place in brackets is none of its names; the register has companies that begin with "China".
    ["Bosch (China)", 2, 19, 1, 0],
    // Nothing found: each name is tried without its first word, the last one too.
    ["Qwzx Alpha dba Qwzx Beta dba Qwzx Gamma dba Qwzx Whirlpool", 0, 18, 5, 0],
    // "Americas" behind a name is no more part of it than "America".
    ["Bugaboo Americas, Inc.", 4, 3, 0, 0],
    ["Peloton Americas, Inc.", 0, 5, 0, 0],
    // Names that are also a word: what is not the company is counted apart.
    ["Carrier Corporation", 11, 5, 57, 4],
    ["Block, Inc.", 0, 0, 21, 3],
    ["Ring", 1, 0, 34, 0],
    ["Black", 0, 60, 20, 8],
    ["Best", 1, 24, 2, 128],
    ["REI", 12, 0, 0, 71],
    ["Tractor Supply", 6, 0, 0, 22],
    ["York International", 3, 3, 0, 0],
    ["Walmart Inc.", 104, 23, 31, 563],
    // A town is not a company. Lakewood is one, too: Lakewood Engineering, fans and heaters.
    ["Medina", 0, 0, 0, 1],
    ["Lakewood", 4, 1, 0, 1],
    ["Freeport Company", 0, 0, 0, 2],
    // Part of a word is not the name, and a shorter name only counts where the register shows it is one.
    ["Hasbro, Inc.", 13, 4, 0, 0],
    ["General Motors LLC", 0, 0, 0, 0],
    ["National Products Inc.", 0, 1, 0, 0],
    ["Universal Industries", 0, 2, 0, 0],
    ["Qwzx Nonesuch Ltd", 0, 0, 0, 0],
  ])("[success] %s: %i as the company, %i similar, %i title, %i sales", (name, ...expected) => {
    expect(counts(name)).toEqual(expected);
  });

  it("takes no town or state in an entry for a company, and keeps the brands beside it", () => {
    const places = ["utah", "md", "fla", "wash", "va", "kan", "calif", "california", "nj", "sc", "pa", "ariz", "ore", "china", "hydepark", "towson", "sunnyisles",
      "seattle", "virginiabeach", "overlandpark", "riverside", "lakecity", "ofhatfield", "ofdelraybeach", "ofbeaverton", "offairfield", "ofchandler", "ofanderson", "fromanaheim"];
    const listed = recalls.flatMap((r) => r.parties.filter((p) => p.company.full.some((n) => places.includes(n))).map((p) => p.name));
    expect(listed).toEqual([]);
    for (const [brand, entry] of [
      ["Camp Chef", "Camp Chef, Hyde Park"], ["Porter-Cable", "dba Porter-Cable, Towson"], ["Livly Clothing", "Livly Clothing, Sunny Isles"], ["Hoppe's", "Hoppe's, Overland Park"], ["Blackhawk", "Blackhawk, Virginia Beach"],
      ["UKKO", "UKKO,\" Seattle"], ["Pro Armor", "dba Pro Armor, Riverside"], ["Dive Rite", "Dive Rite of"], ["Box Components", "Box Components, from Anaheim"], ["Magicshine", "Magicshine, China"],
      ["Globe Lighting", "dba Seattle Lighting"], ["Seattle Lighting", "dba Seattle Lighting"], ["CemcoLift Elevators Systems", "formerly of Hatfield"],
    ]) {
      const recall = recalls.find((r) => r.parties.some((p) => p.name.includes(entry)))!;
      expect(searchCompany(brand, [recall])!.matches.get(recall)?.match, brand).toBe("company");
    }
  });

  it.each([
    ["Franklin, New Jersey", ""],
    ["Franklin, New Mexico", ""],
    ["Franklin, New Mexico USA", ""],
    ["Franklin, Georgia", ""],
    ["Franklin, San Juan, P.R.", "franklin"],
    ["New Jersey", ""],
    // A town can have the name of a country or a state.
    ["Toro, Mexico, MO", "toro"],
    ["Toro, New York, NY", "toro"],
    ["Toro, P.R. China", "toro"],
    ["Toro, South Korea", "toro"],
    ["Toro, Hong Kong, China", "toro"],
  ])("reads the address in \"dba Qwzy, %s\"", (address, brand) => {
    const { full } = readCompany(`Qwzx LLC dba Qwzy, ${address}`);
    expect(full.filter((key) => !key.startsWith("qwz"))).toEqual(brand ? [brand] : []);
  });

  it("takes no country behind a dba for a company, in its ISO name or the usual one", () => {
    const countries = [...ALL_ISO_IDENTIFIERS.map((c) => c.name).filter((n) => !/[,(]/.test(n)), "USA", "U.S.A.", "UK", "England", "Korea", "Holland", "Türkiye", "Macao", "P.R. China"];
    expect(countries.length).toBeGreaterThan(240);
    expect(countries.filter((c) => readCompany(`Qwzx LLC dba Qwzy, ${c}`).full.join() !== "qwzx,qwzy")).toEqual([]);
    // Their codes are names too.
    expect(readCompany("Qwzx LLC dba Mac, Ben").full).toEqual(expect.arrayContaining(["mac", "ben"]));
  });

  it("names what it searched for as names, without the comma behind them", async () => {
    expect(searchCompany("Sears, Roebuck and Co.", recalls)!.searched).toEqual(["Sears, Roebuck", "Sears", "Roebuck"]);
  });

  it("says where an owner is named, and does not call it the company", async () => {
    const out = await run({ manufacturer: "Sloan Valve Company" });
    expect(out.recalls[0].company_match).toMatchObject({ match: "similar_name", name: "Sloan Valve", as_listed: expect.stringMatching(/^Flushmate.*a division of Sloan Valve Company/) });
    expect(out.notes[1]).toBe('4 recalls name a company with a longer or shorter name, even if only by a final s, or the name beside another company, such as its owner (match "similar_name"). It can be the same group or another company.');
  });

  // Each name weighed is a pass over the register, in which the process answers nobody else.
  it.each([
    ["many group words", `Qwzx ${"home usa club tool ".repeat(15)}`],
    ["many places", `Qwzx ${"of us ".repeat(40)}`],
    ["many companies", Array.from({ length: 60 }, (_, i) => `q${i}`).join(";")],
    ["many brands", `Qwzx dba ${Array.from({ length: 60 }, (_, i) => `q${i}`).join(",")}`],
    ["an unknown name that is only too much with its second look", `Qwzx ${"Home Usa Club Tool ".repeat(3)}`],
  ])("refuses a text of %s, uncharged, and leaves no name out unsaid", async (_label, manufacturer) => {
    let passes = 0;
    const counted = Object.assign([...recalls], { [Symbol.iterator]: () => { passes++; return recalls.values(); } });
    expect(() => searchCompany(manufacturer, counted)).toThrow(/^'manufacturer' must be one company's name\./);
    expect(passes).toBeLessThanOrEqual(18 + 2);
    const error = await run({ manufacturer }).catch((e) => e);
    expect(outcomeFromError(error).fault).toBe("caller");
  });

  it("weighs few names for a name of ordinary length", () => {
    let passes = 0;
    const counted = Object.assign([...recalls], { [Symbol.iterator]: () => { passes++; return recalls.values(); } });
    expect(searchCompany("IKEA North America Services, LLC", counted)!.matches.size).toBe(59);
    expect(passes).toBeLessThanOrEqual(6);
  });

  it("lists the company's own recalls first and never mixes in baby carriers", async () => {
    const out = await run({ manufacturer: "Carrier Corporation" });
    expect(out).toMatchObject({ result_count: 25, total_matches: 77, truncated: true, matches_by_kind: { company: 11, similar_name: 5, title_only: 57, sales_information: 4 } });
    expect(out.recalls.slice(0, 11).every((r: Row) => /\bCarrier\b/.test(r.company_match.as_listed ?? r.title) && !/bab|infant|child/i.test(r.title))).toBe(true);
    expect(out.recalls.map((r: Row) => r.company_match.match)).toEqual([...Array(11).fill("company"), ...Array(5).fill("similar_name"), ...Array(9).fill("title_only")]);
    const dates = out.recalls.slice(0, 11).map((r: Row) => r.recall_date);
    expect(dates).toEqual([...dates].sort().reverse());
    expect(out.notes.join("\n")).toMatch(/^11 recalls name a company with exactly a name you sent.*\n5 recalls name a company with a longer or shorter name.*\n57 recalls have the name only as words in the title.*\n4 recalls have the name only in the text on where the product was sold/);
  });

  it("puts the nearer of two similar names first", async () => {
    const out = await run({ manufacturer: "LG Electronics USA, Inc." });
    const names = out.recalls.filter((r: Row) => r.company_match.match === "similar_name").map((r: Row) => r.company_match.name);
    expect([...new Set(names)]).toEqual(["LG Electronics", "LG"]);
    expect(names.lastIndexOf("LG Electronics")).toBeLessThan(names.indexOf("LG"));
  });

  it("reads a company in the title, as a shop in the title, and among the sellers", async () => {
    const match = async (manufacturer: string, id: number) =>
      searchCompany(manufacturer, recalls)!.matches.get(recalls.find((r) => r.id === id)!);
    const vuly = (await run({ manufacturer: "Vuly Play Group" })).recalls;
    expect(vuly).toHaveLength(1);
    expect(vuly[0].company_match).toEqual({ match: "company", name: "Vuly Play Group", named_in: ["seller", "title", "sales_information"], as_listed: expect.stringContaining("Vuly Play Group, dba American Play LLC") });
    expect(await match("Land of Nod", 837)).toMatchObject({ match: "company", named_in: expect.arrayContaining(["manufacturer", "title_as_seller"]) });
  });

  it("applies the company, the title phrase and the dates together", async () => {
    const company = await run({ manufacturer: "IKEA" });
    const both = await run({ manufacturer: "IKEA", query: "power bank" });
    expect(company.total_matches).toBe(59);
    expect(ids(both)).toEqual([10034]);
    expect((await run({ query: "power bank" })).total_matches).toBeGreaterThan(5);
    expect((await run({ manufacturer: "Qwzx Nonesuch", query: "power bank" })).total_matches).toBe(0);
    const year = await run({ manufacturer: "IKEA", date_from: "2025-01-01", date_to: "2025-12-31" });
    expect(year.total_matches).toBeGreaterThan(0);
    expect(year.recalls.every((r: Row) => r.recall_date.startsWith("2025"))).toBe(true);
    // The last day counts.
    const [day] = year.recalls[0].recall_date.split("T");
    expect((await run({ manufacturer: "IKEA", date_from: day, date_to: day })).total_matches).toBeGreaterThan(0);
  });

  it("[success] a title phrase ignores accents, apostrophes and '&' or 'and', and still finds part of a word", async () => {
    expect((await run({ query: "cervelo" })).total_matches).toBe(REGISTER.filter((r) => /cerv[eé]lo/i.test(r.Title)).length);
    expect(ids(await run({ query: "cervelo" }))).toEqual(expect.arrayContaining([9393, 1615]));
    expect(ids(await run({ query: "lands’ end" }))).toContain(6352);
    expect(ids(await run({ query: "Stanley Black and Decker" }))).toContain(10035);
    expect(ids(await run({ query: "Black & Decker" }))).toEqual(ids(await run({ query: "black and decker" })));
    const whole = await run({ task: "hoverboard" }), part = await run({ query: "overboar" });
    expect(whole.total_matches).toBe(REGISTER.filter((r) => /hoverboard/i.test(r.Title)).length);
    expect(part.total_matches).toBeGreaterThanOrEqual(whole.total_matches);
    expect(whole).not.toHaveProperty("matches_by_kind");
    expect(whole.recalls[0]).not.toHaveProperty("company_match");
  });

  it("finds everything the source's own title search finds", async () => {
    for (const query of ["recall", "crib", "bike", "e-bike", "Bed Frames", "(Recall Alert)", "50%"]) {
      expect((await run({ query })).total_matches, query).toBeGreaterThanOrEqual(REGISTER.filter((r) => r.Title.toLowerCase().includes(query.toLowerCase())).length);
    }
  });

  it("[not-found] says what was searched and in which copy, and never that there are no recalls", async () => {
    const out = await run({ manufacturer: "Qwzx Nonesuch Ltd" });
    expect(out).toMatchObject({ result_count: 0, total_matches: 0, truncated: false, recalls: [] });
    expect(out.notes[0]).toBe('No CPSC recall was found under "Qwzx Nonesuch". This does not show that there are none: a recall can be filed under another name or wording.');
    expect(out.notes.at(-1)).toBe("Searched in a copy of the register read from the CPSC at 2026-12-24T08:00:00.000Z. A recall published after that is not in it.");
    expect(out.register).toEqual({ read_at: "2026-12-24T08:00:00.000Z", recalls: 10_144, newest_entry: "2026-12-23" });
    expect(JSON.stringify(out)).not.toMatch(/no recalls? (?:exist|for this)|\bsafe\b/i);
  });

  it("[not-found] tells a caller who sent a company as 'query' which field to use", async () => {
    const out = await run({ query: "IKEA of Sweden AB" });
    expect(out.total_matches).toBe(0);
    expect(out.notes.join(" ")).toContain("To search for a company, use 'manufacturer'");
  });

  it("the manifest example is what the tool returns", async () => {
    const manifest = yaml.load(readFileSync(new URL("../../../../manifests/us-product-recall-search.yaml", import.meta.url), "utf8")) as Row;
    const example = manifest.output_schema.example;
    const out = await run({ manufacturer: example.query.manufacturer, date_from: example.query.date_from });
    const [listed] = out.recalls;
    // The example shortens the long description.
    expect(listed.description.startsWith(example.recalls[0].description.replace(/\.$/, ""))).toBe(true);
    expect({ ...out, recalls: [{ ...listed, description: example.recalls[0].description }] }).toEqual(example);
  });

  it("the manifest calls guaranteed what every answer has, and common what only a company search adds", async () => {
    const manifest = yaml.load(readFileSync(new URL("../../../../manifests/us-product-recall-search.yaml", import.meta.url), "utf8")) as Row;
    const keyword = Object.keys(await run({ query: "hoverboard" })), company = Object.keys(await run({ manufacturer: "Peloton" }));
    expect(manifest.output_field_reliability).toEqual(Object.fromEntries(company.map((key) => [key, keyword.includes(key) ? "guaranteed" : "common"])));
  });
});

describe("reading a name", () => {
  const entry = (Name: string) => readRecall({ RecallID: 1, Title: "Lamps Recalled Due to Fire Hazard", Manufacturers: [{ Name }] });
  it.each([
    ["Example Trading Co. (Qwzx Technology Co., Ltd)", "Qwzx Technology Co., Ltd", "similar_name"],
    ["Example Trading Co. (Qwzx Technology Co., Ltd)", "Example Trading", "company"],
    ["Example E-Commerce Co., Ltd., dba QWZX-AC, of China", "Example E-Commerce Co., Ltd., dba QWZX-AC, of China", "company"],
    ["Example E-Commerce Co., Ltd., dba QWZX-AC, of China", "Qwzx-AC", "company"],
    ["Example LLC, dba Qwzx, Qwzy and Qwzz, of Ohio", "Qwzy", "company"],
    ["Example LLC, dba Qwzx, Franklin, Tenn.", "Franklin", undefined],
    ["Example LLC, dba Qwzx, Franklin, Tenn.", "Qwzx", "company"],
    ["Example LLC, dba Qwzx, Qwzy, Co.", "Qwzy", "company"],
    ["Utah Inc., of Ohio", "Utah", "company"],
    ["Qwzx's, of Ohio", "Qwzx", "company"],
    ["Qwzx’s, of Ohio", "Qwzx", "company"],
    ["Qwzx, of Ohio", "Qwzx's", "company"],
    ["Qwzxs, of Ohio", "Qwzx's", "company"],
    ["Qwzxs, of Ohio", "Qwzx", "similar_name"],
    ["Qwzx, of Ohio", "Qwzxs", "similar_name"],
    ["Example LLC, dba Utah", "Utah", "company"],
  ])("%s, searched for %s: %s", (listed, name, match) => {
    const recall = entry(listed);
    expect(searchCompany(name, [recall])!.matches.get(recall)?.match).toBe(match);
  });

  it.each([
    ["IKEA of Sweden AB", ["IKEA of Sweden"], ["IKEA"]],
    ["Yamaha Motor Corporation, U.S.A.", ["Yamaha Motor Corporation, U.S.A.", "Yamaha Motor"], ["Yamaha"]],
    ["IKEA North America Services, LLC", ["IKEA North America Services"], ["IKEA North America", "IKEA"]],
    ["Miele & Cie. KG", ["Miele"], []],
    ["Chick-fil-A Inc., of Atlanta, Ga.", ["Chick-fil-A"], []],
    ["Beko A.Ş.", ["Beko"], []],
    ["Pirelli S.p.A.", ["Pirelli"], []],
    ["Ocean Spa", ["Ocean Spa"], ["Ocean"]],
    ["PIRELLI SPA", ["PIRELLI SPA"], ["PIRELLI"]],
    ["Robert Bosch GmbH Power Tools", ["Robert Bosch GmbH Power Tools", "Robert Bosch"], ["Robert Bosch GmbH Power"]],
    ["The Step2 Company, LLC", ["Step2"], []],
    ["Airwell of France; Danby of Ontario, Canada", ["Airwell of France", "Danby"], ["Airwell"]],
  ])("reads %s as %j or %j", (raw, full, shorter) => {
    const read = readCompany(raw);
    const written = (keys: string[]) => keys.map((k) => read.shown.get(k));
    expect({ full: written(read.full), shorter: written(read.shorter) }).toEqual({ full, shorter });
  });

  it.each([
    ["IKEA Recalls MALM Dressers Due to Tip-Over Hazard", ["IKEA"], []],
    ["CPSC, York International Announce Recall of Gas Furnaces", ["York International"], []],
    ["Fans Recalled by Vornado Due to Fire Hazard; Sold Exclusively at Costco", ["Vornado"], ["Costco"]],
  ])("reads the companies in the title %s", (title, by, soldBy) => expect(titleCompanies(title)).toEqual({ by, soldBy }));
});

const LEAST = 10_100;
/** A register of the least size that is accepted, with nothing in it but what is asked of one. */
const PART_DAYS = ["1990-01-01", "2005-01-01", "2012-01-01", "2020-01-01"];
const small = (n = LEAST): Row[] => Array.from({ length: n }, (_, i) => ({
  RecallID: i + 1, RecallNumber: String(i), RecallDate: `${PART_DAYS[i % 4]}T00:00:00`, LastPublishDate: "2026-12-20T00:00:00",
  Title: `Acme Recalls Item ${i}`, Manufacturers: [{ Name: "Acme Inc., of Ohio" }], Retailers: [{ Name: "Stores nationwide from May 2020 through June 2020 for about $10." }],
}));

describe("the copy of the register", () => {
  const SMALL = small();
  const at = (ms: number) => vi.setSystemTime(NOW + ms);
  beforeEach(() => { resetRegister(); serve(whole(SMALL)); });
  afterEach(() => resetRegister());

  it("asks for date ranges that leave no day out, under our own name", async () => {
    await run({ manufacturer: "Acme" });
    const ranges = calls.map((u) => { const p = new URL(u).searchParams; expect(u).toMatch(/^https:\/\/www\.saferproducts\.gov\/RestWebServices\/Recall\?/); expect(p.get("format")).toBe("json"); return [p.get("RecallDateStart")!, p.get("RecallDateEnd")]; });
    expect(ranges).toHaveLength(4);
    expect(ranges.at(-1)![1]).toBeNull();
    for (let i = 1; i < ranges.length; i++) expect(Date.parse(ranges[i][0]) - Date.parse(ranges[i - 1][1]!)).toBe(24 * HOUR);
    const init = vi.mocked(fetch).mock.calls[0][1] as RequestInit;
    expect(JSON.stringify(init.headers)).toMatch(/strale/i);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("is read once for calls that arrive together, and not again for 12 hours", async () => {
    const [a, b] = await Promise.all([run({ manufacturer: "Acme" }), run({ query: "item 7" })]);
    expect(a.total_matches).toBe(LEAST);
    expect(b.total_matches).toBeGreaterThan(0);
    at(11.9 * HOUR);
    await run({ query: "recall" });
    expect(calls).toHaveLength(4);
  });

  it("[upstream-failure] lets a caller go after 11 seconds, uncharged, and reads on for the next", async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    serve(async (url) => { await gate; return whole(SMALL)(url); });
    const waiting = run({ manufacturer: "Acme" }).catch((e) => e);
    await vi.advanceTimersByTimeAsync(10_900);
    expect(await Promise.race([waiting, Promise.resolve("still waiting")])).toBe("still waiting");
    await vi.advanceTimersByTimeAsync(200);
    const error = await waiting;
    expect(error.message).toContain("is still being read; send the call again in a minute");
    // A wait after a deploy is no failure of the tool, so it must not suspend it.
    expect(isPlatformRefusal(error.message)).toBe(true);
    expect(error.retryable).toBe(false);
    expect(outcomeFromError(error).fault).toBe("provider");
    open();
    expect((await run({ manufacturer: "Acme" })).total_matches).toBe(LEAST);
    expect(calls).toHaveLength(4);
  });

  it("[upstream-failure] logs a first reading that fails after its caller has gone, once", async () => {
    let fail!: () => void;
    const gate = new Promise<void>((_, reject) => { fail = () => reject(new Error("socket closed")); });
    serve(async () => { await gate; return json([]); });
    const waiting = run({ manufacturer: "Acme" }).catch((e) => e);
    await vi.advanceTimersByTimeAsync(11_100);
    expect((await waiting).message).toContain("send the call again in a minute");
    expect(logWarn).not.toHaveBeenCalled();
    fail();
    await until(() => logWarn.mock.calls.length > 0);
    expect(logWarn.mock.calls).toEqual([["cpsc-register-read-failed", expect.any(String), { err: expect.stringContaining("could not be read"), copy_in_use: null, cause: "socket closed" }]]);
    // After a failed reading the source may be down, so a wait counts against the tool.
    serve(() => new Promise(() => {}));
    const next = run({ manufacturer: "Acme" }).catch((e) => e);
    await vi.advanceTimersByTimeAsync(11_100);
    expect((await next).message).toContain("could not be read in time; send the call again in a minute");
    expect(isPlatformRefusal((await next).message)).toBe(false);
  });

  it("leaves a recall without a date out of every date range, and says when its copy was read", async () => {
    serve((url) => json([...between(url, SMALL), ...(url.includes("RecallDateEnd") ? [] : [{ ...SMALL[0], RecallID: 20_000, RecallDate: null, Title: "Acme Recalls Undated Lamp" }])]));
    const search = getExecutor("us-product-recall-search")!;
    at(2 * HOUR);
    expect((await run({ query: "undated" })).recalls[0]).toMatchObject({ recall_id: 20_000, recall_date: null });
    at(5 * HOUR);
    expect((await run({ query: "undated", date_to: "2026-12-01" })).total_matches).toBe(0);
    expect((await run({ query: "undated", date_from: "1950-01-01" })).total_matches).toBe(0);
    // When the source was asked, not when the caller was answered.
    expect((await search({ query: "undated" })).provenance.fetched_at).toBe("2026-12-24T10:00:00.000Z");
  });

  it("is refreshed after 12 hours without making the caller wait", async () => {
    await run({ query: "item" });
    const longer = small(LEAST + 1);
    serve(whole(longer));
    at(12.1 * HOUR);
    expect((await run({ query: "item" })).register).toMatchObject({ recalls: LEAST, read_at: "2026-12-24T08:00:00.000Z" });
    await until(async () => (await run({ query: "item" })).register.recalls === LEAST + 1);
    expect(logInfo.mock.calls.map(([fields]) => fields)).toEqual([
      { label: "cpsc-register-read", recalls: LEAST, newest_entry: "2026-12-20", first: true },
      { label: "cpsc-register-read", recalls: LEAST + 1, newest_entry: "2026-12-20", first: false },
    ]);
    expect((await run({ query: "item" })).register.read_at).toBe("2026-12-24T20:06:00.000Z");
    expect(calls).toHaveLength(8);
  });

  it("[upstream-failure] stays in use when a refresh fails, which is logged, and is refused after 48 hours", async () => {
    await run({ query: "item" });
    serve(() => new Response("", { status: 503 }));
    at(13 * HOUR);
    expect((await run({ query: "item" })).total_matches).toBe(LEAST);
    await until(() => logWarn.mock.calls.length === 1);
    expect(logWarn.mock.calls[0]).toEqual(["cpsc-register-read-failed", expect.any(String), { err: expect.stringContaining("HTTP 503"), copy_in_use: "2026-12-24T08:00:00.000Z" }]);
    // Not again with every call, but after ten minutes.
    at(13 * HOUR + 5 * 60_000);
    await run({ query: "item" });
    expect(calls).toHaveLength(8);
    at(13 * HOUR + 11 * 60_000);
    await run({ query: "item" });
    expect(calls).toHaveLength(12);
    await until(() => logWarn.mock.calls.length === 2);
    at(47.9 * HOUR);
    expect((await run({ query: "item" })).register.read_at).toBe("2026-12-24T08:00:00.000Z");
    await until(() => logWarn.mock.calls.length === 3);
    at(48.1 * HOUR);
    await expect(run({ query: "item" })).rejects.toThrow("HTTP 503");
  });

  it("[upstream-failure] is not replaced by one that lost recalls", async () => {
    serve(whole(small(10_200)));
    await run({ query: "item" });
    serve(whole(small(10_140)));
    at(13 * HOUR);
    await run({ query: "item" });
    await until(() => logWarn.mock.calls.length === 1);
    expect((await run({ query: "item" })).register.recalls).toBe(10_200);
  });

  /** One refresh at this hour, by a source with so many recalls. */
  const refresh = async (hour: number, recalls: number) => {
    serve(whole(small(recalls)));
    at(hour * HOUR);
    const read = logWarn.mock.calls.length + logInfo.mock.calls.length;
    await run({ query: "item" });
    await until(() => logWarn.mock.calls.length + logInfo.mock.calls.length > read);
    return (await run({ query: "item" })).register.recalls;
  };

  it("takes a shorter register over when the source has sent it for a day, and logs that", async () => {
    serve(whole(small(10_300)));
    await run({ query: "item" });
    expect(await refresh(13, 10_140)).toBe(10_300);
    expect(await refresh(36.9, 10_140)).toBe(10_300);
    expect(logWarn.mock.calls.map(([label]) => label)).toEqual(["cpsc-register-read-failed", "cpsc-register-read-failed"]);
    expect(await refresh(37.1, 10_180)).toBe(10_180);
    expect(logWarn.mock.calls.at(-1)).toEqual(["cpsc-register-shorter", expect.any(String), { recalls: 10_180, before: 10_300 }]);
    // The next loss is a new one.
    expect(await refresh(50, 10_129)).toBe(10_180);
  });

  it("[upstream-failure] begins that day again when the register was whole in between, or loses still more", async () => {
    serve(whole(small(10_300)));
    await run({ query: "item" });
    expect(await refresh(13, 10_200)).toBe(10_300);
    expect(await refresh(30, LEAST)).toBe(10_300);
    expect(await refresh(38, LEAST)).toBe(10_300);
    expect(await refresh(39, 10_300)).toBe(10_300);
    expect(await refresh(52, 10_200)).toBe(10_300);
    expect(await refresh(63, 10_200)).toBe(10_300);
    expect(await refresh(77, 10_200)).toBe(10_200);
  });

  it("[upstream-failure] never takes over one below the least size, however long it is sent", async () => {
    serve(whole(small(10_200)));
    await run({ query: "item" });
    expect(await refresh(13, LEAST - 1)).toBe(10_200);
    expect(await refresh(47, LEAST - 1)).toBe(10_200);
    at(60 * HOUR);
    await expect(run({ query: "item" })).rejects.toThrow(`only ${LEAST - 1} recalls came`);
  });

  it("forgets a reading that was under way when it was reset", async () => {
    const gated = (rows: Row[]) => {
      let open!: () => void;
      const gate = new Promise<void>((r) => { open = r; });
      serve(async (url) => { await gate; return whole(rows)(url); });
      return open;
    };
    const openOld = gated(small(10_400)), old = getRegister();
    await until(() => calls.length === 4);
    resetRegister();
    const openNew = gated(SMALL), fresh = getRegister();
    await until(() => calls.length === 8);
    openOld();
    expect((await old).recalls).toHaveLength(10_400);
    // Joins the new reading, which is still under way.
    const joined = getRegister();
    openNew();
    expect((await fresh).recalls).toHaveLength(LEAST);
    expect((await joined).recalls).toHaveLength(LEAST);
    expect(calls).toHaveLength(8);
  });

  it("[upstream-failure] is asked for again by the next call after a failure", async () => {
    serve(() => new Response("", { status: 503 }));
    await expect(run({ query: "item" })).rejects.toThrow("HTTP 503");
    serve(whole(SMALL));
    expect((await run({ query: "item" })).total_matches).toBe(LEAST);
  });

  it("[upstream-failure] stops the other downloads when one part fails", async () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit) => {
      signals.push(init.signal!);
      return url.includes("RecallDateEnd") ? new Promise(() => {}) : Promise.resolve(new Response("", { status: 503 }));
    }));
    await expect(run({ query: "item" })).rejects.toThrow("HTTP 503");
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true, true, true]);
  });

  it("[upstream-failure] is not taken whole without its newest 100 recalls", async () => {
    const newest = new Set([...REGISTER].sort((a, b) => b.RecallDate.localeCompare(a.RecallDate)).slice(0, 100));
    serve(whole(REGISTER.filter((r) => !newest.has(r))));
    await expect(run({ query: "item" })).rejects.toThrow("only 10044 recalls came");
  });

  // What the source really sends for its own errors, recorded 2026-12-23.
  const ERROR_RECORD = { RecallID: 0, RecallNumber: null, RecallDate: null, Title: "Error retrieving Recalls: An error occurred while reading from the store provider's data reader.", Products: [], Manufacturers: [] };
  const last = (reply: (url: string) => Response): Reply => (url) => (url.includes("RecallDateEnd") ? whole(SMALL)(url) : reply(url));
  const each = (change: (r: Row) => Row): Reply => whole(SMALL.map(change));
  it.each<[string, Reply]>([
    ["its error record alone", last(() => json([ERROR_RECORD]))],
    ["its error record among good ones", last((url) => json([...between(url, SMALL), ERROR_RECORD]))],
    ["a record without a title", last((url) => json([...between(url, SMALL), { RecallID: 99_999 }]))],
    ["an object instead of a list", last(() => json({ message: "busy" }))],
    ["a web page", last(() => new Response("<html>"))],
    ["HTTP 503 for one part of four", last(() => new Response("", { status: 503 }))],
    ["an empty part", last(() => json([]))],
    ["the same recalls twice", (url) => json([...between(url, SMALL), ...between(url, SMALL)])],
    ["a register that stopped months ago", each((r) => ({ ...r, LastPublishDate: "2026-11-01T00:00:00" }))],
    ["no publication dates", each(({ LastPublishDate: _, ...r }) => r)],
    ["the companies under another name", each(({ Manufacturers, ...r }) => ({ ...r, Makers: Manufacturers }))],
    ["the shops under another name", each(({ Retailers, ...r }) => ({ ...r, Shops: Retailers }))],
    ["titles without a company", each((r) => ({ ...r, Title: "Item" }))],
    ["recalls without a date", (url) => json(between(url, SMALL).map((r) => ({ ...r, RecallDate: null })))],
    ["a lost connection", () => { throw new TypeError("fetch failed"); }],
    ["no answer in time", () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); }],
  ])("[upstream-failure] %s is never searched", async (_label, reply) => {
    serve(reply);
    const error = await run({ manufacturer: "Acme" }).catch((e) => e);
    expect(error.message).toMatch(/^Upstream unavailable: CPSC/);
    // Words that the platform reads as the caller's mistake.
    expect(error.message).not.toMatch(/not found|invalid|missing|required/i);
    expect(outcomeFromError(error).fault).toBe("provider");
  });
});

describe("the saved copy of the register", () => {
  const at = (ms: number) => vi.setSystemTime(NOW + ms);
  const down: Reply = () => new Response("", { status: 503 });
  const logged = (fn: typeof logWarn) => fn.mock.calls.map(([first]) => (typeof first === "string" ? first : first.label));
  /** What a deploy does to this process: its memory is gone, the database is not. */
  const deploy = () => { resetRegister(); calls.length = 0; logWarn.mockClear(); logInfo.mockClear(); };
  const readAndSave = async (rows: Row[]) => {
    const before = store.row;
    serve(whole(rows));
    await run({ query: "item" });
    await until(() => store.row !== before);
  };
  beforeEach(() => resetRegister());
  afterEach(() => resetRegister());

  it("answers after a deploy without asking the source, with the date the copy was read", async () => {
    await readAndSave(small());
    deploy();
    serve(down);
    at(5 * HOUR);
    const { output, provenance } = await getExecutor("us-product-recall-search")!({ manufacturer: "Acme" }) as Row;
    expect(output.total_matches).toBe(LEAST);
    expect(output.register).toEqual({ read_at: "2026-12-24T08:00:00.000Z", recalls: LEAST, newest_entry: "2026-12-20" });
    expect(output.notes.at(-1)).toContain("read from the CPSC at 2026-12-24T08:00:00.000Z");
    expect(provenance.fetched_at).toBe("2026-12-24T08:00:00.000Z");
    expect(calls).toEqual([]);
    expect(logWarn).not.toHaveBeenCalled();
    expect(logInfo.mock.calls.map(([fields]) => fields)).toEqual([{ label: "cpsc-register-saved-copy-used", recalls: LEAST, newest_entry: "2026-12-20", read_at: "2026-12-24T08:00:00.000Z" }]);
  });

  it("gives every recall of the real register again as it was read", async () => {
    // The fixture has few of the long texts, and a cut inside an emoji is the awkward one.
    const rows = REGISTER.map((r, i) => (i % 50 ? r : { ...r, Description: ` ${"x".repeat(i % 1_000)}\u{1F525}é\n"${"y".repeat(400)}`, Hazards: [{ Name: "z".repeat(299) + "\u{1F525}" }] }));
    serve(whole(rows));
    const read = await getRegister();
    await until(() => store.row);
    deploy();
    const saved = await getRegister();
    expect(calls).toEqual([]);
    expect(saved).not.toBe(read);
    expect(saved).toEqual(read);
  });

  it("is used at once when over 12 hours old, and the source is asked behind the caller's back", async () => {
    await readAndSave(small());
    deploy();
    serve(down);
    at(13 * HOUR);
    expect((await run({ query: "item" })).register.read_at).toBe("2026-12-24T08:00:00.000Z");
    await until(() => logWarn.mock.calls.length > 0);
    expect(logged(logWarn)).toEqual(["cpsc-register-read-failed"]);
    expect((await run({ query: "item" })).total_matches).toBe(LEAST);
    deploy();
    await readAndSave(small(LEAST + 1));
    expect(store.row).toMatchObject({ records: LEAST + 1, readAt: NOW + 13 * HOUR });
  });

  it("[upstream-failure] is never used once it is 48 hours old", async () => {
    await readAndSave(small());
    deploy();
    serve(down);
    at(47.9 * HOUR);
    expect((await run({ query: "item" })).total_matches).toBe(LEAST);
    deploy();
    at(48.1 * HOUR);
    await expect(run({ query: "item" })).rejects.toThrow("HTTP 503");
    serve(whole(small()));
    expect((await run({ query: "item" })).register.read_at).toBe("2026-12-26T08:06:00.000Z");
  });

  it("[upstream-failure] with no copy anywhere, a failing source is a failure and not an empty answer", async () => {
    serve(down);
    await expect(run({ manufacturer: "Acme" })).rejects.toThrow("HTTP 503");
    expect(store.row).toBeNull();
  });

  it("[upstream-failure] keeps a truncated register out after a deploy, and a deploy does not restart the day it takes", async () => {
    await readAndSave(small(10_300));
    const cut = async (hour: number) => {
      deploy();
      serve(whole(small(10_200)));
      at(hour * HOUR);
      const answer = await run({ query: "item" }).then((out) => out.register.recalls, (e) => e.message);
      await until(() => logWarn.mock.calls.length > 0);
      return answer;
    };
    expect(await cut(13)).toBe(10_300);
    await until(() => store.row.fewer);
    expect(store.row).toMatchObject({ records: 10_300, readAt: NOW, fewer: { records: 10_200, since: NOW + 13 * HOUR } });
    expect(await cut(30)).toBe(10_300);
    expect(store.row.fewer.since).toBe(NOW + 13 * HOUR);
    deploy();
    at(36 * HOUR);
    await readAndSave(small(10_301));
    expect(store.row.fewer).toBeNull();
    // Too old to answer from, and still what a reading is compared with.
    expect(await cut(85)).toContain("only 10200 recalls came");
    expect(store.row.records).toBe(10_301);
    expect(await cut(108)).toContain("only 10200 recalls came");
    expect(await cut(109.1)).toBe(10_200);
    expect(logged(logWarn)).toEqual(["cpsc-register-shorter"]);
    await until(() => store.row.records === 10_200);
  });

  it("takes up what another process saved when its own copy is too old", async () => {
    await readAndSave(small());
    const mine = store.row;
    deploy();
    at(40 * HOUR);
    await readAndSave(small(LEAST + 7));
    const theirs = store.row;
    deploy();
    store.row = mine;
    serve(down);
    at(47 * HOUR);
    expect((await run({ query: "item" })).register.recalls).toBe(LEAST);
    await until(() => logWarn.mock.calls.length > 0);
    store.row = theirs;
    at(49 * HOUR);
    expect((await run({ query: "item" })).register).toMatchObject({ recalls: LEAST + 7, read_at: "2026-12-26T00:00:00.000Z" });
  });

  it.each<[string, (row: Row) => Row]>([
    ["garbled", (row) => ({ ...row, data: Buffer.from("not gzip") })],
    ["cut off", (row) => ({ ...row, data: row.data.subarray(0, row.data.length / 2) })],
    ["said to hold one more", (row) => ({ ...row, records: row.records + 1 })],
    ["said to hold one fewer", (row) => ({ ...row, records: row.records - 1 })],
  ])("is not used when it is %s: the source is read, and that copy is replaced", async (_label, damage) => {
    await readAndSave(small(LEAST + 5));
    store.row = damage(store.row);
    deploy();
    at(HOUR);
    await readAndSave(small(LEAST + 5));
    expect(calls).toHaveLength(4);
    expect(logged(logWarn)).toEqual(["cpsc-register-saved-copy-unusable"]);
    expect((await run({ query: "item" })).register).toMatchObject({ recalls: LEAST + 5, read_at: "2026-12-24T09:00:00.000Z" });
    expect(store.row).toMatchObject({ records: LEAST + 5, readAt: NOW + HOUR });
  });

  it("is not used when another release wrote it in another way", async () => {
    await readAndSave(small());
    store.row = { ...store.row, format: 2 };
    deploy();
    at(HOUR);
    serve(whole(small()));
    expect((await run({ query: "item" })).register.read_at).toBe("2026-12-24T09:00:00.000Z");
  });

  it("does without the database: when it fails, and when it hangs for 3 seconds", async () => {
    store.read = store.save = () => Promise.reject(new Error("connection refused"));
    serve(whole(small()));
    expect((await run({ query: "item" })).total_matches).toBe(LEAST);
    await until(() => logWarn.mock.calls.length === 2);
    expect(logged(logWarn)).toEqual(["cpsc-register-saved-copy-unusable", "cpsc-register-not-saved"]);
    deploy();
    store.read = () => new Promise(() => {});
    const waiting = run({ query: "item" });
    await vi.advanceTimersByTimeAsync(2_900);
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect((await waiting).total_matches).toBe(LEAST);
  });

  it("[upstream-failure] is not replaced by a shorter reading that came while it could not be read", async () => {
    await readAndSave(small(10_300));
    deploy();
    at(HOUR);
    serve(whole(small(10_200)));
    // Too slow for the first caller, who gets the reading. It is compared with the saved copy once that can be read.
    let give!: () => void;
    store.read = () => new Promise((go) => { give = () => go({ ...store.row }); });
    const waiting = run({ query: "item" });
    await vi.advanceTimersByTimeAsync(3_100);
    expect((await waiting).register.recalls).toBe(10_200);
    give();
    await until(() => logged(logInfo).includes("cpsc-register-saved-copy-used"));
    expect((await run({ query: "item" })).register).toMatchObject({ recalls: 10_300, read_at: "2026-12-24T08:00:00.000Z" });
    expect(store.row).toMatchObject({ records: 10_300, readAt: NOW });

    // The same when the database fails at first and works again by the time the reading is saved.
    deploy();
    let tries = 0;
    store.read = async () => { if (++tries === 1) throw new Error("connection refused"); return { ...store.row }; };
    expect((await run({ query: "item" })).register.recalls).toBe(10_200);
    await until(() => logged(logInfo).includes("cpsc-register-saved-copy-used"));
    expect((await run({ query: "item" })).register.recalls).toBe(10_300);
    expect(store.row).toMatchObject({ records: 10_300, readAt: NOW });
  });

  it("gives up a database that never answers after 20 seconds, so that a later call can use it again", async () => {
    await readAndSave(small());
    deploy();
    serve(down);
    store.read = () => new Promise(() => {});
    const waiting = run({ query: "item" }).catch((e) => e);
    await vi.advanceTimersByTimeAsync(11_100);
    expect((await waiting).message).toContain("send the call again in a minute");
    await vi.advanceTimersByTimeAsync(9_000);
    await until(() => logged(logWarn).includes("cpsc-register-saved-copy-unusable"));
    store.read = null;
    expect((await run({ query: "item" })).total_matches).toBe(LEAST);
  });

  it("logs what the database said, and not the query", async () => {
    store.read = store.save = () => Promise.reject(new DrizzleQueryError("select data from source_copies", [], new Error('relation "source_copies" does not exist')));
    serve(whole(small()));
    await run({ query: "item" });
    await until(() => logWarn.mock.calls.length === 2);
    expect(logWarn.mock.calls.map(([, , fields]) => fields.err)).toEqual(Array(2).fill('relation "source_copies" does not exist'));
  });

  it("is still used when it takes longer than 3 seconds and the source fails meanwhile", async () => {
    await readAndSave(small());
    deploy();
    serve(down);
    store.read = () => new Promise((give) => { setTimeout(() => give({ ...store.row }), 6_000); });
    const waiting = run({ query: "item" });
    await vi.advanceTimersByTimeAsync(3_100);
    await until(() => logWarn.mock.calls.length > 0);
    await vi.advanceTimersByTimeAsync(3_000);
    expect((await waiting).total_matches).toBe(LEAST);
    expect(calls).toHaveLength(4);
  });

  it("is read once for calls that arrive together", async () => {
    await readAndSave(small());
    deploy();
    let reads = 0;
    store.read = async () => { reads++; return { ...store.row }; };
    await Promise.all([run({ query: "item" }), run({ query: "item" }), run({ query: "item" })]);
    expect(reads).toBe(1);
  });
});

describe("the CPSC's own error record", () => {
  // Recorded 2026-12-23.
  const SAID = "Error retrieving Recalls: An error occurred while reading from the store provider's data reader.";
  const error = () => json([{ RecallID: 0, RecallNumber: null, RecallDate: null, Title: SAID, Products: [], Manufacturers: [] }]);
  beforeEach(() => resetRegister());
  afterEach(() => resetRegister());

  it("[upstream-failure] fails the reading, and the log says what came while the caller reads our words", async () => {
    serve((url) => (url.includes("RecallDateEnd") ? whole(small())(url) : error()));
    const failure = await run({ manufacturer: "Acme" }).catch((e) => e);
    expect(failure.message).toBe("Upstream unavailable: CPSC Recalls API: its own database gave an error");
    expect(outcomeFromError(failure).fault).toBe("provider");
    expect(logWarn.mock.calls).toEqual([["cpsc-register-read-failed", expect.any(String), { err: failure.message, copy_in_use: null, cause: SAID }]]);
    expect(store.row).toBeNull();
  });

  it("[upstream-failure] is not what an unreadable recall is called, and the log shows that one", async () => {
    serve((url) => (url.includes("RecallDateEnd") ? whole(small())(url) : json([...between(url, small()), { RecallID: 99_999, Title: " " }])));
    await expect(run({ manufacturer: "Acme" })).rejects.toThrow("a record came without its number or title");
    expect(logWarn.mock.calls.at(-1)![2].cause).toBe('RecallID 99999, Title " "');
  });
});

describe("refusals", () => {
  it.each([
    [{}, "required"],
    [{ manufacturer: 12 }, "'manufacturer' must be a string"],
    [{ manufacturer: "&" }, "with at least two letters or digits"],
    [{ manufacturer: "株式会社" }, "in Latin letters"],
    [{ manufacturer: "Acme 株式会社" }, "in Latin letters"],
    [{ manufacturer: "Inc." }, "'manufacturer' must be a company name"],
    [{ manufacturer: "LLC" }, "'manufacturer' must be a company name"],
    [{ manufacturer: "The Company, Inc.", query: "crib" }, "'manufacturer' must be a company name"],
    [{ query: "x".repeat(301) }, "300 characters"],
    [{ query: "tent", date_from: "2026-02-31" }, "ISO date"],
    [{ query: "tent", date_from: "2026-02-01", date_to: "2026-01-01" }, "must be on or before"],
  ])("refuses %j before the register is read", async (input, message) => {
    resetRegister();
    serve(whole([]));
    const error = await run(input).catch((e) => e);
    expect(error.message).toContain(message);
    expect(outcomeFromError(error).fault).toBe("caller");
    expect(calls).toEqual([]);
  });
});
