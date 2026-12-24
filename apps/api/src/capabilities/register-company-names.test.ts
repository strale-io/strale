/**
 * Norway, Estonia, Switzerland, the United States and Denmark: a company is
 * answered for by name only when exactly one has the name. The registers are
 * made-up answers in the shapes their documentation gives; no request leaves.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const model = vi.hoisted(() => ({ reply: "", asked: 0 }));
vi.mock("@anthropic-ai/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@anthropic-ai/sdk")>()),
  default: class {
    messages = {
      create: async () => {
        model.asked += 1;
        return { content: [{ type: "text", text: model.reply }] };
      },
    };
  },
}));
vi.mock("../db/index.js", () => ({ getDb: () => { throw new Error("no database in this test"); } }));

import "./danish-company-data.js";
import "./estonian-company-data.js";
import "./no-bankruptcy-check.js";
import "./norwegian-company-data.js";
import "./providers/swiss-company-data.js";
import "./swiss-company-data.js";
import "./us-company-data.js";
import { getDirectExecutor } from "./index.js";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { isCapabilityRefusal, type CapabilityRefusalError } from "../lib/capability-refusal.js";
import { executeWithFallback, getChain } from "../lib/data-provider.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { _resetSecTickerMapCacheForTests } from "../lib/sec-ticker-map.js";

type Reply = { status?: number; body: unknown };
let requests: Array<{ url: URL; body: Record<string, unknown> | null }> = [];
let answer: (url: URL, body: Record<string, unknown> | null) => Reply | undefined;

beforeEach(() => {
  requests = [];
  model.reply = "NONE";
  model.asked = 0;
  answer = () => undefined;
  _resetSecTickerMapCacheForTests();
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("ZEFIX_USERNAME", "test");
  vi.stubEnv("ZEFIX_PASSWORD", "test");
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    requests.push({ url, body });
    const reply = answer(url, body);
    if (!reply) return new Response(JSON.stringify({ error: { type: "NOT_FOUND" } }), { status: 404 });
    return new Response(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body), { status: reply.status ?? 200 });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type Output = Record<string, unknown>;
const call = async (slug: string, input: Record<string, unknown>) => {
  const chain = getChain(slug);
  return (await (chain ? executeWithFallback(chain, input) : getDirectExecutor(slug)!(input))).output as Output;
};
/** The refusal of a call, which is not charged. */
async function refusal(slug: string, input: Record<string, unknown>): Promise<CapabilityRefusalError> {
  const err = await call(slug, input).then((o) => { throw new Error(`answered: ${JSON.stringify(o).slice(0, 200)}`); }, (e: unknown) => e);
  expect(isCapabilityRefusal(err), String(err)).toBe(true);
  return err as CapabilityRefusalError;
}
const failure = (slug: string, input: Record<string, unknown>) =>
  call(slug, input).then((o) => { throw new Error(`answered: ${JSON.stringify(o).slice(0, 200)}`); }, (e: unknown) => e as Error);
const idsOf = (err: CapabilityRefusalError) => (err.details?.candidates ?? []).map((c) => c.id);

// ─── Norway ────────────────────────────────────────────────────────────────
type Unit = [id: string, name: string, form?: string];
/** Brreg finds the units that hold every word; FORTLOEPENDE, the words in this order. */
function brreg(units: Unit[], over: { total?: number; inOrderTotal?: number; entity?: Output } = {}) {
  answer = (url) => {
    const id = /\/enheter\/(\d+)$/.exec(url.pathname)?.[1];
    if (id) {
      const unit = units.find((u) => u[0] === id);
      return unit && { body: { organisasjonsnummer: id, navn: unit[1], ...over.entity } };
    }
    if (url.pathname.endsWith("/roller")) return { body: { rollegrupper: [] } };
    const words = url.searchParams.get("navn")!.toLowerCase().split(/\W+/).filter(Boolean);
    const inOrder = url.searchParams.get("navnMetodeForSoek") === "FORTLOEPENDE";
    const hits = units.filter(([, name]) => (inOrder ? name.toLowerCase().includes(words.join(" ")) : words.every((w) => name.toLowerCase().includes(w))));
    const size = Number(url.searchParams.get("size"));
    const page = Number(url.searchParams.get("page") ?? 0);
    const total = (inOrder ? over.inOrderTotal : over.total) ?? hits.length;
    return {
      body: {
        ...(hits.length > 0 && { _embedded: { enheter: hits.slice(page * size, (page + 1) * size).map(([n, navn, kode = "AS"]) => ({ organisasjonsnummer: n, navn, organisasjonsform: { kode } })) } }),
        page: { size, totalElements: total, totalPages: Math.ceil(total / size), number: page },
      },
    };
  };
}

