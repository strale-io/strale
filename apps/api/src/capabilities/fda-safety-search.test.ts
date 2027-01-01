import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { getDirectExecutor } from "./index.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { inputsMatchSchema } from "../lib/input-validation.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { LEGAL_FORMS } from "./lib/openfda-phrase.js";
import { formatFdaDate, buildSearch, matchedIn, readSearch } from "./fda-safety-search.js";

const exec = getDirectExecutor("fda-safety-search")!;

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const none = () => new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "No matches found!" } }), { status: 404 });
/** What the request to openFDA searches for in one field, lower-cased. */
async function phrases(query: string, field: string, more: Record<string, unknown> = {}): Promise<string[]> {
  const sent: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => { sent.push(String(url)); return none(); });
  await exec({ query, ...more });
  const expression = /[?&]search=\((.*?)\)&/.exec(sent[0])![1];
  return expression.split("+OR+").map(decodeURIComponent).filter((c) => c.startsWith(`${field}:`))
    .map((c) => c.slice(field.length + 2, -1).toLowerCase());
}

/** The texts a pattern of the shared list stands for: with everything optional in it and with nothing, and each of its alternatives. */
function samples(pattern: string): string[] {
  const texts = (from: string): [string[], string] => {
    let all: string[] = [], now = [""], rest = from;
    while (rest && rest[0] !== ")") {
      if (rest[0] === "|") { all = all.concat(now); now = [""]; rest = rest.slice(1); continue; }
      let piece: string[];
      if (rest.startsWith("\\b")) { rest = rest.slice(2); continue; }
      if (rest.startsWith("(?:")) { [piece, rest] = texts(rest.slice(3)); rest = rest.slice(1); }
      else if (rest[0] === "[") { piece = [...rest.slice(1, rest.indexOf("]"))]; rest = rest.slice(rest.indexOf("]") + 1); }
      else { const length = rest[0] === "\\" ? 2 : 1; piece = [rest[length - 1]]; rest = rest.slice(length); }
      if (rest[0] === "?") { piece = [...piece, ""]; rest = rest.slice(1); }
      else if (rest[0] === "*") { rest = rest.slice(1); piece = [" "]; }
      // The first and the last way of each part are enough.
      now = [...new Set(now.flatMap((n) => piece.map((p) => n + p)))];
      if (now.length > 40) now = [...now.slice(0, 20), ...now.slice(-20)];
    }
    return [all.concat(now), rest];
  };
  return texts(pattern)[0].map((t) => t.replace(/\s+/g, " ").trim());
}

