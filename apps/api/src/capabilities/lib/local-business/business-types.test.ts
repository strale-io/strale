import { describe, expect, it } from "vitest";
import { CATEGORY_IDS, SYNONYMS, key, matchBusinessType } from "./business-types.js";

describe("matchBusinessType", () => {
  it("lists only ids the data has, under keys a search can reach", () => {
    expect(CATEGORY_IDS.length).toBeGreaterThan(2000);
    for (const [word, ids] of Object.entries(SYNONYMS)) {
      expect(key(word), word).toBe(word);
      for (const id of ids) expect(CATEGORY_IDS, `${word} -> ${id}`).toContain(id);
    }
  });

  it.each([
    ["dentists", ["dental_clinic"]],
    ["Plumber", ["plumbing"]],
    ["Hair salons", ["hair_salon"]],
    ["hair_salon", ["hair_salon"]],
    ["Italian restaurants", ["italian_restaurant"]],
    ["cafés", ["cafe", "coffee_shop"]],
    ["hotel", ["hotel"]],
  ])("reads %s", (text, ids) => expect(matchBusinessType(text)).toEqual({ ids }));

  it("refuses what it does not know instead of guessing", () => {
    expect(matchBusinessType("xyzzy")).toEqual({ ids: null, tooMany: false, suggestions: [] });
    expect(matchBusinessType("!!")).toEqual({ ids: null, tooMany: false, suggestions: [] });
    const near = matchBusinessType("dentist in Gothenburg");
    expect(near).toMatchObject({ ids: null, suggestions: expect.arrayContaining(["dental_clinic"]) });
    expect(matchBusinessType("constructor").ids).toBeNull();
  });

  it("says when the words fit too many kinds", () => {
    expect(matchBusinessType("store")).toMatchObject({ ids: null, tooMany: true });
  });
});
