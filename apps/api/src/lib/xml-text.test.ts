import { describe, expect, it } from "vitest";
import { decodeXmlText } from "./xml-text.js";

describe("the text of an XML element", () => {
  it("reads named and numbered marks once, and leaves what is no character", () => {
    expect(decodeXmlText("A &amp; B &quot;C&quot; &apos;D&apos; &#214; &#xD6; &lt;E&gt; &amp;amp; &#x110000;")).toBe('A & B "C" \'D\' Ö Ö <E> &amp; &#x110000;');
  });
  it.each(["&#0;", "&#x0;", "&#00;", "&#xD800;", "&#xDFFF;", "&#55296;"])("leaves %s, which the database would refuse", mark => {
    expect(decodeXmlText(`A${mark}B`)).toBe(`A${mark}B`);
  });
  it("reads characters beyond the first 65,536", () => expect(decodeXmlText("&#x1F600;")).toBe("\u{1F600}"));
});
