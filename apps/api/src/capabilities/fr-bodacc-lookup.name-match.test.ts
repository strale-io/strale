/**
 * A name resolves to a SIREN only when exactly one carries that name, or the
 * call refuses. The `like` search also returns other names, and BODACC names
 * private persons, so no refusal repeats a name from the register.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { CapabilityRefusalError } from "../lib/capability-refusal.js";
import "./fr-bodacc-lookup.js";

const notice = (commercant: string, ...sirens: string[]) => ({
  commercant,
  registre: sirens.flatMap((s) => [`${s.slice(0, 3)} ${s.slice(3, 6)} ${s.slice(6)}`, s]),
});

/** The name search answers with `hits`; the SIREN queries answer empty. */
function stubBodacc(hits: unknown[], total = hits.length) {
  const fetchMock = vi.fn(async (url: unknown) => {
    const byName = new URL(String(url)).searchParams.get("where")!.startsWith("commercant like");
    return new Response(JSON.stringify(byName ? { total_count: total, results: hits } : { total_count: 0, results: [] }));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const run = (input: Record<string, unknown>) => getDirectExecutor("fr-bodacc-lookup")!(input);
const sirenOf = async (company_name: string) => (await run({ company_name })).output.siren;
const refusal = (company_name: string) =>
  run({ company_name }).then(
    (r) => { throw new Error(`answered with SIREN ${String(r.output.siren)}`); },
    (e: unknown) => {
      expect(e).toBeInstanceOf(CapabilityRefusalError);
      return e as CapabilityRefusalError;
    },
  );
const candidates = (e: CapabilityRefusalError) => e.details?.candidates?.map((c) => c.id) ?? [];
const said = (e: CapabilityRefusalError) => JSON.stringify([e.message, e.details]);

afterEach(() => vi.unstubAllGlobals());

const A = "111111111";
const B = "222222222";

describe("fr-bodacc-lookup: the name, however its legal form is written", () => {
  it.each([
    ["Verrerie Lumen", "VERRERIE LUMEN"],
    ["Verrerie Lumen", "SAS Verrerie Lumen"],
    ["Verrerie Lumen SAS", "Verrerie Lumen (SAS)"],
    ["Verrerie Lumen SAS", "S.A.S. Verrerie Lumen"],
    ["SARL Verrerie Lumen", "Verrerie Lumen, société à responsabilité limitée"],
    ["SCI Verrerie Lumen", "Société civile immobilière Verrerie Lumen"],
    ["Verrerie Lumen SELARL", "Société d'exercice libéral à responsabilité limitée Verrerie Lumen"],
    ["Verrerie Lumiere", "VERRERIE LUMIÈRE"],
  ])("finds %s written as %s", async (asked, written) => {
    stubBodacc([notice("Verrerie Lumen Services", B), notice(written, A)]);
    expect(await sirenOf(asked)).toBe(A);
  });

  it.each([
    ["Dupont & Fils", "DUPONT ET FILS"],
    ["Dupont et Fils", "DUPONT & FILS"],
    ["Dupont ET Fils SAS", "Dupont&Fils (SAS)"],
    ["Dupont & Fils", "Dupont & Fils"],
  ])("reads & and et as one word: %s finds %s", async (asked, written) => {
    stubBodacc([notice(written, A)]);
    expect(await sirenOf(asked)).toBe(A);
  });

  it.each(["Dupont & Fils", "Dupont et Fils"])("searches the register for both spellings of %s", async (asked) => {
    const fetchMock = stubBodacc([notice("Dupont et Fils", A)]);
    await run({ company_name: asked });
    const where = new URL(String(fetchMock.mock.calls[0]![0])).searchParams.get("where")!;
    expect(where.split(" or ").sort()).toEqual(['commercant like "Dupont & Fils"', 'commercant like "Dupont et Fils"']);
  });

  it("does not read et inside a word as &", async () => {
    const fetchMock = stubBodacc([notice("Atelier Etienne", A)]);
    expect(await sirenOf("Atelier Etienne")).toBe(A);
    expect(new URL(String(fetchMock.mock.calls[0]![0])).searchParams.get("where")).toBe('commercant like "Atelier Etienne"');
  });

  it("searches without the legal form, and reads 100 notices", async () => {
    const fetchMock = stubBodacc([notice("Verrerie Lumen (SAS)", A)]);
    await run({ company_name: "Verrerie Lumen SAS" });
    const search = new URL(String(fetchMock.mock.calls[0]![0])).searchParams;
    expect(search.get("where")).toBe('commercant like "Verrerie Lumen"');
    expect(search.get("limit")).toBe("100");
  });

  it("treats many notices and a former name of one SIREN as one company", async () => {
    stubBodacc([notice("Atelier Lumen", A), notice("Verrerie Lumen", A), notice("Verrerie Lumen", A, B)]);
    expect(await sirenOf("Verrerie Lumen")).toBe(A);
  });
});

describe("fr-bodacc-lookup: a close name is never answered", () => {
  it.each([
    ["Verrerie Lumen", "Verrerie Lumen Services"],
    ["Verrerie Lumen", "Verrerie Lumen Holding"],
    ["Verrerie Lumen Holding", "Verrerie Lumen"],
    ["Verrerie Lumen", "Verrerie Lumen Group"],
    ["Verrerie Lumen Group", "Verrerie Lumen"],
    ["Verrerie Lumen SARL", "Verrerie Lumen SAS"],
  ])("refuses %s when the notice says %s, offering its SIREN", async (asked, written) => {
    stubBodacc([notice(written, A)]);
    const err = await refusal(asked);
    expect(err.message).toMatch(/^No confident French company match/);
    expect(err.details?.field).toBe("siren");
    expect(candidates(err)).toEqual([A]);
  });

  it("says to leave the legal form out when a notice has the name without one", async () => {
    stubBodacc([notice("Verrerie Lumen", A)]);
    const err = await refusal("Verrerie Lumen SAS");
    expect(err.message).toContain("without the legal form");
  });

  it("tells a company from a current group with a longer name", async () => {
    stubBodacc([notice("Verrerie Lumen Group", B), notice("Verrerie Lumen", A)]);
    expect(await sirenOf("Verrerie Lumen")).toBe(A);
    expect(await sirenOf("Verrerie Lumen Group")).toBe(B);
  });

  it("gives no register name in any refusal", async () => {
    stubBodacc([notice("TESTEUR Camille Lumen", A), notice("Lumen TESTEUR", B)]);
    const err = await refusal("Lumen");
    expect(said(err)).not.toMatch(/testeur|camille/i);
  });

  it("refuses with SIRENs, and no names, when two companies have the name", async () => {
    stubBodacc([notice("Verrerie Lumen SAS", A), notice("VERRERIE LUMEN", B)]);
    const err = await refusal("verrerie lumen");
    expect(err.message).toMatch(/^Ambiguous French company name "verrerie lumen"/);
    expect(err.details?.candidates).toEqual([
      { name: "SIREN 111111111 (SAS)", id: A, id_field: "siren", match: "exact" },
      { name: "SIREN 222222222", id: B, id_field: "siren", match: "exact" },
    ]);
    expect(said(err)).not.toContain("VERRERIE");
  });

  it("does not guess which SIREN a notice with two of them names", async () => {
    stubBodacc([notice("Verrerie Lumen", A, B)]);
    expect(candidates(await refusal("Verrerie Lumen"))).toEqual([A, B]);
  });

  it("refuses the one match when not every notice was read", async () => {
    stubBodacc([notice("Verrerie Lumen", A)], 250);
    const err = await refusal("Verrerie Lumen");
    expect(err.message).toContain("newest 1 of 250 notices");
    expect(candidates(err)).toEqual([A]);
  });

  it.each([[[]], [[notice("Atelier Cobalt", A)]], [[notice("Verrerie Lumen")]]])("refuses when no SIREN is for the name: %j", async (hits) => {
    stubBodacc(hits);
    const err = await refusal("Verrerie Lumen");
    expect(candidates(err)).toEqual([]);
    expect(said(err)).not.toContain("Cobalt");
  });
});

describe("fr-bodacc-lookup: numbers sent as numbers", () => {
  it("refuses a number sent as a company name, before any read", async () => {
    const fetchMock = stubBodacc([]);
    await expect(run({ company_name: 42 })).rejects.toThrow(/'siren' or 'company_name' is required/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("takes a SIREN sent as a number, and refuses a date sent as one", async () => {
    stubBodacc([]);
    expect((await run({ siren: 552049447 })).output.siren).toBe("552049447");
    await expect(run({ siren: "552049447", since_date: 2020 })).rejects.toThrow(/Invalid since_date/);
  });
});
