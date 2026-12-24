/**
 * us-drug-label-lookup against openFDA replies recorded on 2026-12-24 (no
 * network). To keep the fixture small, long sections were shortened in it: in
 * `original` and `otc` only ones the tool does not return, in `other` also ones
 * it does return.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect, afterEach, vi } from "vitest";
import yaml from "js-yaml";
import "./us-drug-label-lookup.js";
import { getExecutor } from "./index.js";
import { ATTRIBUTION, NOT_MEDICAL_ADVICE, brandNameMatch, ingredientsNotNamed, mapLabel, ndcForms, readQuery, searches, section } from "./us-drug-label-lookup.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { getNestedValue } from "../lib/nested-value.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

const live = JSON.parse(
  readFileSync(new URL("./__fixtures__/us-drug-label-lookup.live.json", import.meta.url), "utf8"),
) as Record<"original" | "other" | "otc" | "not_found", any>;

type Reply = { status?: number; body?: unknown; text?: string; headers?: Record<string, string> } | Error;
const calls: URL[] = [];

/** The two requests are told apart by the search each one sends. */
function serve(original: Reply, other: Reply) {
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    calls.push(url);
    const reply = url.searchParams.get("search")!.endsWith("is_original_packager:true") ? original : other;
    if (reply instanceof Error) throw reply;
    return new Response(reply.text ?? JSON.stringify(reply.body), { status: reply.status ?? 200, headers: reply.headers });
  });
}
const NONE: Reply = { status: 404, body: live.not_found };

async function run(input: Record<string, unknown>) {
  return (await getExecutor("us-drug-label-lookup")!(input)) as { output: Record<string, any>; provenance: Record<string, any> };
}

afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

