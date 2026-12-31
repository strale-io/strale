import { describe, expect, it } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./sepa-xml-validate.js";

// Synthetic files: made-up names and documentation IBANs.

interface Result {
  valid: boolean;
  message_type: string | null;
  message_id: string | null;
  creation_date: string | null;
  payment_count: number;
  total_amount: number;
  debtor: { name: string | null; iban: string | null; bic: string | null };
  creditor_count: number;
  errors: { path: string; message: string }[];
  warnings: { path: string; message: string }[];
}

async function validate(xml: string): Promise<Result> {
  const res = await getDirectExecutor("sepa-xml-validate")!({ xml });
  return res.output as unknown as Result;
}

const tx = (tag: "CdtTrfTxInf" | "DrctDbtTxInf", amount: string, bicTag = "BIC") => {
  const amt = `<InstdAmt Ccy="EUR">${amount}</InstdAmt>`;
  const party = tag === "CdtTrfTxInf" ? "Cdtr" : "Dbtr";
  return `<${tag}>
    <PmtId><EndToEndId>E2E-1</EndToEndId></PmtId>
    ${tag === "CdtTrfTxInf" ? `<Amt>${amt}</Amt>` : amt}
    <${party}Agt><FinInstnId><${bicTag}>TESTSESS</${bicTag}></FinInstnId></${party}Agt>
    <${party}><Nm>Example Supplier AB</Nm></${party}>
    <${party}Acct><Id><IBAN>SE4550000000058398257466</IBAN></Id></${party}Acct>
  </${tag}>`;
};

const header = (count: number, sum: string | null) => `<GrpHdr>
  <MsgId>MSG-1</MsgId><CreDtTm>2026-01-05T10:00:00</CreDtTm>
  <NbOfTxs>${count}</NbOfTxs>${sum === null ? "" : `<CtrlSum>${sum}</CtrlSum>`}
  <InitgPty><Nm>Example Initiator AB</Nm></InitgPty>
</GrpHdr>`;