describe.each(["norwegian-company-data", "no-bankruptcy-check"])("%s by name", (slug) => {
  const NO: Unit[] = [["900000001", "FJELLTEST AS"], ["900000002", "FJELLTEST HOLDING AS"], ["900000003", "FJELLTEST 2 AS"]];

  it.each(["Fjelltest AS", "FJELLTEST", "Fjelltest A/S", "fjelltest aksjeselskap"])("answers %s, the one company with the name", async (name) => {
    brreg(NO);
    const output = await call(slug, { company_name: name });
    expect(output).toMatchObject({ org_number: "900000001", match_confidence: "exact", matched_registry_name: "FJELLTEST AS" });
    expect(model.asked).toBe(0);
  });

  it.each(["Fjelltest ASA", "Fjelltest Group AS", "Fjelltest 3 AS", "Fjell test AS"])("refuses %s, which no company is called", async (name) => {
    brreg(NO);
    await refusal(slug, { company_name: name });
    expect(requests.every(({ url }) => !/\/enheter\/\d/.test(url.pathname))).toBe(true);
  });

  it("refuses a name that two companies have, and names both", async () => {
    brreg([...NO, ["900000004", "FJELLTEST ANS", "ANS"]]);
    const err = await refusal(slug, { company_name: "Fjelltest" });
    expect(err.message).toMatch(/^Ambiguous Norwegian company name "Fjelltest": 2 companies found have it/);
    expect(idsOf(err)).toEqual(["900000001", "900000004"]);
    expect((await call(slug, { company_name: "Fjelltest ANS" })).org_number).toBe("900000004");
  });

  it("does not name a sole trader", async () => {
    brreg([["900000005", "FJELLTEST EKSEMPELPERSON", "ENK"], ["900000006", "FJELLTEST EKSEMPELPERSON AS"]]);
    const err = await refusal(slug, { company_name: "Fjelltest Eksempelperson" });
    expect(idsOf(err)).toEqual(["900000006"]);
    expect(err.message).toContain("Not listed here: 1 that is registered as a person or sole trader.");
    expect(err.message).not.toContain("900000005");
  });

  it("asks for the words in order when there are too many names, and refuses when those are too many too", async () => {
    const many: Unit[] = Array.from({ length: 100 }, (_, i) => [String(900001000 + i), `TEST ${i} FJELLTEST AS`]);
    brreg([...many, ...NO], { total: 5000, inOrderTotal: undefined });
    expect((await call(slug, { company_name: "Fjelltest AS" })).org_number).toBe("900000001");
    brreg(NO, { total: 5000, inOrderTotal: 4000 });
    const err = await refusal(slug, { company_name: "Fjelltest AS" });
    expect(err.message).toContain("one company found has it, and the register has 4000 names for this search, too many to read, so another one can have it too");
    expect(idsOf(err)).toEqual(["900000001"]);
  });

  it("reads a second page", async () => {
    const many: Unit[] = Array.from({ length: 120 }, (_, i) => [String(900001000 + i), `FJELLTEST ${i} AS`]);
    brreg([...many, ["900000009", "FJELLTEST AS"]]);
    expect((await call(slug, { company_name: "Fjelltest AS" })).org_number).toBe("900000009");
  });

  it.each([{ body: {} }, { body: { page: { totalElements: 2 }, _embedded: { enheter: [{ navn: "FJELLTEST AS" }] } } }, { body: "<html>" }, { status: 500, body: {} }])(
    "calls a malformed or failed search the register's failure: %j", async (reply) => {
      answer = () => reply;
      expect(await failure(slug, { company_name: "Fjelltest AS" })).toBeInstanceOf(UpstreamUnavailableError);
    });

  it.each(["unknown", "N/A", "2065", "Fjelltest AS", 12])("refuses %j in org_number before any read, also beside a name", async (value) => {
    brreg(NO);
    const err = await refusal(slug, { org_number: value, company_name: "Fjelltest AS" });
    expect(err.details?.field).toBe("org_number");
    expect(requests).toHaveLength(0);
    expect(model.asked).toBe(0);
  });

  it("reads a number in a name as part of the name, and a labelled one as the number", async () => {
    brreg([["900000001", "FJELLTEST 900000002 AS"], ["900000002", "ANDRE TEST AS"]]);
    expect((await call(slug, { company_name: "Fjelltest 900000002 AS" })).org_number).toBe("900000001");
    const text = slug === "norwegian-company-data" ? [{ task: "the company behind 900000002" }] : [];
    for (const input of [{ company_name: "NO 900 000 002 MVA" }, { org_number: "900000002" }, ...text]) {
      expect((await call(slug, input)).org_number).toBe("900000002");
    }
    expect((await call(slug, { org_number: "900000002" })).match_confidence).toBeUndefined();
  });

  it("reads the other number field, and ignores accents and case in a name", async () => {
    brreg(NO);
    if (slug === "norwegian-company-data") {
      expect((await call(slug, { company_number: "900000001", company_name: "Another AS" })).org_number).toBe("900000001");
      expect((await refusal(slug, { company_number: "unknown", company_name: "Fjelltest AS" })).details?.field).toBe("company_number");
    }
    answer = ((before) => (url: URL, body: Record<string, unknown> | null) => {
      if (url.searchParams.has("navn")) url.searchParams.set("navn", "fjelltest");
      return before(url, body);
    })(answer);
    expect((await call(slug, { company_name: "Fjélltest as" })).org_number).toBe("900000001");
  });

  it("refuses a number the register does not have, and fails on the record of another one", async () => {
    brreg(NO);
    expect((await refusal(slug, { org_number: "900000099" })).message).toBe("Norwegian company with org number 900000099 not found.");
    brreg(NO, { entity: { organisasjonsnummer: "900000002" } });
    expect(await failure(slug, { org_number: "900000001" })).toBeInstanceOf(UpstreamUnavailableError);
  });
});

