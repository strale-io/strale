/**
 * us-bank-check against institution records recorded from FDIC BankFind on
 * 2026-12-23 (no network).
 *
 * The stub below applies the tool's own `filters` expression to those records,
 * so a search expression that misses a bank fails here. Facts asserted about
 * banks (which failed, when, and who took over) are public history and were
 * not copied from the API: Silicon Valley Bank and First Republic failed in
 * 2023, Wachovia merged into Wells Fargo in March 2010.
 */
import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./us-bank-check.js";
import { getExecutor } from "./index.js";
import { ATTRIBUTION, CREDIT_UNION_NOTE, isoDate, onlyMatch, readQuery, readStanding } from "./us-bank-check.js";
import { NAME_FIELDS, compareNames, readBankName, searchFilter, shortWordFilter, tradeName } from "./lib/fdic-names.js";
import { outcomeFromError } from "../lib/execution-outcome.js";

type Row = Record<string, any>;
const recorded = JSON.parse(readFileSync(new URL("./__fixtures__/us-bank-check.live.json", import.meta.url), "utf8")) as {
  institutions: Row[];
};
/** A full page of a name that is in 6,300 records. */
const tooMany = () => reply(Array.from({ length: 2000 }, (_, i) => ({ ...cert(628), CERT: 100000 + i })), 6300);
const cert = (n: number): Row => ({ ...recorded.institutions.find((r) => r.CERT === n)! });

/** The part of BankFind's filter language the tool uses. */
function matches(filter: string, row: Row): boolean {
  if (filter.endsWith(" AND ACTIVE:1")) return row.ACTIVE === 1 && matches(filter.slice(1, -" AND ACTIVE:1".length - 1), row);
  const state = / AND \(STALP:([A-Z]{2}) OR ACTIVE:1\)$/.exec(filter);
  if (state) return (row.STALP === state[1] || row.ACTIVE === 1) && matches(filter.slice(1, state.index - 1), row);
  const certs = /^CERT:\(([\d OR]+)\)$/.exec(filter);
  if (certs) return certs[1].split(" OR ").map(Number).includes(row.CERT);
  return filter.split(" OR ").some((group) =>
    group.slice(1, -1).split(" AND ").every((term) => {
      const [, field, pattern] = /^(\w+):\/(.*)\/$/.exec(term)!;
      return row[field] !== undefined && new RegExp(`^${pattern}$`).test(row[field]);
    }),
  );
}

const calls: URL[] = [];
const signals: unknown[] = [];
let banks: Row[] = [];
let intercept: ((url: URL, n: number) => Response | Error | null) | null = null;

