import { describe, expect, it } from "vitest";
import { CATEGORY_IDS, SYNONYMS, key, matchBusinessType } from "./business-types.js";

describe("matchBusinessType", () => {
  it("lists only ids the data has, and never hides an id behind another", () => {
    expect(CATEGORY_IDS.length).toBeGreaterThan(2000);
    for (const [word, ids] of SYNONYMS) {
      for (const id of ids) expect(CATEGORY_IDS, `${word} -> ${id}`).toContain(id);
      const spelled = CATEGORY_IDS.find((id) => key(id) === word);
      if (spelled) expect(ids, word).toContain(spelled);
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
    ["security", ["security_service", "security_systems"]],
    ["glasses", ["eyewear_store", "vision_or_eye_care_clinic"]],
    ["shoes", ["shoe_store"]],
    ["swimming pools", ["swimming_pool"]],
    ["print shop", ["printing_service"]],
    ["Garden centre", ["nursery_and_gardening_store"]],
    ["B&B", ["bed_and_breakfast"]],
  ])("reads %s", (text, ids) => expect(matchBusinessType(text)).toEqual({ ids }));

  // Each of these is a word inside the id of another trade (hot dogs, auto glass).
  it.each([
    ["dog", "dog_trainer"],
    ["glass", "auto_glass_service"],
    ["nursery", "child_care_and_day_care"],
    ["nursery", "nursery_and_gardening_store"],
    ["pool", "swimming_pool"],
    ["pools", "pool_hall"],
    ["printer", "printing_service"],
    ["printer", "computer_store"],
    ["clinic", "dental_clinic"],
    ["gun shop", "gun_and_ammo_store"],
    ["dentist in Gothenburg", "dental_clinic"],
  ])("does not guess from %s, but offers %s", (text, offered) => {
    expect(matchBusinessType(text)).toEqual({ ids: null, suggestions: expect.arrayContaining([offered]) });
  });

  it("refuses what it does not know instead of guessing", () => {
    for (const text of ["xyzzy", "!!", "store", "constructor"]) expect(matchBusinessType(text)).toEqual({ ids: null, suggestions: [] });
  });
});