describe.each<[slug: string, numberField: string, number: string, name: string, own: unknown[]]>([
  ["norwegian-company-data", "org_number", "900000001", "Fjelltest AS", ["NO", "Norway", "nor"]],
  ["no-bankruptcy-check", "org_number", "900000001", "Fjelltest AS", ["NO", "Norge", ""]],
  ["estonian-company-data", "registry_code", "10000018", "Näidis OÜ", ["EE", "estonia", null]],
  ["swiss-company-data", "uid", "CHE100000001", "Musterli AG", ["CH", "Switzerland", " "]],
  ["us-company-data", "cik", "320193", "Apple Inc", ["US", "USA", "United States"]],
])("%s with a country", (slug, numberField, number, name, own) => {
  beforeEach(() => {
    if (numberField === "org_number") brreg([["900000001", "FJELLTEST AS"]]);
    else if (numberField === "registry_code") ariregister([["10000018", "Näidis OÜ"]]);
    else if (numberField === "uid") zefix([["CHE100000001", "Musterli AG"]]);
    else sec([["320193", "Apple Inc.", "AAPL"]]);
  });

  it.each([{ country_code: "GB" }, { country: "Ireland" }, { jurisdiction: "se" }])("refuses a number and a name sent with %j before any read", async (country) => {
    for (const input of [{ [numberField]: number }, { company_name: name }]) {
      const err = await refusal(slug, { ...input, ...country });
      expect(err.details?.field).toBe(numberField);
      expect(err.message).toContain(`the call was sent with the country "${Object.values(country)[0]}"`);
    }
    expect(requests).toHaveLength(0);
  });

  it("answers with its own country, and without one", async () => {
    for (const country_code of own) {
      expect((await call(slug, { company_name: name, country_code })).match_confidence).toBe("exact");
      expect(await call(slug, { [numberField]: number, country: country_code })).toBeTruthy();
    }
  });
});

it("danish-company-data refuses another country before any read, and answers for a CVR number with its own", async () => {
  cvrapi({ vat: 99999993, name: "Eksempel ApS" });
  for (const input of [{ cvr_number: "99999993" }, { company_name: "Eksempel ApS" }, { task: "Eksempel ApS" }]) {
    expect((await refusal("danish-company-data", { ...input, country_code: "SE" })).message).toContain('the country "SE"');
  }
  expect(requests).toHaveLength(0);
  expect((await call("danish-company-data", { cvr_number: "99999993", country: "Denmark" })).cvr_number).toBe("99999993");
});

it("us-company-data reads a jurisdiction as a state", async () => {
  sec([["320193", "Apple Inc.", "AAPL"]]);
  for (const jurisdiction of ["DE", "CA", "US-CA", "Georgia"]) expect((await call("us-company-data", { company_name: "Apple Inc", jurisdiction })).cik).toBe("320193");
  await refusal("us-company-data", { company_name: "Apple Inc", country_code: "DE" });
});

describe("a number beside other words", () => {
  const NO_NUMBER = "999999999";
  const read = async (slug: string, input: Record<string, unknown>) => {
    requests = [];
    await call(slug, input).catch(() => undefined);
    return requests.some(({ url }) => /\/enheter\/999999999$/.test(url.pathname) || url.searchParams.get("vat") === "99999993" || url.searchParams.get("q") === "99999994");
  };

  it.each([
    NO_NUMBER, "999 999 999", "NO 999 999 999 MVA", "org.nr. 999999999", "Sample AS 999999999", "Sample AS (999999999), Oslo", "Sample AS, org nr 999 999 999, Oslo",
    "999999999 - Sample AS", "999 999 999, Sample Holding AS", "(999999999) Sample AS", "VAT no. 999999999, Sample AS", "Company number 999999999 Holding AS",
  ])("reads %s as the number", async (org_number) => {
    brreg([]);
    expect(await read("norwegian-company-data", { org_number })).toBe(true);
  });

  it.each([
    "Sample 999999999 Holding AS", "999999999 Sample AS", "Sample 999999999 Eiendom", "999999999 - Sample AS, Oslo", "999999999 - Sample AS and Other AS",
    "Sample AS account 999999999", "Sample AS order no. 999999999", "Sample AS, phone 999 999 999", "Sample 9999999991 AS",
  ])("does not read %s as the number", async (org_number) => {
    brreg([]);
    expect(await read("norwegian-company-data", { org_number })).toBe(false);
  });

  it.each([["danish-company-data", "cvr_number", "99999993", "ApS"], ["estonian-company-data", "registry_code", "99999994", "OÜ"]])(
    "%s reads its number the same way, and no day", async (slug, field, number, form) => {
      cvrapi({ vat: 99999993, name: "Eksempel ApS" });
      for (const text of [number, `Sample ${form} ${number}`, `${number} - Sample ${form}`, `Sample ${form} (${number}), Main Street 1`]) {
        expect(await read(slug, { [field]: text }), text).toBe(true);
      }
      for (const text of [`Sample ${number} Holding ${form}`, `${number} Sample ${form}`, `Sample ${form} account ${number}`, `Sample ${form} job ${number}`]) {
        expect(await read(slug, { [field]: text }), text).toBe(false);
      }
      const asked = async (text: string) => { await call(slug, { [field]: text }).catch(() => undefined); return requests.map(({ url }) => url.search).join(); };
      requests = [];
      expect(await asked(`Sample ${form} 05112024`)).not.toContain("=05112024");
    });
});

describe("free text", () => {
  it("looks up only a name that the text holds", async () => {
    brreg([["900000001", "FJELLTEST AS"], ["900000002", "FJELLTEST HOLDING AS"]]);
    model.reply = "Fjelltest";
    expect((await call("norwegian-company-data", { task: "Who runs Fjelltest AS in Oslo?" })).org_number).toBe("900000001");
    await refusal("norwegian-company-data", { task: "Who runs Fjelltest Eiendom in Oslo?" });
    model.reply = "Dovretest AS";
    await refusal("norwegian-company-data", { task: "Who runs Fjelltest AS in Oslo?" });
  });

  it.each(["unknown", "2065", "n/a"])("refuses %s without asking the model", async (task) => {
    await refusal("norwegian-company-data", { task });
    await refusal("estonian-company-data", { task });
    await refusal("danish-company-data", { task });
    await refusal("us-company-data", { company: task === "2065" ? "XX2065" : task });
    expect(model.asked).toBe(0);
  });
});

