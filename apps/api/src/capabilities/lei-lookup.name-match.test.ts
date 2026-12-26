/**
 * A name lookup answers only for the one entity with exactly the name asked
 * for. GLEIF's name filter matches words, so a hit is not a name match.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { CapabilityRefusalError } from "../lib/capability-refusal.js";
import "./lei-lookup.js";

interface More { status?: string; registration?: string; country?: string; category?: string }
const record = (lei: string, name: string, { status = "ACTIVE", registration = "ISSUED", country = "GB", category = "GENERAL" }: More = {}) => ({
  id: lei,
  attributes: {
    lei,
    entity: { legalName: { name }, jurisdiction: country, category, status, legalAddress: { country } },
    registration: { status: registration },
  },
});
type Rec = ReturnType<typeof record>;

const words = (s: string) =>
  s.normalize("NFD").replace(/\p{M}|['’.]/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** GLEIF as a list: every record holding all the words searched for, in the country if one is given, one page of them. */
function stubGleif(records: Rec[]) {
  const fetchMock = vi.fn(async (url: unknown) => {
    const q = new URL(String(url)).searchParams;
    const country = q.get("filter[entity.legalAddress.country]");
    const searched = words(q.get("filter[entity.legalName]")!);
    const hits = records.filter((r) =>
      searched.every((w) => words(r.attributes.entity.legalName.name).includes(w)) &&
      (!country || r.attributes.entity.legalAddress.country === country));
    const size = Number(q.get("page[size]"));
    return new Response(JSON.stringify({ data: hits.slice(0, size), meta: { pagination: { total: hits.length } } }));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const run = (input: Record<string, unknown>) => getDirectExecutor("lei-lookup")!(input);
const leiOf = async (company_name: string) => (await run({ company_name })).output.lei;
const refusal = (input: Record<string, unknown>) =>
  run(input).then(
    (r) => { throw new Error(`answered with ${String(r.output.legal_name)}`); },
    (e: unknown) => {
      expect(e).toBeInstanceOf(CapabilityRefusalError);
      return e as CapabilityRefusalError;
    },
  );
const candidates = (e: CapabilityRefusalError) => e.details?.candidates?.map((c) => c.id) ?? [];

afterEach(() => vi.unstubAllGlobals());

describe("lei-lookup: the legal name, however its legal form is written", () => {
  it.each([
    ["Harbour SpA", "Harbour S.p.A."],
    ["Harbour SpA", "HARBOUR SOCIETA' PER AZIONI"],
    ["Harbour S.p.A.", "Harbour Società per Azioni"],
    ["Harbour Società per Azioni", "Harbour SpA"],
    ["Harbour AG", "Harbour Aktiengesellschaft"],
    ["Harbour Aktiengesellschaft", "Harbour AG"],
    ["Harbour", "Harbour Aktiengesellschaft"],
    ["Harbour GmbH", "Harbour Gesellschaft mit beschränkter Haftung"],
    ["Harbour B.V.", "Harbour Besloten Vennootschap"],
    ["Harbour Limited", "HARBOUR LTD"],
    ["Harbour AS", "AS Harbour"],
    ["AB Harbour", "Harbour AB (publ)"],
    ["Harbour", "Harbour Oyj"],
    ["Harbour A/S", "Harbour Aktieselskab"],
    ["Norden Harbour", "Nordén Harbour AB"],
  ])("finds %s registered as %s", async (asked, registered) => {
    stubGleif([record("A", registered)]);
    expect(await leiOf(asked)).toBe("A");
  });

  it.each([
    ["Vinted", "Vinted, UAB"],
    ['UAB "Vinted"', "Vinted, UAB"],
    ['UAB "Vinted"', 'UAB "Vinted"'],
    ["Vinted", "Uždaroji akcinė bendrovė Vinted"],
    ["Harbour", "Harbour Pty Ltd"],
    ["Harbour", "Harbour Proprietary Limited"],
    ["Harbour", "Harbour Pte. Ltd."],
    ["Harbour", "Harbour Private Limited"],
    ["Harbour", "Harbour Pvt Ltd"],
    ["Harbour", "Harbour sp. z o.o."],
    ["Harbour", "Harbour spółka z ograniczoną odpowiedzialnością"],
    ["Harbour", "Harbour Spółka Akcyjna"],
    ["Harbour", "Harbour s.r.o."],
    ["Harbour", "Harbour a.s."],
    ["Harbour", "Harbour, S.A.B. de C.V."],
    ["Harbour", "Harbour SAB de CV"],
    ["Harbour", "Harbour, S.A. de C.V."],
    ["Harbour", "Harbour Lda"],
    ["Harbour", "Harbour, Limitada"],
    ["Harbour", "Harbour Ltda."],
    ["Harbour", "Harbour d.o.o."],
    ["Harbour", "Harbour d.d."],
    ["Harbour", "Harbour DAC"],
    ["Harbour", "Harbour, SGPS, S.A."],
    ["Harbour", "Harbour Kft."],
    ["Harbour", "Harbour Zrt."],
    ["Harbour", "Harbour Nyrt."],
    ["Harbour", "Harbour S.R.L."],
    ["Harbour", "Harbour EOOD"],
    ["Harbour", "Harbour OOD"],
    ["Harbour", "Harbour AD"],
  ])("finds %s registered with the form in %s", async (asked, registered) => {
    stubGleif([record("A", registered)]);
    expect(await leiOf(asked)).toBe("A");
  });

  it("finds the one company among more hits than a page, by the form that was sent", async () => {
    stubGleif([
      ...Array.from({ length: 120 }, (_, i) => record(`D${i}`, `Harbour Depot ${i} Ltd`)),
      record("A", "Harbour Aktiengesellschaft"),
    ]);
    expect(await leiOf("Harbour AG")).toBe("A");
  });

  it("refuses the one match when the hits do not fit a page", async () => {
    stubGleif([
      record("A", "Harbour Ltd"),
      ...Array.from({ length: 120 }, (_, i) => record(`D${i}`, `Harbour Depot ${i} Ltd`)),
    ]);
    const err = await refusal({ company_name: "Harbour" });
    expect(err.message).toContain("more names than one page");
    expect(candidates(err)).toEqual(["A"]);
  });
});

describe("lei-lookup: another name is refused", () => {
  it.each([
    ["Harbour", "Harbour Holding Ltd"],
    ["Harbour Holding", "Harbour Ltd"],
    ["Harbour", "Harbour Group Ltd"],
    ["Harbour Group", "Harbour Ltd"],
    ["Harbour AG", "Harbour GmbH"],
    ["Harbour AG", "Harbour SA"],
    ["Harbour A/S", "Harbour AS"],
    ["Harbour SpA", "Cedar Società per Azioni"],
    ["Harbour Tools", "Harbour Tools Trading Ltd"],
    ["Harbour Tools Credit Co LLC", "Harbour Tools Co"],
  ])("does not answer %s with %s", async (asked, registered) => {
    stubGleif([record("A", registered)]);
    await refusal({ company_name: asked });
  });

  it.each([
    ["Vinted", "Vinted, UAB", "VINTED LIMITED"],
    ["Atlassian", "ATLASSIAN PTY LTD", "ATLASSIAN, INC."],
    ["Allegro", "ALLEGRO sp. z o.o.", "Allegro GmbH"],
    // A form that is not in the list: a short tail after the whole name.
    ["Harbour", "Harbour Ltd", "Harbour Yugen Kaisha"],
    ["Harbour", "Harbour GmbH", "Harbour Q.Z.P."],
  ])("refuses %s as ambiguous between %s and %s", async (asked, first, second) => {
    stubGleif([record("A", first), record("B", second)]);
    const err = await refusal({ company_name: asked });
    expect(err.message).toMatch(/^Ambiguous GLEIF company name/);
    expect(candidates(err).sort()).toEqual(["A", "B"]);
  });

  it.each([
    ["Harbour Ltd", "Harbour Yugen Kaisha"],
    ["Harbour", "Harbour Instrument Workshops"],
    ["Harbour", "Harbour 24"],
  ])("answers %s beside %s", async (asked, other) => {
    stubGleif([record("A", "Harbour Ltd"), record("B", other)]);
    expect(await leiOf(asked)).toBe("A");
  });

  it("tells an inactive entity from an active group with a longer name", async () => {
    stubGleif([record("A", "Harbour Ltd", { status: "INACTIVE" }), record("B", "Harbour Group Ltd")]);
    expect(await leiOf("Harbour")).toBe("A");
    expect(await leiOf("Harbour Group")).toBe("B");
  });

  it("takes the active entity over an inactive one with the same name", async () => {
    stubGleif([record("A", "Harbour Ltd", { status: "INACTIVE" }), record("B", "Harbour Ltd", { registration: "LAPSED" })]);
    expect(await leiOf("Harbour Ltd")).toBe("B");
  });

  it("refuses with candidates when two active entities have the name, one with a lapsed LEI", async () => {
    stubGleif([record("A", "Harbour Ltd", { registration: "LAPSED" }), record("B", "Harbour Ltd", { country: "IE" })]);
    const err = await refusal({ company_name: "Harbour Ltd" });
    expect(err.message).toMatch(/^Ambiguous GLEIF company name "Harbour Ltd": 2 companies/);
    expect(err.details?.field).toBe("lei");
    expect(candidates(err)).toEqual(["A", "B"]);
  });

  it("never names a sole proprietor that was not asked for", async () => {
    stubGleif([record("A", "Harbour Testeur", { category: "SOLE_PROPRIETOR" })]);
    const err = await refusal({ company_name: "Harbour" });
    expect(err.message).not.toContain("Testeur");
    expect(candidates(err)).toEqual([]);
  });

  it.each([{ company_name: 42 }, { lei: 42 }, { task: 42 }])("refuses the number in %o without a read", async (input) => {
    const fetchMock = stubGleif([]);
    await expect(run(input)).rejects.toThrow(/'lei' or 'company_name' is required/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("lei-lookup: the country of the legal address", () => {
  it.each([
    ["gb", "GB"], ["UK", "GB"], ["england-wales", "GB"], ["england-and-wales", "GB"], ["scotland", "GB"],
    ["northern-ireland", "GB"], ["wales", "GB"], ["US-DE", "US"], ["NOR", "NO"],
  ])("searches %s as %s", async (jurisdiction, country) => {
    const fetchMock = stubGleif([record("A", "Harbour Ltd", { country })]);
    expect((await run({ company_name: "Harbour Ltd", jurisdiction })).output.lei).toBe("A");
    expect(new URL(String(fetchMock.mock.calls[0]![0])).searchParams.get("filter[entity.legalAddress.country]")).toBe(country);
  });

  it.each(["european-union", "somewhere", 7])("searches every country for %s", async (jurisdiction) => {
    const fetchMock = stubGleif([record("A", "Harbour Ltd")]);
    expect((await run({ company_name: "Harbour Ltd", jurisdiction })).output.lei).toBe("A");
    expect(String(fetchMock.mock.calls[0]![0])).not.toContain("legalAddress.country");
  });

  it("refuses when the country has no such entity, and never searches the world instead", async () => {
    const fetchMock = stubGleif([record("A", "Harbour Ltd", { country: "US" })]);
    const err = await refusal({ company_name: "Harbour Ltd", jurisdiction: "SE" });
    expect(err.message).toContain("legal address in SE");
    expect(err.message).toContain("leave 'jurisdiction' out");
    for (const [url] of fetchMock.mock.calls) expect(String(url)).toContain("filter[entity.legalAddress.country]=SE");
  });
});
