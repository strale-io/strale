/**
 * A name search answers about the company asked for, or refuses. It never
 * takes the source's first hit.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor, type CapabilityInput } from "./index.js";
import { isCapabilityRefusal, isRefusalMessage, CapabilityRefusalError } from "../lib/capability-refusal.js";
import "./insolvency-check.js";
import "./gleif-l2-ubo-lookup.js";
import "./gleif-l2-children-lookup.js";
import "./protocol-tvl-lookup.js";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
let asked: string[] = [];
const serve = (answer: (url: URL) => Response) =>
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
    const url = new URL(String(input));
    asked.push(decodeURIComponent(url.pathname + url.search));
    return answer(url);
  }));
const run = (slug: string, input: CapabilityInput) => getDirectExecutor(slug)!(input);
const refusal = async (slug: string, input: CapabilityInput): Promise<CapabilityRefusalError> => {
  const err = await run(slug, input).then(
    (r) => { throw new Error(`answered: ${JSON.stringify(r.output)}`); },
    (e) => e,
  );
  expect(isCapabilityRefusal(err), String(err)).toBe(true);
  return err;
};

beforeEach(() => {
  asked = [];
  vi.stubEnv("COMPANIES_HOUSE_API_KEY", "test-key");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// ─── Companies House ─────────────────────────────────────────────────────────

/** A search that returns as many of `hits` as the caller asked for, like Companies House. */
const companiesHouse = (hits: Array<[title: string, number: string]>) =>
  serve((url) => {
    if (url.pathname === "/search/companies") {
      return json({ items: hits.slice(0, Number(url.searchParams.get("items_per_page"))).map(([title, company_number]) => ({ title, company_number })) });
    }
    if (url.pathname.endsWith("/insolvency")) return json({}, 404);
    return json({ company_status: "active" });
  });

describe("insolvency-check by name", () => {
  const slug = "insolvency-check";
  const extra = { country_code: "GB" };

  it("answers about the company asked for when another is ranked first", async () => {
    companiesHouse([["EXAMPLE BAKERY SERVICES LTD", "11111111"], ["EXAMPLE BAKERY LIMITED", "22222222"]]);
    const { output } = await run(slug, { company_name: "Example Bakery Ltd", ...extra });
    expect(output.company_number).toBe("22222222");
  });

  it("refuses when every hit is another company", async () => {
    companiesHouse([["NORTHERN WIDGETS LTD", "11111111"]]);
    const err = await refusal(slug, { company_name: "Example Bakery Ltd", ...extra });
    expect(err.message).toMatch(/^No confident /);
    expect(asked).toHaveLength(1);
  });

  it("refuses a name that is only close, naming the closest company", async () => {
    companiesHouse([["EXAMPLE BAKERY SERVICES LTD", "11111111"]]);
    const err = await refusal(slug, { company_name: "Example Bakery Ltd", ...extra });
    expect(err.message).toMatch(/^No confident /);
    expect(isRefusalMessage(err.message)).toBe(true);
    expect(err.details?.candidates?.map((c) => c.id)).toEqual(["11111111"]);
    expect(asked).toHaveLength(1);
  });

  it("refuses two companies of the same name, with their numbers", async () => {
    companiesHouse([["EXAMPLE BAKERY LIMITED", "11111111"], ["EXAMPLE BAKERY LTD", "22222222"]]);
    const err = await refusal(slug, { company_name: "Example Bakery Ltd", ...extra });
    expect(err.details?.candidates?.map((c) => [c.id, c.id_field])).toEqual([["11111111", "company_number"], ["22222222", "company_number"]]);
  });
});

