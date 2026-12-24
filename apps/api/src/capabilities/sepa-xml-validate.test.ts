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
    expect(out.errors.map((e) => e.path)).toEqual(["PmtInf[0]/CdtTrfTxInf[0]/InstdAmt"]);
  });
});
