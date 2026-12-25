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

  it("reads a dotted form before a bracket or comma, and at the start", async () => {
    expect((await compare("Nordvik,S.A., Holding", "Nordvik")).normalized_a).toBe("nordvik");
    expect((await compare("Nordvik (B.V.)", "Nordvik")).confidence).toBe(1);
    expect((await compare("N.V. Nordvik", "Nordvik NV")).confidence).toBe(1);
  });

  it.each([
    ["U.S.A. Nordvik", "u s a nordvik"],
    ["U. S. A. Nordvik", "u s a nordvik"],
    ["S.A.M. Nordvik", "s a m nordvik"],
    ["Nordvik S.A.Mills", "nordvik s a mills"],
    ["Nordviks. a firm", "nordviks a firm"],
    ["A.B.V. Nordvik", "a b v nordvik"],
  ])("strips nothing from inside %j", async (name, normalized) => {
    expect((await compare(name, name)).normalized_a).toBe(normalized);
  });

  it("leaves Inc. and Ltd. as before", async () => {
    const out = await compare("Nordvik Inc.", "Nordvik Ltd.");
    expect(out.suffixes_removed).toEqual({ a: ["inc"], b: ["ltd"] });
    expect(out.confidence).toBe(1);
  });
});