describe("insolvency-check by the name as registered", () => {
  const checked = async (company_name: string) => (await run("insolvency-check", { company_name, country_code: "GB" })).output.company_number;

  it.each([
    ["Thomas Cook Group plc", "THOMAS COOK GROUP PLC", "THOMAS COOK LIMITED"],
    ["Example Holdings P.L.C.", "EXAMPLE HOLDINGS PUBLIC LIMITED COMPANY", "EXAMPLE LIMITED"],
    ["Marks & Spencer plc", "MARKS AND SPENCER P.L.C.", "MARKS AND SPENCER (NORTHERN) LIMITED"],
  ])("takes %j for %j beside a sibling", async (sent, registered, sibling) => {
    companiesHouse([[sibling, "11111111"], [registered, "22222222"]]);
    expect(await checked(sent)).toBe("22222222");
  });

  it("takes Marks & Spencer for the only hit", async () => {
    companiesHouse([["MARKS AND SPENCER P.L.C.", "22222222"]]);
    expect(await checked("Marks & Spencer plc")).toBe("22222222");
  });

  it("refuses two companies registered under literally that name", async () => {
    companiesHouse([["EXAMPLE GROUP PLC", "11111111"], ["Example Group P.L.C.", "22222222"], ["EXAMPLE LIMITED", "33333333"]]);
    const err = await refusal("insolvency-check", { company_name: "Example Group plc", country_code: "GB" });
    expect(err.message).toMatch(/^Ambiguous /);
    expect(err.details?.candidates?.map((c) => c.id)).toEqual(["11111111", "22222222"]);
  });
});

/** Another company's name that the loose comparison reads as the one asked for. */
const NEAR: Array<[asked: string, other: string]> = [
  ["Phase 1 Homes Ltd", "PHASE 2 HOMES LTD"],
  ["J Smith Builders Ltd", "P SMITH BUILDERS LTD"],
  ["A Smith Ltd", "B SMITH LIMITED"],
  ["Fund I LP", "Fund V LP"],
  ["Carillion Holdings Ltd", "CARILLION PLC"],
  ["Example Ltd", "EXAMPLE PLC"],
  ["Example s.r.o.", "EXAMPLE a.s."],
  ["Phase 1 Homes", "PHASE 2 HOMES LTD"],
  ["1.5 Ventures", "15 VENTURES LTD"],
];
/** The same company, written another way. */
const SAME: Array<[asked: string, registered: string]> = [
  ["Marks & Spencer", "MARKS AND SPENCER P.L.C."],
  ["Smith & Jones", "SMITH AND JONES LIMITED"],
  ["Deloitte", "DELOITTE LLP"],
  ["Novo Nordisk AS", "NOVO NORDISK A/S"],
  ["J. Smith Builders", "J SMITH BUILDERS LTD"],
  ["Skoda Auto", "ŠKODA AUTO s.r.o."],
  ["CEZ", "ČEZ, a. s."],
  ["CEZ a.s.", "ČEZ, a. s."],
  ["Iberdrola SA", "IBERDROLA, S. A."],
  ["Repsol", "REPSOL S A"],
  ["JD Wetherspoon", "J D WETHERSPOON PLC"],
  ["W H Smith", "WH SMITH PLC"],
  ["Sainsburys Supermarkets", "SAINSBURY'S SUPERMARKETS LTD"],
];

describe("insolvency-check and names that are only near", () => {
  const input = (company_name: string) => ({ company_name, country_code: "GB" });

  it.each(NEAR)("does not answer %j with %j", async (sent, other) => {
    companiesHouse([[other, "11111111"]]);
    const err = await refusal("insolvency-check", input(sent));
    expect(err.message).toMatch(/^No confident /);
    expect(asked).toHaveLength(1);
  });

  it.each(SAME)("answers %j with %j, the only hit", async (sent, registered) => {
    companiesHouse([[registered, "22222222"]]);
    expect((await run("insolvency-check", input(sent))).output.company_number).toBe("22222222");
  });

  it("refuses a name without a legal form that two forms carry", async () => {
    companiesHouse([["EXAMPLE PLC", "11111111"], ["EXAMPLE LTD", "22222222"]]);
    const err = await refusal("insolvency-check", input("Example"));
    expect(err.message).toMatch(/^Ambiguous /);
    expect(err.details?.candidates?.map((c) => c.id)).toEqual(["11111111", "22222222"]);
  });
});

// ─── GLEIF ───────────────────────────────────────────────────────────────────

type Entity = { lei: string; name: string; status?: string; otherNames?: Array<{ name: string; type: string }> };
const lei = (letter: string) => letter.repeat(20);
const record = (e: Entity) => ({
  type: "lei-records",
  id: e.lei,
  attributes: {
    lei: e.lei,
    entity: { legalName: { name: e.name }, status: e.status ?? "ACTIVE", otherNames: e.otherNames ?? [] },
  },
});

