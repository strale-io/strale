/**
 * A Slovak, Latvian or French company in bankruptcy or liquidation must not
 * read as a plain active company, in the tool or in the risk narrative that
 * KYB Complete and Invoice Verify sell.
 *
 * Before: slovak-company-data ignored `legalStatuses` and read "active" from
 * open dates; latvian-company-data read "Reģistrēts" and never looked at the
 * insolvency dataset; the narrative counted French gazette notices and an
 * "unknown" legal status as passed checks.
 *
 * Codes, labels, proceeding forms and notice names are the ones the three
 * sources sent on 2026-12-23; company names and dates are made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import type { CapabilityExecutor, CapabilityInput } from "./index.js";

const json = (body: unknown, status = 200) => Response.json(body, { status });
const manifest = (slug: string) =>
  parse(readFileSync(new URL(`../../../../manifests/${slug}.yaml`, import.meta.url), "utf8"));

async function load(slug: string): Promise<CapabilityExecutor> {
  vi.resetModules();
  const { getDirectExecutor } = await import("./index.js");
  await import(`./${slug}.ts`);
  return getDirectExecutor(slug)!;
}
async function run(slug: string, input: CapabilityInput) {
  const result = await (await load(slug))(input);
  return { output: result.output as Record<string, any>, provenance: result.provenance as Record<string, any> };
}
/** The rule-based narrative. With no model key there is no model call. */
async function narrative(checks: Record<string, unknown>, context: string) {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  return (await run("risk-narrative-generate", { check_results: checks, context })).output;
}

beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("no network in tests"); })); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const CONTEXTS = ["kyb", "invoice_fraud"] as const;

// ─── Slovakia ────────────────────────────────────────────────────────────────