// ─── Estonia ───────────────────────────────────────────────────────────────
/** The register's search: ten entries at most that hold the text, or have the code. */
function ariregister(entries: Array<[code: string, name: string, legalForm?: number]>) {
  answer = (url) => {
    const q = url.searchParams.get("q")!.toLowerCase();
    return {
      body: {
        status: "OK",
        data: entries.filter(([code, name]) => code === q || name.toLowerCase().includes(q)).slice(0, 10)
          .map(([code, name, form = 5]) => ({ reg_code: Number(code), name, legal_form: form, status: "R" })),
      },
    };
  };
}

describe("estonian-company-data by name", () => {
  const slug = "estonian-company-data";
  const EE: Array<[string, string, number?]> = [["10000018", "Näidis OÜ"], ["10000024", "Näidis Holding OÜ"], ["10000030", "OÜ Proovik"]];

  it.each([["Näidis OÜ", "10000018"], ["näidis", "10000018"], ["Näidis osaühing", "10000018"], ["Proovik OÜ", "10000030"], ["OÜ Proovik", "10000030"]])(
    "answers %s", async (company_name, registry_code) => {
      ariregister(EE);
      expect(await call(slug, { company_name })).toMatchObject({ registry_code, match_confidence: "exact" });
    });

  it.each(["Näidis AS", "Näidis Group OÜ", "Näidis 2 OÜ", "Näid OÜ"])("refuses %s", async (company_name) => {
    ariregister(EE);
    await refusal(slug, { company_name });
  });

  it("refuses two companies with the name", async () => {
    ariregister([...EE, ["10000047", "Näidis AS", 6]]);
    expect(idsOf(await refusal(slug, { company_name: "Näidis" }))).toEqual(["10000018", "10000047"]);
    expect((await call(slug, { company_name: "Näidis AS" })).registry_code).toBe("10000047");
  });

  it("does not take ten entries for all of them", async () => {
    const more = Array.from({ length: 12 }, (_, i): [string, string] => [String(10001000 + i), `Näidis ${i} KÜ`]);
    ariregister([["10000018", "Näidis OÜ"], ...more]);
    const err = await refusal(slug, { company_name: "Näidis" });
    expect(err.message).toContain("the register's search shows ten names at most and does not say how many there are, so another one can have it too");
    expect(idsOf(err)).toEqual(["10000018"]);
    // With its form it is asked again, and the list for that is short.
    ariregister([...more, ["10000018", "Näidis OÜ"]]);
    expect((await call(slug, { company_name: "Näidis OÜ" })).registry_code).toBe("10000018");
    // That list can be full too.
    ariregister([["10000018", "Näidis OÜ"], ...more.map(([code], i): [string, string] => [code, `Uus Näidis OÜ ${i}`])]);
    expect(idsOf(await refusal(slug, { company_name: "Näidis OÜ" }))).toEqual(["10000018"]);
  });

  it("does not name a sole trader", async () => {
    for (const [name, form] of [["Näidis Isik", 4], ["Näidis Isik FIE", 5]] as const) {
      ariregister([["10000018", name, form], ["10000024", "Näidis Isik Holding OÜ"]]);
      const err = await refusal(slug, { company_name: "Näidis Isik Grupp" });
      expect(err.message).not.toContain("10000018");
      expect(idsOf(err)).not.toContain("10000018");
    }
    ariregister([["10000018", "Näidis Isik", 4], ["10000024", "Näidis Isik OÜ"]]);
    expect(idsOf(await refusal(slug, { company_name: "Näidis Isik" }))).toEqual(["10000024"]);
  });

  it("refuses registry_code without a code before any read, and a code that is not there", async () => {
    ariregister(EE);
    for (const registry_code of ["unknown", "Näidis OÜ", "123"]) {
      expect((await refusal(slug, { registry_code, company_name: "Näidis OÜ" })).details?.field).toBe("registry_code");
    }
    expect(requests).toHaveLength(0);
    expect((await refusal(slug, { registry_code: "10000053" })).message).toMatch(/^No Estonian company found for registry code "10000053"/);
    answer = () => ({ body: { data: [{ reg_code: 10000018, name: "Näidis OÜ" }] } });
    expect((await refusal(slug, { registry_code: "10000053" })).message).toMatch(/^No Estonian company found/);
  });

  it.each([{}, { data: null }, { data: [{ name: "Näidis OÜ" }] }])("calls a malformed answer the register's failure: %j", async (body) => {
    answer = () => ({ body });
    expect(await failure(slug, { company_name: "Näidis OÜ" })).toBeInstanceOf(UpstreamUnavailableError);
    expect(await failure(slug, { registry_code: "10000018" })).toBeInstanceOf(UpstreamUnavailableError);
  });
});