describe("us-drug-label-lookup", () => {
  it("[success] returns every matching label, the original packager's first, and picks none", async () => {
    serve({ body: live.original }, { body: live.other });
    const { output, provenance } = await run({ brand_name: "Eliquis" });
    expect(output).toMatchObject({ result: "found", labels_total: 14, labels_from_original_packager: 1, labels_returned: 3, data_as_of: live.original.meta.last_updated });
    expect(output.labels.map((l: any) => [l.packager, l.found_by])).toEqual([["original", "fda_name_data"], ["repackager", "fda_name_data"], [null, "label_text"]]);
    expect(output.labels[0]).toMatchObject({
      set_id: "e9481622-7cc6-418a-acb6-c5450daae9b0",
      label_date: "2026-08-17",
      brand_names: ["ELIQUIS", "ELIQUIS SPRINKLE", "ELIQUIS 30-Day Starter Pack"],
      active_ingredients: ["APIXABAN"],
      manufacturer: "E.R. Squibb & Sons, L.L.C.",
      product_type: "HUMAN PRESCRIPTION DRUG",
    });
    expect(output.labels[0].routes).toContain("ORAL");
    expect(output.summary).toMatch(/^14 labels match; 3 of them are shown\./);
    expect(output.summary).toMatch(/None has been chosen for you/);
    expect(output.summary).toMatch(/marks as an original packager's \(1\) come first/);
    expect(output.not_medical_advice).toBe(NOT_MEDICAL_ADVICE);
    expect(output.attribution).toBe(ATTRIBUTION);
    expect(provenance.source).toContain("openFDA");
  });

  it("[success] the manifest's known answer holds on the recorded reply", async () => {
    const manifest = yaml.load(readFileSync(new URL("../../../../manifests/us-drug-label-lookup.yaml", import.meta.url), "utf8")) as any;
    const known = manifest.test_fixtures.known_answer;
    serve({ body: live.original }, { body: live.other });
    const { output } = await run(known.input);
    for (const { field, operator, value } of known.expected_fields) {
      const got = getNestedValue(output, field);
      expect(got, field).toBeDefined();
      if (operator === "equals") expect(got, field).toBe(value);
      if (operator === "contains") expect(got, field).toContain(value);
    }
  });

  it("[success] the manifest's example is what the tool returns for the recorded reply", async () => {
    const manifest = yaml.load(readFileSync(new URL("../../../../manifests/us-drug-label-lookup.yaml", import.meta.url), "utf8")) as any;
    serve({ body: live.original }, { body: live.other });
    const { output } = await run({ brand_name: "Eliquis", limit: 1, section_characters: 200 });
    expect(manifest.output_schema.example).toEqual(JSON.parse(JSON.stringify(output)));
  });

  it("[success] shortens long sections and says so, but not the boxed warning", async () => {
    serve({ body: live.original }, NONE);
    const [label] = (await run({ brand_name: "Eliquis", section_characters: 500 })).output.labels;
    const raw = live.original.results[0];
    for (const [name, from] of [["warnings", "warnings_and_cautions"], ["interactions", "drug_interactions"], ["indications", "indications_and_usage"]]) {
      expect(label[name]).toMatchObject({ from: [from], characters: raw[from][0].length, cut: true });
      expect(label[name].text.length).toBeLessThanOrEqual(500);
      expect(raw[from][0].startsWith(label[name].text)).toBe(true);
    }
    expect(label.boxed_warning).toEqual({ text: raw.boxed_warning[0], from: ["boxed_warning"], characters: raw.boxed_warning[0].length, cut: false });
  });

  it("[success] reads an over-the-counter label: no boxed warning, interactions under their own heading", async () => {
    serve({ body: live.otc }, NONE);
    const [label] = (await run({ brand_name: "Children's Tylenol", limit: 1 })).output.labels;
    expect(label.boxed_warning).toBeNull();
    const strengths = live.otc.results[0].active_ingredient[0];
    expect(label.active_ingredient_text).toEqual({ text: strengths, from: ["active_ingredient"], characters: strengths.length, cut: false });
    expect(label.other_sections).not.toContain("active_ingredient");
    expect(label.interactions.from).toEqual(["ask_doctor_or_pharmacist"]);
    // The parts are already inside `warnings` on this label, so nothing is said twice.
    expect(label.warnings.from[0]).toBe("warnings");
    expect(label.warnings.text.match(/ask a doctor or pharmacist before use/gi)?.length).toBe(1);
  });

  it("[success] says when a label was found only by its own text", async () => {
    serve(NONE, { body: { ...live.other, results: [live.other.results[1]] } });
    const { output } = await run({ brand_name: "Eliquis", limit: 1 });
    expect(output.labels[0]).toMatchObject({ brand_names: [], manufacturer: null, packager: null, found_by: "label_text" });
    expect(output.labels[0].product_text).toMatchObject({ from: ["spl_product_data_elements"], cut: expect.any(Boolean) });
    expect(output.labels[0].product_text.text).toMatch(/eliquis/i);
    expect(output.labels[0].notes[0]).toMatch(/check that this is the drug you meant/);
    expect(output.summary).toContain("The FDA's data marks none of these as an original packager's; for labels without name data it does not say.");
    expect(output.summary).toMatch(/found only by words in its own text/);
    expect(output.summary).toMatch(/paracetamol is acetaminophen/);
  });

  it("[not-found] openFDA's NOT_FOUND reply is an answer: no label with these words", async () => {
    serve(NONE, NONE);
    const { output } = await run({ generic_name: "Zzqxv" });
    expect(output).toMatchObject({ result: "not_found", labels_total: 0, labels: [], data_as_of: null, not_medical_advice: NOT_MEDICAL_ADVICE });
    expect(output.summary).toMatch(/does not mean the drug does not exist/);
  });

  it("[success] says when a label has more active ingredients than the generic name given", async () => {
    serve({ body: live.otc }, NONE);
    const one = (await run({ generic_name: "acetaminophen", limit: 1 })).output;
    expect(one.labels[0].ingredients_not_named).toEqual(["CHLORPHENIRAMINE MALEATE", "DEXTROMETHORPHAN HYDROBROMIDE"]);
    expect(one.labels[0].notes[0]).toMatch(/^The FDA lists 2 active ingredients for this label that the generic name you gave does not cover/);
    expect(one.summary).toMatch(/1 of the 1 shown has active ingredients that the generic name you gave does not cover/);

    const all = (await run({ generic_name: "dextromethorphan + acetaminophen/chlorpheniramine", limit: 1 })).output;
    expect(all.query.generic_name_parts).toEqual(["dextromethorphan", "acetaminophen", "chlorpheniramine"]);
    expect(all.labels[0]).toMatchObject({ ingredients_not_named: [], notes: [] });
    expect(all.summary).not.toMatch(/does not cover/);
  });

  const failures: [string, Reply, string][] = [
    ["HTTP 503", { status: 503, body: {} }, "HTTP 503"],
    ["a timeout", Object.assign(new Error("timed out"), { name: "TimeoutError" }), "timeout"],
    ["a refused connection", Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }), "ECONNREFUSED"],
    ["a 404 that is not NOT_FOUND", { status: 404, text: "<html>gone</html>" }, "HTTP 404"],
    ["a JSON 404 with another error code", { status: 404, body: { error: { code: "SERVER_ERROR", message: "Check your request and try again" } } }, "HTTP 404"],
    ["a count above 0 with an empty list", { body: { meta: { results: { total: 14 } }, results: [] } }, "inconsistent"],
    ["a reply over the size limit", { body: {}, headers: { "content-length": String(17 * 1024 * 1024) } }, "oversized"],
    ["a 200 without a result list", { body: { meta: {} } }, "unparseable"],
    ["the used-up shared allowance (429)", { status: 429, body: { error: { code: "OVER_RATE_LIMIT" } } }, "HTTP 429"],
  ];
  it.each(failures)("[upstream-failure] %s on either request fails the call, uncharged, and never reads as no label", async (_name, reply, code) => {
    for (const legs of [[reply, { body: live.other }], [{ body: live.original }, reply]] as [Reply, Reply][]) {
      serve(...legs);
      const err = await run({ brand_name: "Eliquis" }).then(() => null, (e: unknown) => e);
      expect(err).toBeInstanceOf(UpstreamUnavailableError);
      expect((err as UpstreamUnavailableError).code).toBe(code);
      expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "provider" });
    }
  });

  it.each<[string, Record<string, string>, RegExp]>([
    // The headers of a real answer, 2026-12-24: the limit named is the one per minute, the wait is the day's.
    ["a wait of hours", { "retry-after": "18876", "x-ratelimit-limit": "240", "x-ratelimit-remaining": "0" }, /1,000 requests a day is used up\. openFDA asks to retry in 6 hours\./],
    ["a short wait", { "retry-after": "42" }, /either 240 requests a minute or 1,000 a day\. openFDA asks to retry in 42 seconds\./],
    ["no wait given", {}, /either 240 requests a minute or 1,000 a day\. Retry in a few minutes/],
  ])("[upstream-failure] a used-up allowance with %s", async (_name, headers, message) => {
    serve({ status: 429, body: { error: { code: "OVER_RATE_LIMIT" } }, headers }, NONE);
    await expect(run({ brand_name: "Eliquis" })).rejects.toThrow(message);
  });
});

