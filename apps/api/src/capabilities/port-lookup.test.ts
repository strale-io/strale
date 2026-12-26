/** port-lookup: the code belongs to the port it is given for, and a miss is refused instead of charged. */
import { describe, expect, it } from "vitest";
import { getExecutor } from "./index.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import "./port-lookup.js";

const run = async (query: string) => (await getExecutor("port-lookup")!({ query })).output as Record<string, any>;
const codes = async (query: string) => (await run(query)).matches.map((m: any) => m.un_locode);

describe("port-lookup", () => {
  it.each([
    ["Malmö", "SEMMA", "SEMAL"], ["Karlshamn", "SEKAN", "SEKAA"], ["Luleå", "SELLA", "SELUA"],
    ["Bremerhaven", "DEBRV", "DEBHV"], ["Marseille", "FRMRS", "FRMAR"], ["La Spezia", "ITSPE", "ITLSP"],
    ["Thessaloniki", "GRSKG", "GRTHE"], ["Dammam", "SADMM", "SADAM"], ["Gwangyang", "KRKAN", "KRKWG"],
    ["Tacoma", "USTIW", "USTCM"], ["Sundsvall", "SESDL", "SESUN"],
  ])("%s is %s, not %s", async (name, right, wrong) => {
    expect(await codes(name)).toEqual([right]);
    expect((await run(right)).total_matches).toBe(1);
    await expect(run(wrong)).rejects.toSatisfy(isCapabilityRefusal);
  });

  it.each([
    ["Istanbul", "TRIST", "Ambarlı", "TRAMR"], ["Abu Dhabi", "AEAUH", "Khalifa", "AEKHL"],
    ["Ho Chi Minh City", "VNSGN", "Cat Lai", "VNCLI"], ["Guangzhou", "CNGZG", "Nansha", "CNNSA"],
    ["Colón", "PAONX", "Cristóbal", "PACTB"],
  ])("gives %s %s and its terminal %s %s", async (city, cityCode, terminal, terminalCode) => {
    expect(await codes(terminal)).toEqual([terminalCode]);
    expect(await codes(city)).toEqual([cityCode, terminalCode]);
    expect((await run(cityCode)).matches[0].name).toBe(city);
  });

  it("keeps ports with codes of their own apart", async () => {
    expect(await codes("Itajai")).toEqual(["BRITJ"]);
    expect(await codes("Itajaí / Navegantes")).toEqual(["BRITJ"]);
    expect(await codes("Navegantes")).toEqual(["BRNVT"]);
    expect(await codes("Nantes")).toEqual(["FRNTE"]);
    expect(await codes("FRSNR")).toEqual(["FRSNR"]);
  });

  it("reads the full name of a country as that country only", async () => {
    expect(await codes("Oman")).toEqual(["OMSLL"]);
    expect(await codes("Jersey")).toEqual(["USNYC"]);
    for (const country of ["Niger", "Mali", "Guinea", "Dominica"]) await expect(run(country), country).rejects.toSatisfy(isCapabilityRefusal);
    for (const [query, country] of [["United States of America", "US"], ["the Netherlands", "NL"], ["Nether", "NL"], ["Korea", "KR"], ["Türkiye", "TR"]] as const) {
      expect(new Set((await run(query)).matches.map((m: any) => m.country_code)), query).toEqual(new Set([country]));
    }
  });

  it("keeps Yantian and Shenzhen apart", async () => {
    expect(await codes("Yantian")).toEqual(["CNYTN"]);
    expect((await run("CNSZX")).matches[0].name).toBe("Shenzhen");
  });

  it("finds a name without its accents and a code with a space", async () => {
    expect(await codes("Malmo")).toEqual(["SEMMA"]);
    expect(await codes("Gdansk")).toEqual(["PLGDN"]);
    expect(await codes("nl rtm")).toEqual(["NLRTM"]);
  });

  it("reads a port written with its country or with the word port", async () => {
    expect(await codes("Port of Hamburg, Germany")).toEqual(["DEHAM"]);
    expect(await codes("Rotterdam port")).toEqual(["NLRTM"]);
    expect(await codes("Cartagena, Colombia")).toEqual(["COCTG"]);
    expect(await codes("Cartagena, ES")).toEqual(["ESCAR"]);
    expect(await codes("Port Said")).toEqual(["EGPSD"]);
    for (const [query, code] of [
      ["Southampton, UK", "GBSOU"], ["Houston, USA", "USHOU"], ["Los Angeles, USA", "USLAX"], ["Houston, TX, USA", "USHOU"],
      ["Jebel Ali, UAE", "AEJEA"], ["Southampton, England", "GBSOU"], ["Busan, Korea", "KRPUS"],
    ] as const) expect(await codes(query), query).toEqual([code]);
    for (const query of ["Hamburg, France", "Lagos, Niger", "Constanta, Oman"]) await expect(run(query), query).rejects.toSatisfy(isCapabilityRefusal);
  });

  it("reads a short country name as the country", async () => {
    for (const [query, country] of [["USA", "US"], ["UK", "GB"], ["UAE", "AE"], ["SE", "SE"]] as const) {
      expect(new Set((await run(query)).matches.map((m: any) => m.country_code)), query).toEqual(new Set([country]));
    }
    await expect(run("LA")).rejects.toSatisfy(isCapabilityRefusal);
  });

  it.each(["SELECT * FROM users", "XXXXX", "Port of Nowhere", "́", " "])("refuses %j, unbilled", async (query) => {
    await expect(run(query)).rejects.toSatisfy(isCapabilityRefusal);
  });

  it("gives each code once, under its own country", async () => {
    const all = (await run("a")).matches.concat((await run("e")).matches, (await run("o")).matches);
    for (const m of all) expect(m.un_locode.slice(0, 2), m.name).toBe(m.country_code);
    for (const m of all) expect((await run(m.un_locode)).matches[0].name, m.un_locode).toBe(m.name);
  });
});