// ─── Switzerland ───────────────────────────────────────────────────────────
const FORMS: Record<string, [uid: string, de: string, fr: string, shortDe: string, shortFr: string]> = {
  AG: ["0106", "Aktiengesellschaft", "Société anonyme", "AG", "SA"],
  GmbH: ["0107", "Gesellschaft mit beschränkter Haftung", "Société à responsabilité limitée", "GmbH", "Sàrl"],
  EU: ["0101", "Einzelunternehmen", "Entreprise individuelle", "EIU", "EI"],
};
const legalForm = (f: string) => ({ id: Number(FORMS[f][0]), uid: FORMS[f][0], name: { de: FORMS[f][1], fr: FORMS[f][2] }, shortName: { de: FORMS[f][3], fr: FORMS[f][4] } });
function zefix(companies: Array<[uid: string, name: string, form?: string, status?: string]>, most = 50) {
  const record = ([uid, name, form = "AG", status = "ACTIVE"]: (typeof companies)[number]) => ({ name, uid, ehraid: Number(uid.slice(-6)), legalForm: legalForm(form), status });
  answer = (url, body) => {
    if (url.pathname.endsWith("/legalForm")) return { body: Object.keys(FORMS).map(legalForm) };
    const byUid = /\/company\/uid\/(.+)$/.exec(url.pathname)?.[1];
    if (byUid) return { body: companies.filter(([uid]) => uid === byUid).map(record) };
    const byEhraid = /\/company\/ehraid\/(.+)$/.exec(url.pathname)?.[1];
    if (byEhraid) {
      const found = companies.find(([uid]) => uid.endsWith(byEhraid));
      return found && { body: record(found) };
    }
    const hits = companies.map(record).filter((c) => c.name.toLowerCase().startsWith(String(body!.name).toLowerCase()) && (!body!.legalFormUid || c.legalForm.uid === body!.legalFormUid));
    if (hits.length > most) return { status: 400, body: { error: { type: "RESULTLIST_TO_LARGE", message: "too many" } } };
    return hits.length > 0 ? { body: hits } : undefined;
  };
}

describe("swiss-company-data by name", () => {
  const slug = "swiss-company-data";
  const CH: Parameters<typeof zefix>[0] = [["CHE100000001", "Musterli AG"], ["CHE100000002", "Musterli Holding AG"], ["CHE100000003", "Probe Sàrl", "GmbH"]];

  it.each([["Musterli AG", "CHE100000001"], ["musterli", "CHE100000001"], ["Musterli SA", "CHE100000001"], ["Probe GmbH", "CHE100000003"], ["Probe Sarl", "CHE100000003"]])(
    "answers %s", async (company_name, uid) => {
      zefix(CH);
      expect(await call(slug, { company_name })).toMatchObject({ uid, match_confidence: "exact" });
    });

  it.each(["Musterli GmbH", "Musterli Group AG", "Muster AG", "Musterli 2 AG", "Musterli Ltd"])("refuses %s", async (company_name) => {
    zefix(CH);
    await refusal(slug, { company_name });
  });

  it("refuses two companies with the name, and says which one is cancelled", async () => {
    zefix([...CH, ["CHE100000004", "Musterli AG", "AG", "CANCELLED"]]);
    const err = await refusal(slug, { company_name: "Musterli AG" });
    expect(idsOf(err)).toEqual(["CHE100000001", "CHE100000004"]);
    expect(err.message).toContain("Musterli AG (CHE100000004, cancelled)");
  });

  it("does not name a sole trader", async () => {
    zefix([["CHE100000005", "Musterli Beispiel", "EU"], ["CHE100000006", "Musterli Beispiel AG"]]);
    const err = await refusal(slug, { company_name: "Musterli Beispiel" });
    expect(idsOf(err)).toEqual(["CHE100000006"]);
    expect(err.message).not.toContain("CHE100000005");
  });

  it("asks for the legal form when the list is too large, and refuses when none was sent", async () => {
    const many = Array.from({ length: 10 }, (_, i): [string, string, string] => [`CHE20000000${i}`, `Musterli ${i} GmbH`, "GmbH"]);
    zefix([...CH, ...many], 5);
    expect((await call(slug, { company_name: "Musterli AG" })).uid).toBe("CHE100000001");
    expect(requests.at(-1)!.body).toEqual({ name: "Musterli", legalFormUid: "0106" });
    const err = await refusal(slug, { company_name: "Musterli" });
    expect(err.message).toContain("too many names that begin like it to list them");
    // A form the register does not list, and a list for the form that is too large as well.
    expect((await refusal(slug, { company_name: "Musterli KlG" })).message).toContain("too many names that begin like it to list them");
    zefix([...CH, ...many], 1);
    expect((await refusal(slug, { company_name: "Musterli AG" })).message).toContain("too many names that begin like it to list them");
  });

  it("answers for a UID or an EHRA ID without a match confidence", async () => {
    zefix(CH);
    for (const uid of ["CHE-100.000.001", "CHE100000001", "CHE-100.000.001 MWST"]) {
      const output = await call(slug, { uid });
      expect(output.uid).toBe("CHE100000001");
      expect(output.match_confidence).toBeUndefined();
    }
  });

  it("refuses uid without a number before any read, and a number that is not there", async () => {
    zefix(CH);
    for (const input of [{ uid: "Musterli AG" }, { uid: "unknown", company_name: "Musterli AG" }, { uid: "CHE-100.000.0012" }]) {
      expect((await refusal(slug, input)).details?.field).toBe("uid");
    }
    expect(requests).toHaveLength(0);
    expect((await refusal(slug, { uid: "CHE-100.000.099" })).message).toMatch(/^No Swiss company found for "CHE100000099"/);
    expect((await refusal(slug, { uid: "999999" })).message).toMatch(/^No Swiss company found for "999999"/);
    answer = () => ({ body: [{ name: "Musterli AG", uid: "CHE100000001", ehraid: 1 }] });
    expect(isCapabilityRefusal(await failure(slug, { uid: "CHE-100.000.099" }))).toBe(false);
  });

  it.each([{ body: { companies: [] } }, { body: [{ name: "Musterli AG" }] }, { status: 500, body: { error: { type: "INTERNAL_SERVER_ERROR" } } }, { status: 401, body: {} }])(
    "calls a malformed or failed answer the register's failure: %j", async (reply) => {
      answer = () => reply;
      expect(isCapabilityRefusal(await failure(slug, { company_name: "Musterli AG" }))).toBe(false);
    });

  it("keeps the advice on accents when nothing begins like the name", async () => {
    zefix(CH);
    expect((await refusal(slug, { company_name: "Nestle" })).message).toContain("accented characters literally");
    expect((await refusal(slug, { company_name: "AG" })).message).toContain("shorter than three characters");
  });
});

