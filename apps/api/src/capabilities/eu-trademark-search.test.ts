/**
 * eu-trademark-search on EUIPO's official API, against a stubbed network. The
 * answers are EUIPO's published examples (__fixtures__/documented/), with single
 * fields changed where a test says so; none of them was recorded from EUIPO.
 */
import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import published from "./__fixtures__/documented/euipo-trademark-search.json" with { type: "json" };

const logged = vi.hoisted(() => [] as unknown[]);
vi.mock("../lib/log.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/log.js")>()),
  logError: (...args: unknown[]) => { logged.push(args); },
  logWarn: (...args: unknown[]) => { logged.push(args); },
}));

import { getDirectExecutor, type CapabilityExecutor } from "./index.js";
import { getDeactivatedCapabilities } from "./auto-register.js";
import { NOTICE, SANDBOX_NOTE, STATUSES, rsql, readSearch, searchEuTrademarks } from "./lib/eu-trademark.js";
import { forgetEuipoLogins } from "./lib/euipo-client.js";
import { outcomeFromError, outcomeFromOutput } from "../lib/execution-outcome.js";
import { PROVIDERS, getActiveProviders } from "../lib/dependency-manifest.js";
import { VENDOR_TERMS_RECORDS } from "../lib/vendor-terms.js";

const SLUG = "eu-trademark-search";
// Placeholders: nothing here is a real key or token.
const ID = "placeholder-client-id";
const SECRET = "placeholder-client-secret";
const LOGIN = { sandbox: "https://auth-sandbox.euipo.europa.eu/oidc/accessToken", production: "https://euipo.europa.eu/cas-server-webapp/oidc/accessToken" };
const API = { sandbox: "https://api-sandbox.euipo.europa.eu/trademark-search/trademarks", production: "https://api.euipo.europa.eu/trademark-search/trademarks" };

type Item = Record<string, unknown>;
type Answer = () => Response | Promise<Response>;
interface Sent { url: string; init: RequestInit & { headers: Record<string, string> } }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const problem = (status: 400 | 401 | 404 | 429 | 500) => json(published.errors[status], status);
/** The published page, holding these trade marks. */
const page = (items: Item[], change: Item = {}) => json({ trademarks: items, ...published.page, size: 25, totalElements: items.length, ...change });
/** The published trade mark, with these fields changed. */
const mark = (change: Item = {}): Item => ({ ...published.trademark, ...change });
const named = (verbalElement: string, change: Item = {}) => mark({ wordMarkSpecification: { verbalElement }, ...change });

let logins: Sent[];
let requests: Sent[];
let loginAnswers: Answer[];
let answers: Answer[];
let exec: CapabilityExecutor;

/** The next answer in the list; the last one is given again. */
const next = (list: Answer[]) => (list.length > 1 ? list.shift()! : list[0])();
const tokenReply = (token: string, change: Item = {}): Answer => () => json({ access_token: token, id_token: "placeholder-id-token", refresh_token: "placeholder-refresh-token", ...published.login, ...change });