describe("the two searches", () => {
  it("go to the fixed host, newest first, with the caller's words inside quoted phrases", async () => {
    serve(NONE, NONE);
    await run({ brand_name: 'Eliquis" OR set_id:"x', limit: 2 });
    expect(calls).toHaveLength(2);
    for (const u of calls) {
      expect(u.origin + u.pathname).toBe("https://api.fda.gov/drug/label.json");
      expect([u.searchParams.get("limit"), u.searchParams.get("sort")]).toEqual(["2", "effective_time:desc"]);
      expect(u.searchParams.get("search")).toContain('"Eliquis OR set id x"');
      expect(u.searchParams.get("search")).not.toContain("set_id");
    }
  });

  it("also ask for labels without the FDA's name data, by their own text", () => {
    const s = searches(readQuery({ generic_name: "apixaban" }));
    expect(s.original).toBe('(openfda.generic_name:"apixaban" OR openfda.substance_name:"apixaban") AND openfda.is_original_packager:true');
    expect(s.other).toContain('(_missing_:openfda.brand_name AND (spl_product_data_elements:"apixaban"))');
  });

  it("join name and code with AND, and drop the apostrophe as the FDA does", () => {
    expect(searches(readQuery({ brand_name: "Children\u2019s Tylenol", ndc: "0003-0894" })).original).toBe(
      '(openfda.brand_name:"Children\'s Tylenol" OR openfda.brand_name:"Childrens Tylenol") AND ((openfda.product_ndc.exact:"0003-0894")) AND openfda.is_original_packager:true',
    );
  });
});

