/**
 * Audit Phase 0.2 (2026-12-20): sanctions-check and pep-check route names to
 * the right Dilisense endpoint, refuse a date of birth they cannot use, and
 * say plainly that the country is not applied and when matches were cut.
 *
 * Before the fix: "Maria da Silva" matched the DA suffix case-insensitively
 * and was screened only as a company; "Rosneft" had no suffix and was screened
 * only as a person; a birth date of "31/01/1970" was dropped without a word.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getExecutor } from "./index.js";
import { AMBIGUOUS_FORMS, COMPANY_FORMS, isClearlyCompany, mayBeCompany, parseBirthDate, screenAs } from "./lib/screening-input.js";
import "./sanctions-check.js";
import "./pep-check.js";

const savedKey = process.env.DILISENSE_API_KEY;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function record(name: string, source_id: string, source_type = "SANCTION", id?: string) {
  return { ...(id ? { id } : {}), name, source_id, source_type, citizenship: ["ru"] };
}

let calls: string[] = [];
function stubDilisense(byEndpoint: Record<string, unknown[]>) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL) => {
      const u = new URL(String(url));
      calls.push(u.pathname.split("/").pop() + "?" + u.searchParams.toString());
      const endpoint = u.pathname.split("/").pop()!;
      return json({ found_records: byEndpoint[endpoint] ?? [] });
    }),
  );
}

beforeEach(() => {
  process.env.DILISENSE_API_KEY = "test-dilisense";
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (savedKey === undefined) delete process.env.DILISENSE_API_KEY;
  else process.env.DILISENSE_API_KEY = savedKey;
});

describe("screenAs: which endpoints a name goes to", () => {
  it("does not read name particles or short surnames as legal forms", () => {
    for (const name of [
      "Maria da Silva", "Lars Ab", "Anna Co",
      // Review finding: a capitalised particle inside a mixed-case name.
      "Maria DA SILVA", "Paulo DA COSTA", "Ahmad AS-SAYED", "Park SE-jin",
      // A two-letter form after a single word may be a person.
      "Lee AG", "Kim SE", "Spotify AB",
      // Review finding: a three-letter form that is also a surname in capitals.
      "Hiroshi ASA", "Peter SIA", "Jan SAS", "Repsol SA",
    ]) {
      expect(screenAs(name, undefined), name).toEqual(["person", "company"]);
    }
    expect(isClearlyCompany("Maria da Silva")).toBe(false);
  });

  it("screens a name ending in a written legal form as a company", () => {
    expect(screenAs("Acme Holdings Ltd.", undefined)).toEqual(["company"]);
    expect(screenAs("Novo Nordisk A/S", undefined)).toEqual(["company"]);
    expect(screenAs("Siemens GmbH", undefined)).toEqual(["company"]);
    // A form that is never a name counts after a single word.
    expect(screenAs("Acme Ltd", undefined)).toEqual(["company"]);
    expect(screenAs("Acme Inc.", undefined)).toEqual(["company"]);
    expect(screenAs("Acme Holdings S.p.A.", undefined)).toEqual(["company"]);
  });

  // Written out, so that taking a form off a list, adding one or moving it is a
  // decision seen here. Every form is also run through the three tools below,
  // in officer-pep-screen.test.ts and in adverse-media-check.routing.test.ts.
  it("lists the forms that decide company, and the forms that do not", () => {
    expect([...COMPANY_FORMS].sort()).toEqual(
      "A/S ApS Corporation GmbH Inc Incorporated Limited Ltd Oyj S.p.A S.r.l d.o.o s.r.o".split(" ").sort());
    expect([...AMBIGUOUS_FORMS].sort()).toEqual((
      "LTD INC Corp LLC L.L.C LLP PLC Plc plc SARL PJSC JSC OJSC CJSC OOO OYJ AB AS ASA HB KB ANS DA ehf hf Oy OY AG KG SE SA S.A SAS " +
      "EIRL SRL Srl SpA BV B.V NV N.V OÜ SIA UAB a.s Tbk Bhd Pte Pty KK K.K Co").split(" ").sort());
    expect([...COMPANY_FORMS].filter((form) => AMBIGUOUS_FORMS.has(form))).toEqual([]);
    // Capitals only, with or without dots, can be initials.
    expect([...COMPANY_FORMS].filter((form) => /^[A-Z.]+$/.test(form))).toEqual([]);
  });

  it.each([...COMPANY_FORMS])("%s decides company, except alone, in capitals or under a trading name", (form) => {
    for (const name of [`Acme ${form}`, `Acme Holdings ${form}.`, `Acme, ${form},`]) expect(screenAs(name, undefined), name).toEqual(["company"]);
    for (const name of [form, `PERERA ${form.toUpperCase()}`, `John Smith t/a Acme ${form}`]) {
      expect(screenAs(name, undefined), name).toEqual(["person", "company"]);
    }
  });

  it("tells which names may still be a company's, in any case the forms are written in", () => {
    for (const form of [...COMPANY_FORMS, ...AMBIGUOUS_FORMS]) expect(mayBeCompany(`ACME ${form.toUpperCase()}`), form).toBe(true);
    for (const form of AMBIGUOUS_FORMS) expect(mayBeCompany(`Acme ${form}`), form).toBe(true);
    for (const name of ["Maria da Silva", "MARIA DA SILVA", "Mei Ling Sia", "Kim Se", "SE", "Acme Ltd", "王小明"]) expect(mayBeCompany(name), name).toBe(false);
  });

  // 2026-12-23: with two words before it, such an ending used to decide "company",
  // so these people were never screened as people.
  it.each([
    "Suresh Kumar K.K.", "Suresh Kumar KK", "Suresh Kumar K.K", "Venkata Rao N.V.", "Venkata Subba Rao NV", "Subramanian Iyer S.A.",
    "Krishna Murthy B.V.", "Hiroshi Ken ASA", "Mei Ling SIA", "Kim Min SE", "Paulo de SA", "Nguyen Van AS", "Jean Paul SAS",
    "Anna Maria Co.", "Jean Dupont EIRL", "Lee Min AG", "Volvo Cars AB", "Hiroshi Holdings ASA", "Smith Brothers Co.", "Agrofert Holding a.s.",
    "Tallinna Vesi OÜ", "Philips Holding N.V.",
    "Perera JSC", "Fernando L.L.C.", "Bandara LLP", "Dias OOO", "Silva PLC", "Ronald Corp", "Anna Berg & Co", "Anna Berg and Co.", "Gazprom Neft PJSC",
    "John Smith t/a Smith Plumbing Ltd", "John Smith T/A Smith Plumbing Ltd", "Jane Doe trading as Doe Foods Ltd", "Jane Doe d/b/a Doe Foods Inc.",
    "Jane Doe DBA Doe Foods Inc", "Jane Doe d.b.a. Doe Foods Inc", "Jane Doe doing business as Doe Foods Inc",
  ])("%s: an ending that can be a surname or initials never decides company", (name) => {
    expect(isClearlyCompany(name)).toBe(false);
    expect(screenAs(name, undefined)).toEqual(["person", "company"]);
    expect(screenAs(name, "company")).toEqual(["company"]);
    expect(screenAs(name, "person")).toEqual(["person"]);
  });

  it("screens a name without a legal form, or set in capitals, both ways", () => {
    expect(screenAs("Rosneft", undefined)).toEqual(["person", "company"]);
    expect(screenAs("MARIA DA SILVA", undefined)).toEqual(["person", "company"]);
  });

  it("follows an explicit entity_type and refuses an unknown one", () => {
    expect(screenAs("Spotify AB", "person")).toEqual(["person"]);
    expect(screenAs("Rosneft", "company")).toEqual(["company"]);
    expect(screenAs("Rosneft", "Organisation")).toEqual(["company"]);
    expect(() => screenAs("Rosneft", "vessel")).toThrow(/person.*company/);
    expect(screenAs("Volvo Cars AB", "both")).toEqual(["person", "company"]);
    expect(screenAs("Volvo Cars AB", "Any")).toEqual(["person", "company"]);
  });
});

describe("parseBirthDate", () => {
  it("converts YYYY-MM-DD for Dilisense", () => {
    expect(parseBirthDate("1952-10-07", "birth_date")).toEqual({ iso: "1952-10-07", dilisense: "07/10/1952" });
    expect(parseBirthDate(undefined, "birth_date")).toBeUndefined();
    expect(parseBirthDate("  ", "birth_date")).toBeUndefined();
  });

  it("refuses other shapes and impossible dates instead of dropping them", () => {
    expect(() => parseBirthDate("07/10/1952", "birth_date")).toThrow(/YYYY-MM-DD/);
    expect(() => parseBirthDate("1952-02-30", "birth_date")).toThrow(/real past date/);
    expect(() => parseBirthDate("2999-01-01", "birth_date")).toThrow(/real past date/);
  });
});

describe("sanctions-check", () => {
  const run = (input: Record<string, unknown>) => getExecutor("sanctions-check")!(input);

  it("queries both endpoints for an untyped name and merges the matches", async () => {
    stubDilisense({
      checkIndividual: [record("Ivan Petrov", "us_ofac_sdn", "SANCTION", "r1")],
      checkEntity: [record("Rosneft Oil Company", "eu_fsf", "SANCTION", "r2"), record("Ivan Petrov", "us_ofac_sdn", "SANCTION", "r1")],
    });
    const { output } = await run({ name: "Rosneft" });
    expect(calls.map((c) => c.split("?")[0]).sort()).toEqual(["checkEntity", "checkIndividual"]);
    expect(output.screened_as).toEqual(["person", "company"]);
    expect(output.schema).toBe("Both");
    // r1 came back from both sides and is listed once.
    expect(output.match_count).toBe(2);
    expect((output.matches as Array<{ matched_as: string }>).map((m) => m.matched_as)).toEqual(["person", "company"]);
    expect(output.is_sanctioned).toBe(true);
  });

  it("keeps two different listed people who share a name on one list", async () => {
    stubDilisense({
      checkIndividual: [
        record("Mohammad Hassan", "us_ofac_sdn", "SANCTION", "a"),
        record("Mohammad Hassan", "us_ofac_sdn", "SANCTION", "b"),
        record("Mohammad Hassan", "us_ofac_sdn"),
      ],
    });
    const { output } = await run({ name: "Mohammad Hassan", entity_type: "person" });
    expect(output.match_count).toBe(3);
  });

  it("interleaves the sides so company hits are listed beside many person hits", async () => {
    stubDilisense({
      checkIndividual: Array.from({ length: 12 }, (_, i) => record(`Person ${i}`, "un_sc", "SANCTION", `p${i}`)),
      checkEntity: [record("Some Company", "eu_fsf", "SANCTION", "c0")],
    });
    const { output } = await run({ name: "Some Name" });
    expect((output.matches as Array<{ matched_as: string }>).some((m) => m.matched_as === "company")).toBe(true);
    expect(output.match_count).toBe(13);
  });

  it("fails, unbilled, when the vendor answers without a record list", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ status: "ok" })));
    await expect(run({ name: "Rosneft", entity_type: "company" })).rejects.toThrow(/no found_records/);
    vi.stubGlobal("fetch", vi.fn(async () => json({ status: "ok" })));
    await expect(getExecutor("pep-check")!({ name: "Jane Doe" })).rejects.toThrow(/no found_records/);
  });

  it("reports no birth-date filter when only company records were screened", async () => {
    stubDilisense({ checkEntity: [] });
    const { output } = await run({ name: "Volvo Cars Limited", birth_date: "1960-05-04" });
    expect(output.birth_date_filter).toBeNull();
  });

  it("names the field that held the bad date", async () => {
    stubDilisense({});
    await expect(run({ name: "Jane Doe", birth_date: null, date_of_birth: "1/2/1970" })).rejects.toMatchObject({
      message: expect.stringContaining("'date_of_birth'"),
    });
    // An empty birth_date must not hide the other field's value.
    await expect(run({ name: "Jane Doe", birth_date: "", date_of_birth: "1/2/1970" })).rejects.toMatchObject({
      message: expect.stringContaining("'date_of_birth'"),
    });
    await expect(getExecutor("pep-check")!({ name: "Jane Doe", date_of_birth: "", birth_date: "1/2/1970" })).rejects.toMatchObject({
      message: expect.stringContaining("'birth_date'"),
    });
  });

  it("queries only the company endpoint for a name with a legal form", async () => {
    stubDilisense({ checkEntity: [] });
    const { output } = await run({ name: "Volvo Cars Limited" });
    expect(calls.map((c) => c.split("?")[0])).toEqual(["checkEntity"]);
    expect(output.schema).toBe("Company");
  });

  it("finds a listed person whose name ends like a legal form", async () => {
    for (const name of ["Anna Berg & Co", "John Smith t/a Smith Plumbing Ltd", ...[...AMBIGUOUS_FORMS].flatMap((form) => [`Perera ${form}`, `Venkata Rao ${form}.`])]) {
      stubDilisense({ checkIndividual: [record(name, "un_sc")] });
      const { output } = await run({ name });
      expect(output, name).toMatchObject({ is_sanctioned: true, match_count: 1, screened_as: ["person", "company"] });
    }
  });

  it("sends a person's name with a lower-case particle to the person endpoint", async () => {
    stubDilisense({ checkIndividual: [record("Maria da Silva", "un_sc")] });
    const { output } = await run({ name: "Maria da Silva", birth_date: "1960-05-04" });
    expect(calls.some((c) => c.startsWith("checkIndividual?") && c.includes("dob=04%2F05%2F1960"))).toBe(true);
    expect(calls.some((c) => c.startsWith("checkEntity?") && c.includes("dob="))).toBe(false);
    expect(output.is_sanctioned).toBe(true);
  });

  it("refuses a birth date it cannot use, before any vendor call", async () => {
    stubDilisense({});
    await expect(run({ name: "Maria da Silva", birth_date: "04/05/1960" })).rejects.toThrow(/YYYY-MM-DD/);
    expect(calls).toEqual([]);
  });

  it("says the country is not applied and when the list was cut", async () => {
    const many = Array.from({ length: 12 }, (_, i) => record(`Name ${i}`, `list_${i}`));
    stubDilisense({ checkIndividual: many });
    const { output } = await run({ name: "Common Name", entity_type: "person", country: "se" });
    expect(output.country_filter).toBe("SE");
    expect(output.country_filter_applied).toBe(false);
    expect(output.match_count).toBe(12);
    expect(output.matches_truncated).toBe(true);
    expect((output.matches as unknown[]).length).toBe(10);
  });

  it("fails the whole call when one side fails, rather than report half a screen", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) =>
        String(url).includes("checkEntity") ? new Response("x", { status: 503 }) : json({ found_records: [] }),
      ),
    );
    await expect(run({ name: "Rosneft" })).rejects.toThrow(/unavailable/);
  });
});

describe("pep-check", () => {
  const run = (input: Record<string, unknown>) => getExecutor("pep-check")!(input);

  it("refuses a birth date it cannot use, before any vendor call", async () => {
    stubDilisense({});
    await expect(run({ name: "Jane Doe", date_of_birth: "1970.01.31" })).rejects.toThrow(/YYYY-MM-DD/);
    expect(calls).toEqual([]);
  });

  it("passes a valid date, marks the country unapplied and flags truncation", async () => {
    const many = Array.from({ length: 11 }, (_, i) => record(`Jane Doe ${i}`, `pep_${i}`, "PEP"));
    stubDilisense({ checkIndividual: many });
    const { output } = await run({ name: "Jane Doe", date_of_birth: "1970-01-31", country: "gb" });
    expect(calls[0]).toContain("dob=31%2F01%2F1970");
    expect(output.birth_date_filter).toBe("1970-01-31");
    expect(output.country_filter_applied).toBe(false);
    expect(output.matches_truncated).toBe(true);
    expect(output.match_count).toBe(11);
  });
});
