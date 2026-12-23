/**
 * us-vehicle-recall-search against recorded NHTSA rows (no network), read from
 * data.transportation.gov on 2026-12-23. Quoted recall texts below are real
 * unless a test says otherwise.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect, afterEach, vi } from "vitest";
import "./us-vehicle-recall-search.js";
import { getExecutor } from "./index.js";
import {
  ATTRIBUTION,
  COVERAGE_NOTE,
  MAX_ROWS,
  makeNames,
  modelSpellings,
  namesMake,
  namesModel,
  normalizeCampaign,
  vehicleWhere,
  yearMatch,
} from "./us-vehicle-recall-search.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

type Row = Record<string, any>;
const live = JSON.parse(
  readFileSync(new URL("./__fixtures__/us-vehicle-recall-search.live.json", import.meta.url), "utf8"),
) as { escape: Row[]; campaign: Row[]; makes: Row[]; parts: Row[] };

type Reply = { status?: number; body?: unknown; text?: string } | Error;
const calls: URL[] = [];

function serve(reply: Reply) {
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    calls.push(new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url));
    if (reply instanceof Error) throw reply;
    return new Response(reply.text ?? JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { "last-modified": "Wed, 23 Dec 2026 10:46:17 GMT" },
    });
  });
}

/**
 * Answers as the dataset does, from these rows: each "like" on the column it
 * names, with that column's separators removed when the query asks for it, and
 * recall numbers by equality or prefix. So a query that asks too narrowly finds
 * too little here, as it would live.
 */
function serveDataset(rows: Row[]) {
  const like = (clause: string, row: Row) => {
    const column = /manufacturer|defect_summary/.exec(clause)![0];
    let value = String(row[column] ?? "").toUpperCase();
    for (const [, sep] of clause.matchAll(/,'(''|[^'])',''\)/g)) value = value.replaceAll(sep === "''" ? "'" : sep, "");
    return value.includes(/like '%(.*)%'$/.exec(clause)![1]);
  };
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    calls.push(url);
    const id = url.searchParams.get("nhtsa_id");
    const where = url.searchParams.get("$where") ?? "";
    const prefix = /^starts_with\(nhtsa_id,'(.*)'\)$/.exec(where)?.[1];
    const groups = where.replace(/^\((?=.*\) and \()|\)$/g, "").split(") and (");
    const found = rows.filter((row) =>
      id !== null ? row.nhtsa_id === id
      : prefix !== undefined ? row.nhtsa_id.startsWith(prefix)
      : groups.every((g) => g.split(" or ").some((clause) => like(clause, row))));
    return new Response(JSON.stringify(found), { status: 200 });
  });
}

const numbers = (output: Row) => output.recalls.map((r: Row) => r.campaign_number);

async function run(input: Record<string, unknown>) {
  return (await getExecutor("us-vehicle-recall-search")!(input)) as { output: Row; provenance: Row };
}

afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