describe("names that join several", () => {
  const parts = (generic_name: string) => readQuery({ generic_name }).generic_parts;

  it.each<[string, string[]]>([
    ["hydrocodone and acetaminophen", ["hydrocodone", "acetaminophen"]],
    ["trimethoprim/sulfamethoxazole", ["trimethoprim", "sulfamethoxazole"]],
    ["hydrocodone-acetaminophen", ["hydrocodone", "acetaminophen"]],
    ["aspirin, caffeine, and codeine", ["aspirin", "caffeine", "codeine"]],
    ["aspirin w/ codeine", ["aspirin", "codeine"]],
    ["amlodipine & benazepril with x + y", ["amlodipine", "benazepril", "x", "y"]],
    // One name: digits around the sign, a short word before the hyphen, or the same word twice.
    ["insulin 70/30", []],
    ["co-trimoxazole", []],
    ["aspirin / aspirin", []],
    ["apixaban", []],
  ])("%s", (raw, expected) => expect(parts(raw)).toEqual(expected));

  it("search for every part in any order, or for the whole name, by name data and by text", () => {
    const s = searches(readQuery({ generic_name: "trimethoprim/sulfamethoxazole" }));
    const both = (fields: string[]) => {
      const any = (value: string) => `(${fields.map((f) => `${f}:"${value}"`).join(" OR ")})`;
      return `(${any("trimethoprim sulfamethoxazole")} OR (${any("trimethoprim")} AND ${any("sulfamethoxazole")}))`;
    };
    const byData = both(["openfda.generic_name", "openfda.substance_name"]);
    expect(s.original).toBe(`${byData} AND openfda.is_original_packager:true`);
    expect(s.other).toBe(`(${byData} AND _missing_:openfda.is_original_packager) OR (_missing_:openfda.brand_name AND ${both(["spl_product_data_elements"])})`);
  });

  it("keep the whole name, for one ingredient that is written with a comma or an \"and\"", () => {
    expect(searches(readQuery({ generic_name: "estrogens, conjugated" })).original).toContain('openfda.substance_name:"estrogens conjugated"');
    expect(searches(readQuery({ generic_name: "sennosides A and B" })).original).toContain('openfda.substance_name:"sennosides A and B"');
  });

  it("are split in a brand name too", () => {
    expect(searches(readQuery({ brand_name: "Tylenol Cold & Flu" })).original).toBe(
      '((openfda.brand_name:"Tylenol Cold & Flu" OR openfda.brand_name:"Tylenol Cold and Flu") OR ((openfda.brand_name:"Tylenol Cold") AND (openfda.brand_name:"Flu"))) AND openfda.is_original_packager:true',
    );
  });

  // Substance names as the FDA has them.
  it.each<[string, string[], string[]]>([
    ["hydrocodone and acetaminophen", ["ACETAMINOPHEN", "HYDROCODONE BITARTRATE"], []],
    ["hydrocodone", ["ACETAMINOPHEN", "HYDROCODONE BITARTRATE"], ["ACETAMINOPHEN"]],
    ["conjugated estrogens", ["ESTROGENS, CONJUGATED"], []],
    ["estrogens, conjugated", ["ESTROGENS, CONJUGATED", "MEDROXYPROGESTERONE ACETATE"], ["MEDROXYPROGESTERONE ACETATE"]],
    ["sennosides A and B", ["SENNOSIDES A AND B", "DOCUSATE SODIUM"], ["DOCUSATE SODIUM"]],
    ["insulin human regular", ["INSULIN HUMAN"], []],
    ["phenylephrine HCl", ["PHENYLEPHRINE HYDROCHLORIDE"], []],
  ])("%s against %j leaves %j not named", (generic_name, substances, expected) => {
    expect(ingredientsNotNamed(substances, readQuery({ generic_name }))).toEqual(expected);
  });

  it.each<[string, string[], string]>([
    ["Children\u2019s Tylenol", ["Childrens Tylenol"], "same"],
    ["Tylenol", ["Tylenol PM Extra Strength"], "longer"],
    ["Tylenol Cold & Flu", ["Tylenol Cold and Flu"], "same"],
    ["Tylenol Cold & Flu", ["Tylenol Cold Plus Flu Severe"], "parts"],
  ])("brand %s against %j is %s", (brand_name, names, expected) => {
    expect(brandNameMatch(names, readQuery({ brand_name }))).toBe(expected);
  });

  it("say on the label when the brand name is longer, and when the FDA lists no ingredients", () => {
    const label = mapLabel({ openfda: { brand_name: ["Tylenol PM"] } }, readQuery({ brand_name: "Tylenol", generic_name: "acetaminophen" }), 200);
    expect(label).toMatchObject({ brand_name_match: "longer", ingredients_not_named: null });
    expect(label.notes.join(" ")).toMatch(/lists no active ingredients.*more words than the one you gave/);
  });
});

