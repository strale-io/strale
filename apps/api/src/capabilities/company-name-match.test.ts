import { describe, expect, it } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./company-name-match.js";

interface Result {
  match: boolean;
  confidence: number;
  normalized_a: string;
  normalized_b: string;
  suffixes_removed: { a: string[]; b: string[] };
}

async function compare(name_a: string, name_b: string): Promise<Result> {
  const res = await getDirectExecutor("company-name-match")!({ name_a, name_b });
  return res.output as unknown as Result;
}

describe("company-name-match: dotted legal forms", () => {
  it.each<[string, string[]]>([
    ["SA", ["S.A.", "S. A.", "S.A", "s.a."]],
    ["NV", ["N.V.", "N. V."]],
    ["BV", ["B.V.", "B. V.", "B.V"]],
    ["SL", ["S.L.", "S. L."]],
    ["LLC", ["L.L.C.", "L. L. C.", "L.L.C"]],
    ["LLP", ["L.L.P.", "L. L. P."]],
    ["SpA", ["S.p.A.", "S. p. A.", "S.p.A"]],
    ["Srl", ["S.r.l.", "S. r. l."]],
    ["SARL", ["S.A.R.L.", "S. A. R. L.", "S.a.r.l."]],
    ["PLC", ["P.L.C.", "P. L. C."]],
    ["GmbH", ["G.m.b.H.", "G. m. b. H."]],
    ["SAS", ["S.A.S.", "S. A. S."]],
    ["A/S", ["a/s"]],
  ])("treats %s written with dots like the plain form", async (plain, variants) => {
    for (const variant of variants) {
      const out = await compare(`Nordvik ${variant}`, `Nordvik ${plain}`);
      expect(out.normalized_a, variant).toBe(out.normalized_b);
      expect(out.suffixes_removed.a, variant).toEqual(out.suffixes_removed.b);
      expect(out.confidence, variant).toBe(1);
    }
  });

  it("reads a dotted form before a bracket, comma, &, slash or another legal form", async () => {
    expect((await compare("Nordvik,S.A., Holding", "Nordvik")).normalized_a).toBe("nordvik");
    expect((await compare("Nordvik (B.V.)", "Nordvik")).confidence).toBe(1);
    for (const tail of ["& Co", "/ Nordia", "Holding", "Ltd", "de C.V."]) {
      const dotted = await compare(`Nordvik S.A. ${tail}`, `Nordvik SA ${tail}`);
      expect(dotted.normalized_a, tail).toBe(dotted.normalized_b);
    }
  });

  // At the start of a name, dotted letters may be a person's initials. These
  // score as they did before dotted forms were joined.
  it.each<[string, string, number]>([
    ["S.A. Smith Ltd", "Smith Ltd", 0.46],
    ["N.V. Patel & Co", "Patel & Co", 0.27],
    ["P.L.C. Systems Inc", "S.A. Systems Inc", 0.59],
    ["S.A. Smith Ltd", "S.L. Smith Ltd", 0.79],
    ["(S.A.) Smith Ltd", "Smith Ltd", 0.46],
  ])("keeps the initials in %j against %j", async (a, b, confidence) => {
    expect((await compare(a, b)).confidence).toBe(confidence);
  });

  it.each<[string, string]>([
    ["Cemex S.A.B. de C.V.", "Cemex SAB de CV"],
    ["Nordvik C.V.", "Nordvik CV"],
    ["Nordvik S.L.U.", "Nordvik SLU"],
    ["Nordvik S.A.U.", "Nordvik SAU"],
    ["Nordvik B.V.B.A.", "Nordvik BVBA"],
    ["Heineken N.V.", "Heineken NV"],
    ["Telefonica S.A.", "Telefonica SA"],
  ])("matches %j with %j", async (a, b) => {
    const out = await compare(a, b);
    expect(out.normalized_a).toBe(out.normalized_b);
    expect(out.confidence).toBe(1);
  });

  it.each([
    ["U.S.A. Nordvik", "u s a nordvik"],
    ["U. S. A. Nordvik", "u s a nordvik"],
    ["S.A.M. Nordvik", "s a m nordvik"],
    ["Nordvik S.A.Mills", "nordvik s a mills"],
    ["Nordviks. a firm", "nordviks a firm"],
    ["A.B.V. Nordvik", "a b v nordvik"],
    ["S.A. Nordvik", "s a nordvik"],
    ["Nordvik S.A. Mills", "nordvik s a mills"],
  ])("strips nothing from inside %j", async (name, normalized) => {
    expect((await compare(name, name)).normalized_a).toBe(normalized);
  });

  it("leaves Inc. and Ltd. as before", async () => {
    const out = await compare("Nordvik Inc.", "Nordvik Ltd.");
    expect(out.suffixes_removed).toEqual({ a: ["inc"], b: ["ltd"] });
    expect(out.confidence).toBe(1);
  });
});

describe("company-name-match: SARL written with dots joins anywhere", () => {
  it.each<[string, string]>([
    ["S.A.R.L. Dupont", "SARL Dupont"],
    ["S.a.r.l. Martin", "Martin"],
    ["S.A.R.L Dupont et Fils", "Dupont et Fils SARL"],
    ["Dupont S.A.R.L. Paris", "Dupont Paris"],
    ["Dupont S.A.R.L. - Paris", "Dupont SARL - Paris"],
    ["S. A. R. L. Dupont", "SARL Dupont"],
    ["S.A.R.L. J. Dupont", "SARL J. Dupont"],
    ["S.a.r.l.Dupont", "SARL Dupont"],
    ["Inditex S.A. - Spain", "Inditex SA - Spain"],
    ["Inditex S.A.-Spain", "Inditex SA-Spain"],
    ["Heineken N.V. – Amsterdam", "Heineken NV – Amsterdam"],
  ])("matches %j with %j", async (a, b) => {
    const out = await compare(a, b);
    expect(out.match).toBe(true);
    expect(out.confidence).toBe(1);
  });
});
