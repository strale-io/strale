import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import yaml from "js-yaml";
import { getExecutor } from "./index.js";
import "./us-product-recall-search.js";
import { companyNames, holds, likePattern, spellings } from "./lib/cpsc-names.js";
import { outcomeFromError } from "../lib/execution-outcome.js";

type Row = Record<string, any>;
const REGISTER: Row[] = JSON.parse(readFileSync(new URL("./__fixtures__/us-product-recall-search.live.json", import.meta.url), "utf8")).recalls;
const FIELDS: Record<string, string> = { Manufacturer: "Manufacturers", Importer: "Importers", Distributor: "Distributors", Retailer: "Retailers" };

/** The source's own matching: LIKE '%value%', case-insensitive, accent-sensitive, with its wildcards. */
const RANGES: Record<string, string> = {
  "[a-å]": "[aà-å]", "[c-ç]": "[cç]", "[e-ë]": "[eè-ë]", "[i-ï]": "[iì-ï]", "[n-ñ]": "[nñ]", "[o-öø]": "[oò-öø]",
  "[s-š]": "[sš]", "[u-ü]": "[uù-ü]", "[y-ÿ]": "[yýÿ]", "[z-ž]": "[zž]",
};
const like = (value: string) => new RegExp(value.replace(/\[[^\]]+\]|%|[^\w[\]%]/g, (m) => (m === "%" ? "[^]*" : RANGES[m] ?? `\\${m}`)), "iu");

function answer(url: string, register = REGISTER): Row[] {
  let rows = register;
  for (const [key, value] of new URL(url).searchParams) {
    if (key === "RecallNumber") rows = rows.filter((r) => r.RecallNumber === value);
    else if (key === "RecallDateStart") rows = rows.filter((r) => r.RecallDate >= value);
    else if (key === "RecallDateEnd") rows = rows.filter((r) => r.RecallDate.slice(0, 10) <= value);
    else if (key === "RecallTitle") rows = rows.filter((r) => like(value).test(r.Title));
    else if (FIELDS[key]) rows = rows.filter((r) => r[FIELDS[key]].some((e: Row) => like(value).test(e.Name)));
    else if (key !== "format") throw new Error(`unknown parameter ${key}`);
  }
  return rows;
}

const calls: string[] = [];
const stub = (reply: (url: string) => Response) =>
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) => { calls.push(String(url)); return reply(String(url)); }));
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const run = async (input: Row) => (await getExecutor("us-product-recall-search")!(input)).output as Row;
const ids = (out: Row) => out.recalls.map((r: Row) => r.recall_id);

beforeEach(() => { calls.length = 0; stub((url) => json(answer(url))); });
afterEach(() => vi.unstubAllGlobals());