beforeEach(async () => {
  await import("./eu-trademark-search.js");
  exec = getDirectExecutor(SLUG)!;
  vi.stubEnv("EUIPO_CLIENT_ID", ID);
  vi.stubEnv("EUIPO_CLIENT_SECRET", SECRET);
  vi.stubEnv("EUIPO_ENVIRONMENT", "production");
  forgetEuipoLogins();
  logged.length = 0;
  logins = [];
  requests = [];
  loginAnswers = [tokenReply("placeholder-token-1"), tokenReply("placeholder-token-2")];
  answers = [() => page([mark()])];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: Sent["init"]) => {
    const isLogin = init.method === "POST";
    (isLogin ? logins : requests).push({ url, init });
    return next(isLogin ? loginAnswers : answers);
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const params = (sent: Sent) => new URL(sent.url).searchParams;
const thrown = async (run: Promise<unknown>): Promise<Error> => {
  const err = await run.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(Error);
  return err as Error;
};
const ours = { billable: false, fault: "strale", counts_against_capability: false };
const theirs = { billable: false, fault: "provider", counts_against_capability: true };

describe("a search by name", () => {
  it("[success] sends the documented request and returns the record as published, with source and time", async () => {
    const { output, provenance } = await exec({ query: "White wine" });
    expect(requests).toHaveLength(1);
    expect(requests[0].url.split("?")[0]).toBe(API.production);
    expect(Object.fromEntries(params(requests[0]))).toEqual({
      query: 'wordMarkSpecification.verbalElement=="*White wine*"', page: "0", size: "25", sort: "applicationDate:desc",
    });
    expect(requests[0].init.headers).toMatchObject({ Authorization: "Bearer placeholder-token-1", "X-IBM-Client-Id": ID });
    expect(output).toMatchObject({
      result: "found", total_results: 1, returned: 1, truncated: false, notice: NOTICE,
      trademarks: [{
        name: "White wine", number: "000984401", status: "REGISTERED", basis: "EU_TRADEMARK", kind: "INDIVIDUAL", type: "WORD", nice_classes: [33],
        owners: [{ name: null, euipo_id: "1516" }],
        application_date: "1997-02-10", registration_date: "1998-10-28", designation_date: null, expiry_date: "2027-02-10",
      }],
    });
    expect(output).not.toHaveProperty("test_data");
    expect(provenance).toMatchObject({ source: "EUIPO Trademark search API 1.1.0", acquisition_method: "direct_api" });
    expect(Date.parse(provenance.fetched_at)).not.toBeNaN();
    expect(outcomeFromOutput(SLUG, output)).toMatchObject({ success: true, billable: true });
  });

  it("says exactly what was searched", async () => {
    answers = [() => page([named("Dogma", { niceClasses: [25, 28], applicants: [{ office: "EM", identifier: "1", name: "Example GmbH" }] })], { size: 40 })];
    const { output } = await exec({ query: "  dog ", owner: "Example", nice_class: "25", status: "registered", limit: 40 });
    const query = "wordMarkSpecification.verbalElement==*dog* and applicants.name==*Example* and niceClasses=all=(25) and status==REGISTERED";
    expect(params(requests[0]).get("query")).toBe(query);
    expect(output.searched).toEqual({
      name: "dog", match: "contains", number: null, owner: "Example", nice_class: 25, status: "REGISTERED", limit: 40,
      register_query: query, order: "newest application date first, as asked of EUIPO",
    });
    expect(output.summary).toBe('Searched for names that contain "dog", with an owner whose name contains "Example", with Nice class 25, with status REGISTERED. EUIPO counts 1 matching trade mark; all are shown. EUIPO gives an owner only once the basic application fee is paid, and can leave parts of a record out, so trade marks of this owner can be absent here, new applications above all.');
  });

  it("match exact sends no wildcard", async () => {
    const { output } = await exec({ query: "White wine", match: "Exact" });
    expect((output.searched as Item).register_query).toBe('wordMarkSpecification.verbalElement=="White wine"');
    expect(output.summary).toContain('names that are exactly "White wine"');
  });

  it("quotes what the query language reserves, so a name cannot change the search", () => {
    const q = (query: string) => rsql(readSearch({ query, match: "exact" }));
    expect(q('a" or status==EXPIRED or "')).toBe('wordMarkSpecification.verbalElement=="a\\" or status==EXPIRED or \\""');
    expect(q("back\\slash")).toBe('wordMarkSpecification.verbalElement=="back\\\\slash"');
    expect(q("a;b")).toBe('wordMarkSpecification.verbalElement=="a;b"');
    expect(q("L'Oréal")).toBe('wordMarkSpecification.verbalElement=="L\'Oréal"');
    expect(q("Köln")).toBe("wordMarkSpecification.verbalElement==Köln");
  });

  it("a sign that means something in an address stays part of the name", async () => {
    answers = [() => page([named("Johnson & Johnson")])];
    await exec({ query: "Johnson & Johnson", match: "exact" });
    expect(params(requests[0]).get("query")).toBe('wordMarkSpecification.verbalElement=="Johnson & Johnson"');
    expect([...params(requests[0]).keys()]).toEqual(["query", "page", "size", "sort"]);
  });

  it.each([
    ["a zero-width space", "Nike\u200b", "Nike"],
    ["a soft hyphen", "Ni\u00adke", "Nike"],
    ["a text-direction mark", "\u200eNike", "Nike"],
    ["a word joiner", "Ni\u2060ke", "Nike"],
    ["a byte-order mark", "\ufeffNi\ufeffke", "Nike"],
    ["a variation selector", "Nike\ufe0f", "Nike"],
    ["a joiner between two spaces", "White \u200b wine", "White wine"],
    ["an accent typed as a character of its own", "Ko\u0308ln", "K\u00f6ln"],
    ["the same with something unseen between", "Ko\u200d\u0308ln", "K\u00f6ln"],
    ["full-width letters", "\uff2e\uff49\uff4b\uff45", "Nike"],
    ["joined letters, as copied from a PDF", "\ufb01nca", "finca"],
    ["full-width letters with an accent of its own", "\uff4bo\u0308ln", "k\u00f6ln"],
    ["a dash that does not break", "Coca\u2011Cola", "Coca-Cola"],
    ["a long dash", "Coca\u2013Cola", "Coca-Cola"],
    ["a minus sign", "Coca\u2212Cola", "Coca-Cola"],
    ["three dots in one", "Wait\u2026now", "Wait...now"],
    ["a Roman numeral in one character", "Rocky\u216b", "RockyXII"],
    ["raised and lowered digits", "H\u2082O\u00b2", "H2O2"],
    ["a fraction in one character", "Size\u00bd", "Size1/2"],
    ["a fraction after a number", "Size 3\u00bd", "Size 3 1/2"],
  ])("%s does not reach the register, and the answer shows what was searched", async (_what, typed, searched) => {
    answers = [() => page([], { totalPages: 0 })];
    const { output } = await exec({ query: typed, owner: typed });
    const written = searched.includes(" ") ? `"*${searched}*"` : `*${searched}*`;
    expect(params(requests[0]).get("query")).toBe(`wordMarkSpecification.verbalElement==${written} and applicants.name==${written}`);
    expect(output.searched).toMatchObject({ name: searched, owner: searched });
    expect(output.summary).toContain(`names that contain "${searched}", with an owner whose name contains "${searched}"`);
  });

  it.each(["\u2019", "\u2018", "\u201a", "\u201b", "\u2032", "\u2035", "\u00b4", "`", "\u02b9", "\u02bb", "\u02bc", "\uff07"])("the apostrophe %s is searched as the one on a keyboard, for name and owner", (sign) => {
    expect(readSearch({ query: `L${sign}Or\u00e9al`, owner: `L${sign}Or\u00e9al` })).toMatchObject({ name: "L'Or\u00e9al", owner: "L'Or\u00e9al" });
  });

  it.each(["\u201c", "\u201d", "\u201e", "\u201f", "\u2033", "\uff02"])("the quote %s is searched as the one on a keyboard", (sign) => {
    expect(readSearch({ query: `the ${sign}Best` }).name).toBe('the "Best');
  });

  it("a record that the register writes with a curly apostrophe is the one asked for", async () => {
    answers = [() => page([named("L\u2019OR\u00c9AL")])];
    expect((await exec({ query: "L'Or\u00e9al", match: "exact" })).output).toMatchObject({ result: "found", total_results: 1 });
  });

  it("keeps the letters of the European Union's alphabets", () => {
    for (const query of ["ΑΘΗΝΑ", "Българско вино", "Łódź", "Straße", "1ª Clase", "20° Ost", "Nike Νίκη", "Alpha-Ωμέγα", "μTorrent"]) expect(readSearch({ query }).name).toBe(query);
    // EUIPO's description limits the words of a mark, not an owner's name.
    expect(readSearch({ query: "Nike", owner: "\u8010\u514b" }).owner).toBe("\u8010\u514b");
  });

  it("says when the list was cut and how many matched", async () => {
    const items = Array.from({ length: 10 }, (_, i) => named(`Dog ${i}`, { applicationNumber: `01800000${i}` }));
    answers = [() => page(items, { size: 10, totalElements: 812, totalPages: 82 })];
    const { output } = await exec({ query: "dog", limit: 3 });
    // EUIPO's smallest page is 10; the caller still gets the 3 asked for.
    expect(params(requests[0]).get("size")).toBe("10");
    expect(output).toMatchObject({ total_results: 812, returned: 3, truncated: true });
    expect((output.trademarks as Item[]).map((t) => t.number)).toEqual(["018000000", "018000001", "018000002"]);
    expect(output.summary).toContain("EUIPO counts 812 matching trade marks; 3 of them are shown.");
  });

  it("says so too when EUIPO's page held them all and the caller asked for fewer", async () => {
    answers = [() => page(Array.from({ length: 7 }, (_, i) => named(`Dog ${i}`, { applicationNumber: `01800000${i}` })), { size: 10 })];
    const { output } = await exec({ query: "dog", limit: 3 });
    expect(output).toMatchObject({ total_results: 7, returned: 3, truncated: true });
    expect(output.summary).toContain("EUIPO counts 7 matching trade marks; 3 of them are shown.");
  });

  it("whenever an owner is asked for, says why a trade mark of that owner can be absent", async () => {
    const why = "EUIPO gives an owner only once the basic application fee is paid";
    answers = [() => page([mark()]), () => page([]), () => page([])];
    expect((await exec({ query: "wine", owner: "Example" })).output.summary).toContain(why);
    expect((await exec({ query: "wine", owner: "Example" })).output).toMatchObject({ result: "none", summary: expect.stringContaining(why) });
    expect((await exec({ query: "wine" })).output.summary).not.toContain(why);
  });

  it("[not-found] says none only on the register's own count of 0", async () => {
    answers = [() => page([], { totalPages: 0 })];
    const { output } = await exec({ query: "zzqx" });
    expect(output).toMatchObject({ result: "none", total_results: 0, returned: 0, truncated: false, trademarks: [], notice: NOTICE });
    expect(output.summary).toBe('Searched for names that contain "zzqx". EUIPO\'s answer: no trade mark matches. The search may treat accented and plain letters (é and e) as different: try both spellings.');
    expect(outcomeFromOutput(SLUG, output)).toMatchObject({ billable: true });
  });

  it("every none for a name says that accents may count, and no other answer does", async () => {
    const accents = "try both spellings";
    answers = [() => page([])];
    for (const input of [{ query: "Caf\u00e9" }, { query: "Cafe", match: "exact" }, { query: "Cafe", owner: "Example" }]) expect((await exec(input)).output.summary).toContain(accents);
    expect((await exec({ number: "000984401" })).output.summary).not.toContain(accents);
    answers = [() => page([mark()])];
    expect((await exec({ query: "wine" })).output.summary).not.toContain(accents);
  });

  it("says how many of the shown trade marks do not hold the text searched, where EUIPO matched on something else", async () => {
    const owned = (name: string | null, change: Item = {}) => mark({ applicants: [{ office: "EM", identifier: "1", ...(name ? { name } : {}) }], ...change });
    const summary = async (input: Item, ...items: Item[]) => {
      answers = [() => page(items)];
      return (await exec(input)).output.summary;
    };
    expect(await summary({ query: "wine", owner: "Example" }, owned("Example SA"), owned("Other SA"), owned(null)))
      .toContain("EUIPO counts 3 matching trade marks; all are shown. In 2 of the 3 shown, the name or the owner's name as published does not hold the text searched; EUIPO counts them as matches.");
    expect(await summary({ query: "wine" }, mark(), named("Vin"))).toContain("In 1 of the 2 shown, the name as published does not hold the text searched;");
    expect(await summary({ query: "wine", owner: "Example" }, owned("Example SA"), owned("The Example Company"))).not.toContain("does not hold");
  });

  it("gives an owner's name where EUIPO gives one, and passes on no representative", async () => {
    answers = [() => page([mark({ applicants: [{ office: "EM", identifier: "1", name: "Example GmbH" }], representatives: [{ office: "EM", identifier: "2", name: "Example Agent" }], applicantReference: "private-ref" })])];
    const { output } = await exec({ query: "wine" });
    expect((output.trademarks as Item[])[0].owners).toEqual([{ name: "Example GmbH", euipo_id: "1" }]);
    expect(JSON.stringify(output)).not.toMatch(/Example Agent|private-ref/);
  });

  it("gives no view on whether a name is free", async () => {
    const { output } = await exec({ query: "wine" });
    expect(output.notice).toMatch(/not a view on whether a name is free to use .* conflicts with another mark/);
    expect(Object.keys(output).join(" ")).not.toMatch(/available|conflict|similar|risk/);
  });
});

describe("a search by number", () => {
  it("[success] finds the one trade mark", async () => {
    answers = [() => page([mark()])];
    const { output } = await exec({ number: "000984401" });
    expect(params(requests[0]).get("query")).toBe("applicationNumber==000984401");
    expect(output).toMatchObject({ result: "found", total_results: 1, summary: "Searched for the trade mark number 000984401. EUIPO counts 1 matching trade mark; all are shown." });
  });

  it("the manifest's example is what the tool returns for EUIPO's published example", async () => {
    const manifest = yaml.load(readFileSync(new URL("../../../../manifests/eu-trademark-search.yaml", import.meta.url), "utf8")) as any;
    const { output } = await exec({ number: "000984401" });
    expect(manifest.output_schema.example).toEqual(output);
    expect(Object.keys(manifest.output_field_reliability)).toEqual(Object.keys(output));
    expect(manifest.input_schema.properties.status.enum).toEqual([...STATUSES]);
  });

  it("accepts an international registration, in either case", async () => {
    answers = [() => page([mark({ applicationNumber: "W01234567A", markBasis: "INTERNATIONAL_TRADEMARK", designationDate: "2014-11-05" })])];
    const { output } = await exec({ number: "w01234567a" });
    expect((output.trademarks as Item[])[0]).toMatchObject({ number: "W01234567A", designation_date: "2014-11-05" });
  });

  it("an international number without its letter that is not in the register gets a hint, not only none", async () => {
    answers = [() => page([])];
    expect((await exec({ number: "W00843427" })).output).toMatchObject({ result: "none", summary: expect.stringContaining("have a letter after the 8 digits (W00843427A)") });
    expect((await exec({ number: "W00843427A" })).output.summary).not.toContain("a letter after");
  });

  it("[upstream-failure] an answer about another number is a register failure", async () => {
    answers = [() => page([mark({ applicationNumber: "000984402" })])];
    expect(outcomeFromError(await thrown(exec({ number: "000984401" })))).toMatchObject(theirs);
  });
});

describe("[bad-input] refused before anything is sent, unbilled", () => {
  it.each([
    [{}, /Provide 'query'/],
    [{ owner: "Example" }, /only narrow a search by name/],
    [{ query: "dog", number: "000984401" }, /'number' must be sent alone/],
    [{ number: "000984401", status: "REGISTERED" }, /'number' must be sent alone/],
    [{ number: "984401" }, /leading zeros: "000984401" for an EU trade mark, "W00984401" for an international registration\. They are different marks\./],
    [{ number: "W123" }, /9 digits .* or W, 8 digits and sometimes a last letter \(W00843427A\)/],
    [{ query: "\u8010\u514b" }, /Latin, Greek or Cyrillic/],
    [{ query: "Nike \u0646\u0627\u064a\u0643" }, /Latin, Greek or Cyrillic/],
    [{ query: "Route \u0666\u0666" }, /digits 0 to 9/],
    [{ query: "Nike\ue000" }, /that Unicode does not define/],
    [{ query: "Nike\u0378" }, /that Unicode does not define/],
    [{ query: "dog", owner: "Nike\ue000" }, /that Unicode does not define/],
    [{ query: "Nik\u0415" }, /each word uses one alphabet/],
    [{ query: "Air \u039dike" }, /each word uses one alphabet/],
    [{ query: "dog", owner: "Nik\u0415 GmbH" }, /each word uses one alphabet/],
    [{ query: "Nike\u00ae" }, /without signs such as/],
    [{ query: "Nike\u2122" }, /without signs such as/],
    [{ query: "Ni\uff0ake" }, /without an asterisk/],
    [{ query: "\u200b" }, /at least one letter or digit/],
    [{ query: "dog", owner: "\u200b" }, /at least one letter or digit/],
    [{ query: "d*g" }, /without an asterisk/],
    [{ query: "dog", owner: "*" }, /without an asterisk/],
    [{ query: "a\u0000b" }, /without control characters/],
    [{ query: "a\ud800b" }, /without control characters/],
    [{ query: "&!" }, /at least one letter or digit/],
    [{ query: ["dog"] }, /'query' must be text/],
    [{ query: "x".repeat(251) }, /at most 250 characters/],
    [{ query: "dog", nice_class: 46 }, /1 to 45/],
    [{ query: "dog", nice_class: "9,25" }, /one Nice class/],
    [{ query: "dog", status: "constructor" }, /'status' must be one of RECEIVED/],
    [{ query: "dog", match: "fuzzy" }, /'match' must be contains or exact/],
  ])("%j", async (input, message) => {
    const err = await thrown(exec(input as Item));
    expect(err.message).toMatch(message);
    expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "caller", counts_against_capability: false });
    expect(logins.length + requests.length).toBe(0);
  });

  it("measures a very long value before reading it", async () => {
    const started = Date.now();
    await thrown(exec({ query: "a ".repeat(2_000_000) }));
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("[upstream-failure] an answer that is not the documented one is never 'none' and never billed", () => {
  it.each<[string, Answer]>([
    ["an empty object", () => json({})],
    ["null", () => json(null)],
    ["a list without its count", () => json({ trademarks: [] })],
    ["a count that is text", () => page([], { totalElements: "0" })],
    ["a count with no records", () => page([], { totalElements: 5 })],
    ["records with a count of 0", () => page([mark()], { totalElements: 0 })],
    ["another page", () => page([mark()], { page: 1 })],
    ["another page size", () => page([mark()], { size: 10 })],
    ["no records on 3 pages", () => page([], { totalPages: 3 })],
    ["no records and no page count", () => page([], { totalPages: undefined })],
    ["a page count that is text", () => page([mark()], { totalPages: "1" })],
    ["a number in another form", () => page([mark({ applicationNumber: "984401" })])],
    ["a record without a number", () => page([mark({ applicationNumber: undefined })])],
    ["a record without a status", () => page([mark({ status: undefined })])],
    ["a class that does not exist", () => page([mark({ niceClasses: [0] })])],
    ["a date in another form", () => page([mark({ expiryDate: "10/02/2027" })])],
    ["applicants that are not a list", () => page([mark({ applicants: "Example" })])],
    ["names that do not hold the searched one", () => page([named("Something else")])],
    ["a web page", () => new Response("<html>sign in</html>", { status: 200 })],
    ["a redirect to EUIPO's error page", () => new Response(null, { status: 302, headers: { location: "https://euipo.europa.eu/error/revise.html" } })],
    ["the published 400", () => problem(400)],
    ["the published 404", () => problem(404)],
    ["the published 429", () => problem(429)],
    ["the published 500", () => problem(500)],
    ["a failed connection", () => { throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }); }],
    ["no answer in time", () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); }],
  ])("%s", async (_what, answer) => {
    answers = [answer];
    expect(outcomeFromError(await thrown(exec({ query: "wine" })))).toMatchObject({ failure_class: "provider_unavailable", ...theirs });
  });

  it("a record outside the asked class or status means the search was not applied", async () => {
    for (const input of [{ query: "wine", nice_class: 9 }, { query: "wine", status: "EXPIRED" }]) {
      expect(outcomeFromError(await thrown(exec(input)))).toMatchObject(theirs);
    }
  });

  it.each([
    ["one owner that is somebody else", "Example", [["Somebody Else"]], false],
    ["several owners, none of them the one asked for", "Example", [["Somebody Else"], ["Other GmbH", "Third SA"]], false],
    ["only one of the two words", "Example Foods", [["Example Tools"]], false],
    ["the owner asked for among others", "Example", [["Somebody Else"], ["Other GmbH", "Example GmbH"]], true],
    ["other case, accents and punctuation", "societe EXAMPLE, S.A.", [["Soci\u00e9t\u00e9 (Example) SA"]], true],
    ["one record that leaves its owner's name out", "Example", [["Somebody Else"], [null]], true],
    ["one record without any owner", "Example", [["Somebody Else"], []], true],
  ])("an answer to a search by owner: %s", async (_what, owner, names, good) => {
    answers = [() => page(names.map((n) => mark({ applicants: n.map((name) => ({ office: "EM", identifier: "1", ...(name ? { name } : {}) })) })))];
    const run = exec({ query: "wine", owner });
    if (good) expect((await run).output.result).toBe("found");
    else expect(outcomeFromError(await thrown(run))).toMatchObject(theirs);
  });

  it("match exact fails when no name is the searched one", async () => {
    answers = [() => page([named("White wines")])];
    expect(outcomeFromError(await thrown(exec({ query: "White wine", match: "exact" })))).toMatchObject(theirs);
  });

  it("does not mistake case, accents or spacing for another name", async () => {
    answers = [() => page([named("CAFÉ  Noir")])];
    expect((await exec({ query: "cafe noir" })).output.result).toBe("found");
    answers = [() => page([named("STRASSE")])];
    expect((await exec({ query: "straße", match: "exact" })).output.result).toBe("found");
  });

  it("follows no redirect, at login or in the search", async () => {
    await exec({ query: "wine" });
    expect([logins[0].init.redirect, requests[0].init.redirect]).toEqual(["manual", "manual"]);
  });
});