describe("us-vehicle-recall-search", () => {
  it("[success] returns recalls that state the year, keeps unclear ones apart, and counts other years", async () => {
    serve({ body: live.escape });
    const { output, provenance } = await run({ make: "Ford", model: "Escape", model_year: 2020 });
    expect(output.result).toBe("found");
    // 25V829000 "certain 2020-2022 Escape and 2025 Escape": either mention may cover the year.
    expect(output.recalls.map((r: Row) => [r.campaign_number, r.model_year_match])).toEqual([
      ["26V782000", "stated"],
      ["25V829000", "stated"],
      ["91V025000", "unclear"], // "vapor of fuel to escape": the word, not the car
    ]);
    expect(output).toMatchObject({
      total_matches: 3,
      stated_year_matches: 2,
      unclear_year_matches: 1,
      excluded_other_years: 2,
      truncated: false,
      data_as_of: "2026-12-23T10:46:17.000Z",
      coverage_note: COVERAGE_NOTE,
      attribution: ATTRIBUTION,
    });
    expect(output.recalls[0]).toMatchObject({
      report_received_date: "2026-11-24",
      manufacturer: "Ford Motor Company",
      recall_type: "Vehicle",
      potentially_affected: 704152,
      completion_rate: null,
      do_not_drive: false,
      fire_risk_when_parked: false,
      nhtsa_url: "https://www.nhtsa.gov/recalls?nhtsaId=26V782000",
    });
    expect(output.recalls[0].manufacturer_campaign_number).toBe("26S84");
    expect(output.recalls[2].manufacturer_campaign_number).toBeNull(); // "NR (Not Reported)"
    expect(COVERAGE_NOTE).toMatch(/does not show whether one specific car is affected/);
    expect(provenance.source).toContain("NHTSA");
  });

  it("[success] looks up one recall by its number", async () => {
    serve({ body: live.campaign });
    const { output } = await run({ campaign_number: "26v-782" });
    expect(calls[0].searchParams.get("$where")).toBe("starts_with(nhtsa_id,'26V782')");
    expect(output).toMatchObject({ result: "found", total_matches: 1, stated_year_matches: null, excluded_other_years: null });
    expect(output.recalls[0].campaign_number).toBe("26V782000");
  });

  it("returns every year when no year is given", async () => {
    serve({ body: live.escape });
    const { output } = await run({ make: "Ford", model: "Escape", limit: 2 });
    expect(output).toMatchObject({ total_matches: 5, returned: 2, stated_year_matches: null, unclear_year_matches: null });
    expect(output.recalls[0].model_year_match).toBeNull();
  });

  it("says possible_matches_only when no text states the year", async () => {
    serve({ body: live.escape.filter((r) => r.nhtsa_id === "91V025000") });
    const { output } = await run({ make: "Ford", model: "Escape", model_year: 2020 });
    expect(output.result).toBe("possible_matches_only");
  });

  it("[not-found] an empty reply is an answer, and is not called proof of no recalls", async () => {
    serveDataset(live.escape);
    const { output } = await run({ make: "Ford", model: "Focus", model_year: 2015 });
    expect(output).toMatchObject({ result: "not_found", total_matches: 0, excluded_other_years: 0, recalls: [] });
    expect(output.summary).toMatch(/^No recall text in the dataset names FORD FOCUS\. This is not proof that there are no recalls/);
    const campaign = (await run({ campaign_number: "99V999" })).output;
    expect(campaign).toMatchObject({ result: "not_found", summary: "The dataset has no recall numbered 99V999." });
  });

  it("[not-found] says so when recalls exist, but only for other years", async () => {
    serveDataset(live.makes);
    const { output } = await run({ make: "Alfa Romeo", model: "Giulia", model_year: 1999 });
    expect(output).toMatchObject({ result: "not_found", total_matches: 0, excluded_other_years: 1 });
    expect(output.summary).toMatch(/1 recall for other model years left out/);
  });

  it("[not-found] a make no recall names is reported as that, not as no recalls", async () => {
    serveDataset([...live.escape, ...live.makes]);
    for (const input of [{ make: "Lada", model: "Niva" }, { make: "Lada", model: "Niva", model_year: 1995 }]) {
      const { output } = await run(input);
      expect(output).toMatchObject({ result: "make_not_in_dataset", total_matches: 0, recalls: [] });
      expect(output.summary).toMatch(/^No recall in the dataset names the make LADA, so this does not say whether LADA NIVA was recalled/);
    }
  });

  it("[upstream-failure] a make check that does not answer fails the call", async () => {
    let n = 0;
    vi.stubGlobal("fetch", async () => new Response("[]", { status: n++ === 0 ? 200 : 503 }));
    await expect(run({ make: "Lada", model: "Niva" })).rejects.toBeInstanceOf(UpstreamUnavailableError);
    expect(n).toBe(2);
  });

  const spellings: [string, string, string[]][] = [
    ["Harley-Davidson", "Road King", ["18V734000"]],
    ["Harley Davidson", "Road King", ["18V734000"]],
    ["HarleyDavidson", "Road King", ["18V734000"]],
    // One of these recalls writes "Rolls-Royce", the other "Rolls Royce".
    ["Rolls-Royce", "Ghost", ["23V645000", "21V554000"]],
    ["Rolls Royce", "Ghost", ["23V645000", "21V554000"]],
    ["Alfa Romeo", "Giulia", ["25V845000"]],
    ["Alfa-Romeo", "Giulia", ["25V845000"]],
    ["Land Rover", "Discovery", ["26V599000"]],
    ["Land-Rover", "Discovery", ["26V599000"]],
    // Likewise "Mercedes-Benz" and "Mercedes Benz".
    ["Mercedes-Benz", "Sprinter", ["25V725000", "21V410000"]],
    ["Mercedes Benz", "Sprinter", ["25V725000", "21V410000"]],
  ];
  it.each(spellings)("finds the same recalls for %s %s, however the make is written", async (make, model, expected) => {
    serveDataset(live.makes);
    const { output } = await run({ make, model });
    expect(output.result).toBe("found");
    expect(numbers(output)).toEqual(expected);
  });

  it("does not take a make found inside a longer word", async () => {
    serveDataset(live.makes);
    // The only recall here with "1500" is about a frame, and is not a Ram.
    expect((await run({ make: "Ram", model: "1500" })).output.total_matches).toBe(0);
    expect(namesMake("certain 2011Cadillac SRX vehicles", "CADILLAC")).toBe(true);
    expect(namesMake("certain Jeeps", "JEEP")).toBe(true);
    expect(namesMake("S&S Cycle Inc", "S S CYCLE")).toBe(true);
    expect(makeNames("CHRYSLER").some((n) => namesMake("DaimlerChrysler Corporation", n))).toBe(true);
  });

  it.each([
    ["99V333", ["99V333001", "99V333002"]],
    ["00V002", ["00V002001", "00V002002", "00V002003"]],
    ["00E020", ["00E020000", "00E020001"]],
  ])("returns every part of a recall filed in parts: %s", async (campaign_number, expected) => {
    serveDataset(live.parts);
    const { output } = await run({ campaign_number });
    expect(output).toMatchObject({ result: "found", total_matches: expected.length, returned: expected.length, truncated: false });
    expect(numbers(output)).toEqual(expected);
    expect(output.summary).toContain(expected.join(", "));
  });

  it("keeps a nine-character number exact, and names the other parts", async () => {
    serveDataset(live.parts);
    const one = (await run({ campaign_number: "99V333002" })).output;
    expect(numbers(one)).toEqual(["99V333002"]);
    expect(one.summary).toContain("99V333001");
    // No such row, but 000 is how a whole recall is usually written.
    expect(numbers((await run({ campaign_number: "99V333000" })).output)).toEqual(["99V333001", "99V333002"]);
    const none = (await run({ campaign_number: "99V333009" })).output;
    expect(none).toMatchObject({ result: "not_found", total_matches: 0 });
    expect(none.summary).toMatch(/no recall numbered 99V333009\. It does have recalls that start with 99V333: 99V333001, 99V333002/);
  });

  it("says so when limit cuts the list", async () => {
    serve({ body: live.escape });
    const { output } = await run({ make: "Ford", model: "Escape", model_year: 2020, limit: 2 });
    expect(output).toMatchObject({ total_matches: 3, returned: 2, truncated: true });
    expect(output.summary).toMatch(/The list holds only the first 2;/);
  });

  it("says so when the search filled its row limit", async () => {
    serve({ body: Array.from({ length: MAX_ROWS }, () => live.campaign[0]) });
    const { output } = await run({ make: "Ford", model: "Escape", model_year: 2020 });
    expect(output.truncated).toBe(true);
    expect(output.summary).toMatch(/Only the newest 1000/);
    expect(output.returned).toBe(25);
  });

  const failures: [string, Reply, string][] = [
    ["HTTP 503", { status: 503, body: {} }, "HTTP 503"],
    ["a throttled request (429)", { status: 429, body: {} }, "HTTP 429"],
    ["a timeout", Object.assign(new Error("timed out"), { name: "TimeoutError" }), "timeout"],
    ["a reply that is not JSON", { text: "<html></html>" }, "unparseable"],
    ["a reply that is not a list", { body: { error: true } }, "unparseable"],
  ];
  it.each(failures)("[upstream-failure] %s fails the call and never reads as no recalls", async (_name, reply, code) => {
    for (const input of [{ make: "Ford", model: "Escape", model_year: 2020 }, { campaign_number: "26V782" }]) {
      serve(reply);
      const err = await run(input).then(() => null, (e: unknown) => e);
      expect(err).toBeInstanceOf(UpstreamUnavailableError);
      expect((err as UpstreamUnavailableError).code).toBe(code);
      expect(outcomeFromError(err).fault).toBe("provider");
    }
  });

  it("refuses bad input before any request", async () => {
    serve({ body: [] });
    await expect(run({})).rejects.toThrow(/Provide 'make' and 'model'/);
    await expect(run({ make: "Ford" })).rejects.toThrow(/Provide 'make' and 'model'/);
    await expect(run({ make: "Mazda", model: "3" })).rejects.toThrow(/write Mazda3/);
    await expect(run({ make: "Ford", model: "Escape", model_year: 1890 })).rejects.toThrow(/model_year/);
    await expect(run({ make: "Ford", model: "Escape", model_year: "2020-2022" })).rejects.toThrow(/model_year/);
    await expect(run({ campaign_number: "26-782" })).rejects.toThrow(/NHTSA recall number/);
    await expect(run({ campaign_number: "26V782", make: "Ford" })).rejects.toThrow(/not both/);
    expect(calls).toHaveLength(0);
  });

  it("asks the fixed dataset, newest first, and keeps quotes and wildcards out of the query", async () => {
    serve({ body: [] });
    await run({ make: "Fo%rd'", model: "Esc_ape' or 1=1" });
    const u = calls[0];
    expect(u.origin + u.pathname).toBe("https://data.transportation.gov/resource/6axg-epim.json");
    expect(u.searchParams.get("$order")).toBe("report_received_date DESC");
    const where = u.searchParams.get("$where")!;
    expect(where).toContain("like '%FORD%'");
    // Every quote opens or closes one '%...%' literal, or one separator that is removed.
    expect(where.replace(/'%[A-Z0-9.\- ]*%'/g, "").replace(/,'(?:''|[-\s.&/])',''\)/g, ")")).not.toMatch(/['%]/);
    expect(where).not.toContain("ESC_APE");
  });

  it("finds a model whichever way it is written, but only as a whole word", () => {
    expect(modelSpellings("F150")).toEqual(["F150", "F-150", "F 150"]);
    expect(modelSpellings("CRV")).toEqual(["CRV", "C-RV", "CR-V"]);
    expect(namesModel("certain 2007-2011 CR-V vehicles", "CRV")).toBe(true);
    expect(namesModel("certain 2015-2017 F-150 vehicles", "F150")).toBe(true);
    expect(namesModel("certain 2021-2023 ID.4, 2022-2023 Audi Q4", "ID.4")).toBe(true);
    expect(namesModel("certain 2025 CX-50 vehicles", "CX-5")).toBe(false);
    expect(namesModel("certain F-1500 vehicles", "F150")).toBe(false);
    expect(makeNames("CHEVY")).toContain("CHEVROLET");
    expect(vehicleWhere("FORD", "ESCAPE")).toMatch(
      /^\(replace\(.*upper\(manufacturer\).* like '%FORD%' or replace\(.*upper\(defect_summary\).* like '%FORD%'\) and \(upper\(defect_summary\) like '%ESCAPE%'\)$/,
    );
  });

  it("normalises recall numbers", () => {
    expect(normalizeCampaign("NHTSA 26V-782")).toBe("26V782");
    expect(normalizeCampaign("26V782000")).toBe("26V782000");
    expect(normalizeCampaign("21V00A000")).toBe("21V00A000"); // a real 2021 number
    expect(normalizeCampaign("01V227002")).toBe("01V227002");
  });

  describe("model years in the text", () => {
    const cases: [string, string, string, number, string][] = [
      ["an en-dash range", "is recalling certain 2020–2022 Escape and 2021-2024 Bronco Sport vehicles.", "ESCAPE", 2021, "stated"],
      ["the next vehicle's range is not this one's", "is recalling certain 2020–2022 Escape and 2021-2024 Bronco Sport vehicles.", "ESCAPE", 2024, "other_years"],
      ["years carry over a list of models", "is recalling certain 2025 Ranger, Lincoln Nautilus, Mustang, Maverick, Explorer, Escape vehicles.", "ESCAPE", 2025, "stated"],
      ["a build date is not a model year", "certain model year 2013 Escape vehicles manufactured January 11, 2012, to April 1, 2013", "ESCAPE", 2012, "other_years"],
      ["upper case, 'through'", "CERTAIN MODEL YEAR 2001 THROUGH 2004 ESCAPE VEHICLES", "ESCAPE", 2003, "stated"],
      ["a list of single years", "certain 2013 Acura ILX, 2010 and 2012 ZDX, 2007-2011 CR-V", "ZDX", 2012, "stated"],
      ["a gap in a list", "certain 2013 Acura ILX, 2010 and 2012 ZDX, 2007-2011 CR-V", "ZDX", 2011, "other_years"],
      ["no years at all", "SPORT UTILITY VEHICLES. THE CR-V IS EQUIPPED WITH TWO SEAT BELT PRETENSIONERS", "CRV", 2007, "unclear"],
      // Invented: years after the model could belong to either vehicle.
      ["years after the model", "CERTAIN ESCAPE VEHICLES, MODEL YEARS 2001 AND 2002", "ESCAPE", 2010, "unclear"],
      // Invented: a later sentence without years does not borrow the last one's.
      ["a later sentence", "certain 2020 Escape and 2022-2024 Edge vehicles. Escape vehicles were built in Louisville.", "ESCAPE", 2023, "other_years"],
    ];
    for (const [name, text, model, year, expected] of cases) {
      it(name, () => expect(yearMatch(text, model, year)).toBe(expected));
    }
  });
});
