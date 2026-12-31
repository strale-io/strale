import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import yaml from "js-yaml";

import { getExecutor } from "./index.js";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import "./risk-narrative-generate.js";
import "./german-company-data.js";
import "./dutch-company-data.js";
import "./portuguese-company-data.js";
import "./hungarian-company-data.js";
import "./luxembourgish-company-data.js";
import "./maltese-company-data.js";
import "./romanian-company-data.js";
import "./bulgarian-company-data.js";
import "./italian-company-data.js";
import { __resetOpenapiTokenCacheForTests, executeOpenapiCapability } from "./lib/openapi-resolver.js";

/**
 * A German company the provider calls "inactive" was sold as active, its
 * insolvency list was never read, and Openapi.com's bankruptcy and liquidation
 * values came back as a bare "unknown". No request leaves this file: fetch is
 * replaced, and the bodies are built from the providers' published schemas.
 */

const { messageCreate } = vi.hoisted(() => ({ messageCreate: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create: messageCreate }; } }));

type Output = Record<string, unknown>;
const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

beforeAll(() => {
  expect(process.env.DATABASE_URL, "these tests must not reach a database").toBeFalsy();
});
beforeEach(() => {
  vi.stubEnv("OPENREGISTER_API_KEY", "test");
  vi.stubEnv("OPENAPI_ENABLED", "true");
  vi.stubEnv("OPENAPI_COM_EMAIL", "test@example.invalid");
  vi.stubEnv("OPENAPI_COM_API_TOKEN_PROD", "test");
  __resetOpenapiTokenCacheForTests();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  messageCreate.mockReset();
});

async function run(slug: string, input: Record<string, unknown>): Promise<Output> {
  const result = await getExecutor(slug)!(input as never);
  return result.output as Output;
}

async function german(company: Record<string, unknown>): Promise<Output> {
  const id = "DE-HRB-X0000-1";
  vi.stubGlobal("fetch", vi.fn(async () => json({ id, name: { name: "Beispiel GmbH" }, terminated_at: null, ...company })));
  return run("german-company-data", { company_id: id });
}

/** CompanyInsolvencySummary, with a made-up case number. */
const proceeding = (current_status: string, extra: Record<string, unknown> = {}) => ({
  id: "00000000-0000-4000-8000-000000000000",
  current_status,
  court: "Amtsgericht Charlottenburg",
  case_number: "0 IN 1/00",
  proceeding_kind: "regular_insolvency",
  administration_kind: null,
  opened_at: null,
  closed_at: null,
  ...extra,
});

