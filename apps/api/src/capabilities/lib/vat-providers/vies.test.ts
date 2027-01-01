/** Names and addresses in the EU VAT register's answer. The register is a stand-in, the names are invented. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { viesProvider } from "./vies.js";

const ask = (name: string, address: string) => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(
    `<ns2:checkVatResponse><ns2:valid>true</ns2:valid><ns2:name>${name}</ns2:name><ns2:address>${address}</ns2:address></ns2:checkVatResponse>`,
  )));
  return viesProvider.validate({ countryCode: "DK", number: "12345678", full: "DK12345678" });
};
afterEach(() => vi.unstubAllGlobals());

describe("names and addresses from the EU VAT register", () => {
  it.each([
    ["Example Pumps &amp; Valves A/S", "Example Pumps & Valves A/S"],
    ["&quot;Example&quot; O&apos;Pump &lt;1&gt;", "\"Example\" O'Pump <1>"],
    ["Ex&#228;mple &#x141;odz", "Exämple Łodz"],
    // Read once: this one is the text "&lt;".
    ["A &amp;lt; B", "A &lt; B"],
    ["Example &#0000038; Co", "Example & Co"],
    // Not a character, and the database would refuse it: left as it came.
    ["A &#0; B &#x0; C", "A &#0; B &#x0; C"],
    ["A &#xD800; B &#57343; C", "A &#xD800; B &#57343; C"],
    ["A &#9999999; & B", "A &#9999999; & B"],
    ["Example Pumps A/S", "Example Pumps A/S"],
    ["---", ""],
  ])("%j reads as %j", async (sent, read) => {
    expect(await ask(sent, sent)).toMatchObject({ valid: true, company_name: read, company_address: read });
  });

  it("keeps the line breaks of an address", async () => {
    expect((await ask("Example", "Road 1 &amp; 2\n1000 Town")).company_address).toBe("Road 1 & 2\n1000 Town");
  });
});