/** `search` says which records GLEIF returns for a legal name; `total` how many it says it has. */
const gleif = (entities: Entity[], options: { search?: (name: string) => Entity[]; total?: number } = {}) =>
  serve((url) => {
    const name = url.searchParams.get("filter[entity.legalName]");
    if (name !== null) {
      const hits = (options.search?.(name) ?? entities).slice(0, Number(url.searchParams.get("page[size]")));
      return json({ data: hits.map(record), meta: { pagination: { total: options.total ?? hits.length } } });
    }
    const found = entities.find((e) => url.pathname === `/api/v1/lei-records/${e.lei}`);
    if (found) return json({ data: record(found) });
    if (url.pathname.endsWith("-children")) return json({ data: [], meta: { pagination: { total: 0 } } });
    return json({}, 404);
  });

describe.each(["gleif-l2-ubo-lookup", "gleif-l2-children-lookup"])("%s by name", (slug) => {
  const chosen = async (company_name: string) => (await run(slug, { company_name })).output.input_lei;

  it("answers about the entity of that name, not the first hit", async () => {
    gleif([{ lei: lei("A"), name: "Muster Immobilien GmbH" }, { lei: lei("B"), name: "Muster GmbH" }]);
    expect(await chosen("Muster GmbH")).toBe(lei("B"));
  });

  it("refuses when every hit is another entity", async () => {
    gleif([{ lei: lei("A"), name: "Muster Immobilien GmbH" }]);
    expect((await refusal(slug, { company_name: "Muster GmbH" })).message).toMatch(/^No confident LEI match/);
  });

  it.each([
    ["a close name", "Muster Nord Handel", "Muster Nord"],
    ["a holding company of that name", "Muster Holding GmbH", "Muster GmbH"],
    ["another legal form", "Muster AG", "Muster GmbH"],
    ["the partnership above it", "Muster GmbH & Co. KG", "Muster GmbH"],
  ])("does not take %s for it", async (_what, found, askedFor) => {
    gleif([{ lei: lei("A"), name: found }]);
    await refusal(slug, { company_name: askedFor });
  });

  it.each([
    ["Muster GmbH", "Muster Gesellschaft mit beschränkter Haftung"],
    ["Exempel AB", "Exempel Aktiebolag"],
    ["Exempel AB", "Aktiebolaget Exempel"],
    ["Exempel AB", "Exempel AB (publ)"],
    ["Muster Gesellschaft mit beschränkter Haftung", "Muster GmbH"],
    ["Esempio S.p.A.", "ESEMPIO SOCIETA' PER AZIONI"],
  ])("finds %j stored as %j", async (askedFor, stored) => {
    gleif([{ lei: lei("C"), name: stored }]);
    expect(await chosen(askedFor)).toBe(lei("C"));
  });

  it.each(NEAR)("does not answer %j with %j", async (askedFor, other) => {
    gleif([{ lei: lei("A"), name: other }]);
    expect((await refusal(slug, { company_name: askedFor })).message).toMatch(/^No confident LEI match/);
  });

  it.each(SAME)("answers %j with %j, the only record", async (askedFor, stored) => {
    gleif([{ lei: lei("C"), name: stored }]);
    expect(await chosen(askedFor)).toBe(lei("C"));
  });

  it.each([
    ["Novo Nordisk AS", "NOVO NORDISK A/S"],
    ["Novo Nordisk A/S", "NOVO NORDISK AS"],
  ])("searches %j in the other Nordic spelling too", async (askedFor, stored) => {
    const entity = { lei: lei("C"), name: stored };
    gleif([entity], { search: (name) => (name.toUpperCase() === stored ? [entity] : []) });
    expect(await chosen(askedFor)).toBe(lei("C"));
  });

  it("searches the legal form written out as well as short", async () => {
    const stored = { lei: lei("C"), name: "Muster Gesellschaft mit beschränkter Haftung" };
    gleif([stored], { search: (name) => (name === stored.name ? [stored] : []) });
    await run(slug, { company_name: "Muster GmbH" });
    expect(asked).toContainEqual(expect.stringContaining("filter[entity.legalName]=Muster Gesellschaft mit beschränkter Haftung"));
  });

  it("takes the active entity over the inactive one of the same name", async () => {
    gleif([{ lei: lei("A"), name: "Muster GmbH", status: "INACTIVE" }, { lei: lei("B"), name: "Muster GmbH" }]);
    expect(await chosen("Muster GmbH")).toBe(lei("B"));
  });

  it("refuses two active entities of the same name, with their LEIs", async () => {
    gleif([{ lei: lei("A"), name: "Muster GmbH" }, { lei: lei("B"), name: "Muster GmbH" }]);
    const err = await refusal(slug, { company_name: "Muster GmbH" });
    expect(err.message).toMatch(/^Ambiguous /);
    expect(err.details?.candidates?.map((c) => [c.id, c.id_field])).toEqual([[lei("A"), "lei"], [lei("B"), "lei"]]);
  });

  it("matches an alternative-language legal name, after legal names", async () => {
    const other = [{ name: "Exempel Oy", type: "ALTERNATIVE_LANGUAGE_LEGAL_NAME" }];
    gleif([{ lei: lei("A"), name: "Esimerkki Oy", otherNames: other }]);
    expect(await chosen("Exempel Oy")).toBe(lei("A"));
    gleif([{ lei: lei("A"), name: "Esimerkki Oy", otherNames: other }, { lei: lei("B"), name: "Exempel Oy" }]);
    expect(await chosen("Exempel Oy")).toBe(lei("B"));
  });

  it("does not answer to a name the entity no longer has", async () => {
    gleif([{ lei: lei("A"), name: "Newname AB", otherNames: [{ name: "Exempel AB", type: "PREVIOUS_LEGAL_NAME" }] }]);
    await refusal(slug, { company_name: "Exempel AB" });
  });

  it.each([
    ["no", []],
    ["two", [{ lei: lei("A"), name: "Muster GmbH", status: "INACTIVE" }, { lei: lei("B"), name: "Muster GmbH" }]],
  ] as Array<[string, Entity[]]>)("refuses as too broad a cut list showing %s exact match", async (_n, exact) => {
    gleif([...exact, { lei: lei("Z"), name: "Muster Immobilien GmbH" }], { total: 300 });
    expect((await refusal(slug, { company_name: "Muster GmbH" })).message).toMatch(/^Ambiguous .*300/);
  });

  it("answers from a cut list showing one exact match", async () => {
    gleif([{ lei: lei("A"), name: "Muster GmbH" }], { total: 300 });
    expect(await chosen("Muster GmbH")).toBe(lei("A"));
    expect(asked[0]).toContain("page[size]=50");
  });

  it.each([
    ["SANOFI", "SANOFI", ["SANOFI LIMITED", "SANOFI S.R.L."]],
    ["DECATHLON", "DECATHLON", ["Decathlon GmbH"]],
    ["DANONE", "DANONE", ["DANONE LIMITED", "Danone SA"]],
    ["Ford Motor Company", "FORD MOTOR COMPANY", ["FORD MOTOR COMPANY LIMITED"]],
  ])("answers %j with the entity of literally that name", async (askedFor, registered, others) => {
    const rest = others.map((name, i) => ({ lei: lei("DEF"[i]), name }));
    gleif([...rest, { lei: lei("A"), name: registered }]);
    expect(await chosen(askedFor)).toBe(lei("A"));
  });

  it.each([
    ["Muster UG", "Muster UG (haftungsbeschränkt)"],
    ["Ryanair DAC", "RYANAIR DESIGNATED ACTIVITY COMPANY"],
    ["Marks & Spencer plc", "MARKS AND SPENCER P.L.C."],
    ["Glovo SLU", "GLOVO, S.L.U."],
    ["CD Projekt SA", "CD PROJEKT SPÓŁKA AKCYJNA"],
    ["Allegro", "ALLEGRO SP. Z O.O."],
  ])("finds %j stored as %j", async (askedFor, stored) => {
    gleif([{ lei: lei("C"), name: stored }]);
    expect(await chosen(askedFor)).toBe(lei("C"));
  });

  it.each([
    ["only loosely of that name", "Muster", { name: "Muster GmbH" }],
    ["inactive", "Muster GmbH", { name: "Muster GmbH", status: "INACTIVE" }],
  ])("refuses as too broad a cut list whose one match is %s", async (_what, askedFor, found) => {
    gleif([{ lei: lei("A"), ...found }], { total: 300 });
    expect((await refusal(slug, { company_name: askedFor })).message).toMatch(/^Ambiguous .*300/);
  });

  it("says, as before, when GLEIF has nothing of that name", async () => {
    gleif([]);
    await expect(run(slug, { company_name: "Muster GmbH" })).rejects.toThrow('No LEI found matching "Muster GmbH".');
  });

  it.each([
    [{ lei: "5493004INDUJX1TDHI5" }],
    [{ lei: "not-a-lei", company_name: "Muster GmbH" }],
    [{ lei: 12345, company_name: "Muster GmbH" }],
  ])("refuses a malformed lei (%j) without searching", async (input) => {
    gleif([{ lei: lei("A"), name: "Muster GmbH" }]);
    expect((await refusal(slug, input as CapabilityInput)).message).toMatch(/^'lei' must be /);
    expect(asked).toEqual([]);
  });

  it.each([null, "", "  "])("searches by name when lei is %j", async (empty) => {
    gleif([{ lei: lei("A"), name: "Muster GmbH" }]);
    expect((await run(slug, { lei: empty, company_name: "Muster GmbH" })).output.input_lei).toBe(lei("A"));
  });

  it("reads a lei sent in lower case", async () => {
    gleif([{ lei: lei("A"), name: "Muster GmbH" }]);
    expect((await run(slug, { lei: ` ${lei("a")} ` })).output.input_lei).toBe(lei("A"));
  });
});