describe("german-company-data status", () => {
  it.each([
    ["active", "active", true, "normal", null],
    ["inactive", "inactive", false, "ceased", null],
    ["liquidation", "liquidation", false, "liquidation", "liquidation"],
  ])("reads the documented value %s", async (word, status, isActive, category, wording) => {
    expect(await german({ status: word })).toMatchObject({
      status, is_active: isActive, legal_situation_category: category, legal_situation: wording, registration_status: word,
    });
  });

  it.each(["not active", "deactivated", "inaktiv", "ok", "pending"])("never calls the unlisted value %s active", async (word) => {
    expect(await german({ status: word })).toMatchObject({
      status: "unknown", is_active: null, legal_situation: word, legal_situation_category: "other", registration_status: word,
    });
  });

  it("is unknown when the source gives no status", async () => {
    expect(await german({ status: null })).toMatchObject({
      status: "unknown", is_active: null, legal_situation: null, legal_situation_category: "unknown", registration_status: null,
    });
  });

  // Every InsolvencyStatus value in the documentation.
  it.each([
    ["opened", "bankrupt", false, "bankruptcy"],
    ["mass_insufficient", "bankrupt", false, "bankruptcy"],
    ["plan_supervised", "restructuring", false, "reorganisation"],
    ["preliminary", "unknown", null, "other"],
    ["rejected_no_assets", "unknown", null, "other"],
    ["lifted", "unknown", null, "other"],
    ["discontinued", "unknown", null, "other"],
    ["unknown", "unknown", null, "other"],
    ["a_value_added_later", "unknown", null, "other"],
  ])("a company listed active with insolvency status %s reads %s", async (insolvency, status, isActive, category) => {
    expect(await german({ status: "active", insolvencies: [proceeding(insolvency)] })).toMatchObject({
      status, is_active: isActive, legal_situation_category: category, legal_situation: insolvency, registration_status: "active",
    });
  });

  it.each(["discharge_pending", "discharge_granted", "discharge_denied", "discharge_revoked"])(
    "does not pass on the private debt detail in %s",
    async (insolvency) => {
      const output = await german({ status: "active", insolvencies: [proceeding(insolvency)] });
      expect(output).toMatchObject({ status: "unknown", is_active: null, legal_situation: null, legal_situation_category: "other" });
      expect(JSON.stringify(output)).not.toContain("discharge");
    },
  );

  it("treats consumer proceedings as private too", async () => {
    const output = await german({ status: "active", insolvencies: [proceeding("opened", { proceeding_kind: "consumer_insolvency" })] });
    expect(output).toMatchObject({ status: "unknown", legal_situation: null, legal_situation_category: "other" });
    expect(JSON.stringify(output)).not.toContain("consumer");
  });

  it.each([
    ["self_administration", "bankrupt", "bankruptcy"],
    ["external_administration", "bankrupt", "bankruptcy"],
    ["protective_shield", "restructuring", "reorganisation"],
  ])("opened under %s reads %s", async (administration_kind, status, category) => {
    expect(await german({ status: "active", insolvencies: [proceeding("opened", { administration_kind })] })).toMatchObject({
      status, legal_situation_category: category, legal_situation: "opened",
    });
  });

  it("does not call proceedings with a closing date open", async () => {
    expect(await german({ status: "active", insolvencies: [proceeding("opened", { opened_at: "2020-01-02", closed_at: "2022-03-04" })] }))
      .toMatchObject({ status: "unknown", is_active: null, legal_situation_category: "other", legal_situation: "opened" });
  });

  it("lets the most serious entry decide, whatever the order", async () => {
    const entries = [proceeding("lifted"), proceeding("opened")];
    for (const insolvencies of [entries, [...entries].reverse()]) {
      expect(await german({ status: "liquidation", insolvencies })).toMatchObject({ status: "bankrupt", legal_situation: "opened" });
    }
    expect(await german({ status: "liquidation", insolvencies: [proceeding("lifted")] }))
      .toMatchObject({ status: "liquidation", legal_situation: "liquidation" });
  });

  it("keeps a closed company closed and shows the proceeding beside it", async () => {
    expect(await german({ status: "inactive", terminated_at: "2024-01-01", insolvencies: [proceeding("opened")] }))
      .toMatchObject({ status: "terminated", is_active: false, legal_situation_category: "bankruptcy", legal_situation: "opened" });
    expect(await german({ status: "inactive", insolvencies: [proceeding("lifted")] }))
      .toMatchObject({ status: "inactive", is_active: false, legal_situation_category: "ceased", legal_situation: null });
  });

  it("reads an empty list as no proceedings, and an unreadable one as unsettled", async () => {
    expect(await german({ status: "active", insolvencies: [] })).toMatchObject({ status: "active", is_active: true });
    for (const insolvencies of ["opened", {}, [null], [{}]]) {
      expect(await german({ status: "active", insolvencies })).toMatchObject({ status: "unknown", is_active: null, legal_situation_category: "other" });
    }
  });
});

const LIQUIDATOR = { code: "LIQUIDATOR", label_de: "Liquidator:in" };
/** CompanyRepresentativeV1, with made-up people. */
const person = (role: string, code: string, extra: Record<string, unknown> = {}) => ({
  id: null, name: "Erika Beispiel", type: "natural_person", role, role_detail: { ...LIQUIDATOR, code }, start_date: "2019-01-02", end_date: null, ...extra,
});
const director = person("DIRECTOR", "DIRECTOR");