// ─── United States ─────────────────────────────────────────────────────────
type Filer = [cik: string, name: string, ticker?: string];
/** SEC's ticker list, its full-text search (100 filings a page) and its records. */
function sec(listed: Filer[], filings: Filer[][] | { total: number; relation?: string; page: Filer[][] } = [], records: Record<string, string> = {}) {
  const page = Array.isArray(filings) ? filings : filings.page;
  const total = Array.isArray(filings) ? { value: page.length, relation: "eq" } : { value: filings.total, relation: filings.relation ?? "eq" };
  answer = (url) => {
    if (url.pathname.endsWith("company_tickers.json")) {
      return { body: Object.fromEntries(listed.map(([cik, title, ticker], i) => [i, { cik_str: Number(cik), title, ticker }])) };
    }
    if (url.hostname === "efts.sec.gov") {
      return {
        body: {
          hits: {
            total,
            hits: page.map((filers) => ({
              _source: {
                ciks: filers.map(([cik]) => cik.padStart(10, "0")),
                display_names: filers.map(([cik, name, ticker]) => `${name}  ${ticker ? `(${ticker})  ` : ""}(CIK ${cik.padStart(10, "0")})`),
              },
            })),
          },
        },
      };
    }
    const cik = /CIK(\d+)\.json$/.exec(url.pathname)?.[1];
    const filer = [...listed, ...page.flat()].find(([c]) => c.padStart(10, "0") === cik);
    return cik && filer ? { body: { cik: String(Number(cik)), name: records[filer[0]] ?? filer[1], tickers: filer[2] ? [filer[2]] : [] } } : undefined;
  };
}
const LISTED: Filer[] = [
  ["320193", "Apple Inc.", "AAPL"], ["1418121", "Apple Hospitality REIT, Inc.", "APLE"], ["37996", "FORD MOTOR CO", "F"],
  ["38264", "FORWARD INDUSTRIES, INC.", "FORD"], ["909494", "TUCOWS INC /PA/", "TCX"], ["315189", "DEERE & CO", "DE"],
  ["9001", "Sampleco Corp", "SMPA"], ["9002", "SAMPLECO INC", "SMPB"], ["9001", "Sampleco Corp", "SMPA-PB"], ["9003", "PROBE PLC/ADR", "PRBY"],
];
const cikOf = (output: Output) => String(output.cik).replace(/^0+/, "");