// ─── DeFi Llama ──────────────────────────────────────────────────────────────

describe("protocol-tvl-lookup by name", () => {
  const list = (protocols: Array<[name: string, slug: string]>) =>
    serve((url) => {
      if (url.pathname === "/protocols") return json(protocols.map(([name, slug]) => ({ name, slug })));
      const found = protocols.find(([, slug]) => url.pathname === `/protocol/${slug}`);
      return found ? json({ name: found[0], slug: found[1] }) : json({}, 404);
    });
  // The list is cached in the module for five minutes, so each case moves the clock on.
  let now = Date.parse("2026-12-27");
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime((now += 3_600_000)); });
  afterEach(() => vi.useRealTimers());

  it("refuses a partial name that several protocols contain, naming them", async () => {
    list([["Aave V2", "aave-v2"], ["Aave V3", "aave-v3"]]);
    const err = await refusal("protocol-tvl-lookup", { protocol: "aav" });
    expect(err.details?.candidates?.map((c) => [c.id, c.id_field])).toEqual([["aave-v2", "protocol"], ["aave-v3", "protocol"]]);
  });

  it.each([
    ["the one protocol containing it", "swap v3", "Uniswap V3"],
    ["the exact name before a longer one", "Curve DEX", "Curve DEX"],
  ])("takes %s", async (_what, sent, name) => {
    list([["Curve DEX Extra", "curve-extra"], ["Curve DEX", "curve"], ["Uniswap V3", "uni-three"]]);
    expect((await run("protocol-tvl-lookup", { protocol: sent })).output.name).toBe(name);
  });
});

it("reads a very long name without holding up the server", async () => {
  const { sameName } = await import("../lib/legal-forms.js");
  const started = performance.now();
  sameName(`a ${"b ".repeat(200_000)}zz`, `EXAMPLE ${". ".repeat(200_000)}LTD`);
  expect(performance.now() - started).toBeLessThan(2_000);
});

it.each(["insolvency-check", "gleif-l2-ubo-lookup", "gleif-l2-children-lookup"])("%s refuses an overlong name at once, without a request", async (slug) => {
  serve(() => json({}));
  const started = performance.now();
  const err = await refusal(slug, { company_name: "a\u0301\u0316".repeat(300_000), country_code: "GB" });
  expect(performance.now() - started).toBeLessThan(500);
  expect(err.message).toContain("300 characters or less");
  expect(asked).toEqual([]);
});