describe("fda-safety-search", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock); });
  afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

  it("reformats openFDA's bare YYYYMMDD dates", () => {
    expect(formatFdaDate("20230322")).toBe("2023-03-22");
    expect(formatFdaDate("2023-03-22")).toBeNull();
    expect(formatFdaDate(undefined)).toBeNull();
  });

  // openFDA's boolean operators must survive encoding; percent-encoding the
  // whole expression would break +OR+ and return everything.
  it("encodes each clause but leaves the operators literal", () => {
    const s = buildSearch(readSearch("aspirin"), null);
    expect(s).toContain("+OR+");
    expect(s).toContain("product_description%3A%22aspirin%22");
    expect(s.startsWith("(")).toBe(true);
    const withClass = buildSearch(readSearch("aspirin"), "Class I");
    expect(withClass).toContain("+AND+");
    expect(withClass).toContain("classification%3A%22Class%20I%22");
  });

  it("refuses an unknown domain and an unknown classification before any call", async () => {
    await expect(exec({ query: "aspirin", domain: "vehicle" })).rejects.toThrow(/'domain' must be one of/);
    await expect(exec({ query: "aspirin", classification: "IV" })).rejects.toThrow(/'classification' must be one of/);
    for (const query of ["a", '""', '"\\"', '"a"', ' " " ']) {
      await expect(exec({ query })).rejects.toThrow(/^'query' must be at least 2 characters/);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts numeric and roman classification spellings", async () => {
    // A Response body can only be consumed once, so build a fresh one per call.
    fetchMock.mockImplementation(async () => ok({ meta: { results: { total: 0 } }, results: [] }));
    await exec({ query: "aspirin", classification: "1" });
    expect(String(fetchMock.mock.calls[0][0])).toContain("Class%20I");
    await exec({ query: "aspirin", classification: "class iii" });
    expect(String(fetchMock.mock.calls[1][0])).toContain("Class%20III");
  });

  it("[success] projects a recall record with normalized dates", async () => {
    fetchMock.mockResolvedValue(ok({
      meta: { results: { total: 81 } },
      results: [{
        recall_number: "D-0508-2023",
        status: "Ongoing",
        classification: "Class II",
        product_description: "Alprazolam C-IV, 1 mg",
        reason_for_recall: "CGMP Deviations",
        recalling_firm: "Direct Rx",
        recall_initiation_date: "20230322",
        report_date: "20230412",
        city: "Dawsonville",
        state: "GA",
        country: "United States",
      }],
    }));
    const { output } = await exec({ query: "alprazolam", domain: "drug", limit: 1 });
    expect(output.total_results).toBe(81);
    expect(output.returned).toBe(1);
    const r = (output.recalls as Array<Record<string, unknown>>)[0];
    expect(r.recall_number).toBe("D-0508-2023");
    expect(r.recall_initiation_date).toBe("2023-03-22");
    expect(r.report_date).toBe("2023-04-12");
    expect(r.firm_state).toBe("GA");
  });

  // openFDA signals an empty result set with HTTP 404. Treating that as a
  // failure would bill a fault and trip the breaker on a valid query.
  it("[not-found] returns a no-match 404 as an empty result, not an error", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "No matches found!" } }), { status: 404 }));
    const { output } = await exec({ query: "zzzznonexistent", domain: "food" });
    expect(output.total_results).toBe(0);
    expect(output.returned).toBe(0);
    expect(output.recalls).toEqual([]);
    expect(output.domain).toBe("food");
  });

  it.each([
    [500, "{}", /^Upstream unavailable: openFDA enforcement reports: HTTP 500/],
    [429, "{}", /HTTP 429: the shared keyless allowance/],
    // A 404 without openFDA's own no-match code is a missing endpoint, not "no recalls".
    [404, "<html>Not Found</html>", /^Upstream unavailable: openFDA enforcement reports: HTTP 404/],
    [404, JSON.stringify({ error: { code: "NO_SUCH_ENDPOINT" } }), /^Upstream unavailable: openFDA enforcement reports: HTTP 404/],
  ])("[upstream-failure] fails instead of reporting no recalls on HTTP %s", async (status, body, message) => {
    fetchMock.mockImplementation(async () => new Response(body, { status }));
    const err = await exec({ query: "aspirin" }).catch((e: Error) => e) as Error;
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect(err.message).toMatch(message);
    expect(outcomeFromError(err).fault).toBe("provider");
  });

  it.each([
    ["a timeout", new DOMException("The operation was aborted due to timeout", "TimeoutError")],
    ["a network error", new TypeError("fetch failed")],
  ])("[upstream-failure] %s is the source's failure", async (_label, failure) => {
    fetchMock.mockRejectedValue(failure);
    await expect(exec({ query: "aspirin" })).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });

  // "0 recalls" after an error would be the worst answer this tool can give.
  it.each([
    ["an empty object", "{}"], ["an error object", JSON.stringify({ error: { code: "SERVER_ERROR" } })],
    ["an error beside an empty list", JSON.stringify({ error: { code: "SERVER_ERROR" }, results: [] })],
    ["a list without its count", JSON.stringify({ results: [{ recall_number: "D-1" }] })],
    ["results that are not a list", JSON.stringify({ meta: { results: { total: 0 } }, results: null })],
    ["an empty record", JSON.stringify({ meta: { results: { total: 1 } }, results: [null] })],
    ["a firm name that is no text", JSON.stringify({ meta: { results: { total: 1 } }, results: [{ recalling_firm: ["X"] }] })],
    ["a count without its list", JSON.stringify({ meta: { results: { total: 5 } }, results: [] })],
    ["a list longer than its count", JSON.stringify({ meta: { results: { total: 0 } }, results: [{ recall_number: "D-1" }] })],
    ["a page instead of JSON", "<html></html>"], ["null", "null"],
  ])("[upstream-failure] fails instead of reporting no recalls on HTTP 200 with %s", async (_label, body) => {
    fetchMock.mockImplementation(async () => new Response(body, { status: 200 }));
    await expect(exec({ query: "aspirin" })).rejects.toBeInstanceOf(UpstreamUnavailableError);
  });

  it("[success] reads recalls that carry megabytes of serial numbers, and asks for fewer when there are too many", async () => {
    const reply = (megabytes: number) => ok({ meta: { results: { total: 363 } }, results: [
      { recall_number: "Z-1020-2026", recalling_firm: "Abbott", reason_for_recall: null, more_code_info: "1".repeat(megabytes * 1024 * 1024) },
    ] });
    fetchMock.mockImplementation(async () => reply(9));
    const { output } = await exec({ query: "Abbott", domain: "device", limit: 50 });
    expect(output.recalls).toMatchObject([{ recall_number: "Z-1020-2026", reason_for_recall: null, matched_in: ["recalling_firm"] }]);
    fetchMock.mockImplementation(async () => reply(17));
    const err = await exec({ query: "Abbott", domain: "device", limit: 50 }).catch((e: Error) => e) as Error;
    expect(err.message).toMatch(/^'limit' must be lower for this search: /);
    expect(outcomeFromError(err).fault).toBe("caller");
    const single = await exec({ query: "Abbott", domain: "device", limit: 1 }).catch((e: Error) => e) as Error;
    expect(single).toBeInstanceOf(UpstreamUnavailableError);
    expect(single.message).toContain("the reply was larger than 16 MB and was not read.");
    expect(single.message).not.toContain("limit");
    expect(outcomeFromError(single).fault).not.toBe("caller");
  });

  // Counts from openFDA device and drug recalls, 2026-12-24: as typed / by the name on file.
  it.each([
    ["Radiometer A/S", "radiometer"],                          // 0 / 51
    ["Fresenius Medical Care AG & Co. KGaA", "fresenius medical care"], // 0 / 183
    ["B. Braun SE", "b braun"],                                // 0 / 406
    ["B. Braun SE", "b.braun"],
    ["Dexcom, Incorporated", "dexcom"],                        // 0 / 29
    ["DEXCOM INC", "dexcom"],
    ["Coloplast A/S", "coloplast"],                            // 1 / 29
    ["Karl Storz SE & Co. KG", "karl storz"],                  // 4 / 90
    ["Smith and Nephew", "smith & nephew"],                    // 4 / 317
    ["SMITH AND NEPHEW INC", "smith & nephew"],
    ["Dräger", "draeger"],                                     // HTTP 400 / 115
    ["Dr. Reddy\u2019s Laboratories Ltd.", "dr. reddy's laboratories"], // HTTP 400 / 167
    ["Dr Reddys", "dr reddy's"],                               // 1 / 186
    ["Children's Hospital", "childrens hospital"],
    ["Koninklijke Philips N.V.", "philips"],
    ["The Kroger Company", "kroger"],
    ["OOO Medtronic", "medtronic"],
    ["Philips Group", "philips"],
    ["Medtronic, Inc., Minneapolis, MN", "medtronic"],
    ["Merck KGaA, Darmstadt, Germany", "merck"],
    ["Becton Dickinson & Co. (BD)", "becton dickinson"],
    ["DePuy Synthes, a division of Johnson & Johnson", "depuy synthes"],
    ["Covidien LP (subsidiary of Medtronic)", "covidien"],
    ["Arrow International, a Teleflex Company", "arrow international"],
    ["DePuy Synthes, a business unit of Johnson & Johnson", "depuy synthes"],
    ["Covidien, a Medtronic subsidiary", "covidien"],
    // An address behind a short form, 2026-12-24.
    ["Covidien LP, Mansfield, MA", "covidien"],                // 0 / 573
    ["The Kroger Co., Cincinnati, OH", "kroger"],              // 0 / 123 in food
    ["Kroger Co., The", "kroger"],
    ["Eli Lilly and Company, Indianapolis, IN", "eli lilly"],
    ["Becton, Dickinson and Company, Franklin Lakes, NJ", "becton, dickinson"],
    ["Radiometer Medical ApS, Bronshoj, Denmark", "radiometer medical"],
    ["Siemens AG, Munich", "siemens"],
    ["Laboratory Corporation of America Holdings", "laboratory corporation of america"],
    ["Diagnostic Products Corp, Los Angeles, CA", "diagnostic products corp"],
    ["Pfizer d b a Hospira", "hospira"],
    // A short form with its name in brackets.
    ["BD (Becton Dickinson)", "becton dickinson"],
    ["BD (Becton Dickinson)", "bd"],
    ["J&J (Johnson & Johnson)", "johnson & johnson"],
    ["Baxter (Gambro)", "baxter"],
    ["Baxter (Gambro) Renal Care, Inc.", "baxter renal care"],
    ["Kalman Health & Wellness, Inc. dba Essential Wellness Pharmacy", "kalman health & wellness"],
    ["Kalman Health & Wellness, Inc. dba Essential Wellness Pharmacy", "essential wellness pharmacy"],
  ])("finds the firm typed as %s under %s", async (typed, onFile) => {
    expect(await phrases(typed, "recalling_firm")).toContain(onFile);
  });

  // Made from the list itself, so a form that is added to it is tested here too.
  it.each(LEGAL_FORMS)("[success] finds a firm by its name when an address follows the legal form %s", (form) => {
    const written = samples(form);
    expect(written.filter((w) => !new RegExp(`^(?:${form})$`, "i").test(w))).toEqual([]);
    const missed = written.flatMap((w) => [w, w.toUpperCase()]).flatMap((w) => [", Saluggia, Italy", " (Saluggia)", "; Saluggia, Italy", " - Saluggia"].map((address) => `Radiometer ${w}${address}`))
      .filter((typed) => { const { words, firm_names } = readSearch(typed); return ![...words, ...firm_names].includes("Radiometer") || words[0] !== typed.replace(";", ""); });
    expect(missed).toEqual([]);
  });

  // Device recalls as typed / by the name on file, 2026-12-24.
  it.each([
    ["Covidien Sarl, Neuhausen, Switzerland", "Covidien"],     // 0 / 573
    ["DiaSorin S.r.l., Saluggia, Italy", "DiaSorin"],          // 0 / 14
    ["Covidien LP - Mansfield", "Covidien"],
    ["Covidien LP \u2013 Mansfield", "Covidien"],
    ["Covidien LP (Mansfield", "Covidien"],
    ["Radiometer \u015Eti., Ankara", "Radiometer"],
    ["3M Company - Health Care Business", "3M"],
    ["Corn Products International, Inc., Westchester, IL", "Corn Products International, Inc."],
    // No legal form, but plainly an address.
    ["Medtronic, Minneapolis, MN", "Medtronic"],
    ["Medtronic, Minneapolis, MN 55432-5604", "Medtronic"],
    ["Medtronic, Minneapolis, Minnesota, USA", "Medtronic"],
    ["Medtronic; Minneapolis, MN", "Medtronic"],
    ["Medtronic, Minneapolis, Minnesota", "Medtronic"],
    ["Medtronic, Juncos, PR", "Medtronic"],
    ["medtronic, minneapolis, mn", "medtronic"],
    ["Radiometer, Denmark", "Radiometer"],
    ["Peanut Corporation of America, Lynchburg, VA", "Peanut Corporation of America"],
    ["Eli Lilly, Indianapolis, IN", "Eli Lilly"],
  ])("[success] looks for %s as %s too, among firms only", (typed, name) => {
    const { words, firm_names } = readSearch(typed);
    expect(words).toEqual([typed.replace(";", "").replace("\u2013", "-")]);
    expect(firm_names).toContain(name);
  });

  it.each([
    "Sandwiches, Ham, Turkey", "Lunchables, Ham, Turkey", "Folic acid, Ca", "aspirin, ibuprofen", "Heparin, Sodium, 10 ml", "Zinc, Fe", "Tomato, IN", "Vitamin D, ME tablets",
    "Medical, Minneapolis, MN", "Peanuts, Georgia", "Glucose monitor - blood", "aspirin, or",
  ])("does not read %s as a firm with its address", (typed) => {
    expect(readSearch(typed).firm_names.map((n) => n.toLowerCase())).not.toContain(typed.split(/,| -/)[0].toLowerCase());
  });

  // openFDA answers each of these with HTTP 400, inside a phrase too (2026-12-24).
  it("[success] sends none of the symbols openFDA refuses, and still reads the name before them", async () => {
    for (const symbol of [..."\"\\;~?!#$|^"]) {
      expect(await phrases(`Butter${symbol} salted`, "product_description"), symbol).toEqual(["butter salted"]);
      expect(await phrases(`Medtronic Inc${symbol}`, "recalling_firm"), symbol).toContain("medtronic");
    }
    expect(await phrases("I Can't Believe It's Not Butter!", "product_description")).toContain("i can't believe it's not butter");
    expect(await phrases("Medtronic, Inc.; Minneapolis, MN", "recalling_firm")).toEqual(expect.arrayContaining(["medtronic, inc. minneapolis, mn", "medtronic"]));
    expect(await phrases("Pfizer; dba Hospira #1", "recalling_firm")).toEqual(expect.arrayContaining(["pfizer", "hospira 1"]));
    expect(await phrases("Pfizer Inc; dba Hospira", "recalling_firm")).toContain("pfizer");
    await expect(exec({ query: "#$!?" })).rejects.toThrow(/^'query' must be at least 2 characters/);
  });

  it("shows a former name in brackets without the bracket", () => {
    expect(readSearch("Baxter (formerly Gambro)").firm_names).toEqual(["Baxter", "Gambro"]);
  });

  // "DePuy Synthes" is in 70 device reports, in the product or the reason and never as the firm (2026-12-24).
  it.each(["product_description", "reason_for_recall"])("looks for a firm's name of several words in %s too", async (field) => {
    expect(await phrases("DePuy Synthes, Inc.", field)).toContain("depuy synthes");
    expect(await phrases("DePuy Synthes, a division of Johnson & Johnson", field)).toContain("depuy synthes");
  });

  // In product texts "SARS-CoV-2" is in 139 device reports and "ice cream" in 1,797 food reports.
  it.each([
    ["SARS-CoV-2 Ag", "sars-cov-2"], ["Hepatitis C Ab", "hepatitis c"], ["Heparin Sodium (porcine)", "heparin sodium"],
    ["Novo Nordisk A/S", "novo nordisk"], ["Mead Johnson & Company", "mead johnson"], ["Karl Storz (Tuttlingen) Inc.", "karl storz"],
  ])("looks for what is left of %s among firms only", async (typed, rest) => {
    expect(await phrases(typed, "recalling_firm")).toContain(rest);
    for (const field of ["product_description", "reason_for_recall"]) expect(await phrases(typed, field)).not.toContain(rest);
  });

  it.each([
    ["Hospital Corporation of America", "hospital"], ["Medical (Smiths)", "medical"], ["Medical Inc. (Smiths)", "medical inc."],
    ["The Limited Stores, Inc.", "limited"], ["The Limited Stores, Inc.", "limited stores"], ["United, Inc.", "united"], ["The Ice Cream Company", "ice cream"],
    ["Hospital Group Inc", "hospital group"], ["Tablets, a generic brand", "tablets"], ["Laboratory Corporation of America Holdings", "laboratory corporation"],
    // The telling part is behind "of" here, and nothing is cut without a comma or bracket.
    ["Diagnostics Division of Abbott Laboratories", "diagnostics"], ["Ross Division of Abbott Laboratories", "ross"], ["X, Inc.", "x"],
    ["Heparin, unit of use vial", "heparin"], ["Infusion pump, part of a kit", "infusion pump"],
    ["Sodium AS tablets", "sodium"],
  ])("does not cut %s down to %s", async (typed, tooWide) => {
    expect(await phrases(typed, "recalling_firm")).not.toContain(tooWide);
    expect(await phrases(typed, "recalling_firm")).toContain(typed.toLowerCase());
  });

  it("[success] counts only the firm's own reports with firm_only", async () => {
    expect(await phrases("DePuy Synthes, Inc.", "recalling_firm", { firm_only: true })).toEqual(["depuy synthes, inc.", "depuy synthes", "depuy synthe's"]);
    expect(await phrases("DePuy Synthes, Inc.", "product_description", { firm_only: "true" })).toEqual([]);
    expect(await phrases("DePuy Synthes, Inc.", "product_description", { firm_only: false })).toContain("depuy synthes");
    vi.stubGlobal("fetch", async () => ok({ meta: { results: { total: 18 } }, results: [{ recalling_firm: "Apple & Eve LLC", product_description: "Apple juice" }] }));
    const { output } = await exec({ query: "Apple Inc.", domain: "food", limit: 1, firm_only: true });
    expect(output.searched).toEqual({ words: [], firm_names: ["Apple Inc.", "Apple"] });
    expect((output.recalls as Array<Record<string, unknown>>)[0].matched_in).toEqual(["recalling_firm"]);
    expect(output.summary).toBe(
      '18 FDA food enforcement reports match (showing the newest 1). Searched for "Apple Inc." or "Apple" in firm names only. Only food reports ' +
        "were searched, not drug or device. The count is of reports whose firm name has these words, so it can include other firms that share " +
        "them, and leaves out reports that use another name or only mention the firm.",
    );
  });

  it("[not-found] says with firm_only that mentions of the firm were not searched", async () => {
    fetchMock.mockImplementation(async () => none());
    const { output } = await exec({ query: "DePuy Synthes, Inc.", firm_only: true });
    expect(output.summary).toMatch(/may not be in these reports yet\. Reports that only mention the firm were not searched\. Fewer words can find more, such as "DePuy"\.$/);
    await expect(exec({ query: "aspirin", firm_only: "yes" })).rejects.toThrow(/^'firm_only' must be true or false\.$/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("[not-found] points to the telling word of a name it did not cut", async () => {
    fetchMock.mockImplementation(async () => none());
    expect((await exec({ query: "Diagnostics Division of Abbott Laboratories" })).output.summary).toMatch(/such as "Abbott"\.$/);
  });

  it("looks for a firm's name of one word among firms only, never in product text or reasons", async () => {
    expect(await phrases("Apple Inc.", "recalling_firm")).toContain("apple");
    expect(await phrases("Apple Inc.", "product_description")).toEqual(["apple inc."]);
    expect(await phrases("Apple Inc.", "reason_for_recall")).toEqual(["apple inc."]);
  });

  it("keeps a name whose rest would fit any firm", async () => {
    for (const [typed, tooWide] of [["food co", "food"], ["The Medicines Company", "medicines"], ["Medical Products Inc", "medical products"],
      // 25 food reports with firm_only, all of other firms with Peanut in the name.
      ["Peanut Corporation of America", "peanut"], ["Catheter Inc.", "catheter"]]) {
      expect(await phrases(typed, "recalling_firm")).not.toContain(tooWide);
    }
  });

  it("does not count the owner's recalls, or a place in brackets, as answers about the firm", async () => {
    expect(await phrases("DePuy Synthes, a division of Johnson & Johnson", "recalling_firm")).not.toContain("johnson & johnson");
    expect(await phrases("Pfizer Inc. (New York)", "recalling_firm")).not.toContain("new york");
  });

  it("never searches for a legal form by itself", async () => {
    expect(await phrases("Dexcom dba Inc.", "recalling_firm")).toContain("dexcom");
    expect(await phrases("Dexcom dba Inc.", "recalling_firm")).not.toContain("inc.");
  });

  // "10,000" is one word in openFDA's index: "10 000" would be two.
  it("leaves product words, numbers and package codes as typed", async () => {
    expect(await phrases("Heparin 10,000 USP units", "product_description")).toContain("heparin 10,000 usp units");
    expect(await phrases("72189-213-30", "product_description")).toEqual(["72189-213-30"]);
    expect(await phrases("sodium chloride 0.9%", "product_description")).toEqual(["sodium chloride 0.9%"]);
    expect(await phrases("Tylenol®", "product_description")).toEqual(["tylenol"]);
    expect(await phrases("aspirin 50 \u00B5g", "product_description")).toEqual(["aspirin 50 mcg"]);
    expect(await phrases("saline 5 \u03BCL", "product_description")).toEqual(["saline 5 ul"]);
    expect(await phrases('say "aspirin" \\', "product_description")).toEqual(["say aspirin"]);
  });

  it("sends openFDA plain ASCII and an expression it can take", async () => {
    const long = "Dr. Reddy's Laboratories, Inc. and B. Braun & Söhne Müller's Tablets Capsules Creams";
    const sent = buildSearch(readSearch(long), "Class II");
    expect(decodeURIComponent(sent)).toMatch(/^[ -~]+$/);
    expect(sent.length).toBeLessThan(7100);
    expect(await phrases(long, "recalling_firm")).toContain("dr. reddy's laboratories");
  });

  it("refuses a text with too many spellings for one request, before any call and not as the source's failure", async () => {
    for (const query of ["ä & a b x inc dba ö & c d y inc dba ü & e f z inc dba ä & g h w inc dba ö & i j v inc dba ü & k l u inc dba ä k m t inc", "ä b&c dba ".repeat(11), "ü ö & c y co ä & b x inc ü inc"]) {
      const err = await exec({ query }).catch((e: Error) => e) as Error;
      expect(err.message).toMatch(/^'query' must be simpler: /);
      expect(outcomeFromError(err).fault).toBe("caller");
    }
    expect(fetchMock).not.toHaveBeenCalled();
    // A real pair of names with initials and "&" still goes through.
    expect(await phrases("E.R. Squibb & Sons, L.L.C. dba Bristol-Myers Squibb & Company", "recalling_firm")).toContain("e.r. squibb & sons");
  });

  it.each(["Inc.", "GmbH & Co. KG", "Company", "S.A."])("refuses %s, which names nothing, before any call", async (query) => {
    const err = await exec({ query }).catch((e: Error) => e) as Error;
    expect(err.message).toMatch(/^'query' must be more than a legal form/);
    expect(outcomeFromError(err).fault).toBe("caller");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses letters and lengths openFDA cannot search, before any call", async () => {
    await expect(exec({ query: "日本製薬" })).rejects.toThrow(/^'query' must be written in plain Latin letters/);
    await expect(exec({ query: "x".repeat(121) })).rejects.toThrow(/^'query' must be at most 120 characters/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows which field holds the words, so a firm's own recalls can be told apart", () => {
    const searched = readSearch("Apple Inc.");
    expect(matchedIn({ recalling_firm: "Apple & Eve LLC", product_description: "Apple juice" }, searched)).toEqual(["recalling_firm"]);
    expect(matchedIn({ recalling_firm: "Snapple Beverage", product_description: "Tea" }, searched)).toEqual([]);
    expect(matchedIn({ recalling_firm: "Orchard Co", product_description: "Packed for APPLE, INC." }, searched)).toEqual(["product_description"]);
    expect(matchedIn({ recalling_firm: "Dräger Medical", reason_for_recall: "Draeger notice" }, readSearch("Draeger"))).toEqual(["reason_for_recall"]);
    expect(matchedIn({}, searched)).toEqual([]);
  });

  it("[success] names what was searched and what the count can include", async () => {
    fetchMock.mockResolvedValue(ok({
      meta: { results: { total: 51 } },
      results: [{ recalling_firm: "Radiometer Medical ApS", product_description: "ABL90 FLEX analyzer" }],
    }));
    const { output } = await exec({ query: "Radiometer A/S", domain: "device", limit: 1 });
    expect(output.searched).toEqual({ words: ["Radiometer A/S"], firm_names: ["Radiometer"] });
    expect((output.recalls as Array<Record<string, unknown>>)[0].matched_in).toEqual(["recalling_firm"]);
    expect(output.summary).toBe(
      '51 FDA device enforcement reports match (showing the newest 1). Searched for "Radiometer A/S" in product descriptions, recall ' +
        'reasons and firm names, and for "Radiometer" in firm names only. Only device reports were searched, not drug or food. The count ' +
        "is of reports with these words, so it can include other firms and products that share or mention them, and leaves out reports " +
        "that use another name. matched_in shows where the words are; firm_only: true counts only reports whose firm name has these words.",
    );
    expect(String(fetchMock.mock.calls[0][0])).toContain("&sort=report_date:desc&limit=1");
  });

  it("[success] lowers a limit above 50 to 50, and the schema and the answer say so", async () => {
    const recalls = (n: number) => Array.from({ length: n }, (_, i) => ({ recall_number: `D-${i}`, recalling_firm: "Aspirin Co" }));
    fetchMock.mockImplementation(async () => ok({ meta: { results: { total: 81 } }, results: recalls(50) }));
    for (const limit of [50, 51, "500"]) {
      const { output } = await exec({ query: "aspirin", limit });
      expect(output.returned).toBe(50);
      expect(output.summary).toMatch(/^81 FDA drug enforcement reports match \(showing the newest 50, the most one call returns\)\. /);
    }
    for (const [url] of fetchMock.mock.calls) expect(String(url)).toMatch(/&limit=50$/);
    // Nothing is left out when all of them fit.
    fetchMock.mockImplementation(async () => ok({ meta: { results: { total: 50 } }, results: recalls(50) }));
    expect((await exec({ query: "aspirin", limit: 51 })).output.summary).toMatch(/^50 FDA drug enforcement reports match\. /);

    const manifest = yaml.load(readFileSync(new URL("../../../../manifests/fda-safety-search.yaml", import.meta.url), "utf8")) as { input_schema: { properties: { limit: unknown } } };
    expect(manifest.input_schema.properties.limit).toEqual({ type: "integer", description: expect.stringContaining("A number above 50 returns 50.") });
    // The input check, once it refuses calls, must let through what the tool accepts.
    expect(inputsMatchSchema(manifest.input_schema, { query: "aspirin", limit: 500 })).toBe(true);
  });

  it("[not-found] an empty answer never reads as proof that there was no recall", async () => {
    fetchMock.mockImplementation(async () => none());
    const { output } = await exec({ query: "Karl Storz Endoskope", classification: "1" });
    expect(output.summary).toBe(
      '0 FDA drug enforcement reports in Class I match. Searched for "Karl Storz Endoskope" in product descriptions, recall reasons and ' +
        "firm names. Only drug reports were searched, not device or food. This does not show that there has been no recall: the FDA may use " +
        'another name or spelling, and a recent recall may not be in these reports yet. Fewer words can find more, such as "Storz".',
    );
    expect(String(output.summary)).not.toMatch(/\bsafe\b|no recalls/i);
  });

  it("[not-found] sends a caller with a one-word firm name to a search of the product text", async () => {
    fetchMock.mockImplementation(async () => none());
    const { output } = await exec({ query: "3M Company" });
    expect(output.searched).toEqual({ words: ["3M Company"], firm_names: ["3M"] });
    expect(output.summary).toMatch(/Fewer words can find more, such as "3M"\.$/);
    expect((await exec({ query: "DePuy Synthes, Inc." })).output.searched).toEqual({ words: ["DePuy Synthes, Inc.", "DePuy Synthes"], firm_names: [] });
  });
});
