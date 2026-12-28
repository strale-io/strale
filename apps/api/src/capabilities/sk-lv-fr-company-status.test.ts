/**
 * A Slovak, Latvian or French company in bankruptcy or liquidation must not
 * read as a plain active company, in the tool or in the risk narrative that
 * KYB Complete and Invoice Verify sell.
 *
 * Before: slovak-company-data ignored `legalStatuses` and read "active" from
 * open dates; latvian-company-data read "Reģistrēts" and never looked at the
 * insolvency, liquidation and suspension datasets or at an administrator among the officers; the narrative counted French gazette notices and an
 * "unknown" legal status as passed checks.
 *
 * Codes, labels, proceeding forms and notice names are the ones the three
 * sources sent on 2026-12-23; company names and dates are made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import type { CapabilityExecutor, CapabilityInput } from "./index.js";

// A model that calls everything a pass. The narrative reaches it only with a key set.
const { messageCreate } = vi.hoisted(() => ({
  messageCreate: vi.fn(async () => ({
    stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 },
    content: [{ type: "text", text: JSON.stringify({
      risk_level: "none", risk_score: 0, summary: "All automated checks passed.", flags: [],
      passed_checks: ["french company data", "french insolvency check", "fr bodacc lookup"],
    }) }],
  })),
}));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create: messageCreate }; } }));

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
/** The narrative. Without a model key it is the rule-based one. */
async function narrative(checks: Record<string, unknown>, context: string, key = "") {
  vi.stubEnv("ANTHROPIC_API_KEY", key);
  return (await run("risk-narrative-generate", { check_results: checks, context })).output;
}

beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("no network in tests"); })); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); messageCreate.mockClear(); });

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
  /** The three datasets, with the column that holds the company and the size read on 2026-12-23. */
  const DATASETS = {
    insolvency: { id: "8065ad80-1a4d-4afb-b1d1-d93b9a62b1cc", company: "debtor_registration_number", size: 18_101 },
    liquidation: { id: "59e7ec49-f1c6-4410-8ee6-e7737ac5eaee", company: "legal_entity_registration_number", size: 9_623 },
    suspension: { id: "1a077ff6-4c4e-4cfe-b603-b7e40851e8a9", company: "legal_entity_registration_number", size: 10_659 },
  } as const;
  type Register = keyof typeof DATASETS;
  const REGISTERS = Object.keys(DATASETS) as Register[];
  const row = (extra: Record<string, unknown>) => ({
    debtor_registration_number: 49999999994, proceeding_started_on: "2026-03-01T00:00:00", proceeding_ended_on: null,
    proceeding_form: "INSOLVENCY", proceeding_resolution_type: null, ...extra,
  });
  const liquidation = (type: string | null, since = "2026-12-22", company = 49999999994) =>
    ({ legal_entity_registration_number: company, liquidation_type: type, date_from: `${since}T00:00:00` });
  const suspension = (code: string | null, since = "2026-12-20", company = 49999999994) =>
    ({ legal_entity_registration_number: company, suspension_code: code, date_from: `${since}T00:00:00` });
  type Answer = unknown[] | ((init?: RequestInit) => Response | Promise<Response>);
  const size = (total: unknown) => () => json({ success: true, result: { records: [], total } });
  type Sizes = Partial<Record<Register | "officers", () => Response>>;
  const officer = (position: string, body = "", company = 49999999994) =>
    ({ at_legal_entity_registration_number: company, position, governing_body: body, name: "Piemērs Jānis", entity_type: "NATURAL_PERSON" });
  const BOARD = [officer("BOARD_MEMBER", "EXECUTIVE_BOARD")];
  /** What each register answers for the company; a register left out lists nothing. */
  async function registers(answers: Partial<Record<Register, Answer>>, company: Record<string, unknown> = {}, sizes: Sizes = {}, officers: Answer = BOARD) {
    const fetchMock = vi.fn(async (raw: string, init?: RequestInit) => {
      const url = decodeURIComponent(String(raw));
      const register = REGISTERS.find((r) => url.includes(DATASETS[r].id));
      if (register && !url.includes("filters=")) return (sizes[register] ?? size(DATASETS[register].size))();
      if (register) {
        expect(url).toContain(`{"${DATASETS[register].company}":49999999994}`);
        const answer = answers[register] ?? [];
        return Array.isArray(answer) ? json({ success: true, result: { records: answer, total: answer.length } }) : answer(init);
      }
      if (url.includes("e665114a")) {
        if (!url.includes("filters=")) return (sizes.officers ?? size(283_770))();
        return Array.isArray(officers) ? json({ success: true, result: { records: officers, total: officers.length } }) : officers(init);
      }
      return json({ success: true, result: { records: [{ regcode: 49999999994, name: "SIA Piemērs", type: "SIA", registered: "2010-01-01T00:00:00", ...company }] } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await run("latvian-company-data", { reg_number: "49999999994" });
    return { ...result, calls: fetchMock.mock.calls.map(([u]) => decodeURIComponent(String(u))) };
  }
  const lookup = (insolvency: Answer, company?: Record<string, unknown>, datasetSize?: () => Response) =>
    registers({ insolvency }, company, datasetSize ? { insolvency: datasetSize } : {});

  it.each([
    ["INSOLVENCY", "bankrupt"],
    ["LEGAL_PROTECTION", "restructuring"],
  ])("an open %s proceeding reads %s", async (form, status) => {
    const { output, calls } = await lookup([row({ proceeding_form: form })]);
    expect(output).toMatchObject({
      status, status_reason: null, registration_status: "Reģistrēts", legal_situation: form,
      legal_situation_since: "2026-03-01", insolvency_register_unavailable: false,
      register_entries: [{ register: "insolvency", type: form, since: "2026-03-01" }],
    });
    // For each of the three datasets and the officers the lookup and the size; plus the company.
    for (const { id } of Object.values(DATASETS)) expect(calls.filter((url) => url.includes(id))).toHaveLength(2);
    expect(calls).toHaveLength(9);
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
    ["more proceedings than were read", () => json({ success: true, result: { records: [row({ proceeding_ended_on: "2020-01-01T00:00:00" })], total: 2 } }), /more entries for this company than were read/],
    ["a proceeding without a form", [row({ proceeding_form: null })], /does not settle/],
  ])("%s: unknown, and the insolvency check does not count as done", async (_label, answer, reason) => {
    for (const company of [{}, { terminated: "2024-01-01T00:00:00" }]) {
      const { output } = await lookup(answer, company);
      expect(output).toMatchObject({ status: "terminated" in company ? "Likvidēts" : "unknown", legal_situation: null, insolvency_register_unavailable: true });
      if (!("terminated" in company)) expect(output.status_reason).toMatch(reason);
    }
  });

  // Half of the rows are missing: "no entry" then says nothing about the company.
  it.each<[Register | "officers", number]>([["insolvency", 8_999], ["liquidation", 4_799], ["suspension", 5_299], ["officers", 139_999]])(
    "a partly loaded %s dataset (%i rows) is no answer", async (dataset, rows) => {
      const { output } = await registers({}, {}, { [dataset]: size(rows) });
      const flag = dataset === "officers" ? "officers_unavailable" : `${dataset}_register_unavailable`;
      expect(output).toMatchObject({ status: "unknown", status_reason: expect.stringMatching(/was not reached/), [flag]: true });
      expect((await registers({}, {}, { [dataset]: size(rows + 1) })).output).toMatchObject({ status: "Reģistrēts", [flag]: false });
    });

  it.each<[string, () => Response]>([
    ["is empty", size(0)],
    ["does not give its size", size(undefined)],
    ["does not answer the size question", () => json({}, 503)],
  ])("an insolvency dataset that %s never reads Reģistrēts", async (_label, datasetSize) => {
    expect((await lookup([], {}, datasetSize)).output).toMatchObject({ status: "unknown", insolvency_register_unavailable: true });
  });

  it.each(REGISTERS)("a silent %s register gets 10 seconds, no more and no less", async (register) => {
    vi.useFakeTimers();
    try {
      vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(new DOMException("timed out", "TimeoutError")), ms);
        return controller.signal;
      });
      let done = false;
      const hanging = (init?: RequestInit) => new Promise<Response>((_, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)));
      const pending = registers({ [register]: hanging }).then((r) => { done = true; return r; });
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(9), { timeout: 60_000, interval: 0 });
      await vi.advanceTimersByTimeAsync(9_900);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      expect((await pending).output).toMatchObject({ status: "unknown", [`${register}_register_unavailable`]: true });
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

  it("the provenance names the three datasets, their licence and their publisher, and which one did not answer", async () => {
    const { provenance } = await registers({ liquidation: () => json({}, 503) });
    expect(provenance).toMatchObject({ license: "CC0 1.0", attribution: expect.stringContaining("Uzņēmumu reģistrs"), insolvency_source_url: "https://data.gov.lv/dati/lv/dataset/maksatnespejas-procesi" });
    expect(provenance.source_note).toContain("dataset/maksatnespejas-procesi, ");
    expect(provenance.source_note).toContain("dataset/liquidations (no usable answer on this call), ");
    expect(provenance.source_note).toContain("dataset/suspensions-prohibitions.");
    expect((await lookup(() => json({}, 503))).provenance.insolvency_source_url).toBeNull();
  });

  // The officers can say more than the three datasets, as for 172 registered companies on 2026-12-23.
  const statusCheck = async (output: Record<string, unknown>) => {
    const { runCompanyStatusCheck } = await import("../lib/company-status/compose.js");
    const { output: status } = await runCompanyStatusCheck({ country: "LV", identifier: "49999999994" }, {
      getExecutor: () => async () => ({ output, provenance: { source: "data.gov.lv", fetched_at: "2026-12-23T00:00:00Z" } }),
      isCircuitOpen: async () => false, now: () => new Date("2026-12-23T00:00:00Z"),
    } as never);
    return status as Record<string, any>;
  };
  const unreachable = /officers register was not reached/;

  it.each<[string, string, Answer, RegExp]>([
    ["an administrator", "SIA", [officer("ADMINISTRATOR")], /names an administrator .* lists no open insolvency proceeding/],
    ["an administrator of a joint-stock company", "AS", [officer("ADMINISTRATOR")], /names an administrator/],
    ["an administrator without a name", "SIA", [{ ...officer("ADMINISTRATOR"), name: null }], /names an administrator/],
    ["an administrator next to a board", "SIA", [...BOARD, officer("ADMINISTRATOR")], /names an administrator/],
    ["a liquidator", "SIA", [officer("LIQUIDATOR")], /names a liquidator .* lists no current liquidation/],
    ["a liquidator's representative", "SIA", [officer("REPRESENTATIVE_OF_THE_LIQUIDATOR")], /names a liquidator/],
    ["a liquidation committee", "BDR", [officer("MEMBER", "LIQUIDATION_COMMITTEE")], /names a liquidator/],
    ["a joint-stock company with an officer but no board", "AS", [officer("")], /lists no management board/],
    ["a joint-stock company without officers", "AS", [], /lists no management board/],
    ["a European company without officers", "SE", [], /lists no management board/],
    ["officers: HTTP 503", "SIA", () => json({}, 503), unreachable],
    ["officers: success=false", "SIA", () => json({ success: false }), unreachable],
    ["officers: no list", "SIA", () => json({ success: true, result: { total: 0 } }), unreachable],
    ["officers: a total without rows", "SIA", () => json({ success: true, result: { records: [], total: 1 } }), unreachable],
    ["officers: no rows and no total", "SIA", () => json({ success: true, result: { records: [] } }), unreachable],
    ["officers: another company's", "SIA", [officer("BOARD_MEMBER", "EXECUTIVE_BOARD", 40000000002)], unreachable],
    ["officers: no position column", "SIA", [{ ...BOARD[0], position: undefined, job: "ADMINISTRATOR" }].map(({ position: _, ...rest }) => rest), unreachable],
    ["officers: no governing_body column", "AS", [{ ...BOARD[0] }].map(({ governing_body: _, ...rest }) => rest), unreachable],
    ["officers: a time-out", "SIA", () => { throw new DOMException("timed out", "TimeoutError"); }, unreachable],
  ])("%s (%s) and nothing in the three datasets: never registered, never clean", async (_label, type, officers, reason) => {
    const { output } = await registers({}, { type }, {}, officers);
    expect(output).toMatchObject({
      status: "unknown", registration_status: "Reģistrēts", status_reason: expect.stringMatching(reason),
      insolvency_unconfirmed_reason: expect.stringMatching(reason), register_entries: [], officers_unavailable: reason === unreachable,
    });
    const check = await statusCheck(output);
    expect(check).toMatchObject({ status: "unknown", insolvency: { checked: false, reason: expect.stringMatching(reason) } });
    expect(check.insolvency).not.toHaveProperty("notices_found");
    for (const context of CONTEXTS) {
      const result = await narrative({ "latvian-company-data": output }, context);
      expect(result.passed_checks).toEqual([]);
      expect(result.flags[0].finding).toMatch(/^Legal status not checked/);
      expect(result.risk_level).toBe("medium");
      expect(result.summary).not.toMatch(/passed|No risk indicators/);
    }
  });

  // How an ended insolvency (`proceeding_resolution_type`) left the company.
  const ended = (outcome: string | null, extra: Record<string, unknown> = {}) =>
    row({ proceeding_ended_on: "2015-06-01T00:00:00", proceeding_resolution_type: outcome, ...extra });
  const NOTHING_LEFT = [["M06", "bankruptcy procedure completed"], ["M08", "ended for lack of assets"], ["M09", "plan for paying the creditors carried out"]];

  it.each(NOTHING_LEFT)("an insolvency that ended with %s (%s) and no board: never registered, never clean", async (outcome, words) => {
    for (const officers of [[], [officer("AUTHORISED_REPRESENTATIVE")]]) {
      const reason = `ended (2015-06-01, ${outcome}: ${words}) and no management board`;
      // An earlier or later proceeding with another end does not hide it.
      const { output } = await registers({ insolvency: [ended("M01", { proceeding_ended_on: "2010-01-01T00:00:00" }), ended(outcome)] }, {}, {}, officers);
      expect(output).toMatchObject({
        status: "unknown", registration_status: "Reģistrēts", status_reason: expect.stringContaining(reason),
        insolvency_unconfirmed_reason: expect.stringContaining(reason), register_entries: [], insolvency_register_unavailable: false,
      });
      const check = await statusCheck(output);
      expect(check).toMatchObject({ status: "unknown", status_reason: expect.stringContaining(reason), insolvency: { checked: false, reason: expect.stringContaining(reason) } });
      expect(check.insolvency).not.toHaveProperty("notices_found");
    }
  });

  it.each<[string, unknown[], Answer]>([
    ...NOTHING_LEFT.map(([outcome]): [string, unknown[], Answer] => [`${outcome}, with a board again`, [ended(outcome)], BOARD]),
    ...["M01", "M02", "M03", "M04", "M07", "M10", null].map((outcome): [string, unknown[], Answer] => [`${outcome}, no officers`, [ended(outcome)], []]),
    ["a legal protection that ended, no officers", [ended("M09", { proceeding_form: "LEGAL_PROTECTION" })], []],
  ])("an ended proceeding that leaves a going company (%s) stays registered", async (_label, rows, officers) => {
    const { output } = await registers({ insolvency: rows }, {}, {}, officers);
    expect(output).toMatchObject({ status: "Reģistrēts", status_reason: null, insolvency_unconfirmed_reason: null });
    expect(await statusCheck(output)).toMatchObject({ status: "active", insolvency: { checked: true, notices_found: 0 } });
  });

  it.each([["is empty", size(0)], ["does not answer", () => json({}, 503)]])("no officers while the officers dataset %s: not reached, not clean", async (_label, officersSize) => {
    const { output } = await registers({}, {}, { officers: officersSize }, []);
    expect(output).toMatchObject({ status: "unknown", status_reason: expect.stringMatching(unreachable), legal_representatives: null, officers_unavailable: true });
  });

  it.each<[string, string, Answer]>([
    ["a board", "SIA", BOARD],
    ["a board", "AS", BOARD],
    ["no officers, like 1,942 registered companies of this form", "SIA", []],
    ["the owner", "IK", [officer("OWNER")]],
    ["the trustee of an estate", "ZEM", [officer("ESTATE_TRUSTEE")]],
  ])("%s (%s): registered, and insolvency counts as checked", async (_label, type, officers) => {
    const { output } = await registers({}, { type }, {}, officers);
    expect(output).toMatchObject({ status: "Reģistrēts", status_reason: null, insolvency_unconfirmed_reason: null });
    expect(await statusCheck(output)).toMatchObject({ status: "active", insolvency: { checked: true, notices_found: 0 } });
  });

  it.each<[string, Partial<Record<Register, Answer>>, Answer, string, boolean]>([
    ["an administrator in an open insolvency", { insolvency: [row({})] }, [officer("ADMINISTRATOR")], "bankrupt", true],
    ["an open insolvency, officers not reached", { insolvency: [row({})] }, () => json({}, 503), "bankrupt", true],
    ["a liquidator in a listed liquidation", { liquidation: [liquidation("LIQUIDATION")] }, [officer("LIQUIDATOR")], "liquidation", true],
    ["an administrator in a listed liquidation", { liquidation: [liquidation("LIQUIDATION")] }, [officer("ADMINISTRATOR")], "liquidation", false],
    ["an administrator, only a suspension listed", { suspension: [suspension("ACTIVITY_SUSPENDED")] }, [officer("ADMINISTRATOR")], "suspended", false],
    ["a liquidation, officers not reached", { liquidation: [liquidation("LIQUIDATION")] }, () => json({}, 503), "liquidation", false],
  ])("%s: the entry decides the status", async (_label, answers, officers, status, checked) => {
    const { output } = await registers(answers, {}, {}, officers);
    expect(output).toMatchObject({ status, status_reason: null });
    expect((await statusCheck(output)).insolvency.checked).toBe(checked);
  });

  it("both reasons are given when a dataset and the officers were not reached", async () => {
    const { output } = await registers({ liquidation: () => json({}, 503) }, {}, {}, () => json({}, 503));
    expect(output.status_reason).toMatch(/liquidation register was not reached.*officers register was not reached/);
  });

  it("a removed company is not judged by its officers", async () => {
    const { output } = await registers({}, { type: "AS", terminated: "2024-01-01T00:00:00" }, {}, []);
    expect(output).toMatchObject({ status: "Likvidēts", status_reason: null, insolvency_unconfirmed_reason: null });
  });

  // Every type in the two datasets on 2026-12-23.
  it.each([
    ["LIQUIDATION", "liquidation"],
    ["ACTIVITY_TERMINATED", "liquidation"],
    ["ACTIVITY_TERMINATED_BY_COURT", "liquidation"],
    ["NON_REREGISTRATION", "liquidation"],
    ["REFORM_OF_POLITICAL_PARTIES", "liquidation"],
    ["REFORM_OF_ASSOCIATIONS", "liquidation"],
    ["ECONOMIC_ACTIVITY_SUSPENDED", "suspended"],
    ["ACTIVITY_SUSPENDED", "suspended"],
    ["PROHIBITION_ON_PUBLIC_ACTIVITY", "suspended"],
  ])("a company still registered with a current %s entry reads %s, never Reģistrēts", async (type, status) => {
    const [register, entry] = status === "liquidation" ? ["liquidation", liquidation(type)] : ["suspension", suspension(type)];
    const { output } = await registers({ [register as string]: [entry] });
    const since = status === "liquidation" ? "2026-12-22" : "2026-12-20";
    expect(output).toMatchObject({
      status, status_reason: null, registration_status: "Reģistrēts", legal_situation: type, legal_situation_since: since,
      register_entries: [{ register, type, since }],
      insolvency_register_unavailable: false, liquidation_register_unavailable: false, suspension_register_unavailable: false,
    });
    const { normaliseStatus } = await import("../lib/company-status/normalise.js");
    expect(normaliseStatus("latvian-company-data", output.status).status).toBe(status === "liquidation" ? "in_liquidation" : "inactive");
    for (const context of CONTEXTS) {
      const result = await narrative({ "latvian-company-data": output }, context);
      expect(result.passed_checks).toEqual([]);
      expect(result.risk_level).toBe("high");
      expect(result.flags).toEqual([expect.objectContaining({ severity: "high", finding: expect.stringMatching(status === "liquidation" ? /in liquidation/ : /suspended/) })]);
    }
  });

  it.each<[string, Partial<Record<Register, Answer>>, string, string, number]>([
    ["insolvency outranks liquidation and suspension", { insolvency: [row({})], liquidation: [liquidation("LIQUIDATION")], suspension: [suspension("ACTIVITY_SUSPENDED")] }, "bankrupt", "INSOLVENCY", 3],
    ["an ended insolvency does not hide a liquidation", { insolvency: [row({ proceeding_ended_on: "2026-05-01T00:00:00" })], liquidation: [liquidation("LIQUIDATION")] }, "liquidation", "LIQUIDATION", 1],
    ["liquidation outranks legal protection, which stays listed", { insolvency: [row({ proceeding_form: "LEGAL_PROTECTION" })], liquidation: [liquidation("LIQUIDATION")] }, "liquidation", "LIQUIDATION", 2],
    ["the newest of two liquidation entries is named", { liquidation: [liquidation("ACTIVITY_TERMINATED", "2025-01-01"), liquidation("LIQUIDATION", "2025-06-01")] }, "liquidation", "LIQUIDATION", 2],
    ["a definite entry outranks an unlisted one", { insolvency: [row({ proceeding_form: "SOMETHING_NEW" })], suspension: [suspension("ACTIVITY_SUSPENDED")] }, "suspended", "ACTIVITY_SUSPENDED", 2],
  ])("%s", async (_label, answers, status, type, entries) => {
    const { output } = await registers(answers);
    expect(output).toMatchObject({ status, status_reason: null, legal_situation: type });
    expect(output.register_entries).toHaveLength(entries);
  });

  it("the two datasets list current entries only: once an entry is gone, the company reads Reģistrēts again", async () => {
    expect((await registers({ liquidation: [liquidation("LIQUIDATION")] })).output.status).toBe("liquidation");
    expect((await registers({ liquidation: [] })).output).toMatchObject({ status: "Reģistrēts", status_reason: null, register_entries: [] });
  });

  const entry = { liquidation, suspension };
  describe.each(["liquidation", "suspension"] as const)("the %s register", (register) => {
    const flag = `${register}_register_unavailable`;
    const other = register === "liquidation" ? "suspension_register_unavailable" : "liquidation_register_unavailable";

    it("a type it adds later reads unknown, and is named", async () => {
      const { output } = await registers({ [register]: [entry[register]("SOMETHING_NEW")] });
      expect(output).toMatchObject({ status: "unknown", status_reason: expect.stringMatching(/does not settle/), legal_situation: "SOMETHING_NEW", [flag]: false });
    });

    it.each<[string, Answer]>([
      ["HTTP 503", () => json({}, 503)],
      ["records without a total", () => json({ success: true, result: { records: [] } })],
      ["a total without records", () => json({ success: true, result: { records: [], total: 1 } })],
      ["a time-out", () => { throw new DOMException("timed out", "TimeoutError"); }],
      ["an answer without records", () => json({ success: false })],
      ["another company's entry", [entry[register]("LIQUIDATION", "2026-12-22", 40000000002)]],
    ])("%s: the status is unknown and says the register was not reached", async (_label, answer) => {
      const { output } = await registers({ [register]: answer });
      expect(output).toMatchObject({
        status: "unknown", registration_status: "Reģistrēts", legal_situation: null,
        status_reason: expect.stringContaining(`The Latvian ${register} register was not reached`),
        [flag]: true, [other]: false, insolvency_register_unavailable: false,
      });
      expect((await narrative({ "latvian-company-data": output }, "kyb")).passed_checks).toEqual([]);
    });

    it.each<[string, () => Response]>([
      ["is empty", size(0)],
      ["does not give its size", size(undefined)],
      ["does not answer the size question", () => json({}, 503)],
    ])("a dataset that %s never reads Reģistrēts", async (_label, datasetSize) => {
      expect((await registers({}, {}, { [register]: datasetSize })).output).toMatchObject({ status: "unknown", [flag]: true });
    });

    it("an entry without a type reads unknown", async () => {
      expect((await registers({ [register]: [entry[register](null)] })).output).toMatchObject({ status: "unknown", legal_situation: null, register_entries: [], [flag]: true });
    });

    it("a known entry stands when more were listed than read", async () => {
      const type = register === "liquidation" ? "LIQUIDATION" : "ACTIVITY_SUSPENDED";
      const { output } = await registers({ [register]: () => json({ success: true, result: { records: [entry[register](type)], total: 2 } }) });
      expect(output).toMatchObject({ status: register === "liquidation" ? "liquidation" : "suspended", [flag]: false });
    });
  });

  it("a finding stands when the other registers are down, and they are marked", async () => {
    const down = () => json({}, 503);
    const { output } = await registers({ insolvency: down, liquidation: [liquidation("LIQUIDATION")], suspension: down });
    expect(output).toMatchObject({ status: "liquidation", status_reason: null, insolvency_register_unavailable: true, liquidation_register_unavailable: false, suspension_register_unavailable: true });
  });

  it("with all three down the reason names each of them", async () => {
    const down = () => json({}, 503);
    const { output } = await registers({ insolvency: down, liquidation: down, suspension: down });
    expect(output.status).toBe("unknown");
    for (const register of REGISTERS) expect(output.status_reason).toContain(`${register} register was not reached`);
  });

  it("a removed company keeps its removal status whatever the other registers say", async () => {
    const { output } = await registers({ liquidation: [liquidation("LIQUIDATION")] }, { terminated: "2026-12-23T00:00:00" });
    expect(output).toMatchObject({ status: "Likvidēts", status_reason: null });
  });

  it("only the columns the status needs are requested", async () => {
    const { calls } = await registers({});
    const requested = calls.filter((url) => url.includes("fields=")).map((url) => new URL(url).searchParams.get("fields"));
    expect(requested.sort()).toEqual([
      "debtor_registration_number,proceeding_form,proceeding_started_on,proceeding_ended_on,proceeding_resolution_type",
      "legal_entity_registration_number,liquidation_type,date_from",
      "legal_entity_registration_number,suspension_code,date_from",
    ]);
  });

  it("the manifest explains every status word, every type and every flag", () => {
    const { properties } = manifest("latvian-company-data").output_schema;
    for (const word of ["Reģistrēts", "bankrupt", "liquidation", "restructuring", "suspended", "Likvidēts", "Slēgts", "unknown"]) expect(properties.status.description).toContain(word);
    for (const type of ["INSOLVENCY", "LEGAL_PROTECTION", "LIQUIDATION", "ACTIVITY_TERMINATED", "ECONOMIC_ACTIVITY_SUSPENDED", "ACTIVITY_SUSPENDED"]) expect(properties.legal_situation.description).toContain(type);
    for (const register of REGISTERS) expect(properties[`${register}_register_unavailable`].type).toBe("boolean");
  });

  it.each(CONTEXTS)("the %s narrative does not pass a company in insolvency", async (context) => {
    const result = await narrative({ "latvian-company-data": (await lookup([row({})])).output }, context);
    expect(result.passed_checks).toEqual([]);
    expect(result.flags).toEqual([expect.objectContaining({ severity: "high", finding: expect.stringContaining("bankrupt") })]);
  });
});