describe("the login", () => {
  it("sends the documented form, once for several calls", async () => {
    await Promise.all([exec({ query: "wine" }), exec({ query: "white" })]);
    await exec({ number: "000984401" });
    expect(logins).toHaveLength(1);
    expect(logins[0].url).toBe(LOGIN.production);
    expect(logins[0].init.headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
    expect(Object.fromEntries(new URLSearchParams(logins[0].init.body as string))).toEqual({
      client_id: ID, client_secret: SECRET, grant_type: "client_credentials", scope: "uid",
    });
  });

  it.each([
    ["the FAQ's 2 hours, though the reply says 8", 28800, 107, 109],
    ["a shorter life the reply gives", 600, 8, 10],
  ])("logs in again before the end of %s", async (_what, expires_in, good, spent) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    loginAnswers = [tokenReply("placeholder-token-1", { expires_in }), tokenReply("placeholder-token-2")];
    const start = Date.now();
    await exec({ query: "wine" });
    vi.setSystemTime(start + good * 60_000);
    await exec({ query: "wine" });
    expect(logins).toHaveLength(1);
    vi.setSystemTime(start + spent * 60_000);
    await exec({ query: "wine" });
    expect(logins).toHaveLength(2);
  });

  it("renews the token once on 401 and repeats the search", async () => {
    answers = [() => problem(401), () => page([mark()])];
    expect((await exec({ query: "wine" })).output.result).toBe("found");
    expect(requests.map((r) => r.init.headers.Authorization)).toEqual(["Bearer placeholder-token-1", "Bearer placeholder-token-2"]);
  });

  it("calls that meet the same 401 share one new login", async () => {
    answers = [() => problem(401), () => problem(401), () => page([mark()])];
    await Promise.all([exec({ query: "wine" }), exec({ query: "white" })]);
    expect(logins).toHaveLength(2);
  });

  it("a second 401 is our own access failing, after one renewal only", async () => {
    answers = [() => problem(401)];
    expect(outcomeFromError(await thrown(exec({ query: "wine" })))).toMatchObject({ ...ours, retryable: false });
    expect([logins.length, requests.length]).toEqual([2, 2]);
  });

  it("no subscription (403) is our own access failing, without a new login", async () => {
    answers = [() => json({ detail: "Not registered to plan." }, 403)];
    expect(outcomeFromError(await thrown(exec({ query: "wine" })))).toMatchObject(ours);
    expect(logins).toHaveLength(1);
  });

  it.each([400, 401, 403])("a refused login (%i) is ours, and is not tried again for five minutes", async (status) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    loginAnswers = [() => json({ error: "invalid_client" }, status), tokenReply("placeholder-token-1")];
    for (let i = 0; i < 3; i++) expect(outcomeFromError(await thrown(exec({ query: "wine" })))).toMatchObject(ours);
    expect([logins.length, requests.length]).toEqual([1, 0]);
    vi.setSystemTime(Date.now() + 5 * 60_000 + 1);
    expect((await exec({ query: "wine" })).output.result).toBe("found");
  });

  it.each<[string, Answer]>([
    ["is down", () => json({}, 503)],
    ["sends a redirect", () => new Response(null, { status: 307, headers: { location: "https://example.com/" } })],
    ["answers without a token", () => json(published.login)],
    ["answers with a token that is not one", tokenReply("two words")],
    ["answers with a web page", () => new Response("<html></html>")],
  ])("a login server that %s is EUIPO's failure, and the next call tries again", async (_what, answer) => {
    loginAnswers = [answer, tokenReply("placeholder-token-1")];
    expect(outcomeFromError(await thrown(exec({ query: "wine" })))).toMatchObject(theirs);
    expect(requests).toHaveLength(0);
    expect((await exec({ query: "wine" })).output.result).toBe("found");
  });
});

