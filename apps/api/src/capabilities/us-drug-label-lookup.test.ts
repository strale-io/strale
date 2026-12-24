/**
 * us-drug-label-lookup against openFDA replies recorded on 2026-12-24 (no
 * network). Sections the tool does not return are shortened in the fixture.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect, afterEach, vi } from "vitest";
import yaml from "js-yaml";
import "./us-drug-label-lookup.js";
import { getExecutor } from "./index.js";
import { ATTRIBUTION, NOT_MEDICAL_ADVICE, mapLabel, ndcForms, readQuery, searches, section } from "./us-drug-label-lookup.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { getNestedValue } from "../lib/nested-value.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

const live = JSON.parse(
  readFileSync(new URL("./__fixtures__/us-drug-label-lookup.live.json", import.meta.url), "utf8"),
) as Record<"original" | "other" | "otc" | "not_found", any>;

type Reply = { status?: number; body?: unknown; text?: string } | Error;
const calls: URL[] = [];

/** The two requests are told apart by the search each one sends. */
function serve(original: Reply, other: Reply) {
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    calls.push(url);
    const reply = url.searchParams.get("search")!.endsWith("is_original_packager:true") ? original : other;
    if (reply instanceof Error) throw reply;
    return new Response(reply.text ?? JSON.stringify(reply.body), { status: reply.status ?? 200 });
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
    expect(output.summary).toMatch(/original packager \(1\) come first/);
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
    expect(label.active_ingredient_text).toMatch(/Acetaminophen/i);
    expect(label.interactions.from).toEqual(["ask_doctor_or_pharmacist"]);
    // The parts are already inside `warnings` on this label, so nothing is said twice.
    expect(label.warnings.from[0]).toBe("warnings");
    expect(label.warnings.text.match(/ask a doctor or pharmacist before use/gi)?.length).toBe(1);
  });

  it("[success] says when a label was found only by its own text", async () => {
    serve(NONE, { body: { ...live.other, results: [live.other.results[1]] } });
    const { output } = await run({ brand_name: "Eliquis", limit: 1 });
    expect(output.labels[0]).toMatchObject({ brand_names: [], manufacturer: null, packager: null, found_by: "label_text" });
    expect(output.labels[0].product_text).toMatch(/eliquis/i);
    expect(output.labels[0].notes[0]).toMatch(/check that this is the drug you meant/);
    expect(output.summary).toMatch(/None is from an original packager/);
    expect(output.summary).toMatch(/found only by words in its own text/);
    expect(output.summary).toMatch(/paracetamol is acetaminophen/);
  });

  it("[not-found] openFDA's NOT_FOUND reply is an answer: no label with these words", async () => {
    serve(NONE, NONE);
    const { output } = await run({ generic_name: "Zzqxv" });
    expect(output).toMatchObject({ result: "not_found", labels_total: 0, labels: [], data_as_of: null, not_medical_advice: NOT_MEDICAL_ADVICE });
    expect(output.summary).toMatch(/does not mean the drug does not exist/);
  });

  const failures: [string, Reply, string][] = [
    ["HTTP 503", { status: 503, body: {} }, "HTTP 503"],
    ["a timeout", Object.assign(new Error("timed out"), { name: "TimeoutError" }), "timeout"],
    ["a refused connection", Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }), "ECONNREFUSED"],
    ["a 404 that is not NOT_FOUND", { status: 404, text: "<html>gone</html>" }, "HTTP 404"],
    ["a 200 without a result list", { body: { meta: {} } }, "unparseable"],
    ["the used-up shared allowance (429)", { status: 429, body: { error: { code: "OVER_RATE_LIMIT" } } }, "HTTP 429"],
  ];
  it.each(failures)("[upstream-failure] %s on either request fails the call, uncharged, and never reads as no label", async (_name, reply, code) => {
    for (const legs of [[reply, { body: live.other }], [{ body: live.original }, reply]] as [Reply, Reply][]) {
      serve(...legs);
      const err = await run({ brand_name: "Eliquis" }).then(() => null, (e: unknown) => e);
      expect(err).toBeInstanceOf(UpstreamUnavailableError);
      expect((err as UpstreamUnavailableError).code).toBe(code);
      expect(outcomeFromError(err).billable).toBe(false);
    }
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