// ─── France ──────────────────────────────────────────────────────────────────

describe("french-company-data", () => {
  it.each([["A", "active", /does not show insolvency proceedings; use french-insolvency-check/], ["C", "closed", null]])(
    "state %s reads %s, and only an active status carries the note", async (state, status, note) => {
      vi.stubGlobal("fetch", vi.fn(async () => json({ results: [{ siren: "999999998", nom_complet: "EXEMPLE SARL", etat_administratif: state }] })));
      const { output } = await run("french-company-data", { siren: "999999998" });
      expect(output).toMatchObject({ status, status_note: note && expect.stringMatching(note) });
    });
});

describe("French insolvency notices in the narrative", () => {
  type Row = [date: string, famille: string, nature: string, type?: string, extra?: { typeavis_lib?: string; complementJugement?: string }];
  async function both(rows: Row[], input: CapabilityInput = { siren: "999999998" }) {
    const results = rows.map(([dateparution, famille, nature, type = "initial", { typeavis_lib = "Avis initial", complementJugement } = {}], i) => ({
      id: `B${i}`, dateparution, commercant: "EXEMPLE SARL", registre: ["999 999 998", "999999998"],
      familleavis: "collective", familleavis_lib: "Procédures collectives", typeavis_lib, jugement: JSON.stringify({ famille, nature, type, complementJugement }),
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
  const PAID = (typeavis_lib: string, complementJugement?: string): Row =>
    ["2026-01-01", "Jugement de clôture", "Jugement de clôture pour extinction du passif", "initial", { typeavis_lib, complementJugement }];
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
    ["proceedings brought to an end", [["2026-01-01", "Jugement de clôture", "Jugement mettant fin à la procédure de redressement judiciaire"], OPENED], "medium", /does not settle/],
    ["a withdrawn closing that still calls itself initial", [PAID("Avis d’annulation"), OPENED], "medium", /does not settle/],
    ["filed as debts paid, but the text says the assets fell short", [PAID("Avis initial", "Jugement prononçant la clôture pour insuffisance d'actif"), OPENED], "medium", /does not settle/],
    ["a correction to debts paid", [PAID("Avis rectificatif", "Jugement rectifiant une erreur matérielle, prononçant la clôture pour extinction du passif en lieu et place d'une clôture pour insuffisance d'actif"), OPENED], null, null],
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

  // The model answers "none, all passed" to whatever it is sent.
  it.each(cases.filter(([, , severity]) => severity))("with a model key, %s is still a finding and never reaches the model", async (_label, rows, severity, wording) => {
    const answers = await both(rows);
    for (const slug of ["french-insolvency-check", "fr-bodacc-lookup"] as const) {
      for (const context of CONTEXTS) {
        const result = await narrative({ "french-company-data": { company_name: "EXEMPLE", status: "active" }, [slug]: answers[slug].output }, context, "test");
        expect(messageCreate, slug).not.toHaveBeenCalled();
        expect(result.risk_level, slug).toBe(severity === "high" ? "high" : "medium");
        expect(result.passed_checks, slug).toEqual(["french company data"]);
        expect(result.flags, slug).toEqual([expect.objectContaining({ source_check: slug, severity, finding: expect.stringMatching(wording!) })]);
      }
    }
  });

  it("with a model key, notices found by name only never reach the model either", async () => {
    const answers = await both([OPENED], { company_name: "EXEMPLE" });
    const result = await narrative({ "french-insolvency-check": answers["french-insolvency-check"].output }, "kyb", "test");
    expect(messageCreate).not.toHaveBeenCalled();
    expect(result).toMatchObject({ risk_level: "medium", passed_checks: [] });
  });

  it("a clean gazette answer and a failed gazette step go to the model as before", async () => {
    const answers = await both([]);
    for (const gazette of [answers["fr-bodacc-lookup"].output, { error: "BODACC API returned HTTP 503" }, { skipped: true }]) {
      messageCreate.mockClear();
      await narrative({ "french-company-data": { company_name: "EXEMPLE", status: "active" }, "fr-bodacc-lookup": gazette }, "kyb", "test");
      expect(messageCreate).toHaveBeenCalledTimes(1);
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
      await expect(run(slug, { siren: "999999998" }), slug).rejects.toThrow(/without a usable list of notices/);
    }
  });

  it("notices found by name only are not stated as this company's", async () => {
    const answers = await both([OPENED], { company_name: "EXEMPLE" });
    const result = await narrative({ "french-insolvency-check": answers["french-insolvency-check"].output }, "kyb");
    expect(result.flags).toEqual([expect.objectContaining({ severity: "medium", finding: expect.stringContaining("may concern another company") })]);
  });

  it("a 14-digit SIRET is looked up by its SIREN, and other lengths are refused", async () => {
    const { calls, ...answers } = await both([OPENED], { siren: "999 999 998 00012" });
    expect(answers["french-insolvency-check"].output.query.siren).toBe("999999998");
    for (const url of calls) expect(url).not.toContain("99999999800012");
    await expect(run("french-insolvency-check", { siren: "9999999980" })).rejects.toThrow(/9 digits/);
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