const reply = (rows: Row[], total = rows.length) =>
  new Response(JSON.stringify({ meta: { total }, data: rows.map((data) => ({ data, score: 0 })), totals: { count: total } }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T12:00:00Z") });
  banks = recorded.institutions;
  intercept = null;
  calls.length = 0;
  signals.length = 0;
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    signals.push(init?.signal);
    const url = new URL(String(input));
    calls.push(url);
    const other = intercept?.(url, calls.length);
    if (other instanceof Error) throw other;
    if (other) return other;
    const found = banks.filter((r) => matches(url.searchParams.get("filters")!, r));
    return reply(found.slice(0, Number(url.searchParams.get("limit"))), found.length);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function run(input: Record<string, unknown>) {
  return (await getExecutor("us-bank-check")!(input)) as { output: Record<string, any>; provenance: Record<string, any> };
}
const failure = async (input: Record<string, unknown>) => {
  const err = await run(input).then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(Error);
  return { message: (err as Error).message, ...outcomeFromError(err) };
};
const certs = (o: Record<string, any>) => o.candidates.map((c: Row) => c.certificate_number);

describe("us-bank-check by certificate number", () => {
  // The schema declares text, as one type: a list of types stops installed LangChain and CrewAI packages from loading.
  // A number is still read, so a caller who sends one is not refused.
  it("[success] reads a number and the same number as text alike", async () => {
    expect((await run({ certificate_number: "628" })).output).toEqual((await run({ certificate_number: 628 })).output);
  });

  it("[success] says an open bank is insured, and as of which date", async () => {
    const { output, provenance } = await run({ certificate_number: 628 });
    expect(output).toMatchObject({ result: "bank", fdic_insured: true, data_as_of: "2026-12-18", candidates: [], attribution: ATTRIBUTION });
    expect(output.bank).toMatchObject({
      certificate_number: 628,
      name: "JPMorgan Chase Bank, National Association",
      status: "insured",
      city: "Columbus",
      state: "OH",
      charter_class: "National bank",
      primary_regulator: "Office of the Comptroller of the Currency",
      insured_since: "1934-01-01",
      website: "www.jpmorganchase.com",
      foreign_bank_branch: false,
      ended: null,
    });
    expect(provenance.source).toContain("FDIC BankFind");
    expect(calls).toHaveLength(1);
    expect(calls[0].origin + calls[0].pathname).toBe("https://api.fdic.gov/banks/institutions");
  });

  it("[success] says a failed bank is not insured now, when it failed and who followed", async () => {
    const { output } = await run({ certificate_number: "FDIC 24735" });
    expect(output.fdic_insured).toBe(false);
    expect(output.bank).toMatchObject({
      name: "Silicon Valley Bank",
      status: "closed",
      ended: {
        date: "2023-03-10",
        how: "failed",
        successor: { certificate_number: 59331, fdic_insured: false },
        latest_successor: { certificate_number: 11063, name: "First-Citizens Bank & Trust Company", fdic_insured: true },
      },
    });
    expect(output.summary).toMatch(/closed on 2023-03-10: it failed/);
  });

  it("[success] says a merged bank is gone and names the bank it went into", async () => {
    const { output } = await run({ certificate_number: 33869 });
    expect(output.fdic_insured).toBe(false);
    expect(output.bank.ended).toEqual({
      date: "2010-03-20",
      how: "merged",
      fdic_term: "Merger - Without Assistance",
      successor: { certificate_number: 3511, name: "Wells Fargo Bank, National Association", fdic_insured: true },
      latest_successor: { certificate_number: 3511, name: "Wells Fargo Bank, National Association", fdic_insured: true },
    });
  });

  it("tells an open uninsured bank, ended insurance and an unexplained closing apart", async () => {
    const open = (await run({ certificate_number: 90709 })).output;
    expect(open).toMatchObject({ fdic_insured: false, bank: { status: "not_insured", insured_since: null, ended: null } });
    const dropped = (await run({ certificate_number: 24206 })).output;
    expect(dropped).toMatchObject({ fdic_insured: false, bank: { status: "insurance_ended", ended: { date: "2010-01-01", how: "insurance_ended" } } });
    const unexplained = (await run({ certificate_number: 58204 })).output;
    expect(unexplained).toMatchObject({ fdic_insured: false, bank: { status: "closed", ended: { how: "not_stated", fdic_term: null } } });
  });

  it("limits a foreign bank's record to its US branch", async () => {
    const { output } = await run({ certificate_number: 33648 });
    expect(output.bank.foreign_bank_branch).toBe(true);
    expect(output.summary).toMatch(/^The US branch of Bank of India is open and insured/);
    expect(output.notes.join(" ")).toMatch(/not the bank abroad/);
  });

  it("[not-found] an unknown number is no match, with no word on insurance", async () => {
    const { output } = await run({ certificate_number: 999999 });
    expect(output).toMatchObject({ result: "no_match", fdic_insured: null, bank: null, data_as_of: "2026-12-18" });
    expect(output.summary).not.toMatch(/insured/);
  });

  it("[upstream-failure] an empty reply is not an unknown number: the control bank must come back", async () => {
    intercept = () => reply([]);
    expect(await failure({ certificate_number: 24735 })).toMatchObject({ billable: false, fault: "provider" });
  });
});

describe("us-bank-check by name", () => {
  it.each(["JPMorgan Chase Bank", "J.P. Morgan Chase Bank, N.A.", "JP Morgan Chase Bank National Association", "the j p morgan chase bank"])(
    "[success] finds JPMorgan Chase Bank from %s, and mentions the bank with a longer name",
    async (bank_name) => {
      const { output } = await run({ bank_name });
      expect(output).toMatchObject({ result: "bank", fdic_insured: true, bank: { certificate_number: 628 } });
      expect(output.notes.join(" ")).toMatch(/longer or related/);
    },
  );

  it("never picks between a failed bank and the living bank that uses its name", async () => {
    const { output } = await run({ bank_name: "Silicon Valley Bank" });
    expect(output).toMatchObject({ result: "candidates", fdic_insured: null, bank: null });
    expect(output.candidates[0]).toMatchObject({ certificate_number: 11063, status: "insured", matched_on: "trade_name" });
    expect(output.candidates[1]).toMatchObject({ certificate_number: 24735, status: "closed", how_it_ended: "failed", matched_on: "legal_name", match: "exact" });
    expect(output.summary).toMatch(/One insured bank has this name or nearly so: First-Citizens Bank & Trust Company \(trade name Silicon Valley Bank\), certificate 11063, head office in NC\./);
  });

  it("never picks between banks of the same name, open or closed", async () => {
    const { output } = await run({ bank_name: "Signature Bank" });
    expect(output).toMatchObject({ result: "candidates", fdic_insured: null });
    expect(certs(output)).toContain(57053);
    expect(output.candidates.filter((c: Row) => c.match === "exact" && c.matched_on === "legal_name").length).toBeGreaterThan(1);
  });

  it("lists a bank known by a trade name or initials instead of missing it", async () => {
    expect(certs((await run({ bank_name: "M&T Bank" })).output)).toEqual([588, 34069]);
    expect(certs((await run({ bank_name: "Chase Bank" })).output)).toContain(628);
    expect(certs((await run({ bank_name: "U.S. Bank" })).output)[0]).toBe(6548);
    expect((await run({ bank_name: "Sun Trust" })).output.candidates.map((c: Row) => c.name)).toContain("SunTrust Bank");
    expect((await run({ bank_name: "Truist" })).output).toMatchObject({ result: "candidates", candidates_total: 1 });
  });

  it("uses the state to choose, and says so when the head office is elsewhere", async () => {
    const elsewhere = (await run({ bank_name: "JPMorgan Chase Bank", state: "ny" })).output;
    expect(elsewhere).toMatchObject({ result: "candidates", fdic_insured: null });
    expect(elsewhere.summary).toMatch(/none with a head office in NY/);
    expect(certs(elsewhere)[0]).toBe(628);
    const right = (await run({ bank_name: "JPMorgan Chase Bank", state: "OH" })).output;
    expect(right).toMatchObject({ result: "bank", bank: { certificate_number: 628 } });
  });

  it.each([
    // The state holds only a closed charter; the insured bank has its head office elsewhere.
    ["PNC Bank, N.A.", "PA", 7944, 6384, "DE"],
    ["PNC Bank", "PA", 7944, 6384, "DE"],
    ["Silicon Valley Bank", "CA", 24735, 11063, "NC"],
    ["Synergy Bank, S.S.B.", "TX", 34669, 34978, "LA"],
    ["Synergy Bank, S.S.B.", undefined, 34669, 34978, "LA"],
    ["Synergy Bank", "NJ", 34851, 34978, "LA"],
  ])("never says no about %s in %s while an insured bank has the name", async (bank_name, state, closed, insured, home) => {
    const { output } = await run({ bank_name, state });
    expect(output).toMatchObject({ result: "candidates", fdic_insured: null, bank: null });
    expect(output.candidates[0]).toMatchObject({ certificate_number: insured, status: "insured", state: home });
    expect(certs(output)).toContain(closed);
    expect(output.summary).toMatch(new RegExp(`certificate ${insured}, head office in ${home}`));
  });

  it("still says no about a closed bank when no insured bank has its name", async () => {
    banks = recorded.institutions.filter((r) => r.CERT !== 34978);
    const { output } = await run({ bank_name: "Synergy Bank", state: "NJ" });
    expect(output).toMatchObject({ result: "bank", fdic_insured: false, bank: { certificate_number: 34851 } });
    expect(output.notes[0]).toBe("This is the only institution with its head office in NJ with exactly this name. One other institution has the same or nearly the same name (0 insured now). Its successor Flagstar Bank, National Association (certificate 32541, head office in NY) is insured. Compare the city and state.");
  });

  it("names the successor that carries a closed bank's name", async () => {
    const { output } = await run({ certificate_number: 7944 });
    expect(output.fdic_insured).toBe(false);
    expect(output.summary).toMatch(/closed on 1996-09-06.*Its successor PNC Bank, National Association \(certificate 6384, head office in DE\) goes by the same or nearly the same name and is insured\.$/);
    expect((await run({ certificate_number: 24735 })).output.summary).toMatch(/Its successor First-Citizens Bank & Trust Company \(certificate 11063/);
    expect((await run({ certificate_number: 32633 })).output.summary).toMatch(/Its successor JPMorgan Chase Bank, National Association \(certificate 628, head office in OH\) is insured\.$/);
  });

  it("names no successor as insured that has closed too", async () => {
    banks = recorded.institutions.map((r) => (r.CERT === 6384 ? { ...r, ACTIVE: 0, INACTIVE: 1, INSDIF: 0, INSAGNT1: "NONE", ENDEFYMD: "01/02/2026", CHANGEC1: 223 } : r));
    const { output } = await run({ certificate_number: 7944 });
    expect(output.bank.ended.latest_successor).toEqual({ certificate_number: 6384, name: "PNC Bank, National Association", fdic_insured: false });
    expect(output.summary).not.toMatch(/Its successor|is insured/);
  });

  it.each([
    // An old closed charter has exactly the short name; the insured bank has a longer one, or uses it as a trade name.
    ["Stockman Bank", undefined, 349, 16191, /No insured bank has exactly this name, but one insured bank has a longer or related name: Stockman Bank of Montana, certificate 16191, head office in MT\./],
    ["Stockman Bank", "MT", 349, 16191, /Stockman Bank of Montana, certificate 16191/],
    ["Beacon Bank", undefined, 10581, 17798, /Beacon Bank and Trust, certificate 17798, head office in MA/],
    ["Beacon Bank", "MN", 10581, 17798, /1 with a head office in MN\. No insured bank has exactly this name, but one insured bank has a longer or related name: Beacon Bank and Trust, certificate 17798/],
    ["Amegy Bank", undefined, 24107, 2270, /Zions Bancorporation, N\.A\. \(trade name Amegy Bank of Texas\), certificate 2270, head office in UT/],
    ["United Banking Company", "GA", 20701, 172, /United Bank, certificate 172, head office in GA/],
  ])("does not say no about %s (%s): a closed charter has the name, an insured bank a longer one", async (bank_name, state, closed, insured, said) => {
    const { output } = await run({ bank_name, state });
    expect(output).toMatchObject({ result: "candidates", fdic_insured: null, bank: null });
    expect(output.candidates[0]).toMatchObject({ certificate_number: insured, status: "insured" });
    expect(certs(output)).toContain(closed);
    expect(output.summary).toMatch(said);
  });

  it("finds a bank of initials by its short name with Banking in it", async () => {
    expect(certs((await run({ bank_name: "M&T Banking Company" })).output)).toContain(588);
    // A closed bank is only found by the first search, which must take the two words for one.
    banks = [cert(628), { ...cert(349), NAME: "PB&T Bank" }];
    expect(certs((await run({ bank_name: "PB&T Banking Company" })).output)).toEqual([349]);
  });

  it("looks for the initials in every open bank before it says no about a closed one", async () => {
    // Certificate 34605, U.S. National Bank, closed; U.S. Bank National Association is the insured one.
    banks = [...recorded.institutions, { ...cert(349), CERT: 34605, NAME: "U.S. National Bank", STALP: "OK" }];
    const { output } = await run({ bank_name: "U.S. National Bank" });
    expect(output).toMatchObject({ result: "candidates", fdic_insured: null });
    expect(certs(output)).toEqual(expect.arrayContaining([6548, 34605]));
    expect(certs(output)[0]).toBe(6548);
    expect(calls).toHaveLength(2);
    calls.length = 0;
    banks = banks.filter((r) => r.CERT !== 6548);
    expect((await run({ bank_name: "U.S. National Bank" })).output).toMatchObject({ result: "bank", fdic_insured: false, bank: { certificate_number: 34605 } });
    expect(calls).toHaveLength(3);
  });

  it("names the insured successor next to a count of closed namesakes", async () => {
    const { output } = await run({ bank_name: "Eastern Bank and Trust Company" });
    expect(output).toMatchObject({ result: "bank", fdic_insured: false, bank: { certificate_number: 28 } });
    expect(output.summary).toMatch(/Its successor Eastern Bank \(certificate 32773, head office in MA\) is insured\./);
    banks = [...recorded.institutions, { ...cert(28), CERT: 70001, NAME: "Eastern Bank and Trust Company of Lynn" }];
    const { notes } = (await run({ bank_name: "Eastern Bank and Trust Company" })).output;
    expect(notes[0]).toMatch(/\(0 insured now\)\. Its successor Eastern Bank \(certificate 32773, head office in MA\) is insured\./);
  });

  it("keeps the closed bank with exactly the name in a list cut at 25 insured ones", async () => {
    banks = [cert(628), cert(349), ...Array.from({ length: 40 }, (_, i) => ({ ...cert(16191), CERT: 70000 + i, NAME: `Stockman Bank of Town ${i}` }))];
    const { output } = await run({ bank_name: "Stockman Bank" });
    expect(output).toMatchObject({ candidates_total: 41, candidates_truncated: true });
    expect(output.candidates.map((c: Row) => c.status)).toEqual([...Array(24).fill("insured"), "closed"]);
    expect(certs(output)[24]).toBe(349);
    expect(output.summary).toMatch(/\(25 are listed, insured ones first\)\. No insured bank has exactly this name, but 40 insured banks have a longer or related name, such as Stockman Bank of Town/);
  });

  it("picks an insured bank by state, and says how many share the name elsewhere", async () => {
    const { output } = await run({ bank_name: "Pinnacle Bank", state: "IA" });
    expect(output).toMatchObject({ result: "bank", fdic_insured: true, bank: { state: "IA" } });
    expect(output.notes[0]).toMatch(/^This is the only institution with its head office in IA with exactly this name\. \d+ other institutions have the same or nearly the same name \([1-9]\d* insured now\)\./);
  });

  it("shows the bank with the exact name although the state only has a longer one", async () => {
    const { output } = await run({ bank_name: "JPMorgan Chase Bank", state: "MI" });
    expect(output).toMatchObject({ result: "candidates", fdic_insured: null });
    expect(certs(output)).toEqual([628, 21761]);
    expect(output.summary).toMatch(/2 institutions are possible.*, 1 with a head office in MI\. One insured bank has this name or nearly so: JPMorgan Chase Bank, National Association, certificate 628, head office in OH\./);
  });

  it("caps the list and says how many there were", async () => {
    banks = [cert(628), ...Array.from({ length: 40 }, (_, i) => ({ ...cert(19525), CERT: 70000 + i, ASSET: i }))];
    const { output } = await run({ bank_name: "Mt. McKinley Bank" });
    expect(output).toMatchObject({ result: "candidates", candidates_total: 40, candidates_truncated: true });
    expect(output.candidates).toHaveLength(25);
    expect(certs(output)[0]).toBe(70039);
  });

  it("[not-found] an empty search is no match, never uninsured", async () => {
    const { output } = await run({ bank_name: "Zzqx Bank" });
    expect(output).toMatchObject({ result: "no_match", fdic_insured: null, bank: null, candidates: [], data_as_of: "2026-12-18" });
    expect(output.summary).toMatch(/No match found for "Zzqx Bank".*does not mean the bank is uninsured/);
    expect(output.notes).toContain(CREDIT_UNION_NOTE);
    expect(calls).toHaveLength(2);
  });

  it("[not-found] a credit union is told where its insurance comes from", async () => {
    const { output } = await run({ bank_name: "Navy Federal Credit Union" });
    expect(output).toMatchObject({ result: "no_match", fdic_insured: null });
    expect(output.summary).toMatch(/National Credit Union Administration/);
  });

  it("[upstream-failure] an empty search is not believed when the control bank is missing too", async () => {
    intercept = () => reply([]);
    expect(await failure({ bank_name: "Zzqx Bank" })).toMatchObject({ billable: false, fault: "provider" });
  });

  it("narrows a name that is too common by state, and refuses it without one", async () => {
    intercept = (_url, n) => (n === 1 ? tooMany() : null);
    const refused = await failure({ bank_name: "First Bank" });
    expect(refused).toMatchObject({ billable: false, fault: "caller" });
    expect(refused.message).toMatch(/'bank_name' must be more specific: 6300/);
    calls.length = 0;
    const { output } = await run({ bank_name: "First Bank", state: "WY" });
    expect(calls[1].searchParams.get("filters")).toMatch(/\) AND \(STALP:WY OR ACTIVE:1\)$/);
    expect(output.summary).toMatch(/with a head office in WY|among banks with their head office in WY and open banks in other states/);
  });

  it("gives no closed verdict from a search narrowed to a state while an open bank elsewhere has the name", async () => {
    intercept = (_url, n) => (n === 1 ? tooMany() : null);
    const { output } = await run({ bank_name: "PNC Bank, N.A.", state: "PA" });
    expect(output).toMatchObject({ result: "candidates", fdic_insured: null });
    expect(output.candidates[0].certificate_number).toBe(6384);
    calls.length = 0;
    banks = recorded.institutions.filter((r) => r.CERT !== 34978);
    const closed = (await run({ bank_name: "Synergy Bank", state: "NJ" })).output;
    expect(closed).toMatchObject({ result: "bank", fdic_insured: false });
    expect(closed.notes[0]).toMatch(/only institution with its head office in NJ with exactly this name.*Closed banks in other states were not searched/);
  });

  it("reads all ten former and all six trade names", async () => {
    banks = [cert(628), { ...cert(19525), PRIORNAME10: "Zebulon Trust Bank", TE06N529: "Quarrytown Bank" }];
    expect((await run({ bank_name: "Zebulon Trust Bank" })).output.candidates[0]).toMatchObject({ certificate_number: 19525, matched_on: "former_name" });
    expect((await run({ bank_name: "Quarrytown Bank" })).output.candidates[0]).toMatchObject({ certificate_number: 19525, matched_on: "trade_name" });
  });

  it("finds names of a number word or legal letters", async () => {
    banks = [cert(628), { ...cert(19525), CERT: 70001, NAME: "1st Bank Yuma" }, { ...cert(19525), CERT: 70002, NAME: "FirstBank Yuma" }, { ...cert(19525), CERT: 70003, NAME: "SSB Bank" }];
    expect(certs((await run({ bank_name: "FirstBank Yuma" })).output).sort()).toEqual([70001, 70002]);
    expect(certs((await run({ bank_name: "1stBank Yuma" })).output).sort()).toEqual([70001, 70002]);
    expect((await run({ bank_name: "SSB Bank" })).output.bank.certificate_number).toBe(70003);
  });
});

describe("us-bank-check when the source misbehaves", () => {
  const rows = (change: Row) => () => reply([cert(628), { ...cert(19525), ...change }].slice(change.CERT === 628 ? 1 : 0));
  it.each<[string, () => Response | Error]>([
    ["a network error", () => new TypeError("fetch failed")],
    ["HTTP 500", () => new Response("oops", { status: 500 })],
    ["HTTP 400", () => new Response("{}", { status: 400 })],
    ["HTTP 429", () => new Response("{}", { status: 429 })],
    ["a page instead of JSON", () => new Response("<html></html>")],
    ["another shape", () => new Response(JSON.stringify({ data: {} }))],
    ["an empty record", () => new Response(JSON.stringify({ meta: { total: 1 }, data: [null] }))],
    ["fewer records than it counts", () => reply([cert(628)], 2)],
    ["an unknown status", rows({ INSAGNT1: "XYZ" })],
    ["flags that contradict each other", rows({ ACTIVE: 1, INACTIVE: 1 })],
    ["an open bank with an end date", rows({ ENDEFYMD: "01/01/2026" })],
    ["no data date", rows({ RUNDATE: "" })],
    ["old data", rows({ RUNDATE: "10/01/2026" })],
    ["a record nobody asked for", rows({ CERT: 777 })],
    ["the bank asked for without the control bank", () => reply([cert(19525)])],
    ["a count above the numbers asked for", () => reply([cert(628), cert(19525)], 9)],
    ["more records than it counts", () => reply([cert(628), cert(19525)], 1)],
    ["one bank twice", () => reply([cert(628), cert(628)])],
    ["an endless reply", () => new Response(new ReadableStream({ pull: (c) => c.enqueue(new Uint8Array(1 << 20).fill(32)) }))],
    ["a record without a name", rows({ NAME: "" })],
  ])("[upstream-failure] %s is an unbilled failure of the source", async (_label, answer) => {
    intercept = answer;
    const f = await failure({ certificate_number: 19525 });
    expect(f).toMatchObject({ billable: false, fault: "provider" });
    expect(f.message).toMatch(/^Upstream unavailable/);
    expect(f.message).not.toMatch(/not found|invalid|missing|required/i);
  });

  it.each<[string, () => Response | Error]>([
    ["rows without a name field", () => reply([{ ...cert(628), NAME: undefined }])],
    ["rows that all belong to other banks", () => reply([cert(24735), cert(19525)])],
    ["the whole register", () => reply(Array.from({ length: 2000 }, (_, i) => ({ ...cert(19525), CERT: 100000 + i })), 27839)],
  ])("[upstream-failure] a name search that gets %s is an unbilled failure of the source", async (_label, answer) => {
    intercept = answer;
    expect(await failure({ bank_name: "JPMorgan Chase Bank" })).toMatchObject({ billable: false, fault: "provider" });
    expect(await failure({ bank_name: "Zzqx Bank" })).toMatchObject({ billable: false, fault: "provider" });
  });

  it("[upstream-failure] an empty search is not believed when the control brings another bank", async () => {
    intercept = (_url, n) => (n === 2 ? reply([cert(24735)]) : null);
    expect(await failure({ bank_name: "Zzqx Bank" })).toMatchObject({ billable: false, fault: "provider" });
  });

  it.each<[string, () => Response]>([
    ["fails", () => new Response("", { status: 503 })],
    ["comes back empty", () => reply([])],
    ["is old", () => reply([59331, 11063, 628].map((n) => ({ ...cert(n), RUNDATE: "10/01/2026" })))],
  ])("[upstream-failure] names no successor when that lookup %s", async (_label, answer) => {
    intercept = (_url, n) => (n === 2 ? answer() : null);
    expect(await failure({ certificate_number: 24735 })).toMatchObject({ billable: false, fault: "provider" });
  });

  it("gives the number alone of a successor that is not in the data", async () => {
    intercept = (_url, n) => (n === 2 ? reply([cert(628), cert(11063)]) : null);
    const { successor, latest_successor } = (await run({ certificate_number: 24735 })).output.bank.ended;
    expect(successor).toEqual({ certificate_number: 59331, name: null, fdic_insured: null });
    expect(latest_successor.fdic_insured).toBe(true);
  });

  it("puts one time limit, under the 15 seconds a paid call has, on all requests of a call", async () => {
    const limit = vi.spyOn(AbortSignal, "timeout");
    await run({ certificate_number: 24735 });
    expect(limit).toHaveBeenCalledTimes(1);
    expect(limit.mock.calls[0][0]).toBeLessThanOrEqual(13_000);
    expect(signals).toEqual([limit.mock.results[0].value, limit.mock.results[0].value]);
    limit.mockRestore();
  });
});

describe("us-bank-check input", () => {
  it.each([
    [{}],
    [{ certificate_number: 628, bank_name: "Chase" }],
    [{ certificate_number: "021000021" }],
    [{ certificate_number: "12A" }],
    [{ certificate_number: 0 }],
    [{ certificate_number: 1.5 }],
    [{ certificate_number: 628, state: "OH" }],
    [{ bank_name: 5 }],
    [{ bank_name: "The Bank" }],
    [{ bank_name: "&&" }],
    [{ bank_name: "www.chase.com" }],
    [{ bank_name: "x".repeat(121) }],
    [{ bank_name: "Chase", state: "Ohio" }],
    // Dropping these letters would answer about another bank.
    [{ bank_name: "Citibank (中国)" }],
    [{ bank_name: "中国银行" }],
    [{ bank_name: "Ситибанк" }],
    [{ bank_name: "Citibank Россия" }],
  ])("refuses %j as the caller's to fix, without a call", async (input) => {
    expect(await failure(input)).toMatchObject({ billable: false, fault: "caller" });
    expect(calls).toHaveLength(0);
  });

  it("lets nothing but letters and digits of the caller into the filter", () => {
    const q = readQuery({ bank_name: 'Chase*/ OR CERT:1) "Bank" \\' });
    const allowed = new Set(NAME_FIELDS);
    for (const [, field] of searchFilter(q.name!)!.matchAll(/(\w+):/g)) expect(allowed.has(field)).toBe(true);
    expect(searchFilter(q.name!)).not.toMatch(/CERT:|["\\]/);
  });
});

describe("bank names", () => {
  const same = (a: string, b: string) => compareNames(readBankName(a), readBankName(b));
  it.each([
    ["Farmers & Merchants Bank", "The Farmers and Merchants Bank"],
    ["Citizens Bank N.A.", "Citizens Bank, National Association"],
    ["Sun Trust Bank", "SunTrust Bank"],
    ["Peoples Bank", "People's Bank"],
    ["People’s Bank", "Peoples Bank"],
    ["Saint Louis Bank", "St. Louis Bank"],
    ["Mount McKinley Bank", "Mt. McKinley Bank"],
    ["1st Summit Bank", "First Summit Bank"],
    ["Banco Coöperativo", "Banco Cooperativo"],
    ["M & T Bank", "M and T Bank"],
    ["Bessemer Trust", "Bessemer Trust Company"],
    ["Bessemer Trust Co.", "Bessemer Trust Company"],
    ["Medford Co-op Bank", "Medford Co-Op Bank"],
  ])("%s is %s", (a, b) => expect(same(a, b)).toBe("exact"));

  it("keeps a legal ending the caller gave", () => {
    expect(same("Citizens Bank, N.A.", "Citizens Bank")).toBe("close");
    expect(same("Capital One, F.S.B.", "Capital One, National Association")).toBe("close");
  });

  it.each([
    ["Stockman", "Stockman Bank"],
    ["Stockman Bank", "Stockman"],
    ["Bank of Stockman", "Stockman"],
    ["United Banking Company", "United Bank"],
    ["United Bank", "United Banking Company"],
    ["Peoples Banking Company", "Peoples Bank"],
  ])("takes %s and %s for nearly the same: Bank and Banking tell no bank from another", (a, b) => expect(same(a, b)).toBe("close"));

  it("does not take a similar name for the same", () => {
    expect(same("JPMorgan Chase Bank", "JPMorgan Chase Bank, Dearborn")).toBe("contains");
    expect(same("Citizens Bank", "Citizens State Bank")).toBe("contains");
    expect(same("M&T", "Mt. Vernon Bank")).toBeNull();
    expect(same("Ally Bank", "Valley Bank")).toBeNull();
  });

  it("reads a trade name without its owner", () => {
    expect(tradeName('"Silicon Valley Bank, A division of First Citizens Bank and Trust Company"')).toBe("Silicon Valley Bank");
    expect(tradeName("State Bank of Spring Hill, a proud division of Kendall Bank")).toBe("State Bank of Spring Hill");
    expect(tradeName("Bank of America")).toBe("Bank of America");
  });

  it("keeps the filter short enough for the source, whatever the name", () => {
    for (const n of ["Manufacturers Traders Pennsylvania Community Savings Association of Philadelphia", "First National Trust Savings Bank", "A B C D E F G H I J K L M N O P Q R S T U V W X Y Z"]) {
      expect(encodeURIComponent(searchFilter(readBankName(n))!).length, n).toBeLessThan(7_500);
    }
    for (const n of ["A B C D E F G H I J K L M N O P Q R S T U V W X Y Z", "AB CD EF GH IJ KL MN Bank"]) {
      expect(encodeURIComponent(shortWordFilter(readBankName(n)) ?? "").length, n).toBeLessThan(7_500);
    }
  });

  it("gives no verdict when another record is as good or nearly so", () => {
    const wanted = readBankName("Chase");
    const m = (kind: any, closeness: any) => ({ row: {}, kind, closeness, heldName: "" });
    expect(onlyMatch(wanted, [m("legal_name", "exact"), m("legal_name", "contains")])).not.toBeNull();
    for (const near of [m("legal_name", "exact"), m("former_name", "exact"), m("trade_name", "close")]) {
      expect(onlyMatch(wanted, [m("legal_name", "exact"), near])).toBeNull();
    }
    expect(onlyMatch(wanted, [m("trade_name", "exact")])).toBeNull();
  });
});

describe("the manifest", () => {
  const manifest = yaml.load(readFileSync(new URL("../../../../manifests/us-bank-check.yaml", import.meta.url), "utf8")) as Row;

  it("lists the fields the tool returns, whatever the result", async () => {
    const fields = Object.keys(manifest.output_field_reliability);
    for (const input of [{ certificate_number: 628 }, { bank_name: "Silicon Valley Bank" }, { bank_name: "Zzqx Bank" }]) {
      expect(Object.keys((await run(input)).output)).toEqual(fields);
    }
  });

  it("shows the real answer as its example, and the known answer holds", async () => {
    const { input, expected_fields } = manifest.test_fixtures.known_answer;
    const { output } = await run(input);
    expect(output).toEqual(manifest.output_schema.example);
    for (const f of expected_fields.filter((e: Row) => e.operator === "equals")) {
      expect(f.field.split(".").reduce((o: any, k: string) => o[k], output), f.field).toBe(f.value);
    }
  });
});

describe("reading a record", () => {
  it("reads the FDIC's dates, and its 9999 as none", () => {
    expect(isoDate("03/10/2023")).toBe("2023-03-10");
    expect(isoDate("12/31/9999")).toBeNull();
    expect(isoDate("2023-03-10")).toBeNull();
  });
  it.each([
    [211, "failed", "Failure - Whole Institution"],
    [215, "failed", "Failure - Multiple Acquirer"],
    [230, "failed", "Closing - Failure Payoff"],
    [213, "resolved_with_government_assistance", "Merger - Assisted"],
    [216, "resolved_with_government_assistance", "Bridge Bank Resolution"],
    [217, "resolved_with_government_assistance", "Passthrough Receivership/Conservatorship Resolution"],
    [235, "resolved_with_government_assistance", "RTC Supervised Payoffs, Liquidations, and Closings"],
    [221, "merged", "Absorption - Without Assistance"],
    [222, "merged", "Consolidated - Without Assistance"],
    [223, "merged", "Merger - Without Assistance"],
    [224, "merged", "Affiliated Institution Merger (Corporate Reorganization)"],
    [225, "merged", "Partial Purchase & Assumption - Without Assistance"],
    [240, "closed_voluntarily", "Closing - Voluntary"],
    [999, "not_stated", null],
  ])("reads change code %i as %s", (code, how, fdic_term) => {
    expect(readStanding({ ...cert(24735), CHANGEC1: code })).toEqual({ status: "closed", ended: { date: "2023-03-10", how, fdic_term } });
  });
  it("gives every recorded institution a status", () => {
    for (const r of recorded.institutions) expect(() => readStanding(r)).not.toThrow();
  });
});
