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
  interface Entry { id: number; name: string; number?: string; from?: string; ended?: string; ico?: string }

  /** The search answer, as the register sends it: ended entries keep their last name, with an end date. */
  const hit = ({ id, name, number, from = "1994-04-01", ended, ico = ICO }: Entry) => ({
    id,
    identifiers: [{ value: ico, validFrom: from }],
    fullNames: [{ value: "Earlier name", validFrom: "1990-01-01", validTo: from }, { value: name, validFrom: from, ...(ended && { validTo: ended }) }],
    addresses: [{ street: `Street ${id}`, buildingNumber: "1", validFrom: from, ...(ended && { validTo: ended }) }],
    establishment: from,
    ...(ended && { termination: ended }),
    sourceRegister: { registrationNumbers: number ? [{ value: number, validFrom: from }] : [] },
  });
  /** The entity answer: an ended entry comes without name and address. */
  const entity = (e: Entry) => ({
    ...hit(e),
    ...(e.ended && { fullNames: [], addresses: [] }),
    legalForms: [{ value: { value: "Akciová spoločnosť", code: "121" }, validFrom: e.from ?? "1994-04-01" }],
  });

  async function lookUp(entries: Entry[]) {
    vi.stubGlobal("fetch", vi.fn(async (request: unknown) => {
      const url = String(request);
      if (url.includes("/search?")) return Response.json({ results: entries.map(hit) });
      return Response.json(entity(entries.find((e) => url.endsWith(`/entity/${e.id}`))!));
    }));
    return (await getDirectExecutor("slovak-company-data")!({ ico: ICO })).output as Record<string, unknown>;
  }

  const company: Entry = { id: 2, name: "Example banka, a.s.", number: "Sa/601/B" };
  const endedBranch: Entry = { id: 1, name: "Example banka, a.s. Mestská pobočka Trenčín", number: "Po/19/R", ended: "2002-07-25" };
  const endedCompany: Entry = { id: 3, name: "Example banka, š.p.", number: "Pš/422/B", ended: "1991-02-11" };
  const openBranch: Entry = { id: 4, name: "Example banka, a.s., odštepný závod Zvolen", number: "Sa/7/S" };

  it.each([
    ["behind an ended branch", [endedBranch, company]],
    ["before an ended branch", [company, endedBranch]],
    ["behind an ended predecessor", [endedCompany, company]],
    ["behind an open branch", [openBranch, company]],
    ["behind an open branch known only by its register section", [{ id: 5, name: "Example banka Trnava", number: "Po/3/T" }, company]],
    ["behind an open branch with a short form", [{ id: 5, name: "Example banka, o. z. Trnava" }, company]],
    ["behind an open branch of the foreign kind", [{ id: 5, name: "Example banka, organizačná zložka" }, company]],
    ["behind an entry with another number", [{ id: 5, name: "Another company, a.s.", ico: "11111111" }, company]],
  ])("answers with the open company %s", async (_where, entries) => {
    expect(await lookUp(entries)).toMatchObject({ company_name: "Example banka, a.s.", status: "active", address: "Street 2 1" });
  });

  it("answers with the only open entry when all of them are branches", async () => {
    expect(await lookUp([endedBranch, openBranch])).toMatchObject({ company_name: openBranch.name, status: "active" });
  });

  it("answers with the ended company, by its last name, when nothing is open", async () => {
    expect(await lookUp([endedBranch, endedCompany])).toMatchObject({ company_name: endedCompany.name, address: "Street 3 1", status: "inactive" });
    expect(await lookUp([endedCompany])).toMatchObject({ company_name: endedCompany.name, status: "inactive" });
  });

  it("refuses several open companies and lists them", async () => {
    const other: Entry = { id: 6, name: "Example leasing, a.s.", number: "Sa/9/B", from: "1995-01-01" };
    const error = await refusal(lookUp([endedBranch, company, other]));
    expect(error.message).toContain("2 entries");
    expect(error.message).toContain("Example banka, a.s. (Sa/601/B, from 1994-04-01, still open)");
    expect(error.message).toContain("Example leasing, a.s. (Sa/9/B, from 1995-01-01, still open)");
    expect(error.message).not.toContain("Trenčín");
    expect(refusalDetails(error)).toMatchObject({ field: "ico", retryable: false });
  });

  it.each([
    ["several ended companies", [endedCompany, { ...company, ended: "2024-09-12" }]],
    ["several ended branches", [endedBranch, { ...openBranch, ended: "2021-10-22" }]],
    ["an ended company with an open branch", [endedCompany, openBranch]],
    ["several open branches", [openBranch, { ...openBranch, id: 7 }]],
  ])("refuses %s", async (_what, entries) => {
    expect((await refusal(lookUp(entries))).message).toContain("2 entries");
  });

  it("lists five entries at most and counts the rest", async () => {
    const error = await refusal(lookUp(Array.from({ length: 7 }, (_, i) => ({ id: i + 1, name: `Example ${i + 1}, a.s.` }))));
    expect(error.message).toContain("Example 5, a.s.");
    expect(error.message).not.toContain("Example 6, a.s.");
    expect(error.message).toContain("and 2 more");
  });

  it("finds nothing when no entry carries the number", async () => {
    await expect(lookUp([{ ...company, ico: "11111111" }])).rejects.toThrow("No Slovak entity found with IČO 00151653.");
    await expect(lookUp([])).rejects.toThrow("No Slovak entity found with IČO 00151653.");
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
    ["ended, behind a branch", [entry("111111111111", "Ενεργή", true), entry("222222222222", "Διαγραφή")]],
  ])("answers with the company %s", async (_where, entries) => {
    expect(await lookUp(entries)).toMatchObject({ org_number: "222222222222", is_branch: false });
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
  });
});