const doc = (schema: string, body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:${schema}">${body}</Document>`;

interface Options {
  amounts?: string[];
  schema?: string;
  date?: string;
  bicTag?: string;
  sum?: string | null;
}

const transfer = ({ amounts = ["10.50", "20"], schema = "pain.001.001.03", date = "<ReqdExctnDt>2026-01-07</ReqdExctnDt>", bicTag = "BIC", sum = "30.50" }: Options = {}) =>
  doc(schema, `<CstmrCdtTrfInitn>${header(amounts.length, sum)}
    <PmtInf>
      <PmtInfId>PMT-1</PmtInfId><PmtMtd>TRF</PmtMtd>
      <NbOfTxs>${amounts.length}</NbOfTxs>
      ${date}
      <Dbtr><Nm>Example Payer GmbH</Nm></Dbtr>
      <DbtrAcct><Id><IBAN>DE89370400440532013000</IBAN></Id></DbtrAcct>
      <DbtrAgt><FinInstnId><${bicTag}>TESTDEFFXXX</${bicTag}></FinInstnId></DbtrAgt>
      ${amounts.map((a) => tx("CdtTrfTxInf", a, bicTag)).join("\n")}
    </PmtInf>
  </CstmrCdtTrfInitn>`);

const debit = ({ schema = "pain.008.001.02", bicTag = "BIC" }: Options = {}) =>
  doc(schema, `<CstmrDrctDbtInitn>${header(1, "12.00")}
    <PmtInf>
      <PmtInfId>PMT-1</PmtInfId><PmtMtd>DD</PmtMtd>
      <ReqdColltnDt>2026-01-07</ReqdColltnDt>
      <Cdtr><Nm>Example Collector Ltd</Nm></Cdtr>
      <CdtrAcct><Id><IBAN>GB29NWBK60161331926819</IBAN></Id></CdtrAcct>
      <CdtrAgt><FinInstnId><${bicTag}>TESTGB2L</${bicTag}></FinInstnId></CdtrAgt>
      <CdtrSchmeId><Id><PrvtId><Othr><Id>SCHEME-1</Id></Othr></PrvtId></Id></CdtrSchmeId>
      ${tx("DrctDbtTxInf", "12.00", bicTag)}
    </PmtInf>
  </CstmrDrctDbtInitn>`);

describe("sepa-xml-validate on well-formed files", () => {
  it("accepts a pain.001.001.03 credit transfer", async () => {
    const out = await validate(transfer());
    expect(out.errors).toEqual([]);
    expect(out.warnings).toEqual([]);
    expect(out).toMatchObject({
      valid: true,
      message_type: "pain.001",
      message_id: "MSG-1",
      payment_count: 2,
      total_amount: 30.5,
      creditor_count: 2,
      debtor: { name: "Example Payer GmbH", iban: "DE89370400440532013000", bic: "TESTDEFFXXX" },
    });
  });

  it("accepts a pain.008.001.02 direct debit", async () => {
    const out = await validate(debit());
    expect(out.errors).toEqual([]);
    expect(out).toMatchObject({
      valid: true,
      message_type: "pain.008",
      payment_count: 1,
      total_amount: 12,
      debtor: { name: "Example Collector Ltd", iban: "GB29NWBK60161331926819" },
    });
  });

  it("accepts the .09 date and BICFI forms", async () => {
    const out = await validate(transfer({ schema: "pain.001.001.09", date: "<ReqdExctnDt><Dt>2026-01-07</Dt></ReqdExctnDt>", bicTag: "BICFI" }));
    expect(out.errors).toEqual([]);
    expect(out).toMatchObject({ valid: true, payment_count: 2, debtor: { bic: "TESTDEFFXXX" } });
  });

  it("accepts a pain.008.001.08 direct debit", async () => {
    const out = await validate(debit({ schema: "pain.008.001.08", bicTag: "BICFI" }));
    expect(out.errors).toEqual([]);
    expect(out.valid).toBe(true);
  });

  it("still asks for the execution date when it is absent or empty", async () => {
    for (const date of ["", "<ReqdExctnDt/>", "<ReqdExctnDt><Dt></Dt></ReqdExctnDt>"]) {
      const out = await validate(transfer({ date }));
      expect(out.errors.map((e) => e.path), date).toContain("PmtInf[0]/ReqdExctnDt");
    }
  });

  it("validates a BICFI that is malformed", async () => {
    const out = await validate(transfer({ bicTag: "BICFI" }).replace("TESTDEFFXXX", "NOT-A-BIC"));
    expect(out.errors.map((e) => e.path)).toContain("PmtInf[0]/DbtrAgt/BIC");
  });

  it("reads tags with attributes, spaces or line breaks, and skips self-closing ones", async () => {
    const xml = transfer()
      .replaceAll("<PmtInf>", '<PmtInf\n  id="a">')
      .replace("<Dbtr><Nm>Example Payer GmbH</Nm>", "<Dbtr ><Nm/><Nm >Example Payer GmbH</Nm >")
      .replace("</Dbtr>", "</Dbtr >")
      .replace("</CstmrCdtTrfInitn>", "<PmtInf/></CstmrCdtTrfInitn>");
    const out = await validate(xml);
    expect(out.debtor.name).toBe("Example Payer GmbH");
    expect(out.payment_count).toBe(2);
    // The empty block is reported, not passed over.
    expect(out.errors.map((e) => e.path)).toContain("PmtInf[1]/PmtInfId");
  });

  it("counts several PmtInf blocks against the group header, not a block's own totals", async () => {
    const one = transfer({ amounts: ["1.00"], sum: null });
    const block = one.slice(one.indexOf("<PmtInf>"), one.indexOf("</PmtInf>") + "</PmtInf>".length)
      .replace("<NbOfTxs>1</NbOfTxs>", "<NbOfTxs>1</NbOfTxs><CtrlSum>1.00</CtrlSum>");
    const xml = one.replace(/<PmtInf>[\s\S]*<\/PmtInf>/, block + block).replace("<NbOfTxs>1</NbOfTxs>", "<NbOfTxs>2</NbOfTxs>");
    const out = await validate(xml);
    expect(out.errors).toEqual([]);
    expect(out).toMatchObject({ valid: true, payment_count: 2, total_amount: 2 });
  });
});

describe("sepa-xml-validate amounts", () => {
  it.each(["1,50", "1e3", "1.5x", "1 000.00", "1.999", "0", "-5.00", ""])("reports %j as an error", async (amount) => {
    const out = await validate(transfer({ amounts: [amount], sum: null }));
    expect(out.valid).toBe(false);
    expect(out.total_amount).toBe(0);
    expect(out.errors.map((e) => e.path)).toEqual(["PmtInf[0]/CdtTrfTxInf[0]/InstdAmt"]);
  });

  it.each([["5", 5], ["5.5", 5.5], ["5.50", 5.5], ["+5.50", 5.5], [".50", 0.5], ["5.", 5]])("accepts %j", async (amount, total) => {
    const out = await validate(transfer({ amounts: [amount], sum: null }));
    expect(out.errors).toEqual([]);
    expect(out.total_amount).toBe(total);
  });

  it("reports a control sum that is not a plain number", async () => {
    const out = await validate(transfer({ amounts: ["3.00"], sum: "3,00" }));
    expect(out.errors.map((e) => e.path)).toEqual(["GrpHdr/CtrlSum"]);
  });

  it("reads a currency written in single quotes", async () => {
    const out = await validate(transfer({ amounts: ["5.00"], sum: null }).replace('Ccy="EUR"', "Ccy='USD'"));
    expect(out.errors.map((e) => e.path)).toEqual(["PmtInf[0]/CdtTrfTxInf[0]/InstdAmt/@Ccy"]);
  });

  it("reports a bad amount that has no currency", async () => {
    const out = await validate(transfer({ amounts: ["1.999"], sum: null }).replace(' Ccy="EUR"', ""));
    expect(out.errors.map((e) => e.path)).toEqual(["PmtInf[0]/CdtTrfTxInf[0]/InstdAmt/@Ccy", "PmtInf[0]/CdtTrfTxInf[0]/InstdAmt"]);
  });
});

/** One transfer of 10.00, with no control sum. */
const one = () => transfer({ amounts: ["10.00"], sum: null });
const block = (xml: string) => xml.slice(xml.indexOf("<PmtInf>"), xml.indexOf("</PmtInf>") + "</PmtInf>".length);
/** Two payment blocks of one transfer each; `edit` changes the second. */
const twoBlocks = (edit: (second: string) => string) => {
  const xml = one();
  return xml.replace(block(xml), block(xml) + edit(block(xml))).replace("<NbOfTxs>1</NbOfTxs>", "<NbOfTxs>2</NbOfTxs>");
};
const paths = (out: Result) => out.errors.map((e) => e.path);
const TX = "PmtInf[0]/CdtTrfTxInf[0]";
const remittance = (text: string) => one().replace("</CdtTrfTxInf>", `<RmtInf><Ustrd>${text}</Ustrd></RmtInf></CdtTrfTxInf>`);

describe("sepa-xml-validate refuses XML that is not well-formed", () => {
  it.each<[string, () => string]>([
    ["no </Document>", () => one().replace("</Document>", "")],
    ["</Cdtr> written as </Cdtx>", () => one().replace("</Cdtr>", "</Cdtx>")],
    ["no </Ustrd>", () => remittance("Invoice 1").replace("</Ustrd>", "")],
    ["a raw ampersand", () => remittance("A & B")],
    ["an entity XML does not define", () => remittance("A&nbsp;B")],
    ["a raw < in text", () => remittance("1 < 2")],
    ["an element after the root", () => `${one()}<x>junk</x>`],
    ["an unclosed element after the root", () => `${one()}<x>junk`],
    ["text after the root", () => `${one()} junk`],
    ["an unclosed second PmtInf", () => one().replace("</PmtInf>", "</PmtInf><PmtInf><PmtInfId>PMT-2</PmtInfId>")],
    ["an unclosed comment", () => one().replace("</GrpHdr>", "</GrpHdr><!-- note")],
    ["a repeated attribute", () => one().replace('Ccy="EUR"', 'Ccy="EUR" Ccy="EUR"')],
    ["an unquoted attribute", () => one().replace('Ccy="EUR"', "Ccy=EUR")],
    ["a DOCTYPE", () => one().replace("<Document", "<!DOCTYPE Document><Document")],
    ["no element at all", () => "test"],
  ])("%s", async (_name, xml) => {
    const out = await validate(xml());
    expect(out.valid).toBe(false);
    expect(paths(out)).toEqual(["Document"]);
    expect(out.errors[0]!.message).toMatch(/^Not well-formed XML: .+\.$/);
    expect(out).toMatchObject({ message_type: null, message_id: null, payment_count: 0, total_amount: 0 });
  });
});

describe("sepa-xml-validate reads fields where they belong", () => {
  it("does not count a payment inside a comment", async () => {
    const xml = one().replace("</PmtInf>", `<!-- ${tx("CdtTrfTxInf", "99.00")} --></PmtInf>`);
    const out = await validate(xml);
    expect(out.errors).toEqual([]);
    expect(out).toMatchObject({ valid: true, payment_count: 1, total_amount: 10 });
  });

  it("does not read a MsgId from a comment", async () => {
    const out = await validate(one().replace("<MsgId>MSG-1</MsgId>", "<!-- <MsgId>MSG-1</MsgId> -->"));
    expect(paths(out)).toEqual(["GrpHdr/MsgId"]);
    expect(out.message_id).toBeNull();
  });

  it.each<[string, (second: string) => string, string]>([
    ["debtor IBAN", (p) => p.replace("DE89370400440532013000", "DE00"), "PmtInf[1]/DbtrAcct/IBAN"],
    ["debtor BIC", (p) => p.replace("TESTDEFFXXX", "NOT-A-BIC"), "PmtInf[1]/DbtrAgt/BIC"],
    ["creditor IBAN", (p) => p.replace("SE4550000000058398257466", "SE0050000000058398257466"), "PmtInf[1]/CdtTrfTxInf[0]/CdtrAcct/IBAN"],
    ["creditor BIC", (p) => p.replace("TESTSESS", "BAD"), "PmtInf[1]/CdtTrfTxInf[0]/CdtrAgt/BIC"],
  ])("checks the second payment block: %s", async (_name, edit, path) => {
    const out = await validate(twoBlocks(edit));
    expect(paths(out)).toEqual([path]);
    expect(out.debtor).toEqual({ name: "Example Payer GmbH", iban: "DE89370400440532013000", bic: "TESTDEFFXXX" });
  });

  it.each<[string, RegExp, string]>([
    ["creditor IBAN", /<CdtrAcct>.*?<\/CdtrAcct>/s, `${TX}/CdtrAcct/IBAN`],
    ["creditor", /<Cdtr>.*?<\/Cdtr>/s, `${TX}/Cdtr`],
    ["debtor account", /<DbtrAcct>.*?<\/DbtrAcct>/s, "PmtInf[0]/DbtrAcct/IBAN"],
    ["debtor", /<Dbtr>.*?<\/Dbtr>/s, "PmtInf[0]/Dbtr"],
    ["end-to-end id", /<EndToEndId>.*?<\/EndToEndId>/s, `${TX}/EndToEndId`],
  ])("reports a missing %s", async (_name, element, path) => {
    const out = await validate(one().replace(element, ""));
    expect(paths(out)).toEqual([path]);
  });

  it.each<[string, RegExp, string]>([
    ["creditor", /<Cdtr>.*?<\/Cdtr>/s, "PmtInf[0]/Cdtr"],
    ["creditor account", /<CdtrAcct>.*?<\/CdtrAcct>/s, "PmtInf[0]/CdtrAcct/IBAN"],
    ["debtor", /<Dbtr>.*?<\/Dbtr>/s, "PmtInf[0]/DrctDbtTxInf[0]/Dbtr"],
    ["debtor account", /<DbtrAcct>.*?<\/DbtrAcct>/s, "PmtInf[0]/DrctDbtTxInf[0]/DbtrAcct/IBAN"],
  ])("reports a missing %s in a direct debit", async (_name, element, path) => {
    expect(paths(await validate(debit().replace(element, "")))).toEqual([path]);
  });

  it("reports a second amount in one transaction", async () => {
    const out = await validate(one().replace("</Amt>", '<InstdAmt Ccy="USD">1</InstdAmt></Amt>'));
    expect(paths(out)).toEqual([`${TX}/Amt/InstdAmt`]);
  });

  it("asks for at least one transaction", async () => {
    const xml = one().replace(/<CdtTrfTxInf>.*<\/CdtTrfTxInf>/s, "").replaceAll("<NbOfTxs>1</NbOfTxs>", "<NbOfTxs>0</NbOfTxs>");
    const out = await validate(xml);
    expect(paths(out)).toEqual(["PmtInf[0]/CdtTrfTxInf"]);
    expect(out.valid).toBe(false);
  });

  it.each(["1abc", "1.0", "-1", ""])("reports NbOfTxs %j", async (count) => {
    const out = await validate(one().replace("<NbOfTxs>1</NbOfTxs>", `<NbOfTxs>${count}</NbOfTxs>`));
    expect(paths(out)).toEqual(["GrpHdr/NbOfTxs"]);
  });

  it("compares a block's own count and control sum", async () => {
    const xml = one().replace(block(one()), block(one()).replace("<NbOfTxs>1</NbOfTxs>", "<NbOfTxs>5</NbOfTxs><CtrlSum>10.01</CtrlSum>"));
    expect(paths(await validate(xml))).toEqual(["PmtInf[0]/NbOfTxs", "PmtInf[0]/CtrlSum"]);
  });

  it.each(["tomorrow", "2026-02-30", "2026-13-01", "07-01-2026"])("reports the date %j", async (date) => {
    for (const element of [`<ReqdExctnDt>${date}</ReqdExctnDt>`, `<ReqdExctnDt><Dt>${date}</Dt></ReqdExctnDt>`]) {
      const out = await validate(transfer({ amounts: ["1"], sum: null, date: element }));
      expect(paths(out), element).toEqual(["PmtInf[0]/ReqdExctnDt"]);
    }
    expect(paths(await validate(debit().replace("2026-01-07", date)))).toEqual(["PmtInf[0]/ReqdColltnDt"]);
  });

  it("reports a creation time that is not a real date and time", async () => {
    for (const stamp of ["tomorrow", "2026-02-30T10:00:00", "2026-01-05"]) {
      const out = await validate(one().replace("2026-01-05T10:00:00", stamp));
      expect(paths(out), stamp).toEqual(["GrpHdr/CreDtTm"]);
    }
  });

  it.each([
    ["wrong check digits", "DE88370400440532013000"],
    ["the wrong length for its country", "DE8937040044053201300"],
  ])("reports an IBAN with %s", async (_name, iban) => {
    const out = await validate(one().replace("DE89370400440532013000", iban));
    expect(paths(out)).toEqual(["PmtInf[0]/DbtrAcct/IBAN"]);
  });

  it("reports a currency written with spaces around the equals sign", async () => {
    const out = await validate(one().replace('Ccy="EUR"', 'Ccy = "USD"'));
    expect(paths(out)).toEqual([`${TX}/InstdAmt/@Ccy`]);
  });

  it("reports an amount with no currency", async () => {
    const out = await validate(one().replace(' Ccy="EUR"', ""));
    expect(paths(out)).toEqual([`${TX}/InstdAmt/@Ccy`]);
  });

  it("reports a message element that does not match the namespace", async () => {
    const out = await validate(transfer({ schema: "pain.008.001.02", sum: null }));
    expect(out.valid).toBe(false);
    expect(paths(out)).toContain("Document");
  });

  it("does not take the message type from payment text", async () => {
    const xml = one().replace(/ xmlns="[^"]*"/, "").replace("Example Initiator AB", "pain.001.001.03 urn:iso:std:iso:20022");
    expect(paths(await validate(xml))).toEqual(["Document/@xmlns"]);
  });
});

describe("sepa-xml-validate accepts other ways of writing the same file", () => {
  it.each<[string, () => string]>([
    ["a namespace prefix", () => one().replace(/<(\/?)(?=[A-Z])/g, "<$1ns2:").replace("xmlns=", "xmlns:ns2=")],
    ["a comment before the header", () => one().replace("<GrpHdr>", "<!-- <GrpHdr> batch 1 -->\n<GrpHdr>")],
    ["CDATA in EndToEndId", () => one().replace(">E2E-1<", "><![CDATA[E2E-1]]><")],
    ["markup in CDATA remittance text", () => remittance("<![CDATA[<PmtInf> </Document> & ]]>")],
    ["> inside an attribute", () => one().replace("<PmtInf>", `<PmtInf note="a > b" other='/>'>`)],
    ["escaped characters", () => remittance("A &amp; B &lt;1&gt; &#38; &#x26; &quot; &apos;")],
    ["a byte order mark", () => `\uFEFF${one()}`],
    ["a processing instruction and a comment after the root", () => `${one()}\n<?end?><!-- done -->\n`],
    ["no agent BIC", () => one().replace(/<DbtrAgt>.*?<\/DbtrAgt>/s, "<DbtrAgt><FinInstnId><Othr><Id>NOTPROVIDED</Id></Othr></FinInstnId></DbtrAgt>")],
    ["dates with a time zone", () => one().replace("2026-01-07", "2028-02-29+01:00").replace("10:00:00", "10:00:00.123Z")],
  ])("%s", async (_name, xml) => {
    const out = await validate(xml());
    expect(out.errors).toEqual([]);
    expect(out).toMatchObject({ valid: true, message_type: "pain.001", message_id: "MSG-1", payment_count: 1, total_amount: 10, creditor_count: 1 });
  });

  it.each(["pain.001.001.03", "pain.001.001.09", "pain.008.001.02", "pain.008.001.08"])("%s", async (schema) => {
    const out = await validate(schema.startsWith("pain.001") ? transfer({ schema }) : debit({ schema }));
    expect(out.errors).toEqual([]);
    expect(out).toMatchObject({ valid: true, schema, message_type: schema.slice(0, 8) });
  });

  it("keeps a direct debit a direct debit when its text names a credit transfer", async () => {
    const xml = debit().replace("</DrctDbtTxInf>", "<RmtInf><Ustrd>pain.001.001.03</Ustrd></RmtInf></DrctDbtTxInf>");
    const out = await validate(xml);
    expect(out.errors).toEqual([]);
    expect(out).toMatchObject({ valid: true, message_type: "pain.008" });
  });

  it("reads escaped characters in a name", async () => {
    const out = await validate(one().replace("Example Payer GmbH", "Payer &amp; Sons &#x47;mbH"));
    expect(out.debtor.name).toBe("Payer & Sons GmbH");
  });

  it("checks a large file in one call", async () => {
    const out = await validate(transfer({ amounts: Array(2_000).fill("1.01"), sum: "2020.00" }));
    expect(out.errors).toEqual([]);
    expect(out).toMatchObject({ valid: true, payment_count: 2_000, total_amount: 2020 });
  });
});

describe("sepa-xml-validate requires the namespace to name the document's message type", () => {
  it.each(["camt.053.001.02", "pacs.008.001.02", "", "pain.001.001.3", "pain.001.001.03x", "pain.002.001.03"])("reports the namespace ending %j", async (ending) => {
    for (const xml of [transfer({ schema: ending }), debit({ schema: ending })]) {
      const out = await validate(xml);
      expect(out.valid).toBe(false);
      expect(paths(out)).toEqual(["Document/@xmlns"]);
    }
  });
});

describe("sepa-xml-validate refuses further malformed XML", () => {
  it.each<[string, () => string]>([
    ["a NUL in text", () => remittance("A\u0000B")],
    ["a control character in text", () => remittance("A\u0001B")],
    ["a vertical tab in text", () => remittance("A\u000BB")],
    ["a unit separator in text", () => remittance("A\u001FB")],
    ["]]> in text", () => remittance("a ]]> b")],
    ["an undeclared element prefix", () => one().replace("<GrpHdr>", "<q:Foo/><GrpHdr>")],
    ["an undeclared attribute prefix", () => one().replace("<GrpHdr>", '<GrpHdr q:id="1">')],
    ["a prefix used after its element closed", () => one().replace("<GrpHdr>", '<a xmlns:q="urn:x"/><q:b/><GrpHdr>')],
    ["a second XML declaration", () => one().replace("<GrpHdr>", '<?xml version="1.0"?><GrpHdr>')],
    ["a second XML declaration after the root", () => `${one()}<?xml version="1.0"?>`],
  ])("%s", async (_name, xml) => {
    const out = await validate(xml());
    expect(out.valid).toBe(false);
    expect(paths(out)).toEqual(["Document"]);
    expect(out.errors[0]!.message).toMatch(/^Not well-formed XML: .+\.$/);
  });

  it.each<[string, () => string]>([
    ["tab, line feed and carriage return in text", () => remittance("a\tb\r\nc")],
    ["]]> escaped", () => remittance("a ]]&gt; b")],
    ["declared and built-in prefixes", () => one().replace("<GrpHdr>", '<GrpHdr xml:lang="en" q:id="1" xmlns:q="urn:x"><q:Foo/>')],
    ["a stylesheet instruction", () => one().replace("<Document", '<?xml-stylesheet href="a.xsl"?><Document')],
  ])("accepts %s", async (_name, xml) => {
    const out = await validate(xml());
    expect(out.errors).toEqual([]);
    expect(out.valid).toBe(true);
  });

  it("reads 1 MB of prefixed elements without stalling", async () => {
    const started = Date.now();
    await validate(one().replace("<GrpHdr>", `${'<q:a xmlns:q="u"/>'.repeat(55_000)}<GrpHdr>`));
    expect(Date.now() - started).toBeLessThan(5000);
  });
});
