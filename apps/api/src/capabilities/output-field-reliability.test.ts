/**
 * Six manifests listed fields in their output schema without saying how often
 * they appear. The website then showed "Not stated", and the onboarding check
 * did not count the tool as ready. Each real tool runs here on a full and a
 * thin source record, and the published level must hold in both.
 */
import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { safeFetch, fetchRenderedHtml, llmCreate, extractJsonWithLlm } = vi.hoisted(() => ({
  safeFetch: vi.fn(), fetchRenderedHtml: vi.fn(), llmCreate: vi.fn(), extractJsonWithLlm: vi.fn(),
}));
vi.mock("../lib/safe-fetch.js", async (original) => ({ ...(await original<object>()), safeFetch }));
vi.mock("../lib/url-validator.js", async (original) => ({ ...(await original<object>()), validateUrl: vi.fn(async () => undefined) }));
vi.mock("../lib/anthropic-client.js", () => ({ createAnthropicClient: () => ({ messages: { create: llmCreate } }) }));
vi.mock("./lib/browserless-extract.js", async (original) => ({ ...(await original<object>()), fetchRenderedHtml }));
vi.mock("./lib/llm-extract.js", () => ({ extractJsonWithLlm }));

import { expectedFieldsToChecks } from "../lib/known-answer-checks.js";
import { validateResult } from "../lib/test-runner.js";
import { loadManifest } from "../test-helpers/known-answer-contract.js";
import { getExecutor } from "./index.js";
import "./providers/norwegian-company-data.js";
import "./cookie-scan.js";
import "./french-company-data.js";
import "./github-repo-analyze.js";
import "./norwegian-company-data.js";
import "./polish-company-data.js";
import "./uk-company-data.js";

type Output = Record<string, unknown>;
const levelsOf = (slug: string) => (yaml.load(
  readFileSync(new URL(`../../../../manifests/${slug}.yaml`, import.meta.url), "utf8"),
) as { output_field_reliability: Record<string, string> }).output_field_reliability;

/** Answers a request whose address holds one of the keys; anything else fails the test. */
const sources = (answers: Record<string, unknown>) => vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
  const match = Object.entries(answers).find(([part]) => String(url).includes(part));
  if (!match) throw new Error(`Unexpected request: ${url}`);
  return typeof match[1] === "function" ? match[1]() : Response.json(match[1]);
}));
const run = async (slug: string, input: Record<string, unknown>) => (await getExecutor(slug)!(input)).output as Output;

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  vi.stubEnv("COMPANIES_HOUSE_API_KEY", "test");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

const french = (dirigeants?: unknown[]) => {
  sources({ "recherche-entreprises": { results: [{ siren: "552100554", nom_complet: "EXEMPLE", etat_administratif: "A", dirigeants }] } });
  return run("french-company-data", { siren: "552100554" });
};
const british = (items?: unknown[]) => {
  sources({ "/officers": { items }, "/company/": { company_name: "EXAMPLE LTD", company_number: "00445790", company_status: "active" } });
  return run("uk-company-data", { company_number: "00445790" });
};
const norwegian = (record: Record<string, unknown>) => {
  sources({ "/roller": { rollegrupper: [] }, "/enheter/": record });
  return run("norwegian-company-data", { org_number: "923609016" });
};
const polish = (dzial1: unknown) => {
  sources({ "/OdpisPelny/": { odpis: { naglowekP: { numerKRS: "0009999999", wpis: [] }, dane: { dzial1 } } } });
  return run("polish-company-data", { krs_number: "0009999999" });
};
const cookies = (reply: string) => {
  safeFetch.mockImplementation(async (url: unknown) => new Response("", { status: String(url).endsWith("/robots.txt") ? 404 : 200 }));
  fetchRenderedHtml.mockResolvedValue(`<html><body><p>${"Real words here. ".repeat(40)}</p></body></html>`);
  llmCreate.mockResolvedValue({ content: [{ type: "text", text: reply }], stop_reason: "end_turn" });
  return run("cookie-scan", { url: "https://shop.test" });
};
const github = (contributors: () => Response) => {
  sources({
    "/contributors": contributors, "/readme": () => new Response("# Widget"), "raw.githubusercontent.com": () => new Response("", { status: 404 }),
    "/languages": { TypeScript: 100 }, "/commits": [], "/repos/": { stargazers_count: 10 },
  });
  extractJsonWithLlm.mockResolvedValue({ tech_stack: [], activity_level: "active", maintenance_health_score: 80, bus_factor_estimate: 2 });
  return run("github-repo-analyze", { url: "https://github.com/o/r" });
};