describe("us-company-data by name", () => {
  const slug = "us-company-data";

  it.each([["Apple", "320193"], ["Apple Inc", "320193"], ["Ford Motor Company", "37996"], ["Tucows Inc", "909494"], ["Deere & Company", "315189"], ["Deere", "315189"], ["Sampleco Corporation", "9001"]])(
    "answers %s from the ticker list, in both name fields and without a model", async (name, cik) => {
      sec(LISTED);
      for (const field of ["company", "company_name"]) {
        const output = await call(slug, { [field]: name });
        expect(cikOf(output)).toBe(cik);
        expect(output).toMatchObject({ searched_name: name, match_confidence: "exact", is_exact_match: true, resolution_method: "title" });
        expect(output.matched_registry_name).toBeTruthy();
      }
      expect(model.asked).toBe(0);
    });

  it("refuses two registrants with the name, and names both with their tickers", async () => {
    sec(LISTED);
    for (const input of [{ company: "Sampleco" }, { company_name: "Sampleco" }]) {
      const err = await refusal(slug, input);
      expect(err.details?.candidates).toEqual([
        { name: "Sampleco Corp", id: "0000009001", id_field: "cik", match: "exact", ticker: "SMPA" },
        { name: "SAMPLECO INC", id: "0000009002", id_field: "cik", match: "exact", ticker: "SMPB" },
      ]);
      expect(err.message.indexOf("0000009001")).toBeLessThan(err.message.indexOf("allow_low_confidence"));
    }
  });

  it.each(["Apple Corp", "Apple Holdings Inc", "Apple Hospitality", "Apple 2 Inc", "Probe PLC"])("refuses %s when no filer has the name", async (company_name) => {
    sec(LISTED, [[["1418121", "Apple Hospitality REIT, Inc.", "APLE"]]]);
    await refusal(slug, { company_name });
    expect(requests.some(({ url }) => url.pathname.includes("/submissions/"))).toBe(false);
  });

  it("answers from the filing search when every filing was read and one filer has the name", async () => {
    sec(LISTED, [[["777", "Quietco LLC"], ["778", "Quietco Holdings LLC"]], [["777", "Quietco LLC"]]]);
    expect(await call(slug, { company_name: "Quietco LLC" })).toMatchObject({ cik: "777", match_confidence: "exact", matched_registry_name: "Quietco LLC", resolution_method: "search" });
    expect(requests.some(({ url }) => url.searchParams.get("q") === '"Quietco"')).toBe(true);
  });

  it.each([{ total: 300 }, { total: 1, relation: "gte" }])("refuses, with the one found, when not every filing was read: %j", async (total) => {
    sec(LISTED, { ...total, page: [[["777", "Quietco LLC"]]] });
    const err = await refusal(slug, { company_name: "Quietco LLC" });
    expect(err.message).toContain("one company found has it, and too many filings mention it to read them all, so another one can have it too: Quietco LLC (0000000777).");
    expect(idsOf(err)).toEqual(["0000000777"]);
  });

  it("asks again with the legal form when too many filings mention the name", async () => {
    sec(LISTED, [[["777", "Quietco LLC"]]]);
    const short = answer;
    answer = (url, body) => (url.searchParams.get("q") === '"Quietco"' ? { body: { hits: { total: { value: 9000, relation: "eq" }, hits: [] } } } : short(url, body));
    expect((await call(slug, { company_name: "Quietco LLC" })).cik).toBe("777");
    await refusal(slug, { company_name: "Quietco" });
  });

  it("lets the register's own record decide over the name in an old filing", async () => {
    sec(LISTED, [[["777", "Quietco LLC"]]], { "777": "Loudco LLC" });
    await refusal(slug, { company_name: "Quietco LLC" });
    expect(await call(slug, { company_name: "Quietco LLC", allow_low_confidence: true })).toMatchObject({ company_name: "Loudco LLC", match_confidence: "low" });
  });

  it("does not name a person who is in a filing", async () => {
    sec(LISTED, [[["777", "Example Person A"], ["778", "Quietco Person A LLC"]]]);
    expect((await refusal(slug, { company_name: "Person A" })).message).not.toContain("Example Person A");
  });

  it("answers for a ticker, and does not take one in company_name for a name", async () => {
    sec(LISTED);
    expect(await call(slug, { ticker: "aapl" })).toMatchObject({ cik: "320193", resolution_method: "ticker", searched_name: "aapl", matched_registry_name: "Apple Inc." });
    expect(cikOf(await call(slug, { company: "AAPL" }))).toBe("320193");
    const err = await refusal(slug, { company_name: "FORD" });
    expect(err.message).toContain("it is the ticker of FORWARD INDUSTRIES, INC.");
    expect((await refusal(slug, { ticker: "N/A", company_name: "Apple Inc" })).details?.field).toBe("ticker");
    expect(cikOf(await call(slug, { ticker: "ZZZZ", company_name: "Apple Inc" }))).toBe("320193");
  });

  it("takes any CIK, and refuses cik without one before any read", async () => {
    sec([["12", "Oldco Inc", "OLD"], ...LISTED]);
    for (const cik of ["12", 12, "0000000012"]) expect(await call(slug, { cik })).toMatchObject({ cik: "12", match_confidence: "exact", searched_name: null, matched_registry_name: null });
    requests = [];
    for (const input of [{ cik: "unknown", company_name: "Apple Inc" }, { cik: "Apple Inc", company: "Apple" }, { cik: "n/a" }, { cik: "AB1234" }]) {
      expect((await refusal(slug, input)).details?.field).toBe("cik");
    }
    expect(requests).toHaveLength(0);
    expect(cikOf(await call(slug, { cik: "Apple Inc" }))).toBe("320193");
    expect((await refusal(slug, { cik: "5555" })).message).toBe("US company with CIK 0000005555 not found in SEC EDGAR.");
  });

  it("fails on the record of another CIK", async () => {
    answer = () => ({ body: { cik: "999", name: "Otherco Inc" } });
    expect(await failure(slug, { cik: "320193" })).toBeInstanceOf(UpstreamUnavailableError);
  });

  it("reads free text only for a name that is in it", async () => {
    sec(LISTED);
    model.reply = "Ford Motor Co";
    expect(await call(slug, { company: "look up ford motor co for me" })).toMatchObject({ cik: "37996", resolution_method: "title_in_text" });
    model.reply = "Apple";
    await refusal(slug, { company: "Info on Apple Hospitality REIT" });
    model.reply = "International Business Machines";
    await refusal(slug, { company: "tell me about the big blue one" });
  });

  it.each([{}, { hits: { hits: [] } }, { hits: { total: { value: 1 }, hits: [{ _source: { ciks: ["0000000777"] } }] } }, "<html>"])(
    "calls a malformed search the register's failure, also when a guess is allowed: %j", async (body) => {
      sec(LISTED);
      const good = answer;
      answer = (url, b) => (url.hostname === "efts.sec.gov" ? { body } : good(url, b));
      for (const allow_low_confidence of [false, true]) {
        const err = await failure(slug, { company_name: "Quietco LLC", allow_low_confidence });
        expect(isCapabilityRefusal(err), String(err)).toBe(false);
      }
    });

  it("says that the ticker list could not be read instead of that there is no company", async () => {
    sec(LISTED);
    const good = answer;
    answer = (url, b) => (url.pathname.endsWith("company_tickers.json") ? { status: 503, body: {} } : good(url, b));
    expect(await failure(slug, { company_name: "Apple Inc" })).toBeInstanceOf(UpstreamUnavailableError);
  });

  describe("allow_low_confidence", () => {
    it("still gives an exact and unique name as exact", async () => {
      sec(LISTED);
      const output = await call(slug, { company: "Apple Inc", allow_low_confidence: true });
      expect(output).toMatchObject({ cik: "320193", match_confidence: "exact", is_exact_match: true });
      expect(output).not.toHaveProperty("match_note");
      expect(output).not.toHaveProperty("other_candidates");
    });

    it("gives the likeliest company as a guess, with the others", async () => {
      sec(LISTED, [[["777", "Block, Inc.", "XYZ"]]]);
      expect(await call(slug, { company_name: "Sampleco", allow_low_confidence: true })).toMatchObject({
        cik: "9001", match_confidence: "low", is_exact_match: false, searched_name: "Sampleco", matched_registry_name: "Sampleco Corp",
        match_note: expect.stringContaining("may be another company"),
        other_candidates: [{ company_name: "SAMPLECO INC", cik: "0000009002", ticker: "SMPB" }],
      });
      expect(await call(slug, { company_name: "Apple Hospitality", allow_low_confidence: true })).toMatchObject({ cik: "1418121", match_confidence: "low", other_candidates: [] });
    });

    it("gives five others at most, and no person", async () => {
      sec(LISTED, [[["1", "Quietco Person"], ...Array.from({ length: 9 }, (_, i): Filer => [String(700 + i), `Quietco ${i} LLC`])]]);
      const output = await call(slug, { company_name: "Quietco", allow_low_confidence: true });
      expect(output.other_candidates).toHaveLength(5);
      sec(LISTED, [[["1", "Quietco Person"], ["700", "Quietco Trading LLC"]]]);
      const guess = await call(slug, { company_name: "Quietco", allow_low_confidence: true });
      expect(guess).toMatchObject({ cik: "700", other_candidates: [] });
    });

    it.each(["true", 1, "yes", null, false, {}])("counts for nothing when it is %j", async (allow_low_confidence) => {
      sec(LISTED);
      await refusal(slug, { company_name: "Sampleco", allow_low_confidence });
    });

    it("refuses when no company found holds the name, and for a placeholder", async () => {
      sec(LISTED, [[["777", "Block, Inc.", "XYZ"]]]);
      await refusal(slug, { company_name: "Stripe Inc", allow_low_confidence: true });
      await refusal(slug, { company_name: "n/a", allow_low_confidence: true });
      sec(LISTED);
      await refusal(slug, { company_name: "Stripe Inc", allow_low_confidence: true });
      expect(requests.some(({ url }) => url.pathname.includes("/submissions/"))).toBe(false);
    });
  });
});

