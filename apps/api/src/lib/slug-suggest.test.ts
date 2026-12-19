import { describe, expect, it } from "vitest";
import { closestSlugs } from "./slug-suggest.js";

const LIVE = ["email-validate", "email-find", "dns-lookup", "swedish-company-data", "uk-company-data", "iban-validate"];

describe("closestSlugs", () => {
  it("puts the near miss first", () => {
    expect(closestSlugs("email-validator", LIVE)[0]).toBe("email-validate");
  });
  it("finds a reordered name by shared words", () => {
    expect(closestSlugs("company-data-sweden", LIVE)[0]).toBe("swedish-company-data");
  });
  it("suggests the exact slug for a mixed-case input", () => {
    expect(closestSlugs("Email-Validate", LIVE)[0]).toBe("email-validate");
  });
  it("returns at most the limit and nothing for an unrelated slug", () => {
    expect(closestSlugs("validate", LIVE).length).toBeLessThanOrEqual(3);
    expect(closestSlugs("zzzzzz", LIVE)).toEqual([]);
  });
});
