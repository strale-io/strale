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
import { ATTRIBUTION, NOT_MEDICAL_ADVICE, addedSalts, brandNameMatch, ingredientsBeyondName, mapLabel, ndcForms, readQuery, searches, section } from "./us-drug-label-lookup.js";
import { refusalDetails } from "../lib/capability-refusal.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { getNestedValue } from "../lib/nested-value.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";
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
  vi.restoreAllMocks();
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

  it("[success] shows at most five labels, also when more are asked for", async () => {
    const seven = Array.from({ length: 7 }, (_, i) => ({ ...live.original.results[0], id: `label-${i}`, set_id: `label-${i}` }));
    serve({ body: { ...live.original, meta: { ...live.original.meta, results: { skip: 0, limit: 5, total: 7 } }, results: seven } }, NONE);
    const { output } = await run({ brand_name: "Eliquis", limit: 50 });
    expect(output).toMatchObject({ labels_total: 7, labels_returned: 5 });
    expect(output.labels).toHaveLength(5);
    expect(calls.map((c) => c.searchParams.get("limit"))).toEqual(["5", "5"]);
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
    expect(all.labels[0]).toMatchObject({
      ingredients_not_named: [],
      notes: [
        "The FDA's name adds HYDROBROMIDE, MALEATE to the generic name you gave (DEXTROMETHORPHAN HYDROBROMIDE; CHLORPHENIRAMINE MALEATE). Salts and esters can differ in dose and use.",
      ],
    });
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

describe("salts written in short and in full", () => {
  it.each([
    ["sertraline HCl", "sertraline HCl", "sertraline hydrochloride"],
    ["Sertraline Hydrochloride", "Sertraline Hydrochloride", "Sertraline hcl"],
    ["dextromethorphan HBr", "dextromethorphan HBr", "dextromethorphan hydrobromide"],
    ["dextromethorphan hydrobromide", "dextromethorphan hydrobromide", "dextromethorphan hbr"],
  ])("%s is searched both ways, in every field", (generic_name, typed, also) => {
    const s = searches(readQuery({ generic_name }));
    expect(s.original).toBe(
      `(${["generic_name", "substance_name"].flatMap((f) => [typed, also].map((v) => `openfda.${f}:"${v}"`)).join(" OR ")}) AND openfda.is_original_packager:true`,
    );
    expect(s.other).toContain(`(spl_product_data_elements:"${typed}" OR spl_product_data_elements:"${also}")`);
  });

  it("both ways in each part of a combination, and in a brand name", () => {
    const s = searches(readQuery({ generic_name: "phenylephrine HCl and dextromethorphan hydrobromide" })).original;
    expect(s).toContain('openfda.substance_name:"phenylephrine HCl" OR openfda.substance_name:"phenylephrine hydrochloride"');
    expect(s).toContain('openfda.substance_name:"dextromethorphan hydrobromide" OR openfda.substance_name:"dextromethorphan hbr"');
    expect(searches(readQuery({ brand_name: "Example HCl" })).original).toContain('openfda.brand_name:"Example hydrochloride"');
  });

  it("only as whole words", () => {
    expect(searches(readQuery({ generic_name: "hydrochlorothiazide" })).original).toBe(
      '(openfda.generic_name:"hydrochlorothiazide" OR openfda.substance_name:"hydrochlorothiazide") AND openfda.is_original_packager:true',
    );
  });
});

describe("a longer name than the one given", () => {
  // Substance names as the FDA has them.
  it.each<[string, string]>([
    ["trastuzumab", "TRASTUZUMAB EMTANSINE"],
    ["trastuzumab", "TRASTUZUMAB DERUXTECAN"],
    ["insulin", "INSULIN GLARGINE"],
    ["insulin", "INSULIN HUMAN"],
    ["estradiol", "ETHINYL ESTRADIOL"],
    ["estrogens", "ESTROGENS, CONJUGATED"],
    ["tenofovir", "TENOFOVIR ALAFENAMIDE FUMARATE"],
    ["penicillin G", "PENICILLIN G BENZATHINE"],
    ["fenofibrate", "CHOLINE FENOFIBRATE"],
    ["vitamin", "VITAMIN D"],
    // The name given is itself only a salt word.
    ["zinc", "ZINC SULFATE"],
    ["zinc", "ZINC OXIDE"],
  ])("%s: %s is shown as longer", (generic_name, substance) => {
    expect(ingredientsBeyondName([substance], readQuery({ generic_name }))).toEqual({ not_named: [], longer: [substance] });
  });

  it.each<[string, string]>([
    ["metoprolol", "METOPROLOL TARTRATE"],
    ["metoprolol", "METOPROLOL SUCCINATE"],
    ["metoprolol succinate", "METOPROLOL SUCCINATE"],
    ["sertraline", "SERTRALINE HYDROCHLORIDE"],
    ["sertraline HCl", "SERTRALINE HYDROCHLORIDE"],
    ["thiamine hydrochloride", "THIAMINE HCL"],
    ["amlodipine", "AMLODIPINE BESYLATE"],
    ["olmesartan", "OLMESARTAN MEDOXOMIL"],
    ["clopidogrel", "CLOPIDOGREL BISULFATE"],
    ["atorvastatin", "ATORVASTATIN CALCIUM TRIHYDRATE"],
    ["atorvastatin calcium", "ATORVASTATIN CALCIUM PROPYLENE GLYCOL SOLVATE"],
    ["estradiol", "ESTRADIOL VALERATE"],
    ["fluticasone", "FLUTICASONE PROPIONATE"],
    ["magnesium sulfate", "MAGNESIUM SULFATE HEPTAHYDRATE"],
    ["echinacea", "ECHINACEA, UNSPECIFIED"],
    // A biologic's suffix names no other drug, on either side.
    ["trastuzumab", "TRASTUZUMAB-STRF"],
    ["trastuzumab", "TRASTUZUMAB-DTTB"],
    ["trastuzumab-dttb", "TRASTUZUMAB"],
    ["insulin glargine", "INSULIN GLARGINE-YFGN"],
  ])("%s: %s is not", (generic_name, substance) => {
    expect(ingredientsBeyondName([substance], readQuery({ generic_name }))).toEqual({ not_named: [], longer: [] });
  });

  it.each<[string, string[], string[]]>([
    ["haloperidol", ["HALOPERIDOL DECANOATE"], ["DECANOATE"]],
    ["paliperidone", ["PALIPERIDONE PALMITATE"], ["PALMITATE"]],
    ["edetate", ["EDETATE CALCIUM DISODIUM", "EDETATE DISODIUM"], ["CALCIUM", "DISODIUM"]],
    ["thiamine", ["THIAMINE HCL"], ["HCL"]],
    ["hydrocodone and acetaminophen", ["HYDROCODONE BITARTRATE", "ACETAMINOPHEN"], ["BITARTRATE"]],
    // The caller gave the word, in short or in full.
    ["haloperidol decanoate", ["HALOPERIDOL DECANOATE"], []],
    ["thiamine hydrochloride", ["THIAMINE HCL"], []],
    // Not a salt or ester, or not an ingredient the caller named.
    ["magnesium sulfate", ["MAGNESIUM SULFATE HEPTAHYDRATE"], []],
    ["acetaminophen", ["ACETAMINOPHEN", "HYDROCODONE BITARTRATE"], []],
    ["trastuzumab", ["TRASTUZUMAB EMTANSINE"], []],
  ])("%s against %j: the FDA's name adds the salts or esters %j", (generic_name, substances, words) => {
    expect(addedSalts(substances, readQuery({ generic_name })).words).toEqual(words);
  });

  it("a salt or ester that the caller did not give is named on the label", () => {
    const notes = (generic_name: string) => mapLabel({ openfda: { brand_name: ["EXAMPLE"], substance_name: ["HALOPERIDOL DECANOATE"] } }, readQuery({ generic_name }), 200).notes;
    expect(notes("haloperidol")).toEqual(["The FDA's name adds DECANOATE to the generic name you gave (HALOPERIDOL DECANOATE). Salts and esters can differ in dose and use."]);
    expect(notes("haloperidol decanoate")).toEqual([]);
  });

  it("is not claimed for an ingredient that another one on the label has", () => {
    // Made of the caller's words only, yet another ingredient when the one named is there too.
    expect(ingredientsBeyondName(["ESTRADIOL", "ETHINYL ESTRADIOL"], readQuery({ generic_name: "ethinyl estradiol" }))).toEqual({ not_named: ["ESTRADIOL"], longer: [] });
    expect(ingredientsBeyondName(["ESTRADIOL", "ETHINYL ESTRADIOL"], readQuery({ generic_name: "ethinyl estradiol and estradiol" }))).toEqual({ not_named: [], longer: [] });
    expect(ingredientsBeyondName(["METOPROLOL", "METOPROLOL TARTRATE"], readQuery({ generic_name: "metoprolol tartrate" }))).toEqual({ not_named: [], longer: [] });
    expect(ingredientsBeyondName(["INSULIN HUMAN"], readQuery({ generic_name: "insulin human regular" }))).toEqual({ not_named: [], longer: [] });
    expect(ingredientsBeyondName(["TRASTUZUMAB", "TRASTUZUMAB EMTANSINE", "WATER"], readQuery({ generic_name: "trastuzumab" }))).toEqual({
      not_named: ["WATER"],
      longer: ["TRASTUZUMAB EMTANSINE"],
    });
  });

  const record = (id: string, openfda: Record<string, unknown>) => ({ id, set_id: id, effective_time: "20260101", openfda: { brand_name: [id], ...openfda } });
  const drug = (id: string, substance: string) => record(id, { substance_name: [substance], generic_name: [substance] });
  const page = (total: number, ...results: unknown[]): Reply => ({ body: { meta: { last_updated: "2026-12-24", results: { total } }, results } });

  /** Answers by what is asked: the names on all labels, one name only, or the first pages. */
  function serveNames(replies: { original: Reply; other: Reply; names?: Reply; exactOriginal?: Reply; exactOther?: Reply }) {
    vi.stubGlobal("fetch", async (input: string | URL | Request) => {
      const url = new URL(String(input));
      calls.push(url);
      const search = url.searchParams.get("search")!;
      const original = search.includes("is_original_packager:true");
      const reply = url.searchParams.has("count") ? replies.names : search.includes("substance_name.exact") ? replies[original ? "exactOriginal" : "exactOther"] : replies[original ? "original" : "other"];
      if (!reply) throw new Error(`unexpected request: ${search}`);
      if (reply instanceof Error) throw reply;
      return new Response(JSON.stringify(reply.body), { status: reply.status ?? 200 });
    });
  }
  const names = (...terms: string[]): Reply => ({ body: { results: terms.map((term) => ({ term, count: 1 })) } });

  it("comes after the name itself, also when the newest labels are all longer names", async () => {
    serveNames({
      original: page(9, drug("Kadcyla", "TRASTUZUMAB EMTANSINE"), drug("Enhertu", "TRASTUZUMAB DERUXTECAN"), drug("Kadcyla 2", "TRASTUZUMAB EMTANSINE")),
      other: page(1, drug("Example", "TRASTUZUMAB")),
      names: names("TRASTUZUMAB", "TRASTUZUMAB EMTANSINE", "TRASTUZUMAB-STRF", "WATER"),
      exactOriginal: page(1, drug("Herceptin", "TRASTUZUMAB")),
    });
    const { output } = await run({ generic_name: "trastuzumab" });
    expect(output.labels.map((l: any) => l.set_id)).toEqual(["Herceptin", "Example", "Kadcyla"]);
    expect(output.labels.map((l: any) => l.ingredients_with_longer_name)).toEqual([[], [], ["TRASTUZUMAB EMTANSINE"]]);
    expect(output.labels[2]).toMatchObject({ ingredients_not_named: [] });
    expect(output.labels[2].notes).toEqual([
      "The FDA's data names a drug on this label with more words than the generic name you gave: TRASTUZUMAB EMTANSINE. It can be another drug, or a form of the one you meant.",
    ]);
    expect(output.summary).toContain("Labels for the ingredient as you named it, its salts and esters included, come first");
    expect(output.summary).toContain("1 of the 3 shown names a drug with more words than the generic name you gave, which can be another drug; see ingredients_with_longer_name.");
    expect(output).toMatchObject({ labels_total: 10, labels_from_original_packager: 9 });

    // The other page was complete, so it is not asked for again.
    expect(calls).toHaveLength(4);
    expect(calls[2].searchParams.get("count")).toBe("openfda.substance_name.exact");
    const { original } = searches(readQuery({ generic_name: "trastuzumab" }));
    expect(calls[3].searchParams.get("search")).toBe(`(${original}) AND (openfda.substance_name.exact:"TRASTUZUMAB" OR openfda.substance_name.exact:"TRASTUZUMAB-STRF")`);
  });

  it("needs every ingredient of a combination under its own name", async () => {
    const both = (id: string, ...substance_name: string[]) => record(id, { substance_name });
    serveNames({
      original: page(5, both("Pill", "ETHINYL ESTRADIOL", "NORETHINDRONE")),
      other: NONE,
      names: names("ETHINYL ESTRADIOL", "NORETHINDRONE", "ESTRADIOL", "NORETHINDRONE ACETATE"),
      exactOriginal: page(1, both("Tablet", "ESTRADIOL", "NORETHINDRONE ACETATE")),
    });
    const { output } = await run({ generic_name: "estradiol and norethindrone", limit: 1 });
    expect(output.labels[0]).toMatchObject({ set_id: "Tablet", ingredients_with_longer_name: [], ingredients_not_named: [] });
    expect(calls[3].searchParams.get("search")).toContain(
      ' AND (openfda.substance_name.exact:"ESTRADIOL") AND (openfda.substance_name.exact:"NORETHINDRONE" OR openfda.substance_name.exact:"NORETHINDRONE ACETATE")',
    );
  });

  it("is read from the generic name when the FDA lists no ingredients, and such labels stand between", async () => {
    serveNames({
      original: page(3, record("Pill", { generic_name: ["NORETHINDRONE ACETATE AND ETHINYL ESTRADIOL"] }), record("Unlisted", { generic_name: ["ESTRADIOL"] }), drug("Example", "ESTRADIOL")),
      other: NONE,
    });
    const { output } = await run({ generic_name: "estradiol" });
    expect(output.labels.map((l: any) => l.set_id)).toEqual(["Example", "Unlisted", "Pill"]);
    expect(output.labels[2]).toMatchObject({ active_ingredients: [], ingredients_with_longer_name: ["ETHINYL ESTRADIOL"], ingredients_not_named: null });
    expect(calls).toHaveLength(2);
  });

  it("keeps the usual order when no label has the name itself, and says that all are longer", async () => {
    serveNames({ original: page(70, drug("Lantus", "INSULIN GLARGINE")), other: NONE, names: names("INSULIN GLARGINE", "INSULIN HUMAN") });
    const { output } = await run({ generic_name: "insulin", limit: 1 });
    expect(output.labels[0]).toMatchObject({ set_id: "Lantus", ingredients_with_longer_name: ["INSULIN GLARGINE"] });
    expect(output.summary).toContain("1 of the 1 shown names a drug with more words");
    expect(output.summary).not.toContain("as you named it");
    expect(calls).toHaveLength(3);
  });

  it("leaves the order, and says so, when every ingredient has its own name but never on one label", async () => {
    const both = (id: string, ...substance_name: string[]) => record(id, { substance_name });
    const pages = [both("A", "ESTRADIOL", "NORGESTREL EXAMPLE"), both("B", "ETHINYL ESTRADIOL", "NORGESTREL")];
    const text = { id: "C", set_id: "C", effective_time: "20260101", spl_product_data_elements: ["Estradiol norgestrel"] };
    const usual = "marks as an original packager's (2) come first, newest first.";

    serveNames({ original: page(2, ...pages), other: page(1, text) });
    const all = (await run({ generic_name: "estradiol and norgestrel" })).output;
    expect(all.labels.map((l: any) => l.set_id)).toEqual(["A", "B", "C"]);
    expect(all.summary).toContain(usual);
    expect(all.summary).not.toContain("as you named it");

    // The same when the FDA has to be asked for the names and finds no such label.
    serveNames({ original: page(3, ...pages), other: page(1, text), names: names("ESTRADIOL", "NORGESTREL"), exactOriginal: NONE });
    const more = (await run({ generic_name: "estradiol and norgestrel" })).output;
    expect(more.labels.map((l: any) => l.set_id)).toEqual(["A", "B", "C"]);
    expect(more.summary).not.toContain("as you named it");
  });

  it("keeps a label of the first page that has the name itself, once, when the further request does not return it", async () => {
    const [longer, own, found] = [drug("Kadcyla", "TRASTUZUMAB EMTANSINE"), drug("Own", "TRASTUZUMAB"), drug("Found", "TRASTUZUMAB")];
    const ids = async (...exact: unknown[]) => {
      serveNames({ original: page(9, longer, own), other: NONE, names: names("TRASTUZUMAB"), exactOriginal: page(exact.length, ...exact) });
      return (await run({ generic_name: "trastuzumab" })).output.labels.map((l: any) => l.set_id);
    };
    expect(await ids(found)).toEqual(["Found", "Own", "Kadcyla"]);
    expect(await ids(own, found)).toEqual(["Own", "Found", "Kadcyla"]);
  });

  it("asks for no more labels once there are enough with the name itself", async () => {
    // Without a reply for the other leg's exact request, sending it would fail the call.
    serveNames({
      original: page(9, drug("Kadcyla", "TRASTUZUMAB EMTANSINE")),
      other: page(9, drug("Kadcyla 2", "TRASTUZUMAB EMTANSINE")),
      names: names("TRASTUZUMAB"),
      exactOriginal: page(1, drug("Herceptin", "TRASTUZUMAB")),
    });
    expect((await run({ generic_name: "trastuzumab", limit: 1 })).output.labels[0].set_id).toBe("Herceptin");
    expect(calls).toHaveLength(4);
  });

  it("fits the FDA's names to the room in the address, and leaves the order when that is not all of them", async () => {
    const many = Array.from({ length: 20 }, (_, i) => `TRASTUZUMAB${" SODIUM".repeat(60)}${" CALCIUM".repeat(i)}`);
    const leg = { original: page(9, drug("Kadcyla", "TRASTUZUMAB EMTANSINE")), other: NONE, names: names(...many) };
    serveNames({ ...leg, exactOriginal: page(1, drug("Herceptin", "TRASTUZUMAB")) });
    const enough = (await run({ generic_name: "trastuzumab", limit: 1 })).output;
    expect(enough.labels[0].set_id).toBe("Herceptin");
    const asked = calls[3].searchParams.get("search")!.match(/substance_name\.exact/g)!.length;
    expect(asked).toBeGreaterThan(1);
    expect(asked).toBeLessThan(20);
    expect(calls[3].href.length).toBeLessThanOrEqual(8_000);

    calls.length = 0;
    const few = (await run({ generic_name: "trastuzumab", limit: 2 })).output;
    expect(few.labels.map((l: any) => l.set_id)).toEqual(["Kadcyla"]);
    expect(few.summary).not.toContain("as you named it");

    // No room for one name: the request is not sent.
    calls.length = 0;
    serveNames({ ...leg, names: names(`TRASTUZUMAB${" SODIUM".repeat(1_000)}`) });
    expect((await run({ generic_name: "trastuzumab", limit: 1 })).output.summary).not.toContain("as you named it");
    expect(calls).toHaveLength(3);
  });

  it("[upstream-failure] all requests of a call share one time limit", async () => {
    const total = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => (ms === 20_000 ? total.signal : new AbortController().signal));
    serveNames({ original: page(9, drug("Kadcyla", "TRASTUZUMAB EMTANSINE")), other: NONE });
    const first = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      if (!new URL(String(input)).searchParams.has("count")) return first(input, init);
      // The time is used up while the third request waits.
      total.abort(new DOMException("timed out", "TimeoutError"));
      init!.signal!.throwIfAborted();
      return new Response(JSON.stringify({ results: [] }));
    });
    const err = await run({ generic_name: "trastuzumab", limit: 1 }).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect((err as UpstreamUnavailableError).code).toBe("timeout");
    expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "provider" });
  });

  it("costs no further request when the labels shown already have the name itself", async () => {
    serveNames({ original: page(9, drug("A", "METOPROLOL TARTRATE")), other: page(9, drug("B", "METOPROLOL EXAMPLE")) });
    expect((await run({ generic_name: "metoprolol", limit: 1 })).output.labels[0].set_id).toBe("A");
    expect(calls).toHaveLength(2);
  });

  it.each(["names", "exactOriginal"])("[upstream-failure] a failure of the further request (%s) fails the call, uncharged", async (which) => {
    serveNames({
      original: page(9, drug("Kadcyla", "TRASTUZUMAB EMTANSINE")),
      other: NONE,
      names: names("TRASTUZUMAB"),
      exactOriginal: page(1, drug("Herceptin", "TRASTUZUMAB")),
      [which]: { status: 503, body: {} },
    });
    const err = await run({ generic_name: "trastuzumab", limit: 1 }).then(() => null, (e: unknown) => e);
    expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "provider" });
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
    ["amlodipine; benazepril plus x", ["amlodipine", "benazepril", "x"]],
    ["lidocaine - epinephrine", ["lidocaine", "epinephrine"]],
    // Hyphen, non-breaking hyphen, figure dash, en dash, em dash, horizontal bar.
    ...["\u2010", "\u2011", "\u2012", "\u2013", "\u2014", "\u2015"].map((dash): [string, string[]] => [`hydrocodone${dash}acetaminophen`, ["hydrocodone", "acetaminophen"]]),
    ["lidocaine \u2013 epinephrine", ["lidocaine", "epinephrine"]],
    // One name: digits around the sign, a short word before the hyphen, or the same word twice.
    ["insulin 70/30", []],
    ["co-trimoxazole", []],
    ["co\u2011trimoxazole", []],
    ["surplus example", []],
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
    expect(ingredientsBeyondName(substances, readQuery({ generic_name }))).toEqual({ not_named: expected, longer: [] });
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

  it.each<[string, number]>([["ndc", 40], ["brand_name", 120], ["generic_name", 120]])("refuses a %s over %i characters at once, before any request", async (field, max) => {
    serve(NONE, NONE);
    const start = performance.now();
    for (const filler of [" ", "-", "/", "a", " -"]) {
      const err = await run({ [field]: `1${filler.repeat(500_000)}1` }).then(() => null, (e: unknown) => e);
      expect((err as Error).message).toBe(`'${field}' must be at most ${max} characters.`);
      expect(err).not.toBeInstanceOf(UpstreamUnavailableError);
      expect(outcomeFromError(err)).toMatchObject({ billable: false });
    }
    expect(performance.now() - start).toBeLessThan(1_000);
    expect(calls).toHaveLength(0);
  });

  it("does not count the spaces around a value", () => {
    expect(readQuery({ ndc: `${" ".repeat(200)}0003-0894 `, brand_name: `Eliquis${" ".repeat(200)}` })).toMatchObject({ brand_name: "Eliquis", ndc: { products: ["0003-0894"] } });
  });

  it("refuses more than eight joined names, and a search too long for openFDA, before any request", async () => {
    serve(NONE, NONE);
    expect(readQuery({ generic_name: "a1, b2, c3, d4, e5, f6, g7 and h8" }).generic_parts).toHaveLength(8);
    await expect(run({ generic_name: "a1, b2, c3, d4, e5, f6, g7, h8 and i9" })).rejects.toThrow("'generic_name' must be at most 8 joined names, and this one joins 9.");
    const err = await run({ generic_name: "A.B. Smith's hcl & C.D. Jones' hbr and E.F. Example's" }).then(() => null, (e: unknown) => e);
    expect((err as Error).message).toMatch(/too long for openFDA/);
    expect(err).not.toBeInstanceOf(UpstreamUnavailableError);
    expect(outcomeFromError(err)).toMatchObject({ billable: false });
    expect(calls).toHaveLength(0);
  });

  // Read by its words alone, as the health counts and the /v1/do answer do: anything else counts as the tool's fault and tells the caller to retry.
  it.each([
    [{ brand_name: "!!!" }, "brand_name"],
    [{ generic_name: "7" }, "generic_name"],
    [{ brand_name: "\u30A8\u30EA\u30AD" }, "brand_name"],
    [{ generic_name: "a1, b2, c3, d4, e5, f6, g7, h8 and i9" }, "generic_name"],
    [{ generic_name: "A.B. Smith's hcl & C.D. Jones' hbr and E.F. Example's" }, "generic_name"],
    [{ ndc: "12" }, "ndc"],
  ])("tells the caller that %j must change, not to retry", async (input, field) => {
    serve(NONE, NONE);
    const err = (await run(input).then(() => null, (e: unknown) => e)) as Error;
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
    expect(refusalDetails(err.message)).toMatchObject({ retryable: false, field });
    expect(calls).toHaveLength(0);
  });

  it("does not take a name for a word of the language the tool is written in", () => {
    expect(searches(readQuery({ generic_name: "constructor" })).original).toBe(
      '(openfda.generic_name:"constructor" OR openfda.substance_name:"constructor") AND openfda.is_original_packager:true',
    );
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

  it("a boxed warning that the record holds only as a table never looks absent", () => {
    const table = ["<table><tr><td>WARNING: LIVER FAILURE</td></tr></table>"];
    const label = mapLabel({ openfda: { brand_name: ["EXAMPLE"] }, boxed_warning_table: table, warnings: ["Do not swallow"] }, q, 200);
    expect(label.boxed_warning).toBeNull();
    expect(label.other_sections).toEqual(["boxed_warning_table"]);
    expect(label.notes).toContain("This label has a boxed warning, but the FDA's record holds it only as a table, which is not returned here. Read it on the label itself.");
    // An empty section is no section.
    expect(mapLabel({ boxed_warning: [], boxed_warning_table: table }, q, 200).other_sections).toContain("boxed_warning_table");
  });

  it("an empty table is no table", () => {
    for (const empty of [[], [""], null]) {
      const label = mapLabel({ openfda: { brand_name: ["EXAMPLE"] }, boxed_warning_table: empty, drug_interactions_table: empty, warnings: ["Do not swallow"] }, q, 200);
      expect(label.other_sections).toEqual([]);
      expect(label.notes.join(" ")).not.toMatch(/boxed warning|table/);
    }
  });

  it("a boxed warning table in a form we do not know keeps its note", () => {
    for (const table of [[{ html: "x" }], { html: "x" }, [["x"]], [7], [null, { html: "x" }]]) {
      const label = mapLabel({ openfda: { brand_name: ["EXAMPLE"] }, boxed_warning_table: table, warnings: ["Do not swallow"] }, q, 200);
      expect(label.other_sections).toEqual(["boxed_warning_table"]);
      expect(label.notes.join(" ")).toContain("This label has a boxed warning");
    }
  });

  it("an empty section is not listed as a section", () => {
    for (const empty of [[], [""], " ", null]) {
      for (const rest of [{}, { boxed_warning_table: [] }]) {
        const label = mapLabel({ openfda: { brand_name: ["EXAMPLE"] }, boxed_warning: empty, ...rest, description: empty, warnings: ["Do not swallow"] }, q, 200);
        expect(label.boxed_warning).toBeNull();
        expect(label.other_sections).toEqual([]);
        expect(label.notes.join(" ")).not.toContain("boxed warning");
      }
    }
    // Content we cannot read as text is still named.
    expect(mapLabel({ boxed_warning: [{ html: "x" }] }, q, 200).other_sections).toEqual(["boxed_warning"]);
    const beside = mapLabel({ boxed_warning: [{ html: "x" }], boxed_warning_table: [] }, q, 200);
    expect(beside.other_sections).toEqual(["boxed_warning"]);
    expect(beside.notes.join(" ")).toContain("This label has a boxed warning");
  });

  it("a table is left out only where its section is there", () => {
    const both = mapLabel({ openfda: { brand_name: ["EXAMPLE"] }, boxed_warning: ["WARNING"], boxed_warning_table: ["<table/>"], description: ["White"], description_table: ["<table/>"] }, q, 200);
    expect(both.other_sections).toEqual(["description"]);
    expect(both.notes.join(" ")).not.toMatch(/table/);
    const alone = mapLabel({ openfda: { brand_name: ["EXAMPLE"] }, warnings_table: ["<table/>"], drug_interactions_table: ["<table/>"], precautions: ["Take care"] }, q, 200);
    expect(alone.other_sections).toEqual(["warnings_table", "drug_interactions_table", "precautions"]);
    expect(alone.notes.join(" ")).toContain("holds these sections only as tables, which are not returned here: warnings, drug_interactions.");
    expect(alone.notes.join(" ")).not.toMatch(/no (warnings|interactions) section of its own/);
  });

  it("lists the NDCs asked for first, also when the label has more than it shows", () => {
    const all = Array.from({ length: 25 }, (_, i) => `0003-${String(1000 + i)}`);
    const label = mapLabel({ openfda: { brand_name: ["EXAMPLE"], product_ndc: all } }, readQuery({ ndc: "0003-1024" }), 200);
    expect(label.ndcs[0]).toBe("0003-1024");
    expect(label.ndcs.slice(1)).toEqual(all.slice(0, 19));
    expect(label.ndcs_total).toBe(25);
  });

  it("points to Precautions when a label has no interactions section", () => {
    const label = mapLabel({ openfda: { brand_name: ["EXAMPLE"] }, precautions: ["Drug interactions: none known"] }, q, 200);
    expect(label.interactions).toBeNull();
    expect(label.notes.join(" ")).toMatch(/no interactions section of its own.*Precautions/);
    expect(label.other_sections).toEqual(["precautions"]);
  });

  it.each(["precautions", "general_precautions", "contraindications", "user_safety_warnings", "safe_handling_warning", "spl_unclassified_section"])(
    "says that %s may hold warnings when a label has no warnings section",
    (name) => {
      const label = mapLabel({ openfda: { brand_name: ["EXAMPLE"] }, [name]: ["Do not use with alcohol"] }, q, 200);
      expect(label.warnings).toBeNull();
      expect(label.notes).toContain(`This label has no warnings section of its own. These sections, which are not returned here, may hold warnings: ${name}.`);
    },
  );

  it("does not say so when the label has warnings, or has nothing that may hold them", () => {
    const notes = (r: Record<string, unknown>) => mapLabel({ openfda: { brand_name: ["EXAMPLE"] }, ...r }, q, 200).notes.join(" ");
    expect(notes({ warnings: ["Do not swallow"], contraindications: ["None"] })).not.toMatch(/no warnings section/);
    expect(notes({ description: ["White tablets"] })).not.toMatch(/no warnings section/);
  });

  it("says when the label lists the product but not the package", () => {
    const label = mapLabel({ openfda: { brand_name: ["EXAMPLE"], product_ndc: ["0003-0894"], package_ndc: ["0003-0894-31"] } }, readQuery({ ndc: "0003-0894-21" }), 200);
    expect(label.notes).toEqual(["This label lists the product but not the package code you gave."]);
    expect(label.ndcs).toEqual(["0003-0894", "0003-0894-31"]);
  });
});
