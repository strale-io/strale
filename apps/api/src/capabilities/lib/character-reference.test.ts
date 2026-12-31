import { parseFragment, type DefaultTreeAdapterMap } from "parse5";
import { describe, expect, it } from "vitest";
import { shortReferences } from "./character-reference.js";

const read = (html: string) => (parseFragment(shortReferences(html)).childNodes[0] as DefaultTreeAdapterMap["textNode"]).value;
const zeros = "0".repeat(400);

describe("shortReferences", () => {
  it("is needed: parse5 throws on a reference with very many digits", () => {
    expect(() => parseFragment(`&#x${zeros}41;`)).toThrow(RangeError);
    expect(() => parseFragment(`&#${"9".repeat(400)};`)).toThrow(RangeError);
  });

  it.each([
    [`&#x${zeros}41;`, "A"], [`&#X${zeros}1F600;`, "😀"], [`&#${zeros}65;`, "A"],
    [`&#x${"f".repeat(400)};`, "\ufffd"], [`&#${"9".repeat(400)};`, "\ufffd"], [`&#x${zeros};`, "\ufffd"], [`&#${zeros};`, "\ufffd"],
    // No ";": the reference ends where its digits end.
    [`&#${"9".repeat(400)}fff`, "\ufffdfff"], [`&#${zeros}65fff`, "Afff"], [`&#x${zeros}41 b`, "A b"], [`&#x${"f".repeat(400)}g`, "\ufffdg"],
  ])("keeps the meaning (%#)", (html, text) => expect(read(html)).toBe(text));

  it("agrees with parse5 where parse5 can read the reference, and leaves the rest of the HTML alone", () => {
    for (const n of ["41", "d800", "80", "10ffff", "110000", "ffffffff", "100000041"]) {
      for (const lead of [0, 5, 9, 30]) {
        const html = `a&#x${"0".repeat(lead)}${n};b`;
        expect(read(html)).toBe((parseFragment(html).childNodes[0] as DefaultTreeAdapterMap["textNode"]).value);
      }
    }
    const plain = "a &amp; b &#65; &#x1F600; &# &#x &#zz 123456789012 <i>";
    expect(shortReferences(plain)).toBe(plain);
  });
});