describe("a German company listed as active, against the rest of the answer", () => {
  const SIGNS: Array<[string, Record<string, unknown>, string | null, string]> = [
    ["a current liquidator", { representation: [director, person("LIQUIDATOR", "LIQUIDATOR")] }, "LIQUIDATOR", "a current liquidator, with no liquidation on record"],
    ["a current insolvency administrator", { representation: [person("LIQUIDATOR", "INSOLVENCY_DIRECTOR")] }, "INSOLVENCY_DIRECTOR", "a current insolvency administrator, with no open proceeding on record"],
    ["a current preliminary administrator", { representation: [person("LIQUIDATOR", "PRELIMINARY_INSOLVENCY_DIRECTOR")] }, "PRELIMINARY_INSOLVENCY_DIRECTOR", "a current preliminary insolvency administrator, with no open proceeding on record"],
    ["a liquidator without the exact office", { representation: [{ ...person("LIQUIDATOR", ""), role_detail: null }] }, "LIQUIDATOR", "a current liquidator, with no liquidation on record"],
    ["a liquidator whose office ends later", { representation: [person("LIQUIDATOR", "LIQUIDATOR", { end_date: "2999-01-01" })] }, "LIQUIDATOR", "a current liquidator, with no liquidation on record"],
    ["a merger into another company", { merged_into: { company_id: "DE-HRB-X0000-2", name: "Andere GmbH", registration_date: "2021-05-06", agreement_date: null } }, null, "recorded as merged into another company on 2021-05-06"],
    ["a name in liquidation", { name: { name: "Beispiel GmbH i.L." } }, "i.L.", "the company name ends in a mark of liquidation, with no liquidation on record"],
  ];
  it.each(SIGNS)("%s makes it unknown", async (_sign, company, wording, description) => {
    expect(await german({ status: "active", ...company })).toMatchObject({
      status: "unknown", is_active: null, registration_status: "active", legal_situation_category: "other", legal_situation: wording, legal_situation_description: description,
    });
  });

  it("an insolvency administrator is named before a liquidator", async () => {
    const representation = [person("LIQUIDATOR", "LIQUIDATOR"), person("LIQUIDATOR", "INSOLVENCY_DIRECTOR")];
    expect(await german({ status: "active", representation })).toMatchObject({ legal_situation: "INSOLVENCY_DIRECTOR" });
  });

  it.each(["i. L.", "iL", "i L", "I.L.", "i.Liq.", "i. Liqu.", "in Liquidation", "IN LIQUIDATION", "(in Liquidation)", "in Liqu.", "in Abwicklung", "i. Abw.", "- in Liquidation -"])(
    "a name ending in %s is a mark of liquidation",
    async (mark) => {
      expect(await german({ status: "active", name: { name: `Beispiel GmbH ${mark}` } })).toMatchObject({ status: "unknown", legal_situation_category: "other" });
    },
  );

  it.each<[string, Record<string, unknown>]>([
    ["a past liquidator", { representation: [director, person("LIQUIDATOR", "LIQUIDATOR", { end_date: "2020-01-02" })] }],
    ["a past insolvency administrator", { representation: [person("LIQUIDATOR", "INSOLVENCY_DIRECTOR", { end_date: "2020-01-02" })] }],
    ["another company absorbed", { merged_into: null, acquisitions: [{ company_id: "DE-HRB-X0000-3", name: "Kleine GmbH", registration_date: "2020-01-02", agreement_date: null }] }],
    ...["Liquid Beispiel GmbH", "Beispiel Liquid", "Beispiel Liquidationsberatung GmbH", "Hilfe in Liquidation GmbH", "Beispiel i.L. Verwaltungs GmbH", "Beispiel IL", "Beispiel Civil", "Beispiel Abwicklung GmbH"]
      .map((name): [string, Record<string, unknown>] => [`the name ${name}`, { name: { name } }]),
  ])("stays active with %s", async (_what, company) => {
    expect(await german({ status: "active", ...company })).toMatchObject({ status: "active", is_active: true, legal_situation: null, legal_situation_category: "normal" });
  });

  it("a definite status is not changed by these signs", async () => {
    const signs = { representation: [person("LIQUIDATOR", "LIQUIDATOR")], name: { name: "Beispiel GmbH i.L." } };
    expect(await german({ status: "liquidation", ...signs })).toMatchObject({ status: "liquidation" });
    expect(await german({ status: "inactive", ...signs })).toMatchObject({ status: "inactive" });
    expect(await german({ status: "active", insolvencies: [proceeding("opened")], ...signs })).toMatchObject({ status: "bankrupt" });
  });
});

