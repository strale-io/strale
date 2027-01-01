// Runs the code inside the n8n workflows (public/n8n/*.json) with made-up answers from the checks.
// Every name and number here is invented. Run: npm test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

type Json = Record<string, any>;
const workflow = (id: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../public/n8n/${id}.json`), "utf8")) as { nodes: Json[]; connections: Json };
const nodeOf = (id: string, name: string) => workflow(id).nodes.find((n) => n.name === name)!;

/** Runs one code node. `earlier` holds the items of the nodes before it; a node that is left out did not run. */
function run(id: string, name: string, input: Json[], earlier: Record<string, Json[]> = {}): Json[] {
  const items = (list: Json[]) => list.map((json) => ({ json }));
  const handle = (list?: Json[]) => ({ isExecuted: list !== undefined, first: () => items(list!)[0], all: () => items(list!) });
  const code = new Function("$input", "$", "$now", nodeOf(id, name).parameters.jsCode);
  return code(handle(input), (n: string) => handle(earlier[n]), { toISODate: () => "2027-02-01" }).map((i: { json: Json }) => i.json);
}
const done = (output: Json, price_cents = 2) => ({ result: { transaction_id: "t", status: "completed", output, price_cents } });

// ── Supplier check ──────────────────────────────────────────────────────────
const FORM = {
  "Invoice number": "1", "Supplier name on the invoice": "Example Pumps Oy", "Supplier country": "Finland", "Company registration number": "1234567-8",
  "VAT number": "FI12345678", "IBAN on the invoice": "FI21 1234 5600 0007 85", max_price_cents: 10, hold_if_bank_abroad: true,
};
const IBAN = { valid: true, country_code: "FI", expected_length: 18 };
const VAT = { valid: true, company_name: "Example Pumps Oy" };
const COMPANY = { company_name: "Example Pumps Oy", business_id: "1234567-8", vat_number: "FI12345678", status: "active" };
const prepare = (form: Json = {}) => run("supplier-check", "Prepare Supplier Details", [{ ...FORM, ...form }]);
function suggest({ form = {}, iban = {}, vat = {}, company = {} }: { form?: Json; iban?: Json; vat?: Json; company?: Json } = {}) {
  return run("supplier-check", "Suggest Pay or Hold", [{}], {
    "Prepare Supplier Details": prepare(form),
    "Check IBAN": [done({ ...IBAN, ...iban })], "Check VAT Number": [done({ ...VAT, ...vat })], "Look Up Company Status": [done({ ...COMPANY, ...company })],
  })[0];
}
/** The suggestion is "Hold" for one reason only, so each test fails when its own rule is missing. */
function holdsBecause(result: Json, reason: RegExp) {
  assert.equal(result.suggestion, "Hold");
  assert.equal(result.reasons.length, 1, result.reasons.join(" | "));
  assert.match(result.reasons[0], reason);
}

test("supplier: an invoice where everything agrees gets Pay", () => {
  const result = suggest();
  assert.deepEqual([result.suggestion, result.reasons], ["Pay", []]);
});

test("supplier: one word of the name is not enough, in either register", () => {
  const form = { "Supplier name on the invoice": "Example" };
  const result = suggest({ form, vat: { company_name: "Example Invented Invoicing Oy" }, company: { company_name: "Example Pumps Oyj" } });
  assert.equal(result.suggestion, "Hold");
  assert.equal(result.reasons.filter((r: string) => /match only in part/.test(r)).length, 2);
  holdsBecause(suggest({ vat: { company_name: "Example Pumps Holding Oy" } }), /only in part.*VAT register/);
  holdsBecause(suggest({ company: { company_name: "Example Oy" } }), /only in part.*company register/);
});

test("supplier: a register that answers about another registration number holds", () => {
  holdsBecause(suggest({ company: { business_id: "7654321-0", vat_number: null } }), /typed registration number 1234567-8.*answered about 7654321-0/);
  holdsBecause(suggest({ company: { business_id: null } }), /no registration number/);
});

test("supplier: the same registration number written another way passes", () => {
  assert.equal(suggest({ form: { "Company registration number": "FI 12345678" } }).suggestion, "Pay");
  const czech = { "Supplier country": "Czechia", "Company registration number": "123 456", "VAT number": "CZ00123456" };
  assert.equal(suggest({ form: czech, iban: { country_code: "CZ" }, company: { business_id: undefined, ico: "00123456", vat_number: "CZ00123456" } }).suggestion, "Pay");
  const french = { "Supplier country": "France", "Company registration number": "123 456 789 00012", "VAT number": "FR00123456789" };
  assert.equal(suggest({ form: french, iban: { country_code: "FR" }, company: { company_name: "EXAMPLE PUMPS (EP)", siren: "123456789", vat_number: "FR00123456789" } }).suggestion, "Pay");
});

test("supplier: a name in the registration number field is refused before anything is checked", () => {
  const details = prepare({ "Company registration number": "Example Pumps" });
  assert.equal(details[0].has_number, false);
  const [yes, no] = workflow("supplier-check").connections["Has a Registration Number?"].main.map((branch: Json[]) => branch.map((c) => c.node));
  assert.deepEqual([yes, no], [["Check IBAN"], ["Suggest Pay or Hold"]]);
  // On that branch no check ran.
  const [result] = run("supplier-check", "Suggest Pay or Hold", details, { "Prepare Supplier Details": details });
  holdsBecause(result, /is not a registration number.*Nothing was checked or charged/);
  assert.equal(result.cost_cents, 0);
});

test("supplier: a VAT number that is not the company's own holds", () => {
  holdsBecause(suggest({ company: { vat_number: "FI87654321" } }), /invoice has VAT number FI12345678.*is FI87654321/);
  const norway = { "Supplier country": "Norway", "Company registration number": "123456789", "VAT number": "NO 123 456 789" };
  assert.equal(suggest({ form: norway, iban: { country_code: "NO" }, company: { org_number: "123456789", vat_number: "NO123456789MVA" } }).suggestion, "Pay");
});

test("supplier: an old answer from the VAT register holds", () => {
  holdsBecause(suggest({ vat: { stale: true, cached_at: "2026-12-30T08:00:00.000Z" } }), /did not answer.*2026-12-30/);
});

test("supplier: the legal form may be written out or left out, but not be another one", () => {
  const poland = { "Supplier country": "Poland", "Company registration number": "0000123456", "VAT number": "PL1234567890", "Supplier name on the invoice": "Przykład Łódź Sp. z o.o." };
  const polish = { company_name: "PRZYKŁAD ŁÓDŹ SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ", krs_number: "0000123456", vat_number: "PL1234567890" };
  assert.equal(suggest({ form: poland, iban: { country_code: "PL" }, vat: { company_name: polish.company_name }, company: polish }).suggestion, "Pay");
  assert.equal(suggest({ form: { "Supplier name on the invoice": "Example Pumps" } }).suggestion, "Pay");
  holdsBecause(suggest({ company: { company_name: "Example Pumps Oyj" } }), /different legal forms/);
});

test("supplier: an IBAN from a country without a known length holds", () => {
  const result = suggest({ form: { hold_if_bank_abroad: false }, iban: { country_code: "XX", expected_length: null } });
  holdsBecause(result, /length of the IBAN could not be checked.*XX/);
  assert.doesNotMatch(result.passed.join(" "), /right length/);
});

// ── Website check ───────────────────────────────────────────────────────────
const sites = (websites: string) => run("website-check", "List Websites", [{ websites }]);
const goodCertificate = (domain: string, days = 90) => done({ domain, valid: true, is_expired: false, days_until_expiry: days, valid_to: "2027-05-01T00:00:00Z" });
function report(list: Json[], { certificate = list.map((s) => goodCertificate(s.domain)), speed = list.map(() => done({ performance_score: 90 })), settings = {} }: { certificate?: Json[]; speed?: Json[]; settings?: Json } = {}) {
  return run("website-check", "Write the Report", [{}], {
    "Your Settings": [{ warn_days_before_expiry: 21, lowest_speed_score: 50, ...settings }], "List Websites": list,
    "Check Website Is Up": list.map(() => done({ status: "up", status_code: 200, latency_ms: 80 })), "Check Certificate": certificate, "Start Speed Test": speed,
  })[0];
}

test("websites: a certificate of another host is not reported as this site's", () => {
  const list = sites("www.site.example");
  assert.match(report(list).subject, /all 1 fine/);
  const result = report(list, { certificate: [goodCertificate("site.example")] });
  assert.match(result.subject, /1 of 1 need a look/);
  assert.match(result.message, /could not check the certificate of www\.site\.example: the answer is about site\.example/);
  assert.doesNotMatch(result.message, /certificate good/);
});

test("websites: the same site written two ways is checked once", () => {
  assert.deepEqual(sites("https://EXAMPLE.com\nexample.com\nhttps://example.com/"), [{ url: "https://example.com", domain: "example.com" }]);
  assert.deepEqual(sites("example.com/Shop\nexample.com/shop").map((s) => s.url), ["https://example.com/Shop", "https://example.com/shop"]);
});

test("websites: a port stays on the address, so the certificate of port 443 is not read for it", () => {
  assert.deepEqual(sites("http://site.example:8080"), [{ url: "http://site.example:8080", domain: "site.example:8080" }]);
});

test("websites: a limit left blank falls back to the standard one", () => {
  const list = sites("site.example");
  // n8n turns a blank number into 0.
  for (const blank of ["", null, 0]) {
    assert.match(report(list, { certificate: [goodCertificate("site.example", 2)], settings: { warn_days_before_expiry: blank } }).message, /expires in 2 days/);
    assert.match(report(list, { speed: [done({ performance_score: 20 })], settings: { lowest_speed_score: blank } }).message, /slow: speed score 20/);
  }
});

test("websites: a speed test without a score, or one that is late, is not fine", () => {
  const list = sites("site.example");
  const none = report(list, { speed: [done({ performance_score: null })] });
  assert.match(none.subject, /1 of 1 need a look/);
  assert.match(none.message, /the test gave no score/);
  const late = report(list, { speed: [{ result: { transaction_id: "t", status: "executing" } }] });
  assert.match(late.message, /did not finish in time\. If it finishes later, you pay for it/);
});

test("websites: every node that calls Strale sends its calls in small groups", () => {
  const calls = workflow("website-check").nodes.filter((n) => n.type === "n8n-nodes-base.httpRequest");
  assert.equal(calls.length, 4);
  for (const n of calls) assert.ok(n.parameters.options.batching.batch.batchSize <= 5 && n.parameters.options.batching.batch.batchInterval >= 1000, n.name);
});

// ── VAT re-check ────────────────────────────────────────────────────────────
const numbers = (rows: Json[]) => run("vat-recheck", "List VAT Numbers", rows);
const compare = (rows: Json[], answers: Json[]) => run("vat-recheck", "Compare With Last Time", answers, { "List VAT Numbers": numbers(rows) })[0];

test("VAT: a number on two rows is checked once and saved on both", () => {
  const rows = [{ id: 1, customer: "A", vat_number: "FI 1234 5678" }, { id: 2, customer: "B", vat_number: "fi12345678" }, { id: 3, customer: "C", vat_number: " " }];
  assert.deepEqual(numbers(rows).map((n) => n.vat_number), ["FI12345678"]);
  assert.deepEqual(compare(rows, [{ valid: true }]).rows.map((r: Json) => r.id), [1, 2]);
});

test("VAT: an empty table leads to an email and no check", () => {
  // n8n hands the next node one empty item when the table has no rows.
  for (const rows of [[{}], [{ id: 1, customer: "A", vat_number: "" }]]) {
    const [item] = numbers(rows);
    assert.equal(item.has_number, false);
    assert.ok(item.subject && item.message);
  }
  assert.equal(nodeOf("vat-recheck", "Read Customer List").alwaysOutputData, true);
  const [yes, no] = workflow("vat-recheck").connections["Any Numbers?"].main.map((branch: Json[]) => branch.map((c) => c.node));
  assert.deepEqual([yes, no], [["Check VAT Number"], ["Email the Changes"]]);
});

test("VAT: an earlier result typed by hand is not a change", () => {
  const row = { id: 1, customer: "A", vat_number: "FI12345678" };
  for (const last_result of ["Valid", " valid ", "ok"]) assert.equal(compare([{ ...row, last_result }], [{ valid: true }]).something_to_report, false, last_result);
  assert.match(compare([{ ...row, last_result: "VALID" }], [{ valid: false }]).message, /was valid, now not valid/);
});

test("VAT: an old answer from the register is reported as not checked and not saved", () => {
  const result = compare([{ id: 1, customer: "A", vat_number: "FI12345678", last_result: "valid" }], [{ valid: true, source: "vies.example (stale cache, upstream unavailable)", fetched_at: "2026-12-30T08:00:00Z" }]);
  assert.deepEqual([result.something_to_report, result.rows], [true, []]);
  assert.match(result.message, /the register did not answer/);
});