describe("slovak-company-data", () => {
  type Extra = Record<string, unknown>;
  async function lookup(extra: Extra) {
    const entity = {
      fullNames: [{ value: "Príklad s. r. o.", validFrom: "2010-01-01" }],
      addresses: [{ validFrom: "2010-01-01", street: "Hlavná", regNumber: 1 }],
      legalForms: [{ value: { value: "Spoločnosť s ručením obmedzeným", code: "112" }, validFrom: "2010-01-01" }],
      identifiers: [{ value: "12345678", validFrom: "2010-01-01" }],
      ...extra,
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => json(String(url).includes("/search") ? { results: [{ id: 1 }] } : entity)));
    return (await run("slovak-company-data", { ico: "12345678" })).output;
  }
  const legal = (code: string, value: string, validTo?: string) =>
    ({ value: { value, code, codelistCode: "CL010108" }, validFrom: "2025-04-16", ...(validTo ? { validTo } : {}) });

  /** Code list CL010108 in full: a code moved to another status must fail here. */
  const CODES: Array<[code: string, status: string]> = [
    ["1", "active"], ["2", "liquidation"], ["3", "bankrupt"], ["4", "restructuring"], ["5", "restructuring"],
    ["6", "unknown"], ["7", "unknown"], ["8", "unknown"],
    ["9", "dissolved"], ["10", "dissolved"], ["11", "dissolved"], ["12", "dissolved"], ["13", "dissolved"],
    ["14", "dissolved"], ["15", "dissolved"], ["16", "dissolved"],
    // Ceased to exist, while the address and the identifier are still open.
    ["17", "dissolved"],
    ["18", "dissolved"], ["19", "unknown"], ["20", "unknown"],
  ];
  it.each(CODES)("code %s on an open registration reads %s", async (code, status) => {
    const output = await lookup({ legalStatuses: [legal(code, "Označenie")] });
    expect(output).toMatchObject({ status, legal_situation: "Označenie", legal_situation_code: code, legal_situation_since: "2025-04-16" });
    if (status === "unknown") expect(output.status_reason).toContain(`"Označenie" (code ${code})`);
    else expect(output.status_reason).toBeNull();
  });
  it("the list above is the whole code list", async () => {
    const { SLOVAK_LEGAL_STATUS_CODES } = await import("./lib/slovak-legal-situation.js");
    expect([...SLOVAK_LEGAL_STATUS_CODES.keys()]).toEqual(CODES.map(([code]) => code));
  });
  it("ceased to exist outranks a bankruptcy entry that was never closed", async () => {
    expect((await lookup({ legalStatuses: [legal("3", "V konkurze"), legal("17", "Zaniknutá spoločnosť")] })).status).toBe("dissolved");
  });

  it("bankruptcy decides when liquidation is listed too", async () => {
    expect((await lookup({ legalStatuses: [legal("2", "V likvidácii"), legal("3", "V konkurze")] })).status).toBe("bankrupt");
  });

  it("a code that is not on the list reads unknown, with the reason", async () => {
    const output = await lookup({ legalStatuses: [legal("99", "Nový stav")] });
    expect(output.status).toBe("unknown");
    expect(output.status_reason).toContain('"Nový stav" (code 99)');
  });

  it("a legal status that ended does not count", async () => {
    expect((await lookup({ legalStatuses: [legal("3", "V konkurze", "2025-12-01")] })).status).toBe("active");
  });

  it("no legal status and nothing in the text reads active", async () => {
    expect(await lookup({ otherLegalFacts: [{ value: "Obchodná spoločnosť bola založená.", validFrom: "2010-01-01" }] }))
      .toMatchObject({ status: "active", status_reason: null, legal_situation: null });
  });

  const PERMITTED = "Reštrukturalizačné konanie: Povolenie konania - dátum: 24.10.2025 Povolenie konania - popis: súd povolil reštrukturalizáciu dlžníka.";
  it("text: a permitted restructuring with no end reads restructuring, with its date", async () => {
    expect(await lookup({ otherLegalFacts: [{ value: PERMITTED, validFrom: "2025-11-01" }] }))
      .toMatchObject({ status: "restructuring", legal_situation_since: "2025-10-24" });
  });
  it("text: a restructuring that ended reads active", async () => {
    const value = `${PERMITTED} Skončenie konania - dátum: 30.5.2026 Skončenie konania - popis: súd potvrdzuje plán.`;
    expect((await lookup({ otherLegalFacts: [{ value, validFrom: "2026-06-01" }] })).status).toBe("active");
  });
  it.each([
    ["an entry without the labels", { otherLegalFacts: [{ value: "Reštrukturalizačné konanie: začatie konania.", validFrom: "2025-11-01" }] }],
    ["a bankruptcy entry without a legal status", { otherLegalFacts: [{ value: "Konkurz: Vyhlásenie konkurzu - dátum: 16.4.2025", validFrom: "2025-06-06" }] }],
    ["a name that says so", { fullNames: [{ value: "Príklad s. r. o. v konkurze", validFrom: "2025-06-06" }] }],
    ["a name that says so in quotes", { fullNames: [{ value: "Príklad s. r. o. „v konkurze“", validFrom: "2025-06-06" }] }],
    ["a name that says so in brackets", { fullNames: [{ value: "Príklad (v likvidácii), s. r. o.", validFrom: "2025-06-06" }] }],
  ])("text: %s reads unknown, never active", async (_label, extra) => {
    const output = await lookup(extra);
    expect(output.status).toBe("unknown");
    expect(output.status_reason).toMatch(/does not settle whether the proceeding is still open/);
  });

  it("a name that only resembles the wording stays active", async () => {
    expect((await lookup({ fullNames: [{ value: "Ostrov konkurze s. r. o.", validFrom: "2010-01-01" }] })).status).toBe("active");
  });

  it("a closed registration stays inactive and keeps the term", async () => {
    expect(await lookup({ termination: "2003-08-20", legalStatuses: [legal("17", "Zaniknutá spoločnosť")] }))
      .toMatchObject({ status: "inactive", legal_situation: "Zaniknutá spoločnosť" });
  });

  it.each(CONTEXTS)("the %s narrative does not pass a bankrupt or unsettled company", async (context) => {
    for (const entry of [legal("3", "V konkurze"), legal("99", "Nový stav")]) {
      const result = await narrative({ "slovak-company-data": await lookup({ legalStatuses: [entry] }) }, context);
      expect(result.passed_checks).toEqual([]);
      expect(result.risk_level).toBe("high");
    }
  });

  it("the manifest explains every status word", () => {
    const { description } = manifest("slovak-company-data").output_schema.properties.status;
    for (const word of ["active", "bankrupt", "dissolved", "inactive", "liquidation", "restructuring", "unknown"]) expect(description).toContain(word);
  });
});

// ─── Latvia ──────────────────────────────────────────────────────────────────

