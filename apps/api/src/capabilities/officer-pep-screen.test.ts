/**
 * Audit item 3, part two (2026-12-21): PEP screening of a company's officers.
 * The KYB bundles screened the company name against a PEP list, which can
 * never match. officer-pep-screen screens the people on the registry's officer
 * list instead: persons only, up to five, directors first, nothing silently
 * dropped, and a vendor failure never reads as a clean screen.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getExecutor } from "./index.js";
import { AMBIGUOUS_FORMS, COMPANY_FORMS } from "./lib/screening-input.js";
import { MAX_INPUT_ENTRIES, MAX_SCREENED, selectOfficers } from "./officer-pep-screen.js";

const savedKey = process.env.DILISENSE_API_KEY;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

let screened: Array<{ name: string | null; dob: string | null }> = [];
function stubDilisense(pepNames: string[] = [], status = 200) {
  screened = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL) => {
      const u = new URL(String(url));
      const name = u.searchParams.get("names");
      screened.push({ name, dob: u.searchParams.get("dob") });
      if (status !== 200) return json({ error: "x" }, status);
      const found = name && pepNames.includes(name)
        ? [{ name, source_id: "dilisense_pep", source_type: "PEP", pep_type: "member_of_parliament", positions: ["MP"], citizenship: ["NO"] }]
        : [];
      return json({ found_records: found });
    }),
  );
}

async function run(input: Record<string, unknown>) {
  const exec = getExecutor("officer-pep-screen");
  if (!exec) throw new Error("officer-pep-screen not registered");
  return exec(input);
}

beforeEach(() => {
  process.env.DILISENSE_API_KEY = "test-dilisense";
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (savedKey === undefined) delete process.env.DILISENSE_API_KEY;
  else process.env.DILISENSE_API_KEY = savedKey;
});

describe("selectOfficers: who on the list is screened", () => {
  it("reads every registry shape the KYB bundles pass", () => {
    const { screen } = selectOfficers([
      // NO / UK / AT / ES legal_representatives objects
      { type: "person", name: "Kari Nordmann", role: "Daglig leder", date_of_birth: "1970-01-31" },
      // DE directors objects
      { name: "Max Mustermann", role: "Geschäftsführer" },
      // FR / GR "Name (Role)" strings
      "Jean Dupont (Président)",
    ]);
    expect(screen.map((o) => o.name)).toEqual(["Kari Nordmann", "Max Mustermann", "Jean Dupont"]);
    expect(screen[2].role).toBe("Président");
    expect(screen[0].date_of_birth).toEqual({ iso: "1970-01-31", dilisense: "31/01/1970" });
  });

  it("leaves out organisations, by registry type or legal form, and says so", () => {
    const { screen, skipped } = selectOfficers([
      { type: "organisation", name: "Revisjon AS", role: "Revisor" },
      { type: "person", name: "Ola Nordmann", role: "Styreleder" },
      "Acme Holdings Ltd (corporate-director)",
      "Big Auditors GmbH",
    ]);
    expect(screen.map((o) => o.name)).toEqual(["Ola Nordmann"]);
    expect(skipped.map((s) => [s.name, s.reason])).toEqual([
      ["Revisjon AS", "organisation"],
      ["Acme Holdings Ltd", "organisation"],
      ["Big Auditors GmbH", "organisation"],
    ]);
  });

  it("turns Companies House 'SURNAME, Given' into natural order and drops duplicates", () => {
    const { screen, skipped } = selectOfficers([
      { type: "person", name: "SMITH, John Paul", role: "director" },
      { type: "person", name: "John Paul SMITH", role: "secretary" },
    ]);
    expect(screen.map((o) => o.name)).toEqual(["John Paul SMITH"]);
    expect(skipped).toEqual([{ name: "John Paul SMITH", role: "secretary", reason: "duplicate" }]);
  });

  it("drops an entry that is only a role, as French legal-person directors render", () => {
    const { screen, skipped } = selectOfficers([" (Commissaire aux comptes titulaire)", "Marie Curie (Gérant)"]);
    expect(screen.map((o) => o.name)).toEqual(["Marie Curie"]);
    expect(skipped[0].reason).toBe("no_name");
  });

  it("screens directors before other roles and reports everyone past the limit", () => {
    const list = [
      "Person One (Secretary)",
      "Person Two (Prokurist)",
      ...Array.from({ length: 6 }, (_, i) => `Director Number${i} (Director)`),
    ];
    const { screen, skipped } = selectOfficers(list);
    expect(screen).toHaveLength(MAX_SCREENED);
    expect(screen.every((o) => o.role === "Director")).toBe(true);
    expect(skipped.filter((s) => s.reason === "over_limit").map((s) => s.name)).toEqual([
      "Director Number5",
      "Person One",
      "Person Two",
    ]);
  });

  it("recognises a comma-separated company name before reordering it", () => {
    const { screen, skipped } = selectOfficers(["Acme, Inc.", "Example Holdings, Ltd", "Ola Nordmann"]);
    expect(screen.map((o) => o.name)).toEqual(["Ola Nordmann"]);
    expect(skipped.map((s) => s.reason)).toEqual(["organisation", "organisation"]);
  });

  it("screens a person whose surname is also a short legal form", () => {
    const { screen } = selectOfficers(["Nguyen Van SA (Director)", "Lee Min AS"]);
    expect(screen.map((o) => o.name)).toEqual(["Nguyen Van SA", "Lee Min AS"]);
  });

  it.each([...COMPANY_FORMS])("Acme %s is left out as an organisation, but not when it is all in capitals", (form) => {
    expect(selectOfficers([`Acme ${form} (Director)`]).skipped).toEqual([{ name: `Acme ${form}`, role: "Director", reason: "organisation" }]);
    expect(selectOfficers([`PERERA ${form.toUpperCase()} (Director)`]).screen).toHaveLength(1);
  });

  it.each([...AMBIGUOUS_FORMS, ...[...COMPANY_FORMS].map((form) => form.toUpperCase())])(
    "a name ending in %s comes after clear personal names of the same rank",
    (form) => {
      const { screen } = selectOfficers([`PERERA ${form} (Director)`, "Jan Jansen (Director)", "Piet Pietersen (Secretary)"]);
      expect(screen.map((o) => o.name)).toEqual(["Jan Jansen", `PERERA ${form}`, "Piet Pietersen"]);
    },
  );

  it("sees a legal form after a comma, before the name is put in natural order", () => {
    const { screen } = selectOfficers(["ACME, LTD (Director)", "John Smith t/a Smith Plumbing Ltd (Director)", "SE, Kim (Director)", "Jan Jansen (Director)"]);
    // "SURNAME, Given" is a person, also when the surname is a legal form.
    expect(screen.map((o) => o.name)).toEqual(["Kim SE", "Jan Jansen", "LTD ACME", "John Smith t/a Smith Plumbing Ltd"]);
  });

  it("takes a name in capitals for a person's when the list also has it in a person's spelling", () => {
    const { screen } = selectOfficers(["KIM SE (Director)", "Kim Se (Director)", ...Array.from({ length: 5 }, (_, i) => `Board Member${i} (Director)`)]);
    expect(screen[0].name).toBe("KIM SE");
  });

  it("does not let companies in capitals take the places of people", () => {
    const { screen, skipped } = selectOfficers([...["ONE", "TWO", "THREE", "FOUR", "FIVE"].map((n) => `ACME ${n} LIMITED (Director)`), "Jan Jansen (Director)", "SMITH, John (Director)"]);
    expect(screen.slice(0, 2).map((o) => o.name)).toEqual(["Jan Jansen", "John SMITH"]);
    expect(skipped.map((s) => [s.name, s.reason])).toEqual([["ACME FOUR LIMITED", "over_limit"], ["ACME FIVE LIMITED", "over_limit"]]);
  });

  it.each([...[...AMBIGUOUS_FORMS].map((form) => `Perera ${form}`), "PERERA JSC", "王小明 LLC", "Fernando L.L.C.", "Ronald Corp", "Anna Berg & Co", "John Smith t/a Smith Plumbing Ltd", "Suresh Kumar K.K.", "Suresh Kumar KK", "Venkata Rao N.V.", "Hiroshi Ken ASA", "Mei Ling SIA", "Kim Min SE", "Paulo de SA", "Krishna Murthy B.V.", "Jean Dupont EIRL", "Anna Maria Co."])(
    "%s is screened, not left out as an organisation",
    (name) => {
      const { screen, skipped } = selectOfficers([`${name} (Director)`]);
      expect(screen.map((o) => o.name)).toEqual([name]);
      expect(skipped).toEqual([]);
    },
  );

  it("takes people before possible companies of the same rank, and lists whoever did not fit", () => {
    const { screen, skipped } = selectOfficers([
      ...Array.from({ length: 5 }, (_, i) => `Holding Number${i} B.V. (Director)`),
      "Jan Jansen (Director)",
      "Piet Pietersen (Secretary)",
    ]);
    expect(screen.map((o) => o.name)).toEqual(["Jan Jansen", ...Array.from({ length: 4 }, (_, i) => `Holding Number${i} B.V.`)]);
    expect(skipped).toEqual([
      { name: "Holding Number4 B.V.", role: "Director", reason: "over_limit" },
      { name: "Piet Pietersen", role: "Secretary", reason: "over_limit" },
    ]);
  });

  it("puts managing directors first in the Nordic, Baltic, Central European and Greek role names", () => {
    for (const role of ["Direktør", "Verkställande direktör", "juhatuse liige", "jednatel", "Prezes zarządu", "toimitusjohtaja", "Amministratore unico", "Bestuurder", "Μέλος Δ.Σ."]) {
      const list = [...Array.from({ length: 5 }, (_, i) => `Auditor Person${i} (Revisor)`), `Real Boss (${role})`];
      expect(selectOfficers(list).screen[0].name, role).toBe("Real Boss");
    }
  });

  it("keeps two people of the same name with different known birth dates", () => {
    const { screen, skipped } = selectOfficers([
      { name: "Kari Nordmann", date_of_birth: "1970-01-31" },
      { name: "Kari Nordmann", date_of_birth: "1985-06-02" },
      { name: "Kari Nordmann", date_of_birth: "1985-06-02" },
    ]);
    expect(screen).toHaveLength(2);
    expect(skipped.map((s) => s.reason)).toEqual(["duplicate"]);
  });

  it("screens an undated namesake after a dated one, but not a dated one after an undated one", () => {
    expect(selectOfficers([{ name: "John Smith", date_of_birth: "1970-01-01" }, { name: "John Smith" }]).screen).toHaveLength(2);
    expect(selectOfficers([{ name: "John Smith" }, { name: "John Smith", date_of_birth: "1970-01-01" }]).screen).toHaveLength(1);
  });

  it("keeps the director role when one person is listed as secretary and director", () => {
    const { screen } = selectOfficers([
      "Other Person (Secretary)",
      { name: "SMITH, John", role: "secretary" },
      ...Array.from({ length: 4 }, (_, i) => `Board Member${i} (Director)`),
      { name: "John SMITH", role: "director" },
    ]);
    expect(screen.map((o) => o.name)).toContain("John SMITH");
    expect(screen.find((o) => o.name === "John SMITH")!.role).toBe("director");
    expect(screen.map((o) => o.name)).not.toContain("Other Person");
  });

  it("does not take an indirect owner for a director", () => {
    const list = [...Array.from({ length: 5 }, (_, i) => `Owner Person${i} (Indirect owner)`), "Real Boss (Administrateur)"];
    expect(selectOfficers(list).screen[0].name).toBe("Real Boss");
  });

  it("counts entries past the read limit instead of dropping them silently", () => {
    const list = [...Array.from({ length: MAX_INPUT_ENTRIES }, (_, i) => `Secretary Person${i} (Secretary)`), "Real Boss (Director)"];
    const { notReadCount, skipped } = selectOfficers(list);
    expect(notReadCount).toBe(1);
    expect(skipped.filter((s) => s.reason === "over_limit")).toHaveLength(MAX_INPUT_ENTRIES - MAX_SCREENED);
  });

  it("screens without a registry date of birth it cannot read, rather than refusing", () => {
    const { screen } = selectOfficers([{ name: "Kari Nordmann", date_of_birth: "31.01.1970" }]);
    expect(screen[0].date_of_birth).toBeNull();
  });
});

describe("officer-pep-screen executor", () => {
  it("screens each selected person once and names the PEPs", async () => {
    stubDilisense(["Ola Nordmann"]);
    const result = await run({
      officers: [
        { type: "person", name: "Ola Nordmann", role: "Styreleder" },
        { type: "person", name: "Kari Nordmann", role: "Daglig leder", date_of_birth: "1970-01-31" },
        { type: "organisation", name: "Revisjon AS", role: "Revisor" },
      ],
      country: "no",
    });
    expect(screened).toEqual([
      { name: "Ola Nordmann", dob: null },
      { name: "Kari Nordmann", dob: "31/01/1970" },
    ]);
    const out = result.output as Record<string, any>;
    expect(out.any_pep).toBe(true);
    expect(out.pep_officers).toEqual(["Ola Nordmann"]);
    expect(out.screened_count).toBe(2);
    expect(out.officers_received).toBe(3);
    expect(out.skipped_count).toBe(1);
    expect(out.country_filter).toBe("NO");
    expect(out.country_filter_applied).toBe(false);
    expect(out.results[0].matches[0]).toMatchObject({ classification: "member_of_parliament", positions: ["MP"] });
    expect(out.all_people_screened).toBe(true);
    expect(out.unscreened_count).toBe(0);
  });

  it("never claims full coverage when an entry had no name it could read", async () => {
    stubDilisense();
    const out = (await run({ officers: [{ name: "Kari Nordmann" }, { first_name: "Ola", last_name: "Nordmann" }] })).output as Record<string, any>;
    expect(screened.map((s) => s.name)).toEqual(["Kari Nordmann"]);
    expect(out.all_people_screened).toBe(false);
    expect(out.unscreened_count).toBe(1);
    expect(out.skipped).toEqual([{ name: "", role: null, reason: "unreadable" }]);
  });

  it("reports the PEP whose name ends in initials that are also a legal form", async () => {
    for (const name of ["Venkata Rao N.V.", "Perera JSC", "Fernando L.L.C.", "Silva PLC", "Bandara LLP", "Dias OOO", "Anna Berg & Co"]) {
      stubDilisense([name]);
      const out = (await run({ officers: [`${name} (Director)`, "Ola Nordmann (Director)"] })).output as Record<string, any>;
      expect(out).toMatchObject({ any_pep: true, pep_officers: [name], screened_count: 2, skipped: [], all_people_screened: true });
    }
  });

  it("shows an organisation it left out, and still says everyone was screened", async () => {
    stubDilisense();
    const out = (await run({ officers: ["Ola Nordmann", "Acme Holdings Ltd (corporate-director)"] })).output as Record<string, any>;
    expect(out.skipped).toEqual([{ name: "Acme Holdings Ltd", role: "corporate-director", reason: "organisation" }]);
    expect(out).toMatchObject({ skipped_count: 1, all_people_screened: true, unscreened_count: 0 });
  });

  it("never claims everyone was screened when possible companies fill the places", async () => {
    stubDilisense();
    const holdings = Array.from({ length: 5 }, (_, i) => `Holding Number${i} B.V. (Director)`);
    const out = (await run({ officers: [...holdings, "Piet Pietersen (Secretary)"] })).output as Record<string, any>;
    expect(screened).toHaveLength(MAX_SCREENED);
    expect(out).toMatchObject({ any_pep: false, all_people_screened: false, unscreened_count: 1 });
    expect(out.skipped).toEqual([{ name: "Piet Pietersen", role: "Secretary", reason: "over_limit" }]);
  });

  it("says a screen with people left out is not complete, even with no match", async () => {
    stubDilisense();
    const out = (await run({ officers: Array.from({ length: 7 }, (_, i) => `Board Member${i} (Board member)`) })).output as Record<string, any>;
    expect(out.any_pep).toBe(false);
    expect(out.all_people_screened).toBe(false);
    expect(out.unscreened_count).toBe(2);
  });

  it("never calls the vendor more than the limit, however long the list", async () => {
    stubDilisense();
    await run({ officers: Array.from({ length: 40 }, (_, i) => `Board Member${i} (Board member)`) });
    expect(screened).toHaveLength(MAX_SCREENED);
  });

  it("refuses, before any vendor call, a missing list or one with no person on it", async () => {
    stubDilisense();
    await expect(run({})).rejects.toThrow(/'officers' is required/);
    await expect(run({ officers: [] })).rejects.toThrow(/'officers' is required/);
    await expect(run({ officers: ["Acme Holdings Ltd (corporate-director)"] })).rejects.toThrow(/no person to screen/);
    expect(screened).toHaveLength(0);
  });

  it("fails the whole call when any one screen fails, so a partial screen never reads as clean", async () => {
    stubDilisense([], 503);
    await expect(run({ officers: ["Ola Nordmann (Styreleder)", "Kari Nordmann (Daglig leder)"] })).rejects.toThrow(
      /unavailable: HTTP 503/,
    );
  });

  it("fails on an answer without a record list instead of reporting no match", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ total_hits: 0 })));
    await expect(run({ officers: ["Ola Nordmann"] })).rejects.toThrow(/no found_records list/);
  });

  it("accepts the bundle field names legal_representatives and directors", async () => {
    stubDilisense();
    await run({ legal_representatives: [{ type: "person", name: "Ola Nordmann" }] });
    await run({ directors: ["Jean Dupont (Président)"] });
    await run({ officers: [], legal_representatives: [{ type: "person", name: "Kari Nordmann" }] });
    expect(screened.map((s) => s.name)).toEqual(["Ola Nordmann", "Jean Dupont", "Kari Nordmann"]);
  });
});
