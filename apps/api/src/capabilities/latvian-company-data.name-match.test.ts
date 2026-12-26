/**
 * A name lookup answers only for the one company with exactly the name asked
 * for. The register search is full-text and unranked, so a hit is not a match.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { CapabilityRefusalError } from "../lib/capability-refusal.js";
import "./latvian-company-data.js";

const REGISTER = "25e80bf3-f107-4ab4-89ef-251b5b9374e9";

interface Row { regcode: string; name: string; type: string; terminated: string | null; closed: string | null }
const row = (regcode: string, name: string, type: string, more: Partial<Row> = {}): Row =>
  ({ regcode, name, type, terminated: null, closed: null, ...more });

function stubRegister(records: Row[]) {
  const fetchMock = vi.fn(async (url: unknown) => {
    const isRegister = new URL(String(url)).searchParams.get("resource_id") === REGISTER;
    return new Response(JSON.stringify({ success: true, result: { records: isRegister ? records : [] } }));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const run = (input: Record<string, unknown>) => getDirectExecutor("latvian-company-data")!(input);
const numberOf = async (name: string) => (await run({ company_name: name })).output.reg_number;
const refusal = (company_name: string) =>
  run({ company_name }).then(
    (r) => { throw new Error(`answered with ${String(r.output.company_name)}`); },
    (e: unknown) => {
      expect(e).toBeInstanceOf(CapabilityRefusalError);
      return e as CapabilityRefusalError;
    },
  );
const candidates = (e: CapabilityRefusalError) => e.details?.candidates?.map((c) => c.id) ?? [];

afterEach(() => vi.unstubAllGlobals());

const ENERGO = row("40000000001", 'Akciju sabiedrība "Latvenergo"', "AS");
const TELEFONS = row("40000000002", '"Latvijas Mobilais Telefons" SIA', "SIA");
const BALTIC = row("40000000003", "Air Baltic Corporation AS", "AS");

describe("latvian-company-data: the registered name, however its legal form is written", () => {
  it.each([
    "AS Latvenergo", "Latvenergo AS", "Latvenergo", 'Akciju sabiedrība "Latvenergo"', "Latvenergo, akciju sabiedriba",
    "A/S Latvenergo", "A.S. Latvenergo", "latvenergo as",
  ])("finds %s", async (asked) => {
    stubRegister([row("40000000009", 'SIA "Latvenergo Serviss"', "SIA"), ENERGO]);
    expect(await numberOf(asked)).toBe("40000000001");
  });

  it.each([
    "SIA Latvijas Mobilais Telefons", "Latvijas Mobilais Telefons", '"Latvijas Mobilais Telefons" SIA',
    "Sabiedrība ar ierobežotu atbildību Latvijas Mobilais Telefons", "Latvijas Mobilais Telefons, sabiedriba ar ierobezotu atbildibu",
  ])("finds %s", async (asked) => {
    stubRegister([TELEFONS]);
    expect(await numberOf(asked)).toBe("40000000002");
  });

  it("does not mind accents", async () => {
    stubRegister([row("40000000004", 'SIA "Bērzu Ābele"', "SIA")]);
    expect(await numberOf("Berzu Abele")).toBe("40000000004");
  });

  it.each(["Air Baltic Corporation", "Air Baltic Corporation AS", "AS Air Baltic Corporation"])("finds %s", async (asked) => {
    stubRegister([BALTIC]);
    expect(await numberOf(asked)).toBe("40000000003");
  });

  it.each([
    ["Latvijas dzelzceļš", 'Valsts akciju sabiedrība "Latvijas dzelzceļš"'],
    ["VAS Latvijas dzelzceļš", 'Valsts akciju sabiedrība "Latvijas dzelzceļš"'],
    ["Latvijas Valsts ceļi", 'VAS "Latvijas Valsts ceļi"'],
    ["Valsts akciju sabiedriba Latvijas Valsts ceļi", 'VAS "Latvijas Valsts ceļi"'],
    ["Zaļā Testa iela", 'Valsts sabiedrība ar ierobežotu atbildību "Zaļā Testa iela"'],
    ["Zaļā Testa iela", 'VSIA "Zaļā Testa iela"'],
    ["VSIA Zaļā Testa iela", 'Valsts sabiedriba ar ierobezotu atbildibu "Zaļā Testa iela"'],
    ["Testa namsaimnieks", 'Pašvaldības sabiedrība ar ierobežotu atbildību "Testa namsaimnieks"'],
    ["Testa namsaimnieks", 'PSIA "Testa namsaimnieks"'],
    ["Testa draugi", 'Biedrība "Testa draugi"'],
    ["Biedrība Testa draugi", 'Biedriba "Testa draugi"'],
    ["Testa fonds", 'Nodibinājums "Testa fonds"'],
    ["Nodibinājums Testa fonds", 'Nodibinajums "Testa fonds"'],
  ])("finds %s as %s", async (asked, registered) => {
    stubRegister([row("40000000005", registered, "AS")]);
    expect(await numberOf(asked)).toBe("40000000005");
  });

  it("searches without the legal form, and reads 100 hits", async () => {
    const fetchMock = stubRegister([ENERGO]);
    await run({ company_name: "AS Latvenergo" });
    const search = new URL(String(fetchMock.mock.calls[0]![0])).searchParams;
    expect(search.get("q")).toBe("Latvenergo");
    expect(search.get("limit")).toBe("100");
  });
});

describe("latvian-company-data: another name is refused", () => {
  it("offers the company as a candidate when a word of its name is left out", async () => {
    stubRegister([BALTIC]);
    const err = await refusal("Air Baltic");
    expect(err.message).toMatch(/^No confident Latvian registry match for "Air Baltic"/);
    expect(err.details?.field).toBe("reg_number");
    expect(candidates(err)).toEqual(["40000000003"]);
  });

  it.each([
    ["Amber", 'SIA "Amber Holding"'],
    ["Amber Holding", 'SIA "Amber"'],
    ["Amber", 'SIA "Amber Group"'],
    ["Amber Group", 'SIA "Amber"'],
    ["SIA Amber Trade", 'SIA "Amber Transport"'],
  ])("does not answer %s with %s", async (asked, registered) => {
    stubRegister([row("40000000001", registered, "SIA")]);
    await refusal(asked);
  });

  it("does not answer with another legal form than the one sent", async () => {
    stubRegister([row("40000000001", 'AS "Amber"', "AS")]);
    const err = await refusal("SIA Amber");
    expect(candidates(err)).toEqual(["40000000001"]);
  });

  it("tells a terminated company from a current group with a longer name", async () => {
    stubRegister([
      row("40000000001", 'SIA "Amber"', "SIA", { terminated: "2020-01-01" }),
      row("40000000002", 'SIA "Amber Group"', "SIA"),
    ]);
    const { output } = await run({ company_name: "Amber" });
    expect(output).toMatchObject({ reg_number: "40000000001", status: "Likvidēts" });
    expect(await numberOf("Amber Group")).toBe("40000000002");
  });

  it.each([
    ["terminated", { terminated: "2020-01-01" }],
    ["closed", { closed: "L" }],
  ])("takes the current company over a %s one with the same name", async (_, gone) => {
    stubRegister([row("40000000001", 'SIA "Amber"', "SIA", gone), row("40000000002", 'AS "Amber"', "AS")]);
    expect(await numberOf("Amber")).toBe("40000000002");
  });

  it("refuses with candidates when two current companies have the name", async () => {
    stubRegister([row("40000000001", 'AS "Amber"', "AS"), row("40000000002", 'SIA "Amber"', "SIA")]);
    const err = await refusal("Amber");
    expect(err.message).toMatch(/^Ambiguous Latvian company name "Amber": 2 companies/);
    expect(candidates(err)).toEqual(["40000000001", "40000000002"]);
  });

  it("refuses with both when a state company and another company have the name", async () => {
    stubRegister([row("40000000001", 'VAS "Amber"', "AS"), row("40000000002", 'SIA "Amber"', "SIA")]);
    expect(candidates(await refusal("Amber"))).toEqual(["40000000001", "40000000002"]);
  });

  it("refuses the one match when the list of hits is full", async () => {
    stubRegister([
      row("40000000001", 'SIA "Amber"', "SIA"),
      ...Array.from({ length: 99 }, (_, i) => row(String(40000000100 + i), `SIA "Amber Depot ${i + 10}"`, "SIA")),
    ]);
    const err = await refusal("Amber");
    expect(err.message).toContain("first 100");
    expect(candidates(err)).toEqual(["40000000001"]);
  });

  it("counts a sole trader and never names one", async () => {
    stubRegister([
      row("40000000001", "Individuālais komersants TESTEUR AMBER", "IK"),
      row("40000000002", 'IK "TESTEUR AMBER SERVISS"', "IK"),
    ]);
    const err = await refusal("Amber");
    expect(err.message).not.toContain("TESTEUR");
    expect(candidates(err)).toEqual([]);
  });

  it("refuses when the register gives nothing", async () => {
    stubRegister([]);
    await refusal("Amber");
  });

  it("refuses a number sent as a company name, before any read", async () => {
    const fetchMock = stubRegister([ENERGO]);
    await expect(run({ company_name: 12345 })).rejects.toThrow(/'company_name' is required/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