describe("latvian-company-data", () => {
  const INSOLVENCY = "8065ad80-1a4d-4afb-b1d1-d93b9a62b1cc";
  const row = (extra: Record<string, unknown>) => ({
    debtor_registration_number: 40000000001, proceeding_started_on: "2026-03-01T00:00:00", proceeding_ended_on: null,
    proceeding_form: "INSOLVENCY", proceeding_resolution_type: null, ...extra,
  });
  type Answer = unknown[] | ((init?: RequestInit) => Response | Promise<Response>);
  const size = (total: unknown) => () => json({ success: true, result: { records: [], total } });
  async function lookup(insolvency: Answer, company: Record<string, unknown> = {}, datasetSize: () => Response = size(18_101)) {
    const fetchMock = vi.fn(async (raw: string, init?: RequestInit) => {
      const url = decodeURIComponent(String(raw));
      if (url.includes(INSOLVENCY) && !url.includes("filters=")) return datasetSize();
      if (url.includes(INSOLVENCY)) {
        return Array.isArray(insolvency) ? json({ success: true, result: { records: insolvency, total: insolvency.length } }) : insolvency(init);
      }
      if (url.includes("e665114a")) return json({ success: true, result: { records: [], total: 0 } });
      return json({ success: true, result: { records: [{ regcode: 40000000001, name: "SIA Piemērs", type: "SIA", registered: "2010-01-01T00:00:00", ...company }] } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await run("latvian-company-data", { reg_number: "40000000001" });
    return { ...result, calls: fetchMock.mock.calls.filter(([u]) => decodeURIComponent(String(u)).includes(INSOLVENCY)) };
  }

  it.each([
    ["INSOLVENCY", "bankrupt"],
    ["LEGAL_PROTECTION", "restructuring"],
  ])("an open %s proceeding reads %s", async (form, status) => {
    const { output, calls } = await lookup([row({ proceeding_form: form })]);
    expect(output).toMatchObject({
      status, status_reason: null, registration_status: "Reģistrēts", legal_situation: form,
      legal_situation_since: "2026-03-01", insolvency_register_unavailable: false,
    });
    // The lookup, and the size of the dataset.
    expect(calls).toHaveLength(2);
  });

  it.each([["none listed", []], ["only one that ended", [row({ proceeding_ended_on: "2026-05-01T00:00:00" })]]])(
    "%s: the registration status stands", async (_label, rows) => {
      expect((await lookup(rows)).output).toMatchObject({ status: "Reģistrēts", status_reason: null, legal_situation: null });
    });

  it("a form the register adds later reads unknown", async () => {
    const { output } = await lookup([row({ proceeding_form: "SOMETHING_NEW" })]);
    expect(output.status).toBe("unknown");
    expect(output.status_reason).toMatch(/does not settle/);
  });

  it("an outcome without an end date reads unknown, and the proceeding is still named", async () => {
    const { output } = await lookup([row({ proceeding_resolution_type: "TERMINATED" })]);
    expect(output).toMatchObject({ status: "unknown", legal_situation: "INSOLVENCY", insolvency_register_unavailable: false });
    expect(output.status_reason).toMatch(/does not settle/);
  });

  it.each<[string, Answer, RegExp]>([
    ["more proceedings than were read", () => json({ success: true, result: { records: [row({ proceeding_ended_on: "2020-01-01T00:00:00" })], total: 2 } }), /more proceedings for this company than were read/],
    ["a proceeding without a form", [row({ proceeding_form: null })], /does not settle/],
  ])("%s: unknown, and the insolvency check does not count as done", async (_label, answer, reason) => {
    for (const company of [{}, { terminated: "2024-01-01T00:00:00" }]) {
      const { output } = await lookup(answer, company);
      expect(output).toMatchObject({ status: "terminated" in company ? "Likvidēts" : "unknown", legal_situation: null, insolvency_register_unavailable: true });
      if (!("terminated" in company)) expect(output.status_reason).toMatch(reason);
    }
  });

  it.each<[string, () => Response]>([
    ["is empty", size(0)],
    ["does not give its size", size(undefined)],
    ["does not answer the size question", () => json({}, 503)],
  ])("an insolvency dataset that %s never reads Reģistrēts", async (_label, datasetSize) => {
    expect((await lookup([], {}, datasetSize)).output).toMatchObject({ status: "unknown", insolvency_register_unavailable: true });
  });

  it("the insolvency register gets 10 seconds, no more and no less", async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(new DOMException("timed out", "TimeoutError")), ms);
        return controller.signal;
      });
      let done = false;
      const hanging = (init?: RequestInit) => new Promise<Response>((_, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)));
      const pending = lookup(hanging).then((r) => { done = true; return r; });
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(4), { timeout: 60_000, interval: 0 });
      await vi.advanceTimersByTimeAsync(9_900);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      expect((await pending).output).toMatchObject({ status: "unknown", insolvency_register_unavailable: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it.each<[string, Answer]>([
    ["HTTP 503", () => json({}, 503)],
    ["records without a total", () => json({ success: true, result: { records: [] } })],
    ["a total without records", () => json({ success: true, result: { records: [], total: 1 } })],
    ["a time-out", () => { throw new DOMException("timed out", "TimeoutError"); }],
    ["an answer without records", () => json({ success: false })],
    ["another company's proceedings", [row({ debtor_registration_number: 40000000002 })]],
  ])("%s: the status is unknown and says the insolvency register was not reached", async (_label, answer) => {
    const { output } = await lookup(answer);
    expect(output).toMatchObject({ status: "unknown", registration_status: "Reģistrēts", insolvency_register_unavailable: true });
    expect(output.status_reason).toMatch(/insolvency register was not reached/);
    for (const context of CONTEXTS) {
      const result = await narrative({ "latvian-company-data": output }, context);
      expect(result.passed_checks).toEqual([]);
      expect(result.flags[0].finding).toMatch(/^Legal status not checked: .*was not reached/);
      expect(result.risk_level).toBe("medium");
      expect(result.summary).not.toMatch(/passed|No risk indicators/);
    }
  });

  it("a liquidated company stays liquidated when the insolvency register is down", async () => {
    const { output } = await lookup(() => json({}, 503), { terminated: "2024-01-01T00:00:00" });
    expect(output).toMatchObject({ status: "Likvidēts", status_reason: null, insolvency_register_unavailable: true });
  });

  it("the provenance names the insolvency dataset, its licence and its publisher", async () => {
    const text = JSON.stringify((await lookup([])).provenance);
    expect(text).toMatch(/CC0/);
    expect(text).toMatch(/maksatnespejas/);
  });

  it.each(CONTEXTS)("the %s narrative does not pass a company in insolvency", async (context) => {
    const result = await narrative({ "latvian-company-data": (await lookup([row({})])).output }, context);
    expect(result.passed_checks).toEqual([]);
    expect(result.flags).toEqual([expect.objectContaining({ severity: "high", finding: expect.stringContaining("bankrupt") })]);
  });
});

// ─── France ──────────────────────────────────────────────────────────────────

describe("French insolvency notices in the narrative", () => {
  type Row = [date: string, famille: string, nature: string, type?: string];
  async function both(rows: Row[], input: CapabilityInput = { siren: "123456789" }) {
    const results = rows.map(([dateparution, famille, nature, type = "initial"], i) => ({
      id: `B${i}`, dateparution, commercant: "EXEMPLE SARL", registre: ["123 456 789", "123456789"],
      familleavis: "collective", familleavis_lib: "Procédures collectives", jugement: JSON.stringify({ famille, nature, type }),
    }));
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { calls.push(decodeURIComponent(String(url))); return json({ total_count: results.length, results }); }));
    return {
      "french-insolvency-check": (await run("french-insolvency-check", input)),
      "fr-bodacc-lookup": (await run("fr-bodacc-lookup", input)),
      calls,
    };
  }
  const OPENED: Row = ["2025-03-01", "Jugement d'ouverture", "Jugement d'ouverture de liquidation judiciaire"];
  const CLAIMS: Row = ["2025-09-01", "Avis de dépôt", "Dépôt de l'état des créances"];
  const cases: Array<[string, Row[], "high" | "medium" | null, RegExp | null]> = [
    ["liquidation", [OPENED], "high", /court-ordered liquidation/],
    ["liquidation, then a list of claims", [CLAIMS, OPENED], "high", /court-ordered liquidation/],
    ["closed for lack of assets", [["2026-01-01", "Jugement de clôture", "Jugement de clôture pour insuffisance d'actif"], OPENED], "high", /did not cover the debts/],
    ["receivership", [["2026-01-01", "Jugement d'ouverture", "Jugement d'ouverture d'une procédure de redressement judiciaire"]], "high", /receivership/],
    ["safeguard", [["2026-01-01", "Jugement d'ouverture", "Jugement d'ouverture d'une procédure de sauvegarde"]], "high", /safeguard/],
    ["a plan that failed into liquidation", [["2026-01-01", "Extrait de jugement", "Jugement prononçant la résolution du plan de redressement et la liquidation judiciaire"]], "high", /court-ordered liquidation/],
    ["an approved plan", [["2026-01-01", "Extrait de jugement", "Jugement de plan de redressement"]], "medium", /plan to repay creditors/],
    ["an appeal court ruling", [["2026-01-01", "Arrêt de la Cour d'Appel", "Autre arrêt de la Cour d'Appel"], OPENED], "medium", /does not settle/],
    ["an annulled notice", [["2026-01-01", "Jugement d'ouverture", "Jugement d'ouverture de liquidation judiciaire", "annule"]], "medium", /does not settle/],
    ["debts paid in full", [["2026-01-01", "Jugement de clôture", "Jugement de clôture pour extinction du passif"], OPENED], null, null],
    ["no notices", [], null, null],
  ];
  it.each(cases)("%s", async (_label, rows, severity, wording) => {
    const answers = await both(rows);
    for (const slug of ["french-insolvency-check", "fr-bodacc-lookup"] as const) {
      for (const context of CONTEXTS) {
        // Beside a registry answer that says active, as in the bundles.
        const result = await narrative({ "french-company-data": { company_name: "EXEMPLE", status: "active" }, [slug]: answers[slug].output }, context);
        if (severity === null) {
          expect(result.flags, slug).toEqual([]);
          expect(result.passed_checks, slug).toHaveLength(2);
        } else {
          expect(result.flags, slug).toEqual([expect.objectContaining({ source_check: slug, severity, finding: expect.stringMatching(wording!) })]);
          expect(result.passed_checks, slug).toEqual(["french company data"]);
          if (severity === "high") expect(result.risk_level, slug).toBe("high");
        }
      }
    }
  });

  it.each([
    ["no results", { total_count: 0 }],
    ["results that are not a list", { total_count: 1, results: {} }],
    ["no count", { results: [] }],
    ["a count that is not a number", { total_count: "0", results: [] }],
    ["a count without notices", { total_count: 3, results: [] }],
    ["an empty body", null],
  ])("an answer with %s is a failed lookup, not a clean record", async (_label, body) => {
    vi.stubGlobal("fetch", vi.fn(async () => json(body)));
    for (const slug of ["french-insolvency-check", "fr-bodacc-lookup"]) {
      await expect(run(slug, { siren: "123456789" }), slug).rejects.toThrow(/without a usable list of notices/);
    }
  });

  it("notices found by name only are not stated as this company's", async () => {
    const answers = await both([OPENED], { company_name: "EXEMPLE" });
    const result = await narrative({ "french-insolvency-check": answers["french-insolvency-check"].output }, "kyb");
    expect(result.flags).toEqual([expect.objectContaining({ severity: "medium", finding: expect.stringContaining("may concern another company") })]);
  });

  it("a 14-digit SIRET is looked up by its SIREN, and other lengths are refused", async () => {
    const { calls, ...answers } = await both([OPENED], { siren: "123 456 789 00012" });
    expect(answers["french-insolvency-check"].output.query.siren).toBe("123456789");
    for (const url of calls) expect(url).not.toContain("12345678900012");
    await expect(run("french-insolvency-check", { siren: "1234567890" })).rejects.toThrow(/9 digits/);
  });

  it("the provenance carries the licence and the attribution", async () => {
    const answers = await both([]);
    for (const slug of ["french-insolvency-check", "fr-bodacc-lookup"] as const) {
      expect(answers[slug].provenance).toMatchObject({ license: expect.stringContaining("Licence Ouverte"), attribution: expect.stringContaining("BODACC") });
    }
  });

  it("french-company-data says that its status does not show insolvency", () => {
    expect(JSON.stringify(manifest("french-company-data").limitations)).toMatch(/insolvency/i);
  });
});

// ─── A legal status nobody checked ───────────────────────────────────────────

describe("a check that could not settle the legal status is not a pass", () => {
  it("an ordinary failure beside it still counts, and the summary names the gap", async () => {
    const result = await narrative({
      "us-company-data": { company_name: "Example Inc", status: "unknown", status_reason: "SEC EDGAR does not record it." },
      "iban-validate": { valid: false },
    }, "invoice_fraud");
    expect(result.passed_checks).toEqual([]);
    expect(result.summary).toMatch(/1 of 2 checks flagged issues.*legal status was not checked/);
  });

  it("the model is told that unknown is a limit of the source", () => {
    const source = readFileSync(new URL("./risk-narrative-generate.ts", import.meta.url), "utf8");
    expect(source).toMatch(/status of "unknown" with a status_reason describes a limit of the source\. It is not a finding that the company doesn't exist/);
  });
});