describe("which German insolvency entry is shown, and how old it is", () => {
  const described = async (...insolvencies: unknown[]) => (await german({ status: "active", insolvencies })).legal_situation_description;

  it.each([
    ["lifted", "insolvency proceedings were lifted (closed on 2009-08-07); the source does not say whether after a plan or after the assets were distributed"],
    ["discontinued", "insolvency proceedings were discontinued (closed on 2009-08-07); the source does not say why"],
    ["opened", "insolvency proceedings recorded as closed on 2009-08-07; the source does not say how they ended"],
    ["preliminary", "an insolvency petition whose examination is recorded as closed on 2009-08-07; the source does not say how it ended"],
    ["unknown", "insolvency proceedings recorded as closed on 2009-08-07, whose outcome the source does not give"],
  ])("gives the closing date of %s", async (status, description) => {
    expect(await described(proceeding(status, { closed_at: "2009-08-07" }))).toBe(description);
  });

  it("says when an ended proceeding has no closing date", async () => {
    expect(await described(proceeding("lifted"))).toContain("were lifted (closing date not given);");
  });

  it("keeps the date of a private person's proceeding out", async () => {
    const output = await german({ status: "active", insolvencies: [proceeding("discharge_granted", { closed_at: "2009-08-07" })] });
    expect(JSON.stringify(output)).not.toContain("2009");
  });

  it("shows a pending petition first, then one that may still run, then the latest ended one", async () => {
    const steps = [
      [proceeding("preliminary"), /is being examined/],
      [proceeding("rejected_no_assets"), /was refused/],
      [proceeding("lifted"), /lifted \(closing date not given\)/],
      [proceeding("discontinued", { closed_at: "2022-03-04" }), /discontinued \(closed on 2022-03-04\)/],
      [proceeding("preliminary", { closed_at: "2010-03-04" }), /closed on 2010-03-04/],
    ] as const;
    for (let i = 0; i < steps.length; i++) {
      const rest = steps.slice(i).map(([entry]) => entry);
      expect(await described(...rest)).toMatch(steps[i][1]);
      expect(await described(...[...rest].reverse())).toMatch(steps[i][1]);
    }
  });

  it("says what a final refusal for lack of assets normally means, without concluding it", async () => {
    const output = await german({ status: "active", insolvencies: [proceeding("rejected_no_assets")] });
    expect(output.status).toBe("unknown");
    expect(output.legal_situation_description).toMatch(/once final, such a refusal normally dissolves a limited company$/);
  });

  it("reads the kinds whatever their case", async () => {
    expect(await german({ status: "active", insolvencies: [proceeding("OPENED", { proceeding_kind: "Consumer_Insolvency" })] }))
      .toMatchObject({ status: "unknown", legal_situation: null });
    expect(await german({ status: "active", insolvencies: [proceeding("opened", { administration_kind: "PROTECTIVE_SHIELD" })] })).toMatchObject({ status: "restructuring" });
    expect(await described(proceeding("opened", { administration_kind: "Self_Administration" }))).toMatch(/own management$/);
  });
});

