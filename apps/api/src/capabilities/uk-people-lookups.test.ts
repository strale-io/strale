/**
 * beneficial-ownership-lookup and uk-companies-house-officers answer only about
 * the company asked for. No live calls: the register below answers in the shapes
 * Companies House documents
 * (https://developer-specs.company-information.service.gov.uk/). Every company and
 * person is made up, except listed companies used as plain names.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import yaml from "js-yaml";
import "./beneficial-ownership-lookup.js";
import "./uk-companies-house-officers.js";
import { getExecutor } from "./index.js";
import { isCapabilityRefusal, refusalDetails } from "../lib/capability-refusal.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { setCostDeadline, withCallCost } from "../lib/call-cost.js";
import { readUkCompanyName } from "../lib/uk-company-lookup.js";
import { PSC_STATEMENTS, PSC_STATEMENTS_OF_MISSING_OWNERS } from "../lib/uk-psc-texts.js";

type Item = Record<string, unknown>;
interface Company {
  name: string;
  status?: string;
  psc?: Item[];
  statements?: Item[];
  exemptions?: Record<string, unknown>;
  officers?: Item[];
  /** Resource → HTTP status to answer instead. */
  fail?: Record<string, number>;
}

let register: Record<string, Company>;
let requests: string[];
/** Search answers in this order; the default is every company on the register. */
let hits: string[] | null;
/** What a resource ("search", "equal names", "profile", "exemptions" ...) answers instead. */
let instead: Record<string, () => Response | Promise<Response>>;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const resourceOf = (url: URL) =>
  url.pathname === "/search/companies" ? (url.searchParams.has("restrictions") ? "equal names" : "search") : (url.pathname.split("/")[3] ?? "profile");

function answer(url: URL): Response | Promise<Response> {
  if (instead[resourceOf(url)]) return instead[resourceOf(url)]();
  const page = (all: Item[], extra: Item = {}) => {
    const from = Number(url.searchParams.get("start_index") ?? 0);
    // The API never returns more than 100 at once, whatever is asked.
    const size = Math.min(Number(url.searchParams.get("items_per_page") ?? 35), 100);
    return json({ items: all.slice(from, from + size), total_results: all.length, start_index: from, items_per_page: size, ...extra });
  };
  if (url.pathname === "/search/companies") {
    // The register's own rule for equal names: here the first words, without the legal form.
    const bare = (name: string) => name.toUpperCase().replace(/ (LIMITED|LTD|PLC)$/, "");
    const numbers = url.searchParams.get("restrictions") === "legally-equivalent-company-name"
      ? Object.keys(register).filter((n) => bare(register[n].name) === bare(url.searchParams.get("q")!))
      : (hits ?? Object.keys(register));
    const list = numbers.map((n) => ({ title: register[n].name, company_number: n, company_status: register[n].status ?? "active" }));
    return page(list);
  }
  const [, , number, resource = "profile"] = url.pathname.split("/");
  const company = register[decodeURIComponent(number)];
  if (!company) return json({ errors: [{ error: "company-profile-not-found" }] }, 404);
  if (company.fail?.[resource]) return json({}, company.fail[resource]);
  switch (resource) {
    case "profile":
      return json({ company_name: company.name, company_number: number, company_status: company.status ?? "active" });
    case "persons-with-significant-control":
      return company.psc ? page(company.psc, { active_count: 0, ceased_count: company.psc.filter((p) => p.ceased_on).length }) : json({}, 404);
    case "persons-with-significant-control-statements":
      return company.statements ? page(company.statements) : json({}, 404);
    case "exemptions":
      return company.exemptions ? json({ kind: "exemptions", exemptions: company.exemptions }) : json({}, 404);
    case "officers":
      return company.officers
        ? page(company.officers, { active_count: company.officers.filter((o) => !o.resigned_on).length, resigned_count: company.officers.filter((o) => o.resigned_on).length })
        : json({}, 404);
    default:
      return json({}, 404);
  }
}

const OWNER = {
  name: "Example Holdings Limited", kind: "corporate-entity-person-with-significant-control",
  natures_of_control: ["ownership-of-shares-75-to-100-percent"], notified_on: "2016-04-06",
};
const DIRECTOR = { name: "SAMPLE, Alex", officer_role: "director", appointed_on: "2020-01-01" };
const people = { psc: [OWNER], officers: [DIRECTOR] };