// ─── Denmark ───────────────────────────────────────────────────────────────
/** cvrapi.dk gives one company, or an error with HTTP 200. */
function cvrapi(company: Output | null) {
  answer = (url) => {
    const vat = url.searchParams.get("vat");
    return { body: company && (!vat || vat === String(company.vat)) ? company : { error: "NOT_FOUND" } };
  };
}

describe("danish-company-data by name", () => {
  const slug = "danish-company-data";
  const DK = { vat: 99999993, name: "Eksempel ApS", companydesc: "Anpartsselskab", companycode: 80 };

  it.each([{ company_name: "Eksempel ApS" }, { name: "Eksempel" }, { cvr_number: "Eksempel ApS" }, { org_number: "Eksempel ApS" }])(
    "refuses %j with the company that was found as a candidate, and says why", async (input) => {
      cvrapi(DK);
      const err = await refusal(slug, input);
      expect(err.details).toMatchObject({ field: "cvr_number", candidates: [{ name: "Eksempel ApS", id: "99999993", id_field: "cvr_number", match: "exact" }] });
      expect(err.message).toContain("the source shows one company for a name and does not say if there are more");
      expect(model.asked).toBe(0);
    });

  it("refuses a name in free text the same way", async () => {
    cvrapi(DK);
    model.reply = "Eksempel ApS";
    expect(idsOf(await refusal(slug, { task: "look up Eksempel ApS" }))).toEqual(["99999993"]);
  });

  it("asks only for the CVR number when it found a sole trader", async () => {
    cvrapi({ vat: 99999993, name: "Eksempel Person", companydesc: "Enkeltmandsvirksomhed", companycode: 10 });
    const err = await refusal(slug, { company_name: "Eksempel" });
    expect(err.message).not.toMatch(/Person|99999993/);
    expect(JSON.stringify(err.details)).not.toMatch(/Person|99999993/);
    expect(err.message).toContain("Send 'cvr_number'");
  });

  it("answers for a CVR number, and fails on the record of another one", async () => {
    cvrapi(DK);
    for (const input of [{ cvr_number: "99999993" }, { cvr_number: 99999993 }, { company_name: "DK 99999993" }, { task: "the company behind CVR 99 99 99 93" }]) {
      expect((await call(slug, input)).cvr_number).toBe("99999993");
    }
    answer = () => ({ body: { ...DK, vat: 99999994 } });
    expect(await failure(slug, { cvr_number: "99999993" })).toBeInstanceOf(UpstreamUnavailableError);
  });

  it("refuses a number field without a number before any read, and an unknown number", async () => {
    cvrapi(DK);
    for (const input of [{ cvr_number: "unknown" }, { cvr_number: "2065" }, { company_number: "Eksempel ApS", company_name: "Eksempel ApS" }]) {
      expect((await refusal(slug, input)).details?.field).toBe("cvr_number");
    }
    expect(requests).toHaveLength(0);
    expect((await refusal(slug, { cvr_number: "99999994" })).message).toBe("No Danish company found for CVR number 99999994.");
  });
});

describe("bundles and company-status", () => {
  const steps = [...SOLUTIONS, ...buildAllKybSolutions()].flatMap((bundle) => bundle.steps.map((step) => ({ bundle, step })));

  it("never set or pass on allow_low_confidence", () => {
    expect(steps.some(({ step }) => step.capabilitySlug === "us-company-data")).toBe(true);
    for (const { bundle } of steps) expect(JSON.stringify(bundle), bundle.slug).not.toContain("allow_low_confidence");
    const lib = new URL("../lib/company-status/", import.meta.url);
    for (const file of ["compose.ts", "routing.ts"]) expect(readFileSync(new URL(file, lib), "utf8"), file).not.toContain("allow_low_confidence");
  });

  it("ask the Danish tool by number only", () => {
    const danish = steps.filter(({ step }) => step.capabilitySlug === "danish-company-data");
    expect(danish.length).toBeGreaterThan(0);
    for (const { bundle, step } of danish) expect(step.inputMap, bundle.slug).toEqual({ cvr_number: "$input.cvr_number" });
  });
});