/** Both activityStatus lists in https://console.openapi.com/oas/en/company.openapi.json, read 2026-12-23. */
const WORLDWIDE: Array<[string, string, boolean | null, string]> = [
  ["ACTIVE", "active", true, "normal"],
  ["DISSOLVED", "dissolved", false, "dissolution"],
  ["INACTIVE (NO PRECISION)", "inactive", false, "ceased"],
  ["ACTIVE (DORMANT)", "unknown", null, "other"],
  ["STATUS UNKNOWN", "unknown", null, "unknown"],
  ["IN LIQUIDATION", "liquidation", false, "liquidation"],
  ["DISSOLVED (LIQUIDATION)", "dissolved", false, "liquidation"],
  ["ADMINISTRATIVELY SUSPENDED", "unknown", null, "other"],
  ["DISSOLVED (MERGER OR TAKE-OVER)", "dissolved", false, "dissolution"],
  ["DISSOLVED (BANKRUPTCY)", "dissolved", false, "bankruptcy"],
  ["ACTIVE (ADMINISTRATIVELY NON-COMPLIANT)", "unknown", null, "other"],
  ["BANKRUPTCY", "bankrupt", false, "bankruptcy"],
  ["ACTIVE (INSOLVENCY PROCEEDINGS)", "unknown", null, "other"],
  ["ACTIVE (DEFAULT OF PAYMENT)", "unknown", null, "other"],
  ["ACTIVE (REORGANIZATION)", "restructuring", false, "reorganisation"],
  ["DISSOLVED (DEMERGER)", "dissolved", false, "dissolution"],
  ["ACTIVE (RESCUE PLAN)", "restructuring", false, "reorganisation"],
];
const ITALY: Array<[string, string, boolean | null, string]> = [
  ["ATTIVA", "active", true, "normal"],
  ["REGISTRATA", "unknown", null, "other"],
  ["INATTIVA", "inactive", false, "ceased"],
  ["SOSPESA", "unknown", null, "other"],
  ["IN_ISCRIZIONE", "unknown", null, "other"],
  ["CESSATA", "inactive", false, "ceased"],
];

function stubOpenapi(activityStatus: unknown, extra: Record<string, unknown> = {}): void {
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL) =>
    String(url).includes("oauth.openapi.it") ? json({ token: "t" }) : json({ success: true, data: [{ id: "1", companyName: "Example", activityStatus, ...extra }] })));
}