describe("input", () => {
  it.each<[string, string[], string[]]>([
    ["0003-0894", ["0003-0894"], []],
    ["NDC 0003-0894-21", ["0003-0894"], ["0003-0894-21"]],
    // Billing form: the added zero can be in front of the labeler or the product.
    ["00003-0894-21", ["0003-0894", "00003-894"], ["0003-0894-21", "00003-894-21"]],
    ["00003089421", ["0003-0894", "00003-894"], ["0003-0894-21", "00003-894-21"]],
    ["12345-6789-01", ["12345-6789"], ["12345-6789-1"]],
    // Without hyphens every reading that fits is searched.
    ["0003089421", ["0003-0894", "00030-894", "00030-8942"], ["0003-0894-21", "00030-894-21", "00030-8942-1"]],
  ])("NDC %s", (raw, products, packages) => {
    expect(ndcForms(raw)).toEqual({ products, packages });
  });

  it.each(["123", "abc", "0003-0894-2-1", "12345-6789-21", ""])("refuses the NDC %j before any request", (raw) => {
    expect(() => ndcForms(raw)).toThrow(/National Drug Code/);
  });

  it("needs a name or a code", async () => {
    serve(NONE, NONE);
    await expect(run({ limit: 1 })).rejects.toThrow(/Provide 'brand_name'/);
    expect(calls).toHaveLength(0);
  });
});

describe("label sections", () => {
  const q = readQuery({ generic_name: "example" });

  it("adds warnings that stand only in their own parts, and none twice", () => {
    const s = section({ warnings: ["For external use only"], do_not_use: ["Do not use on wounds"], stop_use: ["For external  use only"] }, ["warnings", "do_not_use", "stop_use"], 1000);
    expect(s).toEqual({ text: "For external use only\n\nDo not use on wounds", from: ["warnings", "do_not_use"], characters: 43, cut: false });
  });

  it("never cuts inside a character, and cuts at a space where it can", () => {
    expect(section({ a: ["one two three four"] }, ["a"], 15)).toMatchObject({ text: "one two three", cut: true });
    expect(section({ a: ["x".repeat(9) + "\u{1F48A}yy"] }, ["a"], 10)!.text).toBe("x".repeat(9));
  });

  it("shortened strengths and product text say that they are", () => {
    const strengths = mapLabel({ active_ingredient: ["Zinc oxide 10% ".repeat(40)] }, q, 200);
    expect(strengths.active_ingredient_text).toMatchObject({ from: ["active_ingredient"], characters: 599, cut: true });
    const text = mapLabel({ spl_product_data_elements: ["Example EXAMPLE ".repeat(40)] }, q, 3_000).product_text;
    expect(text).toMatchObject({ characters: 639, cut: true });
    expect(text!.text.length).toBeLessThanOrEqual(300);
  });

  it("a boxed warning is cut only beyond 10,000 characters, and says so", () => {
    const label = mapLabel({ boxed_warning: ["w ".repeat(6_000)] }, q, 200);
    expect(label.boxed_warning!.cut).toBe(true);
    expect(label.boxed_warning!.text.length).toBeGreaterThan(9_900);
  });

  it("points to Precautions when a label has no interactions section", () => {
    const label = mapLabel({ openfda: { brand_name: ["EXAMPLE"] }, precautions: ["Drug interactions: none known"] }, q, 200);
    expect(label.interactions).toBeNull();
    expect(label.notes.join(" ")).toMatch(/no interactions section of its own.*Precautions/);
    expect(label.other_sections).toEqual(["precautions"]);
  });

  it("says when the label lists the product but not the package", () => {
    const label = mapLabel({ openfda: { brand_name: ["EXAMPLE"], product_ndc: ["0003-0894"], package_ndc: ["0003-0894-31"] } }, readQuery({ ndc: "0003-0894-21" }), 200);
    expect(label.notes).toEqual(["This label lists the product but not the package code you gave."]);
    expect(label.ndcs).toEqual(["0003-0894", "0003-0894-31"]);
  });
});
