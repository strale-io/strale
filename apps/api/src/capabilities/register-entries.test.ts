/**
 * A register can hold several entries under one company number: the company, its
 * branches and closed predecessors. The answer must be the company itself, and
 * a number that does not single one out must be refused, so nothing is charged.
 *
 * All fetches are stubbed; no network and no real keys.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { isCapabilityRefusal, refusalDetails } from "../lib/capability-refusal.js";
import { isUserInputError } from "../lib/circuit-breaker.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";
import "./slovak-company-data.js";
import "./greek-company-data.js";

beforeEach(() => vi.stubEnv("GEMI_API_KEY", "test"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function refusal(run: Promise<unknown>): Promise<Error> {
  const error = await run.then((r) => { throw new Error(`answered: ${JSON.stringify(r).slice(0, 200)}`); }, (e: Error) => e);
  expect(isCapabilityRefusal(error), error.message).toBe(true);
  expect(isCapabilityRefusal(error.message), "known as a refusal by its text alone").toBe(true);
  expect(isUserInputError(error.message)).toBe(true);
  return error;
}

describe("slovak-company-data", () => {
  const ICO = "00151653";
  interface Entry {
    id: number; name: string; number?: string; from?: string; ended?: string;
    /** Code of the register: 1 commercial, 2 trade licences, 7 civic associations, 18 bodies set up by law. */
    register?: string;
    /** [number, held from, held to]; the number asked for, from the start on, by default. */
    icos?: Array<[string, string, string?]>;
  }

  /** The search answer, as the register sends it: ended entries keep their last name, with an end date. */
  const hit = ({ id, name, number, from = "1994-04-01", ended, register = "1", icos = [[ICO, from]] }: Entry) => ({
    id,
    identifiers: icos.map(([value, validFrom, validTo]) => ({ value, validFrom, ...(validTo && { validTo }) })),
    fullNames: [{ value: "Earlier name", validFrom: "1900-01-01", validTo: from }, { value: name, validFrom: from, ...(ended && { validTo: ended }) }],
    addresses: [{ street: `Street ${id}`, buildingNumber: "1", validFrom: from, ...(ended && { validTo: ended }) }],
    establishment: from,
    ...(ended && { termination: ended }),
    sourceRegister: { value: { value: "register", code: register }, registrationNumbers: number ? [{ value: number, validFrom: from }] : [] },
  });
  /** The entity answer: an ended entry comes without name and address. */
  const entity = (e: Entry) => {
    const over = e.ended && e.ended < "2099";
    return {
      ...hit(e),
      ...(over && { fullNames: [], addresses: [] }),
      legalForms: [{ value: { value: "Akciová spoločnosť", code: "121" }, validFrom: e.from ?? "1994-04-01" }],
    };
  };

  let requests: string[] = [];
  async function lookUp(entries: Entry[], input: Record<string, unknown> = {}) {
    requests = [];
    vi.stubGlobal("fetch", vi.fn(async (request: unknown) => {
      const url = String(request);
      requests.push(url);
      if (url.includes("/search?")) return Response.json({ results: entries.map(hit) });
      return Response.json(entity(entries.find((e) => url.endsWith(`/entity/${e.id}`))!));
    }));
    return (await getDirectExecutor("slovak-company-data")!({ ico: ICO, ...input })).output as Record<string, unknown>;
  }

  /** Refused as the caller's input, which is not charged. */
  async function notFound(entries: Entry[], message: string) {
    const error = await lookUp(entries).then(() => { throw new Error("answered"); }, (e: Error) => e);
    expect(error.message).toBe(message);
    expect(isUserInputError(message)).toBe(true);
    expect(classifyTransactionFailure(message)).toBe("caller_input");
  }

  const company: Entry = { id: 2, name: "Example banka, a.s.", number: "Sa/601/B" };
  const endedBranch: Entry = { id: 1, name: "Example banka, a.s. Mestská pobočka Trenčín", number: "Po/19/R", ended: "2002-07-25" };
  const endedCompany: Entry = { id: 3, name: "Example banka, š.p.", number: "Pš/422/B", ended: "1991-02-11", from: "1988-01-01" };
  const openBranch: Entry = { id: 4, name: "Example banka, a.s., odštepný závod Zvolen", number: "Sa/7/S" };
  const named = (name: string, number?: string): Entry => ({ id: 5, name, number });

  it.each([
    ["behind an ended branch", [endedBranch, company]],
    ["before an ended branch", [company, endedBranch]],
    ["behind an ended predecessor", [endedCompany, company]],
    ["behind an open branch", [openBranch, company]],
    ["behind an open branch of a bank, in the company's own section", [named("Example banka a.s. Bratislava, pobočka Bardejov", "Sa/121/P"), company]],
    ["behind an open branch known only by its register section", [named("Example banka Trnava", "Po/3/T"), company]],
    ["behind an open branch with a short form", [named("Example banka, o. z. Trnava"), company]],
    ["behind an open branch with a short form and another name", [named("Example Trnava a.s.,o.z.", "Sa/8/T"), company]],
    ["behind an open branch with a short form without stops", [named("Example banka, a.s., OZ Nitra"), company]],
    ["behind an open branch called filiálka", [named("Example banka, a.s. filiálka Nitra", "Sa/3/N"), company]],
    ["behind an open branch of the foreign kind", [named("Example banka, organizačná zložka"), company]],
    ["behind an entry with another number", [{ ...named("Another company, a.s."), icos: [["11111111", "1994-04-01"]] } as Entry, company]],
  ])("answers with the open company %s", async (_where, entries) => {
    expect(await lookUp(entries)).toMatchObject({ company_name: "Example banka, a.s.", status: "active", address: "Street 2 1", is_branch: false });
    expect(requests).toHaveLength(2);
  });

  it("answers with the only open entry when all of them are branches, and says it is one", async () => {
    expect(await lookUp([endedBranch, openBranch])).toMatchObject({ company_name: openBranch.name, status: "active", is_branch: true });
    const foreign = { ...company, name: "Example Bank plc, pobočka zahraničnej banky", number: "Po/1662/B" };
    expect(await lookUp([foreign])).toMatchObject({ company_name: foreign.name, status: "active", is_branch: true });
    const short = named("Example a.s. o.z. Bratislava", "Po/2/B");
    expect(await lookUp([short])).toMatchObject({ company_name: short.name, is_branch: true });
  });

  it("answers with the ended company, by its last name, when nothing is open", async () => {
    expect(await lookUp([{ ...endedBranch, number: "Sa/133/S" }, endedCompany])).toMatchObject({ company_name: endedCompany.name, address: "Street 3 1", status: "inactive" });
    expect(await lookUp([endedCompany])).toMatchObject({ company_name: endedCompany.name, status: "inactive" });
  });

  it.each([
    ["a public body in section Po", named("Example železnice", "Po/312/B")],
    ["a civic association", { ...named("Example pomoc, o.z.", "VVS/1-900/90"), register: "7" }],
  ])("does not take %s for a branch", async (_what, body) => {
    expect(await lookUp([body])).toMatchObject({ company_name: body.name, status: "active", is_branch: false });
    // Also beside an entry that is not a company in another section of the commercial register.
    const byLaw: Entry = { id: 6, name: "Iná organizácia", number: "OVM0001", register: "18", ended: "1999-01-01" };
    const earlier: Entry = { id: 7, name: "Skoršia organizácia", number: "Po/1/B", ended: "1999-01-01" };
    for (const beside of [byLaw, earlier]) {
      expect(await lookUp([beside, body])).toMatchObject({ company_name: body.name, is_branch: false });
    }
  });

  it.each(["Example odbory, pobočka", "Example zväz, organizačná zložka Nitra", "Example odštepný závod", "Example nadácia, o.z. Žilina"])(
    "does not read the words of a branch in another register: %s", async (name) => {
      const unit: Entry = { ...named(name, "VVS/1-1/90"), register: "8" };
      expect(await lookUp([unit])).toMatchObject({ company_name: name, is_branch: false });
      const parent: Entry = { ...unit, id: 6, name: name.split(/[ ,]+/).slice(0, 2).join(" "), number: "VVS/1-2/90" };
      expect((await refusal(lookUp([unit, parent]))).message).toContain("2 entries");
    });

  // The register's own data on 24 December 2026, cut to the fields the choice reads.
  describe("large public bodies", () => {
    const rtvs: Entry[] = [
      { id: 1015280, name: "Rozhlas a televízia Slovenska", number: "Po/1922/B", from: "2011-01-13", ended: "2024-07-01", icos: [["47232480", "2011-01-13"]] },
      { id: 9389163, name: "Rozhlas a televízia Slovenska", number: "OVM0466", from: "2011-01-01", ended: "2011-01-01", register: "18", icos: [["47232480", "2011-01-01", "2011-01-01"]] },
    ];
    const vszp: Entry[] = [
      { id: 4445003, name: "Všeobecná zdravotná poisťovňa, a.s.", number: "Sa/3602/B", from: "2005-07-01", icos: [["35937874", "2005-07-01"]] },
      { id: 9388905, name: "Všeobecná zdravotná poisťovňa, a.s.", number: "OVM0150", from: "1972-01-01", ended: "1972-01-02", register: "18", icos: [["35937874", "1972-01-01", "1972-01-02"]] },
      // Invented: a sole trader who held the number for a week.
      { id: 18000000, name: "Vymyslený Živnostník", number: "000-00000", from: "2024-08-27", register: "2", icos: [["11111111", "2024-09-03"], ["35937874", "2024-08-27", "2024-09-02"]] },
    ];
    const nds: Entry[] = [
      { id: 995069, name: "Národná diaľničná spoločnosť, a.s.", number: "Sa/3518/B", from: "2005-02-01", icos: [["35919001", "2005-02-01"]] },
      { id: 9388673, name: "Národná diaľničná spoločnosť, a.s.", number: "OVM0149", from: "2005-02-01", ended: "2005-02-02", register: "18", icos: [["35919001", "2005-02-01", "2005-02-02"]] },
    ];

    it.each([
      ["47232480", rtvs, { company_name: "Rozhlas a televízia Slovenska", registration_number: "Po/1922/B", registration_date: "2011-01-13", status: "inactive" }],
      ["35937874", vszp, { company_name: "Všeobecná zdravotná poisťovňa, a.s.", registration_number: "Sa/3602/B", status: "active" }],
      ["35919001", nds, { company_name: "Národná diaľničná spoločnosť, a.s.", registration_number: "Sa/3518/B", status: "active" }],
    ])("answers %s with the entry that holds the number", async (ico, entries, expected) => {
      expect(await lookUp(entries, { ico })).toMatchObject({ ...expected, is_branch: false });
      expect(await lookUp([...entries].reverse(), { ico })).toMatchObject(expected);
    });

    it("never answers with a sole trader who has another number now, nor names them", async () => {
      const trader = vszp[2];
      await expect(lookUp([trader], { ico: "35937874" })).rejects.toThrow("IČO 35937874 was not found under any entry that still holds it");
      expect(await lookUp([{ ...vszp[0], ended: "2025-01-01" }, trader], { ico: "35937874" })).toMatchObject({ registration_number: "Sa/3602/B", status: "inactive" });
      const other: Entry = { ...vszp[0], id: 7, name: "Example poisťovňa, a.s.", number: "Sa/9/B" };
      for (const input of [{}, { registration_number: "000-00000" }]) {
        const error = await refusal(lookUp([vszp[0], other, trader], { ico: "35937874", ...input }));
        expect(JSON.stringify([error.message, refusalDetails(error)])).not.toMatch(/Vymyslený|000-00000/);
      }
    });
  });

  it("answers with the present holder of a number that was passed on", async () => {
    const earlier: Entry = { ...endedCompany, icos: [[ICO, "1988-01-01", "1991-02-11"]] };
    expect(await lookUp([earlier, { ...company, name: "New holder, s.r.o." }])).toMatchObject({ company_name: "New holder, s.r.o." });
    // Also when the present holder has ended and the earlier one lives on under another number.
    const moved: Entry = { ...openBranch, name: "Moved on, a.s.", icos: [[ICO, "1994-04-01", "2000-01-01"], ["11111111", "2000-01-02"]] };
    expect(await lookUp([moved, endedCompany])).toMatchObject({ company_name: endedCompany.name, status: "inactive" });
  });

  it("answers with the ended entry that had the number to the end when nobody holds it now", async () => {
    const last: Entry = { ...endedCompany, icos: [[ICO, "1988-01-01", "1991-02-11"]] };
    const placeholder: Entry = { id: 8, name: last.name, number: "OVM0002", register: "18", from: "1988-01-01", ended: "1988-01-02", icos: [[ICO, "1988-01-01", "1988-01-02"]] };
    const moved: Entry = { ...company, icos: [[ICO, "1994-04-01", "2000-01-01"], ["11111111", "2000-01-02"]] };
    expect(await lookUp([placeholder, moved, last])).toMatchObject({ company_name: last.name, address: "Street 3 1", status: "inactive" });
    // Neither one that lives on, nor one that ended under another number.
    const given: Entry = { ...company, icos: [[ICO, "1994-04-01", "2000-01-01"]] };
    for (const former of [moved, given, { ...moved, ended: "2010-01-01" }]) {
      await notFound([former], "IČO 00151653 was not found under any entry that still holds it: the Slovak register has it only as an earlier number.");
    }
  });

  describe("names in a refusal", () => {
    const person = "Vymyslený Človek";
    const texts = (error: Error) => JSON.stringify([error.message, refusalDetails(error)]);

    it.each([
      ["a trade licence", "000-1", "2"],
      ["a financial adviser", "100001", "74"],
      ["an advocate", "2001", "69"],
      ["a farmer", "SHR/1", "523241A"],
      ["a register not known here", "X/1", "999"],
      ["a sole trader in the commercial register", "Firm/1/B", "1"],
      ["a section of the commercial register not known here", "Xy/1/B", "1"],
      ["the commercial register without a number", undefined, "1"],
    ])("leaves out the holder of %s", async (_what, number, register) => {
      const holder = (id: number): Entry => ({ id, name: `${person} ${id}`, number: number && `${number}${id}`, register });
      const error = await refusal(lookUp([holder(1), holder(2)]));
      expect(error.message).toContain("a private person (");
      expect(texts(error)).not.toContain(person);
      const wrong = await refusal(lookUp([holder(1)], { registration_number: "1" }));
      expect(wrong.message).toMatch(/^'registration_number' must be .*a private person \(/);
      expect(texts(wrong)).not.toContain(person);
    });

    it("leaves out section Po, where branches carry the name of a foreign trader", async () => {
      const error = await refusal(lookUp([named(`${person} - podnik`, "Po/1/B"), { ...named(`${person} - podnik`, "Po/2/B"), id: 6 }]));
      expect(error.message).toContain("a branch or public body (Po/1/B, ");
      expect(refusalDetails(error)).toMatchObject({ candidates: [{ name: "a branch or public body", id: "Po/1/B" }, { id: "Po/2/B" }] });
      expect(texts(error)).not.toContain(person);
    });

    it.each([["Sro/1/B", "1"], ["Sa/1/B", "1"], ["Sr/1/B", "1"], ["Dr/1/B", "1"], ["Pš/1/B", "1"], ["Pšn/1/B", "1"], ["203/Na-1", "4"], ["VVS/1", "7"], ["OVM0001", "18"]])(
      "gives the name of an organisation, %s in register %s", async (number, register) => {
        const error = await refusal(lookUp([{ ...named("Example", number), register }], { registration_number: "1" }));
        expect(refusalDetails(error)).toMatchObject({ candidates: [{ name: "Example", id: number }] });
      });
  });

  it("reads an end date that has not come yet as still open", async () => {
    const leaving: Entry = { ...company, ended: "2099-01-01", icos: [[ICO, "1994-04-01", "2099-01-01"]] };
    expect(await lookUp([leaving, endedCompany])).toMatchObject({ company_name: company.name, status: "active" });
    expect(await lookUp([leaving, openBranch])).toMatchObject({ company_name: company.name, status: "active" });
  });

  it("counts the last day of a number as held, and the day of termination as ended", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const lastDay: Entry = { ...company, icos: [[ICO, "1994-04-01", today]] };
    expect(await lookUp([lastDay, { ...endedCompany, icos: [[ICO, "1988-01-01", "1991-02-11"]] }])).toMatchObject({ company_name: company.name });
    expect(await lookUp([{ ...company, name: "Ended today, a.s.", ended: today }, { ...other, name: "Goes on, a.s." }])).toMatchObject({ company_name: "Goes on, a.s." });
  });

  it("counts an entry without identifiers, and a one-day entry that stands alone", async () => {
    const { identifiers: _none, ...bare } = hit(company);
    vi.stubGlobal("fetch", vi.fn(async (request: unknown) => Response.json(String(request).includes("/search?") ? { results: [bare] } : entity(company))));
    expect((await getDirectExecutor("slovak-company-data")!({ ico: ICO })).output).toMatchObject({ company_name: company.name });
    const oneDay: Entry = { id: 8, name: "Example úrad", number: "OVM0002", register: "18", from: "1988-01-01", ended: "1988-01-02", icos: [[ICO, "1988-01-01", "1988-01-02"]] };
    expect(await lookUp([oneDay])).toMatchObject({ company_name: oneDay.name, status: "inactive" });
  });

  const other: Entry = { id: 6, name: "Example leasing, a.s.", number: "Sa/9/B", from: "1995-01-01" };

  it("refuses several open companies and lists them", async () => {
    const error = await refusal(lookUp([endedBranch, company, other]));
    expect(error.message).toContain("2 entries");
    expect(error.message).toContain("Example banka, a.s. (Sa/601/B, from 1994-04-01, still open)");
    expect(error.message).toContain("Example leasing, a.s. (Sa/9/B, from 1995-01-01, still open)");
    expect(error.message).not.toContain("Trenčín");
    expect(refusalDetails(error)).toMatchObject({
      field: "registration_number",
      retryable: false,
      candidates: [
        { name: company.name, id: "Sa/601/B", id_field: "registration_number" },
        { name: other.name, id: "Sa/9/B", id_field: "registration_number" },
      ],
    });
    expect(requests).toHaveLength(1);
  });

  it("answers with the entry whose register number is sent", async () => {
    const entries = [endedBranch, company, other, named("Example without number, a.s.")];
    expect(await lookUp(entries, { registration_number: "Sa/9/B" })).toMatchObject({ company_name: other.name, registration_number: "Sa/9/B", is_branch: false });
    expect(await lookUp(entries, { registration_number: " sa / 601 / b " })).toMatchObject({ company_name: company.name });
    expect(await lookUp(entries, { registration_number: "Po/19/R" })).toMatchObject({ company_name: endedBranch.name, status: "inactive", is_branch: true });
    // The open entries come first.
    for (const registration_number of ["Sa/1/B", "/"]) {
      const error = await refusal(lookUp(entries, { registration_number }));
      expect(error.message).toMatch(/^'registration_number' must be .*Sa\/601\/B.*Sa\/9\/B.*Po\/19\/R/);
      expect(refusalDetails(error)).toMatchObject({ candidates: [{ id: "Sa/601/B" }, { id: "Sa/9/B" }, { id: "Po/19/R" }] });
    }
    // A register number that two entries share does not name one.
    const twin: Entry = { ...other, id: 9 };
    await refusal(lookUp([company, other, twin], { registration_number: "Sa/9/B" }));
  });

  it.each([
    ["several ended companies", [endedCompany, { ...company, ended: "2024-09-12" }]],
    ["several ended branches", [endedBranch, { ...openBranch, ended: "2021-10-22" }]],
    ["an ended company with an open branch", [endedCompany, openBranch]],
    ["an ended company with an open entry in section Po", [endedCompany, named("Example banka", "Po/3/T")]],
    ["an ended entry in section Po beside its ended predecessor", [endedCompany, { ...named("Example ústav", "Po/3/T"), ended: "2010-01-01" }]],
    ["an open company beside an unrelated one with OZ in its name", [company, named("Iná OZ, a.s.", "Sa/5/B")]],
    ["several open branches", [openBranch, { ...openBranch, id: 7 }]],
  ])("refuses %s", async (_what, entries) => {
    expect((await refusal(lookUp(entries))).message).toContain("2 entries");
  });

  it("lists five entries at most, the open ones first, and counts the rest", async () => {
    const entries = Array.from({ length: 7 }, (_, i): Entry => ({ id: i + 1, name: `Example ${i + 1}, a.s.`, number: `Sa/${i + 1}/B`, ...(i < 5 && { ended: "2001-01-01" }) }));
    const error = await refusal(lookUp(entries, { registration_number: "Sa/8/B" }));
    expect(refusalDetails(error)!.candidates!.map((c) => c.id)).toEqual(["Sa/6/B", "Sa/7/B", "Sa/1/B", "Sa/2/B", "Sa/3/B"]);
    expect(error.message).not.toContain("Example 4, a.s.");
    expect(error.message).toContain("and 2 more");
  });

  it("does not ask to choose by a register number when the entries have none", async () => {
    const error = await refusal(lookUp([named("One"), { ...named("Two"), id: 6 }]));
    expect(refusalDetails(error)).toMatchObject({ field: "ico", candidates: [] });
    expect(error.message).not.toContain("registration_number");
  });

  it("finds nothing when no entry carries the number", async () => {
    for (const entries of [[{ ...company, icos: [["11111111", "1994-04-01"]] } as Entry], []]) {
      await notFound(entries, "IČO 00151653 was not found in the Slovak register of legal persons.");
    }
  });
});