describe("Openapi.com status", () => {
  const example = (slug: string) => {
    const manifest = yaml.load(readFileSync(new URL(`../../../../manifests/${slug}.yaml`, import.meta.url), "utf8")) as any;
    return manifest;
  };
  // Cyprus also reads a directors table, so its shared mapper is covered through the resolver below.
  const WW_SLUGS = ["dutch", "portuguese", "hungarian", "luxembourgish", "maltese", "romanian", "bulgarian"].map((c) => `${c}-company-data`);

  const cases = [
    ...WW_SLUGS.flatMap((slug) => WORLDWIDE.map((row) => [slug, ...row] as const)),
    ...ITALY.map((row) => ["italian-company-data", ...row] as const),
  ];
  it.each(cases)("%s: %s reads %s", async (slug, wording, status, isActive, category) => {
    stubOpenapi(wording);
    const manifest = example(slug);
    const output = await run(slug, manifest.test_fixtures.health_check_input);
    expect(output).toMatchObject({
      status, is_active: isActive, legal_situation_category: category, legal_situation: category === "normal" ? null : wording,
    });
    expect(manifest.output_schema.properties.status.enum).toContain(output.status);
    expect(manifest.output_schema.properties.legal_situation_category.enum).toContain(category);
  });

  it.each(["CY", "ES"])("the resolver reads bankruptcy and unlisted values for %s", async (countryCode) => {
    const config = {
      countryCode, identifierRegex: /^X$/, capabilitySlug: "test",
      openapiProduct: countryCode === "ES" ? "es-advanced" as const : "ww-top" as const,
    };
    stubOpenapi("BANKRUPTCY");
    expect((await executeOpenapiCapability(config, "X")).output).toMatchObject({ status: "bankrupt", is_active: false, legal_situation: "BANKRUPTCY" });
    for (const value of ["NOT ACTIVE", "NON ATTIVA", "constructor"]) {
      stubOpenapi(value);
      expect((await executeOpenapiCapability(config, "X")).output).toMatchObject({ status: "unknown", is_active: null, legal_situation: value });
    }
    stubOpenapi(null);
    expect((await executeOpenapiCapability(config, "X")).output).toMatchObject({ status: "unknown", is_active: null, legal_situation: null, legal_situation_category: "unknown" });
  });

  describe("an Italian company listed as ATTIVA", () => {
    const italian = async (extra: Record<string, unknown>) => {
      stubOpenapi("ATTIVA", extra);
      return run("italian-company-data", example("italian-company-data").test_fixtures.health_check_input);
    };

    it.each<[string, Record<string, unknown>, string]>([
      ["a past end date", { endDate: "2020-01-02" }, "listed as active, but with an end date of its activity (2020-01-02)"],
      ["an end date that cannot be read", { endDate: "02/01/2020" }, "listed as active, but with an end date of its activity"],
      ["a name in liquidation", { companyName: "ESEMPIO S.R.L. IN LIQUIDAZIONE" }, 'listed as active, but the company name ends in "in liquidazione"'],
      ["a native name in liquidation", { nativeCompanyName: "Esempio S.r.l. (in liquidazione)" }, 'listed as active, but the company name ends in "in liquidazione"'],
    ])("is unknown with %s", async (_what, extra, description) => {
      expect(await italian(extra)).toMatchObject({
        status: "unknown", is_active: null, registration_status: "active", legal_situation: "ATTIVA", legal_situation_category: "other", legal_situation_description: description,
      });
    });

    it.each<[string, Record<string, unknown>]>([
      ["no end date", { endDate: null }],
      ["an end date to come", { endDate: "2999-01-01" }],
      ["the tax office flag, which its documentation leaves unclear", { taxCodeCeased: 1622452306 }],
      ["a name about liquidations", { companyName: "Esperti in Liquidazione Sinistri S.r.l." }],
    ])("stays active with %s", async (_what, extra) => {
      expect(await italian(extra)).toMatchObject({ status: "active", is_active: true, legal_situation: null });
    });

    it("does not claim that there is no proceeding", async () => {
      const { legal_situation_description } = await italian({});
      expect(legal_situation_description).toBe("active; the source has no status value for insolvency or liquidation");
      expect(JSON.stringify(example("italian-company-data"))).toContain(legal_situation_description as string);
    });
  });

  it("the German manifest lists every status and category the tool can return", async () => {
    const { properties } = example("german-company-data").output_schema;
    expect(properties.status.enum.sort()).toEqual(["active", "bankrupt", "inactive", "liquidation", "restructuring", "terminated", "unknown"]);
    const output = await german({ status: "active" });
    for (const field of Object.keys(output).filter((f) => /status|is_active|legal_situation/.test(f))) expect(properties, field).toHaveProperty(field);
  });
});

