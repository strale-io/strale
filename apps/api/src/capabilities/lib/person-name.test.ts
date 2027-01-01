import { describe, expect, it } from "vitest";
import { looksLikePersonName, mayNamePerson } from "./person-name.js";

/** Every person here is invented. */
describe("looksLikePersonName", () => {
  it.each([
    "Anna Testsson", "AnnaTestsson", "anna testsson", "Anna-Maria Testsson", "Jürgen Testmann", "Dr. Testsson", "anna_testsson", "Paul T. Testman",
    "Testsson Anna", "Testsson, Anna", "ANNATESTSSON", "annatestsson", "testssonanna", "the Anna Testsson", "a Testsson named Anna", "about Anna Testsson 1980", "Anna Testsson news", "Testsson Dr",
    "Anna's Testsson", "ＡＮＮＡ ＴＥＳＴＳＳＯＮ", "Anna Testsson school", "Anna and Testsson",
  ])("reads '%s' as a person", (text) => { expect(looksLikePersonName(text)).toBe(true); });
  it.each([
    "spotify", "climate change", "Anna", "the Anna", "World Cup 2026", "The Anna Testsson Foundation", "Anna Testsson Museum", "Paul Testman Partners LLP", "New York Times", "Paris climate deal", "", "GDPR",
    "opensource", "christmas", "Christmas market", "christmasmarket", "generic medicine", "Santiago", "sanfrancisco", "JOHANNESBURG", "ryanair", "marketing", "Philippines election", "umbrella", "argentina", "l'origine",
  ])("does not read '%s' as a person", (text) => { expect(looksLikePersonName(text)).toBe(false); });
  it("misses a surname alone, a rarer given name, an initial, a name that is an everyday word and other alphabets", () => {
    for (const text of ["Testsson", "Xyzzina Testsson", "xyzzinatestsson", "A. Testsson", "Grace Testsson", "Анна Тестссон"]) expect(looksLikePersonName(text)).toBe(false);
  });
  it("also refuses stories and companies that carry a given name", () => {
    for (const text of ["King Charles coronation", "Testco & Anna", "tommytestfiger"]) expect(looksLikePersonName(text)).toBe(true);
  });
});

describe("mayNamePerson", () => {
  it.each(["Anna", "Grace", "Xyzzina and Anna", "annatestsson", "Example | Anna", "Dr X"])("finds a sign of a person in '%s'", (text) => { expect(mayNamePerson(text)).toBe(true); });
  it.each(["Example News", "The New York Times", "NASA", ""])("finds none in '%s'", (text) => { expect(mayNamePerson(text)).toBe(false); });
});