describe("a slow EUIPO", () => {
  /** Answers after `ms`, or fails when the request's own limit is reached first. */
  const slow = (ms: number, answer: Answer) => (init: RequestInit) => new Promise<Response>((resolve, reject) => {
    const timer = setTimeout(() => resolve(answer()), ms);
    init.signal?.addEventListener("abort", () => { clearTimeout(timer); reject(init.signal!.reason); });
  });
  /** Runs a search on a faked clock: how it ended, and after how many seconds. */
  async function timed(login: ReturnType<typeof slow>, search: ReturnType<typeof slow>) {
    vi.stubGlobal("fetch", vi.fn((_url: string, init: Sent["init"]) => (init.method === "POST" ? login(init) : search(init))));
    const began = Date.now();
    const ended = exec({ query: "wine" }).then(() => null, (e: Error) => e).then((err) => ({ err, seconds: Math.round((Date.now() - began) / 1000) }));
    await vi.advanceTimersByTimeAsync(120_000);
    return ended;
  }
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const c = new AbortController();
      setTimeout(() => c.abort(new DOMException("", "TimeoutError")), ms);
      return c.signal;
    });
  });
  afterEach(() => { vi.restoreAllMocks(); });
  const never = 100_000;
  const good = tokenReply("placeholder-token-1");

  it.each<[string, number, ReturnType<typeof slow>, ReturnType<typeof slow>]>([
    ["a login is given up after 8 seconds", 8, slow(never, good), slow(0, () => page([mark()]))],
    ["a search is given up after 12 seconds", 12, slow(0, good), slow(never, () => page([mark()]))],
    // 6 + 11 + 6 = 23 seconds: the second search has 2 left.
    ["the whole call is given up after 25, at the search", 25, slow(6_000, good), slow(11_000, () => problem(401))],
    // 7.8 + 11.8 = 19.6 seconds, and the second login would run to 27.4.
    ["the whole call is given up after 25, at the login", 25, slow(7_800, good), slow(11_800, () => problem(401))],
  ])("%s", async (_what, seconds, login, search) => {
    const { err, seconds: took } = await timed(login, search);
    expect(took).toBe(seconds);
    expect(err!.message).toContain("no answer in time");
    expect(outcomeFromError(err!)).toMatchObject({ ...theirs, retryable: true });
  });
});

