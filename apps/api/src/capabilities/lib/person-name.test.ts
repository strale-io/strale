import { describe, expect, it } from "vitest";
import { looksLikePersonName } from "./person-name.js";

describe("looksLikePersonName", () => {
  it.each(["Anna Testsson", "AnnaTestsson", "anna testsson", "Anna-Maria Testsson", "Jürgen Testmann", "Dr. Testsson", "anna_testsson", "Paul T. Testman"])(
    "reads '%s' as a person", (text) => { expect(looksLikePersonName(text)).toBe(true); });
  it.each(["spotify", "climate change", "Anna", "World Cup 2026", "The Anna Testsson Foundation", "Anna Testsson Museum", "Paul Testman Partners LLP", "New York Times", "Paris climate deal", "", "GDPR"])(
    "does not read '%s' as a person", (text) => { expect(looksLikePersonName(text)).toBe(false); });
  it("misses a name run together in small letters, a surname alone and a rarer given name", () => {
    for (const text of ["annatestsson", "Testsson", "Xyzzina Testsson"]) expect(looksLikePersonName(text)).toBe(false);
  });
});