describe("the narratives flag it by rule", () => {
  /** The model is ready to pass everything, so only a rule can raise the flag. */
  const narrate = async (slug: string, company: Output, context: string): Promise<any> => {
    vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-no-network-key");
    messageCreate.mockResolvedValue({
      content: [{ type: "text", text: JSON.stringify({ risk_level: "none", risk_score: 0, summary: "No risk indicators found.", flags: [], passed_checks: [slug] }) }],
      model: "synthetic",
    });
    return run("risk-narrative-generate", { check_results: { [slug]: company }, context });
  };

  /** Each German bundle that ends in a narrative, with the context that step sends. */
  const BUNDLES = ["kyb-complete-de", "invoice-verify-de"].map((slug) => {
    const steps = buildAllKybSolutions().find((s) => s.slug === slug)?.steps ?? [];
    const narrative = steps.find((s) => s.capabilitySlug === "risk-narrative-generate");
    return [slug, steps.some((s) => s.capabilitySlug === "german-company-data"), narrative?.inputMap] as const;
  });

  const SITUATIONS: Array<[string, string, () => Promise<Output>, RegExp]> = [
    ["open insolvency proceedings", "bankrupt", () => german({ status: "active", insolvencies: [proceeding("opened")] }), /^The German company registry lists this company as bankrupt\.$/],
    ["liquidation", "liquidation", () => german({ status: "liquidation" }), /^The German company registry lists this company as in liquidation\.$/],
    ["no longer operating", "inactive", () => german({ status: "inactive" }), /^The German company registry lists this company as inactive\.$/],
    ["a protective shield", "restructuring", () => german({ status: "active", insolvencies: [proceeding("opened", { administration_kind: "protective_shield" })] }), /undergoing restructuring/],
    ["proceedings that were lifted", "unknown", () => german({ status: "active", insolvencies: [proceeding("lifted")] }),
      /^The German register lists the registration as active, with an entry \("lifted"\): insolvency proceedings were lifted/],
    ["a current liquidator only", "unknown", () => german({ status: "active", representation: [person("LIQUIDATOR", "LIQUIDATOR")] }),
      /^The German register lists the registration as active, with an entry \("LIQUIDATOR"\): a current liquidator, with no liquidation on record\.$/],
    ["a merger into another company", "unknown", () => german({ status: "active", merged_into: { registration_date: "2021-05-06" } }),
      /^The German register lists the registration as active, with an entry: recorded as merged into another company on 2021-05-06\.$/],
    ["a value that is not on the list", "unknown", () => german({ status: "inaktiv" }), /with an entry \("inaktiv"\): a status that is not on the source's published list/],
  ];

  it.each(BUNDLES.flatMap((bundle) => SITUATIONS.map((s) => [bundle[0], s[0], s[1], bundle, s] as const)))(
    "%s: a German company with %s (%s) is high risk without asking the model",
    async (_bundle, _name, status, [, readsGermany, inputMap], [, , lookup, finding]) => {
      expect(readsGermany).toBe(true);
      expect(inputMap?.check_results).toBe("$all_results");
      const company = await lookup();
      expect(company.status).toBe(status);
      const output = await narrate("german-company-data", company, inputMap!.context as string);
      expect(output.risk_level).toBe("high");
      expect(output.passed_checks).toEqual([]);
      expect(output.flags).toEqual([expect.objectContaining({ source_check: "german-company-data", severity: "high", finding: expect.stringMatching(finding) })]);
      expect(messageCreate).not.toHaveBeenCalled();
    },
  );

  it("a source that gave no German status is a medium gap, not a pass", async () => {
    const output = await narrate("german-company-data", await german({ status: null }), "kyb");
    expect(output).toMatchObject({ risk_level: "medium", passed_checks: [] });
    expect(output.flags[0].finding).toBe("The German register record does not say whether the company is still registered.");
    expect(messageCreate).not.toHaveBeenCalled();
  });

  it("a private person's proceeding is flagged without the source's word", async () => {
    const output = await narrate("german-company-data", await german({ status: "active", insolvencies: [proceeding("discharge_pending")] }), "kyb");
    expect(output).toMatchObject({ risk_level: "high", passed_checks: [] });
    expect(JSON.stringify(output.flags)).not.toContain("discharge");
  });

  it("a healthy German company raises no flag and goes to the model as before", async () => {
    expect(await narrate("german-company-data", await german({ status: "active" }), "kyb")).toMatchObject({ risk_level: "none", flags: [] });
    expect(messageCreate).toHaveBeenCalledOnce();
  });

  const OPENAPI_TOOLS = ["dutch", "portuguese", "hungarian", "luxembourgish", "maltese", "romanian", "bulgarian", "cypriot", "italian"];
  it.each(OPENAPI_TOOLS)("%s: every reading but active is flagged by rule", async (country) => {
    const slug = `${country}-company-data`;
    const adjective = country[0].toUpperCase() + country.slice(1);
    for (const wording of [...(country === "italian" ? ITALY : WORLDWIDE).map(([w]) => w), null]) {
      stubOpenapi(wording);
      const config = {
        countryCode: country === "italian" ? "IT" : "NL", identifierRegex: /^X$/, capabilitySlug: slug,
        openapiProduct: country === "italian" ? "it-advanced" as const : "ww-top" as const,
      };
      const { output: company } = await executeOpenapiCapability(config, "X");
      const output = await narrate(slug, company as Output, "kyb");
      if (company.status === "active") {
        expect(output.flags, String(wording)).toEqual([]);
        continue;
      }
      expect(output.passed_checks, String(wording)).toEqual([]);
      expect(output.flags, String(wording)).toHaveLength(1);
      expect(output.flags[0].finding).toMatch(new RegExp(`^The ${adjective} `));
    }
  });
});
