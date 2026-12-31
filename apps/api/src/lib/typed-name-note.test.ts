import { describe, expect, it } from "vitest";
import { typedNameNote } from "./typed-name-note.js";

describe("typedNameNote", () => {
  type Step = Parameters<typeof typedNameNote>[0]["steps"][number];
  const REGISTER = { capabilitySlug: "uk-company-data", inputMap: { company_number: "$input.company_number" } };
  const SANCTIONS = { capabilitySlug: "sanctions-check", inputMap: { name: "$steps[0].company_name" } };
  const note = (typed: unknown, registered: unknown = "TESCO PLC", steps: Step[] = [REGISTER, SANCTIONS]) =>
    typedNameNote({ steps, step: 0, answer: { company_name: registered }, typed });

  it("names both names and says which one the checks use", () => {
    expect(note(" Wrong Company Ltd ")).toEqual({
      typed_name: "Wrong Company Ltd",
      register_name: "TESCO PLC",
      note: 'You sent the company name "Wrong Company Ltd". For the number you sent, the company register gave "TESCO PLC". ' +
        'The checks that look for the company by name use "TESCO PLC", not "Wrong Company Ltd". If that is not the company you meant, check the number.',
    });
  });

  it.each([
    ["Tesco", "TESCO PLC"], ["tesco  plc", "TESCO PLC"], ["Tesco Public Limited Company", "TESCO PLC"], ["J D Example", "JD EXAMPLE LIMITED"],
    ["Volvo AB", "Aktiebolaget Volvo"], ["Ahlens", "ÅHLÉNS AB"], ["Orsted A/S", "Ørsted A/S"], ["Example AB", "Example AB (publ)"], ["A and B Example Ltd", "A & B EXAMPLE LTD"],
    ["Example GmbH", "Example Gesellschaft mit beschränkter Haftung"], ["Example Corp", "EXAMPLE CORPORATION"], ["Example Company Ltd.", "EXAMPLE COMPANY LIMITED"],
  ])("is silent for %s against %s", (typed, registered) => {
    expect(note(typed, registered)).toBeNull();
  });

  it.each([
    ["another company", "Sainsbury's", "TESCO PLC"], ["another legal form", "Tesco Ltd", "TESCO PLC"], ["a form of another country", "Example Ltd", "Example AB"],
    ["Co", "Example Co Ltd", "EXAMPLE LTD"], ["Company", "Example", "EXAMPLE COMPANY LIMITED"], ["The", "The Example Ltd", "EXAMPLE LTD"],
    ["Corp before the form", "Example Corp Ltd", "EXAMPLE LTD"], ["Corp for the form", "Example Corp", "EXAMPLE"], ["Corporation on the register", "Example", "EXAMPLE CORPORATION"],
    ["two forms", "Example Limited Ltd", "EXAMPLE LTD"], ["other numbers", "1.5 Example Ltd", "15 EXAMPLE LTD"], ["another company of the group", "Example Holding AB", "Example AB"],
    ["a former or trade name", "Example Trading", "EXAMPLE SERVICES LTD"], ["a number", "00445790", "TESCO PLC"], ["a JSON number", 445790, "TESCO PLC"],
  ])("speaks up for %s", (_label, typed, registered) => {
    expect(note(typed, registered)).toMatchObject({ typed_name: String(typed), register_name: registered });
  });

  it.each([["nothing", undefined], ["null", null], ["a blank text", "  "]])("is silent when the caller typed %s", (_label, typed) => {
    expect(note(typed)).toBeNull();
  });

  it.each([["null", null], ["a blank text", " "], ["something else than a text", 5]])("is silent when the register gave %s for a name", (_label, registered) => {
    expect(note("Example AB", registered)).toBeNull();
  });

  it("cuts a very long text short", () => {
    const { typed_name } = note(`TESCO ${"x".repeat(500_000)}`)!;
    expect(typed_name).toHaveLength(301);
    expect(typed_name.endsWith("…")).toBe(true);
  });

  it("never holds half a character, which the database refuses", () => {
    expect(note(`${"x".repeat(299)}😀${"y".repeat(50)}`)!.typed_name).toBe(`${"x".repeat(299)}…`);
    expect(note("Wrong \ud83d Company\u0000 Ltd")!.typed_name).toBe("Wrong  Company Ltd");
  });

  it.each<[string, Step[]]>([
    ["the register was asked with the typed name itself", [{ ...REGISTER, inputMap: { company_name: "$input.company_name" } }, SANCTIONS]],
    ["a check still looks for the typed name", [REGISTER, SANCTIONS, { capabilitySlug: "adverse-media-check", inputMap: { name: "$input.company_name" } }]],
    ["no check looks for the register's name", [REGISTER, { ...SANCTIONS, inputMap: { name: "$steps[1].company_name" } }]],
    ["the step is not a company register", [{ ...REGISTER, capabilitySlug: "resume-parse" }, SANCTIONS]],
  ])("is silent when %s", (_label, steps) => {
    expect(note("Wrong Company Ltd", "TESCO PLC", steps)).toBeNull();
  });
});
