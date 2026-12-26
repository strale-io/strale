import { describe, expect, it } from "vitest";
import { nameRules, nameWithoutForm } from "./exact-company-name.js";

const RULES = nameRules([{ form: "AS", written: ["as"] }], /^as\s/i);

describe("nameWithoutForm", () => {
  it("bounds the work on long names: a text no register holds is left as it is", () => {
    const long = `AS ${"word ".repeat(80).trim()}`;
    expect(nameWithoutForm(long, RULES)).toBe(long);
    expect(nameWithoutForm("AS Example", RULES)).toBe("Example");
  });
});