beforeEach(() => {
  vi.stubEnv("COMPANIES_HOUSE_API_KEY", "test-key");
  requests = [];
  hits = null;
  instead = {};
  register = { "00000101": { name: "SAMPLE TRADING LIMITED", ...people } };
  vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
    const url = new URL(String(input));
    requests.push(url.pathname + url.search);
    return answer(url);
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const OWNERS = "beneficial-ownership-lookup";
const OFFICERS = "uk-companies-house-officers";
const run = async (slug: string, input: Item) => (await getExecutor(slug)!(input)).output as Item;
const failure = async (slug: string, input: Item): Promise<Error> =>
  getExecutor(slug)!(input).then((r) => { throw new Error(`answered: ${JSON.stringify(r.output).slice(0, 300)}`); }, (e: Error) => e);

async function refused(slug: string, input: Item) {
  const error = await failure(slug, input);
  expect(isCapabilityRefusal(error), error.message).toBe(true);
  return { message: error.message, ...(refusalDetails(error) as { candidates?: Array<{ name: string; id: string; match: string }>; field?: string }) };
}

describe.each([OWNERS, OFFICERS])("%s: which company", (slug) => {
  it.each(["Sample Trading Limited", "sample trading ltd", "SAMPLE TRADING LTD.", "Sample Trading"])(
    "answers the name %j with the register's name and number", async (company_name) => {
      expect(await run(slug, { company_name })).toMatchObject({ company_name: "SAMPLE TRADING LIMITED", company_number: "00000101" });
    });

  it("refuses a company with another name, and names it with its number", async () => {
    register = { "00000102": { name: "SAMPLE TRADING NORTH LIMITED", ...people } };
    const r = await refused(slug, { company_name: "Sample Trading" });
    expect(r.message).toContain("SAMPLE TRADING NORTH LIMITED (00000102, active)");
    expect(r.message).toContain("'company_number'");
    expect(requests.some((u) => /officers|significant/.test(u))).toBe(false);
  });

  it.each(["Sample Trading Group", "Sample Trading Holdings", "The Sample Trading"])("does not take %j for the company without that word", async (company_name) => {
    const r = await refused(slug, { company_name });
    expect(r.candidates).toEqual([expect.objectContaining({ name: "SAMPLE TRADING LIMITED", id: "00000101", match: "close" })]);
  });

  it("answers for a dissolved company with the name asked for, not an active one with another name", async () => {
    register = {
      "00000103": { name: "SAMPLE TRADING HOLDINGS LIMITED", ...people },
      "00000104": { name: "SAMPLE TRADING LIMITED", status: "dissolved", ...people },
    };
    expect(await run(slug, { company_name: "Sample Trading Limited" })).toMatchObject({ company_number: "00000104", company_status: "dissolved" });
  });

  it("finds the company beyond the first five hits", async () => {
    for (let i = 0; i < 40; i += 1) register[`000002${10 + i}`] = { name: `SAMPLE TRADING ${i} LIMITED` };
    hits = Object.keys(register).filter((n) => n !== "00000101").concat("00000101");
    expect(await run(slug, { company_name: "Sample Trading Limited" })).toMatchObject({ company_number: "00000101" });
  });

  describe("a common name with more hits than one page", () => {
    beforeEach(() => {
      for (let i = 0; i < 130; i += 1) register[`0001${1000 + i}`] = { name: `SAMPLE TRADING ${i} LIMITED` };
      hits = Object.keys(register).filter((n) => n !== "00000101");
      hits.unshift("00000101");
    });

    it("is answered when one company has the name", async () => {
      expect(await run(slug, { company_name: "Sample Trading Limited" })).toMatchObject({ company_number: "00000101" });
      expect(requests.filter((u) => u.startsWith("/search"))).toEqual([
        "/search/companies?q=Sample%20Trading%20Limited&items_per_page=100",
        "/search/companies?q=Sample%20Trading%20Limited&restrictions=legally-equivalent-company-name&items_per_page=100",
      ]);
    });

    it("is refused when a second company with the name is further down", async () => {
      register["00000199"] = { name: "Sample Trading Ltd", status: "dissolved", ...people };
      hits!.push("00000199");
      const r = await refused(slug, { company_name: "Sample Trading Limited" });
      expect(r.candidates!.map((c) => c.id)).toEqual(["00000101", "00000199"]);
    });

    it("is found when the company itself is further down", async () => {
      hits!.push(hits!.shift()!);
      expect(await run(slug, { company_name: "Sample Trading Limited" })).toMatchObject({ company_number: "00000101" });
    });

    it.each([undefined, null])("asks for equal names too when the search does not say how many hits there are (%j)", async (total_results) => {
      instead.search = () => json({ items: [{ title: "SAMPLE TRADING LIMITED", company_number: "00000101" }], total_results });
      register["00000199"] = { name: "Sample Trading Ltd", ...people };
      expect((await refused(slug, { company_name: "Sample Trading Limited" })).candidates).toHaveLength(2);
    });

    it.each([
      ["HTTP 500", () => json({}, 500)], ["HTTP 404", () => json({}, 404)], ["HTTP 400", () => json({}, 400)], ["{}", () => json({})],
      ["null", () => json(null)], ["errors", () => json({ errors: [{ error: "x" }] })],
    ])("is the register's failure when the search for equal names answers %s", async (_label, response) => {
      instead["equal names"] = response;
      expect(await failure(slug, { company_name: "Sample Trading Limited" })).toBeInstanceOf(UpstreamUnavailableError);
    });

    const HIT = { title: "SAMPLE TRADING LIMITED", company_number: "00000101" };
    it.each([
      ["100 of 900", { items: Array.from({ length: 100 }, (_, i) => ({ ...HIT, company_number: String(101 + i).padStart(8, "0") })), total_results: 900 }],
      ["1 of 2", { items: [HIT], total_results: 2 }],
      ["none of 3", { items: [], total_results: 3 }],
      ["no total", { items: [HIT] }],
      ["a total that is no number", { items: [HIT], total_results: null }],
      ["a company without a name", { items: [HIT, { company_number: "00000199" }], total_results: 2 }],
      ["something that is no company", { items: [HIT, null], total_results: 2 }],
    ])("is the register's failure when the search for equal names gives %s", async (_label, body) => {
      instead["equal names"] = () => json(body);
      expect(await failure(slug, { company_name: "Sample Trading Limited" })).toBeInstanceOf(UpstreamUnavailableError);
      expect(requests.some((u) => u.startsWith("/company/"))).toBe(false);
    });
  });

  it("searches once when the first page holds every hit", async () => {
    await run(slug, { company_name: "Sample Trading Limited" });
    expect(requests.filter((u) => u.startsWith("/search"))).toHaveLength(1);
  });

  it.each(["Sample + Trading", "$ample Trading", "Sample Trading £", "Sample Trading++", "Sample Trading #1"])(
    "does not answer for SAMPLE TRADING LIMITED when %j was asked for", async (company_name) => {
      await refused(slug, { company_name: `${company_name} Ltd` });
    });

  it("asks when a dissolved and an active company have the same name", async () => {
    register["00000105"] = { name: "Sample Trading Ltd", status: "dissolved", ...people };
    const r = await refused(slug, { company_name: "Sample Trading Limited" });
    expect(r.message).toMatch(/^Ambiguous UK company name/);
    expect(r.candidates!.map((c) => [c.id, c.match])).toEqual([["00000101", "exact"], ["00000105", "exact"]]);
  });

  it.each([["PLC", "PLC"], ["LLP", "LLP"]])("asks when X LTD and X %s both exist and no form was sent; a form decides", async (_label, form) => {
    register["00000106"] = { name: `SAMPLE TRADING ${form}`, ...people };
    expect((await refused(slug, { company_name: "Sample Trading" })).candidates).toHaveLength(2);
    expect(await run(slug, { company_name: `Sample Trading ${form}` })).toMatchObject({ company_number: "00000106" });
    expect(await run(slug, { company_name: "Sample Trading Ltd" })).toMatchObject({ company_number: "00000101" });
  });

  it("does not answer for X LTD when X PLC was asked for", async () => {
    const r = await refused(slug, { company_name: "Sample Trading PLC" });
    expect(r.candidates).toEqual([expect.objectContaining({ id: "00000101", match: "close" })]);
  });

  it("names five candidates at most, and none as data when no name is close", async () => {
    register = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`0000030${i}`, { name: `SAMPLE TRADING ${"ABCDEFGH"[i]}X LIMITED` }]));
    expect((await refused(slug, { company_name: "Sample Trading" })).message.match(/\(0000030\d/g)).toHaveLength(5);
    register = { "00000109": { name: "OTHER BAKERY LIMITED" } };
    const r = await refused(slug, { company_name: "Sample Trading" });
    expect(r.candidates ?? []).toEqual([]);
    register = {};
    expect((await refused(slug, { company_name: "Sample Trading" })).message).toMatch(/^No confident /);
  });

  it.each(["00000101", " 0000101 ", "0000 0101"])("reads the number %j as uk-company-data does, and never searches", async (company_number) => {
    expect(await run(slug, { company_number })).toMatchObject({ company_name: "SAMPLE TRADING LIMITED", company_number: "00000101" });
    expect(requests.some((u) => u.startsWith("/search"))).toBe(false);
  });

  it("reads a lower-case prefix, and lets the number decide when a name is sent too", async () => {
    register.SC000107 = { name: "SAMPLE SCOTLAND LIMITED", ...people };
    expect(await run(slug, { company_name: "Sample Trading Limited", company_number: "sc000107" })).toMatchObject({ company_name: "SAMPLE SCOTLAND LIMITED", company_number: "SC000107" });
  });

  it("does not take digits in a name for a company number", async () => {
    register["02010123"] = { name: "SAMPLE BAKERY LIMITED", ...people };
    expect((await refused(slug, { company_name: "Sample 2010123 Limited" })).message).toMatch(/^No confident /);
    expect(await run(slug, { company_name: "02010123" })).toMatchObject({ company_name: "SAMPLE BAKERY LIMITED" });
  });

  it.each([" ", "", null, undefined])("takes the name when the number is empty (%j)", async (company_number) => {
    expect(await run(slug, { company_number, company_name: "Sample Trading Limited" })).toMatchObject({ company_number: "00000101" });
  });

  describe("a company_number without a number in it", () => {
    const VALUES = ["unknown", "N/A", "none", "null", "TBC", "-", "0", "SC1234", "2065", 2065, 0, true, {}, ["00000101"], "Sample Trading Limited"];
    beforeEach(() => {
      // A company that is called what was sent.
      VALUES.forEach((v, i) => { if (typeof v === "string") register[`0000040${i.toString(16).toUpperCase()}`] = { name: `${v} LIMITED`.toUpperCase(), ...people }; });
    });

    it.each(VALUES)("is refused before any read, with and without a name: %j", async (company_number) => {
      for (const more of [{}, { company_name: "Sample Trading Limited" }, { task: "Look up Sample Trading Limited" }]) {
        const r = await refused(slug, { company_number, ...more });
        expect(r.message).toMatch(/^'company_number' must be a UK company number/);
        expect(r.message).toContain("leave 'company_number' out and send 'company_name'");
        expect(r.field).toBe("company_number");
        expect(r.candidates).toBeUndefined();
      }
      expect(requests).toEqual([]);
    });

    it("is a name all the same when it is sent as one", async () => {
      expect(await run(slug, { company_name: "2065" })).toMatchObject({ company_name: "2065 LIMITED" });
    });
  });

  it.each([["another company's", "00000102"], ["the same number without its zeros", "101"], ["no", undefined], ["an empty", ""]])(
    "takes no answer from a profile with %s number", async (_label, company_number) => {
      instead.profile = () => json({ company_name: "SAMPLE TRADING LIMITED", company_number, company_status: "active" });
      for (const input of [{ company_number: "00000101" }, { company_name: "Sample Trading Limited" }]) {
        expect(await failure(slug, input)).toBeInstanceOf(UpstreamUnavailableError);
      }
      expect(requests.some((u) => /officers|significant/.test(u))).toBe(false);
    });

  it("takes a short number for the register's number with its zeros", async () => {
    register["00445790"] = { name: "SAMPLE BAKERY LIMITED", ...people };
    expect(await run(slug, { company_number: "445790" })).toMatchObject({ company_number: "00445790" });
    expect(await run(slug, { company_number: 445790 })).toMatchObject({ company_number: "00445790" });
  });

  it("refuses a number that is not on the register, as the caller's input", async () => {
    const r = await refused(slug, { company_number: "00000999" });
    expect(r.message).toMatch(/^'company_number' must be .*00000999/);
    expect(r.field).toBe("company_number");
  });

  it.each([500, 429, 401])("says that the register did not answer on HTTP %i from the profile", async (status) => {
    register["00000101"].fail = { profile: status };
    const error = await failure(slug, { company_number: "00000101" });
    expect(error).toBeInstanceOf(UpstreamUnavailableError);
    expect(isCapabilityRefusal(error)).toBe(false);
  });

  it("says so when the search, the people list or the network fails", async () => {
    register["00000101"].fail = { "persons-with-significant-control": 502, officers: 502 };
    expect(await failure(slug, { company_number: "00000101" })).toBeInstanceOf(UpstreamUnavailableError);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>", { status: 200 })));
    expect(await failure(slug, { company_name: "Sample Trading" })).toBeInstanceOf(UpstreamUnavailableError);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    expect(await failure(slug, { company_name: "Sample Trading" })).toBeInstanceOf(UpstreamUnavailableError);
  });

  const lists = slug === OWNERS ? ["persons-with-significant-control", "persons-with-significant-control-statements", "exemptions"] : ["officers"];
  it.each(["search", "profile", ...lists].flatMap((resource) =>
    [{}, null, "text", [], { errors: [{ error: "x" }] }, { items: null, total_results: 0 }, { items: {}, total_results: 1 }, { items: [null], total_results: 1, exemptions: { a: {} } }]
      .map((body) => [resource, JSON.stringify(body)])))("takes no answer from a %s that says %s", async (resource, body) => {
    register["00000101"].psc = [];
    instead[resource] = () => new Response(body);
    const error = await failure(slug, { company_name: "Sample Trading" });
    expect(error).toBeInstanceOf(UpstreamUnavailableError);
  });

  it("does not take a list without a total for an empty one", async () => {
    const list = () => json({ items: [] });
    Object.assign(instead, { officers: list, "persons-with-significant-control": list });
    expect(await failure(slug, { company_number: "00000101" })).toBeInstanceOf(UpstreamUnavailableError);
  });

  it.each([0, 100])("takes a list that ends after %i entries, before its total, for a failure", async (given) => {
    const list = lists.filter((l) => l !== "exemptions");
    for (const resource of list) {
      let page = 0;
      const items = Array(given).fill(slug === OWNERS ? OWNER : DIRECTOR);
      instead = { [resource]: () => json({ items: page++ === 0 ? items : [], total_results: 130, resigned_count: 0 }) };
      expect(await failure(slug, { company_number: "00000101" }), resource).toBeInstanceOf(UpstreamUnavailableError);
    }
  });

  it("takes a 404 from the search for a failure, since a search always has an answer", async () => {
    instead.search = () => json({}, 404);
    expect(await failure(slug, { company_name: "Sample Trading" })).toBeInstanceOf(UpstreamUnavailableError);
  });

  it("passes over a search hit without a name or a number", async () => {
    instead.search = () => json({ total_results: 3, items: [{ company_number: "00000102" }, { title: "SAMPLE TRADING LIMITED" }, { title: "SAMPLE TRADING LIMITED", company_number: "00000101" }] });
    expect(await run(slug, { company_name: "Sample Trading" })).toMatchObject({ company_number: "00000101" });
  });

  describe("on a slow register", () => {
    let clock: number;
    /** Every read takes `ms`, or stops when its own time is up. */
    const slow = (ms: number) => {
      const limits: number[] = [];
      vi.spyOn(Date, "now").mockImplementation(() => clock);
      vi.spyOn(AbortSignal, "timeout").mockImplementation((limit) => { limits.push(limit); return new AbortController().signal; });
      vi.stubGlobal("fetch", vi.fn(async (input: unknown, init: RequestInit) => {
        expect(init.signal).toBeInstanceOf(AbortSignal);
        const limit = limits.at(-1)!;
        clock += Math.min(ms, limit);
        if (ms > limit) throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
        return answer(new URL(String(input)));
      }));
      return limits;
    };
    beforeEach(() => { clock = 1_000_000; });
    afterEach(() => { vi.restoreAllMocks(); });

    it("gives each read ten seconds at most", async () => {
      const limits = slow(1);
      await run(slug, { company_number: "00000101" });
      expect(limits.length).toBeGreaterThan(1);
      expect(Math.max(...limits)).toBe(10_000);
    });

    it("stops within 25 seconds, with the register's failure", async () => {
      register["00000101"] = { name: "SAMPLE TRADING LIMITED", psc: Array(480).fill(OWNER), officers: Array(480).fill(DIRECTOR) };
      slow(7_000);
      const error = await failure(slug, { company_name: "Sample Trading" });
      expect(error).toBeInstanceOf(UpstreamUnavailableError);
      expect(clock - 1_000_000).toBeLessThanOrEqual(25_000);
    });

    it("stops before the caller's own deadline", async () => {
      slow(3_000);
      await withCallCost(async () => {
        setCostDeadline(5_000);
        expect(await failure(slug, { company_name: "Sample Trading" })).toBeInstanceOf(UpstreamUnavailableError);
      }, 1);
      expect(clock - 1_000_000).toBeLessThanOrEqual(4_000);
    });

    it("reads nothing once the caller's deadline has passed", async () => {
      slow(1);
      await withCallCost(async () => {
        setCostDeadline(0);
        expect(await failure(slug, { company_name: "Sample Trading" })).toBeInstanceOf(UpstreamUnavailableError);
      }, 1);
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  it("returns only declared fields, each with a reliability level", async () => {
    const manifest = yaml.load(readFileSync(resolve(import.meta.dirname, `../../../../manifests/${slug}.yaml`), "utf8")) as {
      output_schema: { properties: Item; example: Item }; output_field_reliability: Record<string, string>;
    };
    const outputs = [await run(slug, { company_number: "00000101" }), manifest.output_schema.example];
    register["00000101"].psc = [];
    if (slug === OWNERS) outputs.push(await run(slug, { company_number: "00000101" }));
    for (const output of outputs) {
      for (const key of Object.keys(output)) expect(manifest.output_schema.properties).toHaveProperty(key);
      for (const [key, level] of Object.entries(manifest.output_field_reliability)) {
        if (level === "guaranteed") expect(output[key], key).not.toBeNull();
        if (level === "guaranteed") expect(output).toHaveProperty(key);
      }
    }
    expect(Object.keys(manifest.output_field_reliability).sort()).toEqual(Object.keys(manifest.output_schema.properties).sort());
  });
});

describe("company names", () => {
  it.each([
    ["Smith & Jones Limited", "SMITH AND JONES LTD"], ["J.D. Sample P.L.C.", "JD SAMPLE PLC"], ["Café Sample Ltd", "CAFE SAMPLE LIMITED"],
    ["Sample's Ltd.", "SAMPLES LIMITED"], ["Sampl Cyf", "SAMPL LIMITED"], ["Sample (UK) Limited", "SAMPLE UK LTD"],
    ["Smith + Jones Ltd", "SMITH AND JONES LIMITED"], ["Smith+Jones Ltd", "SMITH & JONES LIMITED"], ["C++ Sample", "c++ SAMPLE"], ["Sample/Trading! Ltd", "SAMPLE TRADING LIMITED"],
  ])("%j and %j are one name", (a, b) => expect(readUkCompanyName(a)).toEqual(readUkCompanyName(b)));

  it.each([["Sample Group Limited", "Sample Limited"], ["Sample UK Limited", "Sample Limited"], ["The Sample Limited", "Sample Limited"], ["Sample 1 Limited", "Sample 2 Limited"],
    ["Smith + Jones Ltd", "SMITH JONES LIMITED"], ["$ample Ltd", "AMPLE LIMITED"], ["C++ Sample", "C SAMPLE"], ["C++ Sample", "C+ SAMPLE"], ["Sample £", "SAMPLE"],
    ["Sample €", "SAMPLE £"], ["Sample #1", "SAMPLE 1"], ["Sample @ Work", "SAMPLE WORK"], ["100% Sample", "100 SAMPLE"], ["J C++ Ltd", "JC LIMITED"], ["J C++ Ltd", "JC++ LIMITED"], ["!!! Ltd", "??? LTD"], ["!!!", "LIMITED"]])(
    "%j and %j are two names", (a, b) => expect(readUkCompanyName(a).base).not.toBe(readUkCompanyName(b).base));

  it("does not take a name that is only a legal form apart", () => {
    expect(readUkCompanyName("Limited")).toEqual({ base: "limited", form: null });
  });
});

describe("beneficial-ownership-lookup: owners", () => {
  const owners = (company: Partial<Company>) => {
    register["00000101"] = { name: "SAMPLE TRADING LIMITED", ...company };
    return run(OWNERS, { company_number: "00000101" });
  };

  it("lists current owners only, and asks nothing about exemptions then", async () => {
    // The statements are read all the same.
    const out = await owners({ psc: [{ ...OWNER, ceased_on: "2020-01-01" }, { ...OWNER, ceased: true }, OWNER] });
    expect(out).toMatchObject({ total_beneficial_owners: 1, has_psc_data: true, owners_list_complete: true, owners_reported_missing: false, register_statements: [] });
    expect(out.beneficial_owners).toEqual([expect.objectContaining({ name: "Example Holdings Limited", type: "corporate", ownership_level: "75-100%" })]);
    expect(out).not.toHaveProperty("note");
    expect(requests.filter((u) => /exemptions|statements/.test(u))).toEqual([expect.stringContaining("/persons-with-significant-control-statements?")]);
  });

  it("gives a statement that an owner is missing also when owners are listed", async () => {
    const out = await owners({ psc: [OWNER], statements: [
      { statement: "at-least-one-beneficial-owner-unidentified", notified_on: "2023-01-01" },
      { statement: "no-beneficial-owner-identified", notified_on: "2022-01-01", ceased_on: "2023-01-01" },
    ] });
    expect(out).toMatchObject({ total_beneficial_owners: 1, owners_list_complete: true, owners_reported_missing: true });
    expect(out.register_statements).toEqual([{
      type: "at-least-one-beneficial-owner-unidentified", notified_on: "2023-01-01",
      description: "Some beneficial owners have been identified and all required information can be provided",
    }]);
    expect(out.note).toBe('Statement filed for the company: "Some beneficial owners have been identified and all required information can be provided".');
    expect(out).not.toHaveProperty("no_owners_reason");
  });

  /** Every code the tool has a text for, by what it says about owners who are not on the list. */
  const SAYS_MISSING = [
    ...["psc-exists-but-not-identified", "psc-details-not-confirmed", "steps-to-find-psc-not-yet-completed", "psc-contacted-but-no-response",
      "psc-has-failed-to-confirm-changed-details", "restrictions-notice-issued-to-psc"].flatMap((code) => [code, `${code}-partnership`]),
    "no-beneficial-owner-identified", "at-least-one-beneficial-owner-unidentified", "information-not-provided-for-at-least-one-beneficial-owner",
    "at-least-one-beneficial-owner-unidentified-and-information-not-provided-for-at-least-one-beneficial-owner", "awaiting-confirmation-from-psc",
  ];
  const SAYS_NONE_MISSING = [
    "no-individual-or-entity-with-signficant-control", "no-individual-or-entity-with-signficant-control-partnership", "all-beneficial-owners-identified",
    "nobody-has-become-or-ceased-to-be-a-beneficial-owner", "somebody-has-become-or-ceased-to-be-a-beneficial-owner",
    "no-change-beneficial-owner-relevant-period", "change-beneficial-owner-relevant-period", "no-trust-involved-relevant-period",
    "trust-involved-relevant-period", "no-change-beneficiary-relevant-period", "change-beneficiary-relevant-period",
  ];

  it("has an expected value below for every statement it knows", () => {
    expect([...SAYS_MISSING, ...SAYS_NONE_MISSING].sort()).toEqual(Object.keys(PSC_STATEMENTS).sort());
    expect([...PSC_STATEMENTS_OF_MISSING_OWNERS].sort()).toEqual([...SAYS_MISSING].sort());
  });

  it.each([
    ...SAYS_MISSING.map((code) => [code, true] as const), ...SAYS_NONE_MISSING.map((code) => [code, false] as const), ["a-new-code", null] as const,
  ])("reads whether the statement %s says that an owner is missing: %s", async (statement, missing) => {
    for (const psc of [[OWNER], []]) {
      expect(await owners({ psc, statements: [{ statement, notified_on: "2023-01-01" }] })).toMatchObject({ owners_reported_missing: missing });
    }
  });

  it("does not say that no owner is missing when not every statement was read", async () => {
    const later = { statement: "all-beneficial-owners-identified", notified_on: "2023-01-01" };
    expect(await owners({ psc: [OWNER], statements: Array(501).fill(later) })).toMatchObject({ owners_reported_missing: null });
  });

  it("fails when the statements cannot be read, also when owners are listed", async () => {
    register["00000101"] = { name: "SAMPLE TRADING LIMITED", psc: [OWNER], fail: { "persons-with-significant-control-statements": 503 } };
    expect(await failure(OWNERS, { company_number: "00000101" })).toBeInstanceOf(UpstreamUnavailableError);
  });

  it("reads all pages of a long list", async () => {
    const out = await owners({ psc: Array.from({ length: 230 }, () => OWNER) });
    expect(out).toMatchObject({ total_beneficial_owners: 230, owners_list_complete: true });
  });

  it("says that a very long list was cut, with and without a current owner in it", async () => {
    const former = { ...OWNER, ceased_on: "2020-01-01" };
    const many = await owners({ psc: Array.from({ length: 620 }, () => OWNER) });
    expect(many).toMatchObject({ total_beneficial_owners: 500, owners_list_complete: false });
    expect(many.note).toContain("620");
    const none = await owners({ psc: [...Array.from({ length: 600 }, () => former), OWNER] });
    expect(none).toMatchObject({ total_beneficial_owners: 0, owners_list_complete: false, no_owners_reason: "list_cut" });
    expect(none.note).toContain("in these");
  });

  it("gives the exemption the register holds, in the register's words", async () => {
    const out = await owners({
      psc: [],
      exemptions: {
        psc_exempt_as_trading_on_uk_regulated_market: { exemption_type: "psc-exempt-as-trading-on-uk-regulated-market", items: [{ exempt_from: "2021-01-01" }] },
        psc_exempt_as_trading_on_regulated_market: { exemption_type: "psc-exempt-as-trading-on-regulated-market", items: [{ exempt_from: "2016-04-06", exempt_to: "2020-12-31" }] },
      },
    });
    expect(out).toMatchObject({ beneficial_owners: [], has_psc_data: false, no_owners_reason: "exemption_recorded", register_statements: [] });
    expect(out.register_exemptions).toEqual([{
      type: "psc-exempt-as-trading-on-uk-regulated-market", exempt_from: "2021-01-01",
      description: "From 2021-01-01 the company is exempt from the requirement to obtain information of its PSC because it has voting shares admitted to trading on a UK regulated market",
    }]);
    expect(out.note).toContain("From 2021-01-01 the company is exempt");
  });

  it("gives the statement filed, and not one that was withdrawn", async () => {
    const out = await owners({
      statements: [
        { statement: "psc-exists-but-not-identified", notified_on: "2022-02-02" },
        { statement: "no-individual-or-entity-with-signficant-control", notified_on: "2018-01-01", ceased_on: "2022-02-01" },
      ],
    });
    expect(out).toMatchObject({ no_owners_reason: "statement_filed", register_exemptions: [] });
    expect(out.register_statements).toEqual([expect.objectContaining({ type: "psc-exists-but-not-identified", notified_on: "2022-02-02", description: expect.stringContaining("has not identified the registrable person") })]);
  });

  it("keeps a code it has no text for, without a text of its own", async () => {
    const out = await owners({ statements: [{ statement: "a-new-code", notified_on: "2026-01-01" }] });
    expect(out.register_statements).toEqual([{ type: "a-new-code", description: null, notified_on: "2026-01-01" }]);
  });

  it("tells former owners only from nothing filed, and never says that nobody owns the company", async () => {
    const former = await owners({ psc: [{ ...OWNER, ceased_on: "2020-01-01" }] });
    expect(former).toMatchObject({ no_owners_reason: "former_owners_only", has_psc_data: true });
    const nothing = await owners({});
    expect(nothing).toMatchObject({ no_owners_reason: "nothing_filed", has_psc_data: false, company_name: "SAMPLE TRADING LIMITED" });
    for (const out of [former, nothing]) {
      expect(out.note).toContain("does not show that nobody owns or controls the company");
      expect(out.note).not.toMatch(/may be exempt/);
    }
  });

  it.each(["exemptions", "persons-with-significant-control-statements"])("does not guess the reason when %s cannot be read", async (resource) => {
    register["00000101"] = { name: "SAMPLE TRADING LIMITED", psc: [], fail: { [resource]: 503 } };
    expect(await failure(OWNERS, { company_number: "00000101" })).toBeInstanceOf(UpstreamUnavailableError);
  });

  it("does not make up a name or a kind, and prefers the shares held to the votes", async () => {
    const out = await owners({ psc: [
      { kind: "super-secure-person-with-significant-control", notified_on: "2020-01-01" },
      { ...OWNER, natures_of_control: ["voting-rights-75-to-100-percent", "ownership-of-shares-25-to-50-percent"] },
      { ...OWNER, natures_of_control: ["ownership-of-shares-more-than-25-percent-registered-overseas-entity"] },
      { ...OWNER, natures_of_control: ["ownership-of-shares-25-to-50-percent-as-trust", "ownership-of-shares-75-to-100-percent"] },
    ] });
    expect(out.note).toContain('the register says: "The person with significant control\'s details are not shown because');
    expect(out.beneficial_owners).toEqual([
      expect.objectContaining({ name: null, type: "individual", ownership_level: "unknown" }),
      expect.objectContaining({ ownership_level: "25-50%" }),
      expect.objectContaining({ ownership_level: "more than 25%" }),
      expect.objectContaining({ ownership_level: "75-100%", natures_of_control: ["ownership-of-shares-25-to-50-percent-as-trust", "ownership-of-shares-75-to-100-percent"] }),
    ]);
  });

  it("answers another country as before, without asking the register", async () => {
    expect(await run(OWNERS, { company_name: "Sample AB", jurisdiction: "SE" })).toEqual({
      company_name: "Sample AB", company_number: null, jurisdiction: "se", supported_jurisdiction: false,
      message: "Beneficial ownership lookup is currently available for UK companies only. More jurisdictions coming soon.",
      supported_jurisdictions: ["gb"],
    });
    expect(requests).toEqual([]);
  });
});

describe("uk-companies-house-officers: the list", () => {
  const officers = (list: Item[] | undefined, status = "active") => {
    register["00000101"] = { name: "SAMPLE TRADING LIMITED", status, officers: list };
    return run(OFFICERS, { company_number: "00000101" });
  };
  const LEFT = { ...DIRECTOR, resigned_on: "2021-01-01" };
  const times = (n: number, o: Item) => Array.from({ length: n }, () => o);

  it("reads beyond the first hundred", async () => {
    expect(await officers([...times(130, LEFT), DIRECTOR])).toMatchObject({
      total_officers: 131, active_count: 1, resigned_count: 130, active_list_complete: true, resigned_list_complete: false,
      active_officers: [expect.objectContaining({ name: "SAMPLE, Alex" })],
    });
  });

  it("counts by the register, and says so, when a very long list was cut", async () => {
    const out = await officers([...times(560, LEFT), ...times(3, DIRECTOR)]);
    expect(out).toMatchObject({ total_officers: 563, active_count: 3, resigned_count: 560, active_list_complete: false, active_officers: [] });
  });

  it("gives no counts it does not know when a cut list comes without them", async () => {
    register["00000101"] = { name: "SAMPLE TRADING LIMITED" };
    instead.officers = () => json({ items: times(100, DIRECTOR), total_results: 700 });
    expect(await run(OFFICERS, { company_number: "00000101" })).toMatchObject({ total_officers: 700, active_count: null, resigned_count: null, active_list_complete: false, resigned_list_complete: false });
  });

  it("reads a number from the task only when no name was sent", async () => {
    register["00000102"] = { name: "OTHER BAKERY LIMITED", ...people };
    const task = "Officers of company 00000102";
    expect(await run(OFFICERS, { task, company_name: "Sample Trading Limited" })).toMatchObject({ company_number: "00000101" });
    expect(await run(OFFICERS, { task })).toMatchObject({ company_number: "00000102" });
  });

  it("says that a short list is complete", async () => {
    expect(await officers([DIRECTOR, LEFT])).toMatchObject({ active_count: 1, resigned_count: 1, active_list_complete: true, resigned_list_complete: true });
  });

  it.each([undefined, []])("refuses a company without officers on the register (%j)", async (list) => {
    register["00000101"] = { name: "SAMPLE TRADING LIMITED", officers: list };
    const r = await refused(OFFICERS, { company_number: "00000101" });
    expect(r.message).toContain("SAMPLE TRADING LIMITED (00000101)");
  });
});