describe("company names", () => {
  it.each([
    // The name sent, and a recall that names the company.
    ["IKEA North America Services, LLC", 10371],
    ["IKEA of Sweden AB", 7779],
    ["Peloton Interactive, Inc.", 10467],
    ["Black and Decker (U.S.) Inc.", 1719],
    ["Stanley Black and Decker, Inc.", 10035],
    ["LG Electronics USA, Inc.", 10152],
    ["Nestle USA, Inc.", 9899],
    ["Nestlé Waters North America Inc.", 6504],
    ["JCPenney", 9074],
    ["J.C. Penney Company, Inc.", 9074],
    ["JC Penney", 9074],
    ["Walmart Inc.", 11009],
    ["Walmart Inc.", 2422],
    ["Wal-Mart Stores, Inc.", 11009],
    ["Kohl’s, Inc.", 10256],
    ["Kohls", 10256],
    ["Cervelo USA Inc.", 9393],
    ["Lands’ End, Inc.", 6352],
    ["LL Bean", 6550],
    ["L. L. Bean Inc", 6550],
    ["Graco Children's Products Inc.", 1867],
    ["Shark Ninja Operating LLC", 10257],
    ["Johnson and Johnson", 4880],
    ["Polaris Industries Inc.", 10455],
  ])("[success] %s finds recall %i", async (manufacturer, id) => {
    expect(ids(await run({ manufacturer }))).toContain(id);
  });

  it("[success] looks beyond the manufacturer field, which half of the recalls leave empty", async () => {
    const out = await run({ manufacturer: "Peloton Interactive, Inc." });
    expect(calls.map((u) => [...new URL(u).searchParams.keys()][1])).toEqual(["RecallTitle", "Manufacturer", "Importer", "Distributor", "Retailer"]);
    expect(out).toMatchObject({ result_count: 2, total_matches: 2, truncated: false });
    expect(out.query.company_searched).toEqual(["Peloton Interactive", "Peloton"]);
    expect(out.recalls[0]).toMatchObject({
      recall_id: 10467, manufacturers: [], importers: ["Peloton Interactive Inc., of New York"],
      company_match: { name: "Peloton Interactive", named_in: ["title", "importer", "sales_information"], as_listed: "Peloton Interactive Inc." },
    });
  });

  it("[success] reads a company that is only listed among the sellers, as in recalls from late 2026", async () => {
    const out = await run({ manufacturer: "Vuly Play Group" });
    expect(out.recalls).toHaveLength(1);
    expect(out.recalls[0].company_match).toEqual({ name: "Vuly Play Group", named_in: ["title", "seller", "sales_information"], as_listed: "Vuly Play Group, dba American Play LLC" });
  });

  it("lists recalls that only name the company as a shop last, and says so", async () => {
    const out = await run({ manufacturer: "Kohl's, Inc." });
    expect(ids(out)).toEqual([10256, 11060, 10805]);
    expect(out.recalls[1].company_match).toEqual({ name: "Kohl's", named_in: ["sales_information"], as_listed: null });
    expect(out.notes.join(" ")).toContain("2 of the 3 name the company only in the sales information");
  });

  it("marks recalls that hold only the shorter name", async () => {
    const out = await run({ manufacturer: "Polaris Industries Inc." });
    expect(out.recalls.find((r: Row) => r.recall_id === 11085).company_match.name).toBe("Polaris");
    expect(out.recalls.find((r: Row) => r.recall_id === 10455).company_match.name).toBe("Polaris Industries");
    expect(out.notes.join(" ")).toContain('hold only the shorter name "Polaris", which another company can also use');
  });

  it("does not take part of a word or a town for the company", async () => {
    expect(ids(await run({ manufacturer: "IKEA" }))).not.toContain(11047); // Kikea Store
    expect((await run({ manufacturer: "Hasbro, Inc." })).total_matches).toBe(0); // Hasbrouck Heights, N.J.
    expect(ids(await run({ manufacturer: "Freeport Company" }))).toEqual([]); // of Freeport, Maine
  });

  it.each([
    ["IKEA of Sweden AB", ["IKEA of Sweden", "IKEA"]],
    ["Yamaha Motor Corporation, U.S.A.", ["Yamaha Motor", "Yamaha"]],
    ["S.C. Johnson and Son, Inc.", ["S.C. Johnson and Son", "S.C. Johnson"]],
    ["Miele & Cie. KG", ["Miele"]],
    ["Beko A.Ş.", ["Beko"]],
    ["Pirelli S.p.A.", ["Pirelli"]],
    ["Ocean Spa", ["Ocean Spa"]],
    ['Toys "R" Us, Inc.', ["Toys R Us"]],
    ["Toys R Us", ["Toys R Us"]],
    ["The Limited, Inc.", ["Limited"]],
    // The shorter name would only be an everyday word.
    ["General Motors LLC", ["General Motors"]],
    ["American Standard Brands", ["American Standard Brands"]],
    ["Outdoor Products", ["Outdoor Products"]],
    ["Bank of America", ["Bank of America"]],
    ["Shanxi Yugao E-Commerce Co., Ltd., dba BAYUE-AC, of China", ["BAYUE-AC"]],
    ["Acme Tools Co. Ltd. of Shenzhen, China", ["Acme Tools", "Acme"]],
  ])("reads %s as %j", (raw, names) => expect(companyNames(raw)).toEqual(names));

  it("fetches with a pattern that is never narrower than the comparison", () => {
    const texts = REGISTER.flatMap((r) => [r.Title, ...Object.values(FIELDS).flatMap((f) => r[f].map((e: Row) => e.Name))]);
    for (const name of ["IKEA", "Black & Decker", "Nestle", "Nestlé", "JCPenney", "JC Penney", "J.C. Penney", "Walmart", "Wal-Mart", "Kohls", "Kohl's", "Cervelo", "Lands End", "SharkNinja", "Shark Ninja", "L.L. Bean", "LL Bean", "LG", "3T", "Polaris"]) {
      const held = texts.filter((t) => holds(t, spellings(name)));
      expect(held.length, name).toBeGreaterThan(0);
      for (const text of held) expect(text, name).toMatch(like(likePattern(name)));
    }
  });

  it.each([["3M", "3m"], ["HP", "hp"], ["AT&T", "[a-å]t%&%t"], ["H & M", "h%&%m"], ["E-Z-GO", "[e-ë][^a-z0-9][z-ž][^a-z0-9]g[o-öø]"], ["K2", "k2"]])(
    "keeps the letters of the short name %s together", (name, pattern) => expect(likePattern(name)).toBe(pattern));

  it("never passes the caller's own wildcards on", () => {
    expect(likePattern("100% _x_ [a-z]")).not.toMatch(/_|\[a-z\]/);
    expect(likePattern("%ikea%")).toBe(likePattern("ikea"));
  });
});

