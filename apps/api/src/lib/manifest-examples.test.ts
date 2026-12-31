/**
 * `output_schema.example` is public (GET /v1/capabilities, the website). The
 * test runner fills it only for tools that may show a stored answer, so every
 * other tool needs an example written by hand in its manifest.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import yaml from "js-yaml";
import { beforeAll, describe, expect, it } from "vitest";
import { registerDataAccess, type DataAccess } from "./data-access.js";
import { mayPublishExampleOutput, registerPersonalDataLabel } from "./example-output-policy.js";
import { exampleFailure } from "./x402-discovery-metadata.js";

type Fields = Record<string, unknown>;
interface Manifest {
  slug: string;
  processes_personal_data?: unknown;
  data_access?: DataAccess;
  output_schema?: Fields & { properties?: Fields; example?: Fields };
  output_field_reliability?: Record<string, string>;
}
const DIR = resolve(import.meta.dirname, "../../../../manifests");
const manifests = readdirSync(DIR).filter((f) => f.endsWith(".yaml"))
  .map((f) => yaml.load(readFileSync(resolve(DIR, f), "utf8")) as Manifest);

/** Older examples whose values are not what the schema says. Fix the manifest and take the name out; never add one. */
const KNOWN_MISMATCH = ["danish-company-data"];

/** Written by hand on 2026-12-31, with invented values. These match their schema to the letter. */
const WRITTEN_BY_HAND = [
  "address-geocode", "address-validate", "age-verify", "aml-risk-score", "beneficial-ownership-lookup", "company-news",
  "credit-score-band", "cz-bank-account-validate", "cz-birth-number-validate", "cz-company-data",
  "cz-datova-schranka-id-validate", "cz-unreliable-vat-payer", "document-ocr", "domain-age-check",
  "domain-contact-extract", "ecb-interest-rates", "email-finder", "email-pattern-discover", "email-reputation-score",
  "entity-resolve", "eurostat-data", "flight-status", "german-company-data", "greek-company-data", "iban-to-bank",
  "id-number-validate", "insolvency-check", "invoice-counterparty-check", "ip-risk-score", "japanese-company-data",
  "nordic-statistics", "officer-search", "package-docs", "package-security-audit", "phone-type-detect",
  "phone-validate", "places-search", "postal-code-lookup", "sec-filing-events", "slovak-company-data",
  "tax-id-validate", "uk-filing-events", "website-to-company", "youtube-summarize",
];

/** Against the schema, with a null read as "not there": many older schemas do not say that a field can be null. */
const mismatch = (m: Manifest) => {
  const { required: _required, ...schema } = m.output_schema!;
  const present = Object.fromEntries(Object.entries(m.output_schema!.example!).filter(([, v]) => v !== null));
  return exampleFailure(schema, present);
};

let closed: Manifest[];
beforeAll(() => {
  for (const m of manifests) {
    if (m.data_access) registerDataAccess(m.slug, m.data_access);
    registerPersonalDataLabel(m.slug, m.processes_personal_data);
  }
  closed = manifests.filter((m) => !mayPublishExampleOutput(m.slug));
});

describe("the example in the manifest of a tool that may not show a stored answer", () => {
  it("is there", () => {
    expect(closed.length).toBeGreaterThan(200);
    const missing = closed.filter((m) => !m.output_schema?.example || Object.keys(m.output_schema.example).length === 0);
    expect(missing.map((m) => m.slug), "write output_schema.example by hand, with invented values").toEqual([]);
  });

  it("has values of the types the schema names", () => {
    const wrong = closed.filter((m) => m.output_schema?.example && mismatch(m) !== undefined).map((m) => m.slug);
    expect(wrong).toEqual(KNOWN_MISMATCH);
  });

  it.each(WRITTEN_BY_HAND)("%s: matches its schema to the letter, with every field a call always returns", (slug) => {
    const { output_schema: schema, output_field_reliability: reliability = {} } = manifests.find((m) => m.slug === slug)!;
    const example = schema!.example!;
    expect(exampleFailure(schema, example)).toBeUndefined();
    const always = Object.keys(reliability).filter((field) => reliability[field] === "guaranteed" && !field.includes("."));
    expect(Object.keys(example)).toEqual(expect.arrayContaining(always));
    const known = new Set([...Object.keys(schema!.properties ?? {}), ...Object.keys(reliability)]);
    expect(Object.keys(example).filter((field) => !known.has(field))).toEqual([]);
  });
});