describe("our own setup", () => {
  it.each([
    ["EUIPO_CLIENT_ID", ""],
    ["EUIPO_CLIENT_SECRET", " "],
    ["EUIPO_CLIENT_ID", "two words"],
    ["EUIPO_ENVIRONMENT", "live"],
  ])("%s = %j is a clear, unbilled failure of ours, and nothing is sent", async (name, value) => {
    vi.stubEnv(name, value);
    const err = await thrown(exec({ query: "wine" }));
    expect(err.message).toMatch(new RegExp(`not configured: ${name} .*Strale's own setup, not in your request`));
    if (value.trim()) expect(err.message).not.toContain(value);
    expect(outcomeFromError(err)).toMatchObject({ ...ours, retryable: false });
    expect(logins.length + requests.length).toBe(0);
  });

  it("uses the sandbox unless production is named, and marks its records as test data", async () => {
    vi.stubEnv("EUIPO_ENVIRONMENT", "");
    const { output, provenance } = await searchEuTrademarks({ query: "wine" });
    expect([logins[0].url, requests[0].url.split("?")[0]]).toEqual([LOGIN.sandbox, API.sandbox]);
    expect(output.test_data).toBe(SANDBOX_NOTE);
    expect(provenance.source).toContain("sandbox, test data");
  });

  it("the tool itself never answers from the sandbox", async () => {
    vi.stubEnv("EUIPO_ENVIRONMENT", "sandbox");
    const err = await thrown(exec({ query: "wine" }));
    expect(err.message).toContain("EUIPO_ENVIRONMENT is not production");
    expect(outcomeFromError(err)).toMatchObject(ours);
    expect(logins.length + requests.length).toBe(0);
  });
});