describe("empty answers", () => {
  it("[not-found] says what was searched, and never that there are no recalls", async () => {
    const out = await run({ manufacturer: "Qwzx Nonesuch Ltd" });
    expect(out).toMatchObject({ result_count: 0, total_matches: 0, recalls: [] });
    expect(out.notes[0]).toBe('No CPSC recall was found under "Qwzx Nonesuch". This does not show that there are none: a recall can be filed under another name or wording.');
    expect(JSON.stringify(out)).not.toMatch(/no recalls? (?:exist|for this)|\bsafe\b/i);
  });

  it("[not-found] a company sent as 'query' is told which field to use", async () => {
    const out = await run({ query: "IKEA of Sweden AB" });
    expect(out.total_matches).toBe(0);
    expect(out.notes.join(" ")).toContain("To search for a company, use 'manufacturer'");
  });

  it("[upstream-failure] an empty answer is not believed when a known recall does not come back", async () => {
    stub(() => json([]));
    await expect(run({ manufacturer: "IKEA" })).rejects.toThrow("Upstream unavailable");
    await expect(run({ query: "hoverboard" })).rejects.toThrow("Upstream unavailable");
  });
});

describe("title search", () => {
  it("[success] ignores accents, apostrophes and '&' or 'and', and still finds part of a word", async () => {
    expect(ids(await run({ query: "cervelo" }))).toEqual([9393, 1615]);
    expect(ids(await run({ query: "lands’ end" }))).toEqual([6352]);
    expect(ids(await run({ query: "Stanley Black and Decker" }))).toEqual([10035]);
    expect(ids(await run({ task: "hoverboard" }))).toEqual([9806]);
    expect(ids(await run({ query: "overboar" }))).toEqual([9806]);
  });

  it("combines a title phrase with a company in one request", async () => {
    expect(ids(await run({ query: "power bank", manufacturer: "IKEA of Sweden AB" }))).toEqual([10034]);
    expect(calls).toHaveLength(1);
  });

  it("gives the full count when it lists only 25, newest first", async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ ...REGISTER[0], RecallID: i + 1, RecallDate: `2026-01-${String(i + 1).padStart(2, "0")}T00:00:00`, Title: `Test ${i}` }));
    stub((url) => json(answer(url, many)));
    const out = await run({ query: "test" });
    expect(out).toMatchObject({ result_count: 25, total_matches: 30, truncated: true });
    expect(ids(out).slice(0, 2)).toEqual([30, 29]);
    expect(out.notes.join(" ")).toContain("Showing 25 of 30");
  });
});

describe("failures are not charged as answers", () => {
  // What the source really sends for its own errors, recorded 2026-12-23.
  const ERROR_RECORD = [{ RecallID: 0, RecallNumber: null, RecallDate: null, Title: "Error retrieving Recalls: An error occurred while reading from the store provider's data reader.", Products: [], Manufacturers: [] }];
  it.each([
    ["its error record", () => json(ERROR_RECORD)],
    ["an object instead of a list", () => json({ message: "busy" })],
    ["a web page", () => new Response("<html>")],
    ["HTTP 503", () => new Response("", { status: 503 })],
    ["one failed field out of five", (url: string) => (url.includes("Importer=") ? new Response("", { status: 500 }) : json(answer(url)))],
  ])("[upstream-failure] %s", async (_label, reply) => {
    stub(reply as (url: string) => Response);
    const error = await run({ manufacturer: "IKEA" }).catch((e) => e);
    expect(error.message).toMatch(/^Upstream unavailable: CPSC/);
    expect(outcomeFromError(error).fault).toBe("provider");
  });

  it.each([
    [{}, "required"],
    [{ manufacturer: 12 }, "'manufacturer' must be a string"],
    [{ manufacturer: "&" }, "with at least two Latin letters"],
    [{ manufacturer: "株式会社" }, "with at least two Latin letters"],
    [{ query: "x".repeat(151) }, "150 characters"],
    [{ query: "tent", date_from: "2026-02-31" }, "ISO date"],
    [{ query: "tent", date_from: "2026-02-01", date_to: "2026-01-01" }, "must be on or before"],
  ])("refuses %j before calling the source", async (input, message) => {
    const error = await run(input).catch((e) => e);
    expect(error.message).toContain(message);
    expect(outcomeFromError(error).fault).toBe("caller");
    expect(calls).toEqual([]);
  });
});

it("the manifest example is what the tool returns", async () => {
  const manifest = yaml.load(readFileSync(new URL("../../../../manifests/us-product-recall-search.yaml", import.meta.url), "utf8")) as Row;
  const example = manifest.output_schema.example;
  const out = await run({ manufacturer: example.query.manufacturer, date_from: example.query.date_from });
  expect(Object.keys(out)).toEqual(Object.keys(example));
  expect(example.query.company_searched).toEqual(out.query.company_searched);
  expect(out).toMatchObject({ result_count: example.result_count, total_matches: example.total_matches, notes: example.notes });
  expect(Object.keys(out.recalls[0])).toEqual(Object.keys(example.recalls[0]));
  expect(example.recalls[0].company_match).toEqual(out.recalls.find((r: Row) => r.recall_id === example.recalls[0].recall_id).company_match);
});