const PAGE = {
  tracking_scripts: [], consent_banner_detected: true, consent_banner_text: "We use cookies",
  third_party_domains_detected: ["ads.test"], potential_issues: ["No reject button"],
};
/** Tool, source record, the answer, and what the listed fields hold. */
const CASES: Array<[string, string, () => Promise<Output>, Output]> = [
  ["french-company-data", "51 directors", () => french(Array.from({ length: 51 }, () => ({ nom: "A" }))), { directors_truncated: true, total_directors: 51 }],
  ["french-company-data", "no directors", () => french(), { directors_truncated: false, total_directors: 0 }],
  ["uk-company-data", "one officer", () => british([{ name: "A", officer_role: "director" }]), { total_legal_representatives: 1 }],
  ["uk-company-data", "no officers", () => british(), { total_legal_representatives: 0 }],
  ["norwegian-company-data", "a numbered company", () => norwegian({ organisasjonsnummer: "923609016", navn: "EKSEMPEL AS" }), { vat_number: "NO923609016MVA" }],
  ["norwegian-company-data", "no number in the record", () => norwegian({ navn: "EKSEMPEL AS" }), { vat_number: null }],
  ["polish-company-data", "a tax number", () => polish({ danePodmiotu: { identyfikatory: [{ identyfikatory: { nip: "7740001454" } }] } }), { nip: "7740001454", vat_number: "PL7740001454" }],
  ["polish-company-data", "no tax number", () => polish({}), { nip: null, vat_number: null }],
  ["cookie-scan", "an analysed page", () => cookies(JSON.stringify(PAGE)), { consent_banner_text: "We use cookies", third_party_domains: ["ads.test"], potential_issues: ["No reject button"] }],
  ["cookie-scan", "a page the analysis failed on", () => cookies("I cannot tell."), { consent_banner_text: null, third_party_domains: null, potential_issues: null }],
  ["github-repo-analyze", "a listed team", () => github(() => Response.json([{ login: "ada", contributions: 40 }])), { bus_factor_estimate: 2 }],
  ["github-repo-analyze", "contributors GitHub does not list", () => github(() => new Response('{"message":"The list is too large"}', { status: 403 })), { bus_factor_estimate: null }],
];

describe("the published level holds for what the tool returns", () => {
  it.each(CASES)("%s, %s", async (slug, _record, answer, expected) => {
    const output = await answer();
    expect(output).toMatchObject(expected);
    const levels = levelsOf(slug);
    for (const [field, value] of Object.entries(expected)) {
      expect(["guaranteed", "common"], field).toContain(levels[field]);
      if (levels[field] === "guaranteed") expect(value, field).not.toBeNull();
    }
  });

  it("a field that was null in one of the answers is not promised in every answer", () => {
    const nullable = new Set(CASES.flatMap(([slug, , , expected]) =>
      Object.entries(expected).filter(([, value]) => value === null).map(([field]) => `${slug}.${field}`)));
    const all = new Set(CASES.flatMap(([slug, , , expected]) => Object.keys(expected).map((field) => `${slug}.${field}`)));
    for (const name of all) {
      const [slug, field] = name.split(".");
      expect(levelsOf(slug)[field], name).toBe(nullable.has(name) ? "common" : "guaranteed");
    }
  });
});

describe("the scheduled test of cookie-scan", () => {
  const manifest = loadManifest("cookie-scan") as ReturnType<typeof loadManifest> & { output_schema: Record<string, unknown> };
  const verdict = (output: Output) => validateResult(
    {
      testType: "known_answer", capabilitySlug: "cookie-scan",
      validationRules: { checks: expectedFieldsToChecks(manifest.test_fixtures!.known_answer!.expected_fields!) },
    } as unknown as Parameters<typeof validateResult>[0],
    { output, provenance: { source: "shop.test", fetched_at: "2026-12-24T00:00:00Z" } },
    null, manifest.output_field_reliability, manifest.output_schema,
  );

  it.each([true, false])("passes when the page analysis says banner: %s", async (banner) => {
    expect(verdict(await cookies(JSON.stringify({ ...PAGE, consent_banner_detected: banner })))).toEqual({ passed: true, failureReason: null });
  });

  it("fails when the page analysis is dead", async () => {
    expect(verdict(await cookies("I cannot tell."))).toMatchObject({ passed: false, failureReason: expect.stringContaining("consent_banner_detected") });
  });
});
