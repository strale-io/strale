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
import { EXAMPLE_CALLS } from "../test-helpers/example-calls.js";
import { exampleFailure } from "./x402-discovery-metadata.js";

type Fields = Record<string, unknown>;
interface Manifest {
  slug: string;
  processes_personal_data?: unknown;
  data_access?: DataAccess;
  example_is_invented?: unknown;
  output_schema?: Fields & { properties?: Fields; example?: Fields };
  output_field_reliability?: Record<string, string>;
}
const DIR = resolve(import.meta.dirname, "../../../../manifests");
const manifests = readdirSync(DIR).filter((f) => f.endsWith(".yaml"))
  .map((f) => yaml.load(readFileSync(resolve(DIR, f), "utf8")) as Manifest);

/** Older examples whose values are not what the schema says. Fix the manifest and take the name out; never add one. */
const KNOWN_MISMATCH = ["danish-company-data"];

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

  // Their values are compared with the real tool's answer in manifest-examples.run.test.ts, except for the two that are switched off.
  it.each([...Object.keys(EXAMPLE_CALLS), "flight-status", "ip-risk-score"])("%s: matches its schema to the letter, with every field a call always returns", (slug) => {
    const { output_schema: schema, output_field_reliability: reliability = {} } = manifests.find((m) => m.slug === slug)!;
    const example = schema!.example!;
    expect(exampleFailure(schema, example)).toBeUndefined();
    const always = Object.keys(reliability).filter((field) => reliability[field] === "guaranteed" && !field.includes("."));
    expect(Object.keys(example)).toEqual(expect.arrayContaining(always));
    const known = new Set([...Object.keys(schema!.properties ?? {}), ...Object.keys(reliability)]);
    // The tool always returns it. Listing it in the manifest changes a compliance text, which is a decision of its own.
    if (slug === "insolvency-check") known.add("country_code");
    expect(Object.keys(example).filter((field) => !known.has(field))).toEqual([]);
  });

  // The website shows "This example is invented" where the manifest says so.
  it("is marked as invented where it is, and nowhere else", () => {
    const marked = manifests.filter((m) => m.example_is_invented !== undefined);
    expect(marked.filter((m) => m.example_is_invented !== true || !m.output_schema?.example).map((m) => m.slug)).toEqual([]);
    const slugs = marked.map((m) => m.slug);
    expect(slugs).toEqual(expect.arrayContaining([...Object.keys(EXAMPLE_CALLS), "flight-status", "ip-risk-score"]));
    const saysSo = closed.filter((m) => /\binvented\b/i.test(JSON.stringify(m.output_schema?.example))).map((m) => m.slug);
    expect(slugs).toEqual(expect.arrayContaining(saysSo));
    expect(closed.map((m) => m.slug), "a tool that shows a captured answer").toEqual(expect.arrayContaining(slugs));
  });

  // The two are not run, and their schemas say nothing about the form of an ASN or the fields of a departure.
  it("flight-status and ip-risk-score: the values the schema leaves open have the form the tool gives", () => {
    const example = (slug: string) => manifests.find((m) => m.slug === slug)!.output_schema!.example!;
    expect(example("ip-risk-score").asn).toMatch(/^\d+$/);
    const { departure, arrival } = example("flight-status") as Record<string, Fields>;
    for (const [field, value] of [...Object.entries(departure), ...Object.entries(arrival)]) {
      if (value !== null) expect(typeof value, field).toBe(field === "delay_minutes" ? "number" : "string");
    }
  });
});