describe("greek-company-data by tax number", () => {
  const entry = (arGemi: string, status = "Ενεργή", isBranch = false) =>
    ({ arGemi, afm: "999999999", coNameEl: `Example ${arGemi}`, status: { descr: status }, isBranch });
  type Entry = ReturnType<typeof entry>;

  /** Like the register: sorted by GEMI number, and no more entries than asked for. */
  async function lookUp(entries: Entry[]) {
    vi.stubGlobal("fetch", vi.fn(async (request: unknown) => {
      const size = Number(new URL(String(request)).searchParams.get("resultsSize") ?? 10);
      return Response.json({ searchMetadata: { totalCount: entries.length }, searchResults: entries.slice(0, size) });
    }));
    return (await getDirectExecutor("greek-company-data")!({ afm: "999999999" })).output as Record<string, unknown>;
  }

  it.each([
    ["behind a branch", [entry("111111111111", "Ενεργή", true), entry("222222222222")]],
    ["behind an ended entry", [entry("111111111111", "Διαγραφή"), entry("222222222222")]],
    ["on its own", [entry("222222222222")]],
    ["behind an inactive entry", [entry("111111111111", "Ανενεργή"), entry("222222222222")]],
    ["ended, behind a branch", [entry("111111111111", "Ενεργή", true), entry("222222222222", "Διαγραφή")]],
    ["bankrupt, behind an ended entry", [entry("111111111111", "Διαγραφή"), entry("222222222222", "Πτώχευση")]],
    ["in liquidation, behind an ended entry", [entry("111111111111", "Διαγραφή"), entry("222222222222", "Εκκαθάριση")]],
  ])("answers with the company %s", async (_where, entries) => {
    expect(await lookUp(entries)).toMatchObject({ org_number: "222222222222", is_branch: false });
  });

  it("answers with the only branch that has not ended when no company is listed", async () => {
    expect(await lookUp([entry("111111111111", "Διαγραφή", true), entry("222222222222", "Ενεργή", true)])).toMatchObject({ org_number: "222222222222", is_branch: true });
  });

  it.each([
    ["several current companies", [entry("111111111111"), entry("222222222222")]],
    ["several ended companies", [entry("111111111111", "Διαγραφή"), entry("222222222222", "Διαγραφή")]],
    ["several branches without their company", [entry("111111111111", "Ενεργή", true), entry("222222222222", "Ενεργή", true)]],
  ])("refuses %s and names their GEMI numbers", async (_what, entries) => {
    const error = await refusal(lookUp(entries));
    expect(refusalDetails(error)).toMatchObject({
      field: "gemi_number",
      candidates: [{ id: "111111111111", id_field: "gemi_number" }, { id: "222222222222", id_field: "gemi_number" }],
    });
    // An entry can be named after its owner, so names are left out.
    expect(JSON.stringify([error.message, refusalDetails(error)])).not.toContain("Example");
  });

  it("lists five entries at most and counts the rest", async () => {
    const error = await refusal(lookUp(Array.from({ length: 7 }, (_, i) => entry(`${i + 1}`.repeat(12)))));
    expect(refusalDetails(error)!.candidates).toHaveLength(5);
    expect(error.message).toContain("7 entries");
    expect(error.message).toContain("GEMI 555555555555; and 2 more");
  });
});