describe("no key, token or login reply gets out", () => {
  // JSON.parse quotes the first ten characters of what it cannot read.
  const SECRETS = /placeholde/;
  /** Everything an error or a log line could show, its cause and stack included. */
  const all = (v: unknown): string => (v instanceof Error
    ? [v.message, v.stack, all(v.cause), JSON.stringify(v)].join(" ")
    : Array.isArray(v) ? v.map(all).join(" ") : typeof v === "object" && v !== null ? Object.values(v).map(all).join(" ") : String(v));
  const leak = () => { throw Object.assign(new TypeError(`bad header Bearer placeholder-token-1 ${SECRET}`), { cause: new Error(ID) }); };

  it.each<[string, Answer | null, Answer | null]>([
    ["a refused login that repeats the keys", () => json({ error: `${ID} ${SECRET}` }, 401), null],
    ["a login reply that is not JSON", () => new Response("placeholder-token-1 is not JSON"), null],
    ["a login that fails with the keys in the error", leak, null],
    ["a search that fails with the token in the error", null, leak],
    ["a search that answers with the token", null, () => new Response("placeholder-token-1 <html>")],
    ["access refused twice", null, () => json({ detail: "placeholder-token-1" }, 401)],
    ["no subscription", null, () => json({ detail: ID }, 403)],
  ])("%s", async (_what, loginAnswer, answer) => {
    if (loginAnswer) loginAnswers = [loginAnswer];
    if (answer) answers = [answer];
    const err = await thrown(exec({ query: "wine" }));
    expect(all(err)).not.toMatch(SECRETS);
    expect(all(logged)).not.toMatch(SECRETS);
  });

  it("nor with a good answer", async () => {
    expect(all(await exec({ query: "wine" }))).not.toMatch(SECRETS);
    expect(logged).toEqual([]);
  });
});

describe("it stays off sale", () => {
  it("is on the DEACTIVATED list, and its source is on record but not probed", () => {
    expect(getDeactivatedCapabilities().get(SLUG)).toMatch(/DQ-42/);
    expect(PROVIDERS.find((p) => p.name === "euipo")).toMatchObject({ held: true, credentialsRequired: true, healthProbe: { skipAuth: true } });
    expect(getActiveProviders().map((p) => p.name)).not.toContain("euipo");
  });

  it("the terms record does not read as a permission to resell", () => {
    const records = VENDOR_TERMS_RECORDS.filter((r) => r.capabilities.includes(SLUG));
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ resale: "unverified", decision_ref: expect.stringContaining("DQ-42") });
    expect(records[0].deciding_quote).toBeUndefined();
  });
});
