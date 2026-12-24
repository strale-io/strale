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
    answers = [() => page([named("Dogma", { niceClasses: [25, 28] })], { size: 40 })];
    const { output } = await exec({ query: "  dog ", owner: "Example", nice_class: "25", status: "registered", limit: 40 });
    const query = "wordMarkSpecification.verbalElement==*dog* and applicants.name==*Example* and niceClasses=all=(25) and status==REGISTERED";
    expect(params(requests[0]).get("query")).toBe(query);
    expect(output.searched).toEqual({
      name: "dog", match: "contains", number: null, owner: "Example", nice_class: 25, status: "REGISTERED", limit: 40,
      register_query: query, order: "newest application date first, as asked of EUIPO",
    });
    expect(output.summary).toBe('Searched for names that contain "dog", with an owner whose name contains "Example", with Nice class 25, with status REGISTERED. EUIPO counts 1 matching trade mark; all are shown.');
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
    expect(q("Köln")).toBe("wordMarkSpecification.verbalElement==Köln");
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

  it("[not-found] says none only on the register's own count of 0", async () => {
    answers = [() => page([], { totalPages: 0 })];
    const { output } = await exec({ query: "zzqx" });
    expect(output).toMatchObject({ result: "none", total_results: 0, returned: 0, truncated: false, trademarks: [], notice: NOTICE });
    expect(output.summary).toBe('Searched for names that contain "zzqx". EUIPO\'s answer: no trade mark matches.');
    expect(outcomeFromOutput(SLUG, output)).toMatchObject({ billable: true });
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
    [{ number: "984401" }, /leading zeros: "000984401"/],
    [{ number: "W123" }, /9 digits/],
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

  it("match exact fails when no name is the searched one", async () => {
    answers = [() => page([named("White wines")])];
    expect(outcomeFromError(await thrown(exec({ query: "White wine", match: "exact" })))).toMatchObject(theirs);
  });

  it("does not mistake case, accents or spacing for another name", async () => {
    answers = [() => page([named("CAFÉ  Noir")])];
    expect((await exec({ query: "cafe noir" })).output.result).toBe("found");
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

  it("a refused login is ours, and is not tried again for five minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    loginAnswers = [() => json({ error: "invalid_client" }, 401), tokenReply("placeholder-token-1")];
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
