import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import yaml from "js-yaml";

import { getExecutor } from "./index.js";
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
});

async function run(slug: string, input: Record<string, unknown>): Promise<Output> {
  const result = await getExecutor(slug)!(input as never);
  return result.output as Output;
}

async function german(company: Record<string, unknown>): Promise<Output> {
  const id = "DE-HRB-F1103-267645";
  vi.stubGlobal("fetch", vi.fn(async () => json({ id, name: { name: "Beispiel GmbH" }, terminated_at: null, ...company })));
  return run("german-company-data", { company_id: id });
}

/** CompanyInsolvencySummary; the case number is the documentation's own example. */
const proceeding = (current_status: string, extra: Record<string, unknown> = {}) => ({
  id: "00000000-0000-4000-8000-000000000000",
  current_status,
  court: "Amtsgericht Charlottenburg",
  case_number: "36d IN 3382/25",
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

function stubOpenapi(activityStatus: unknown): void {
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL) =>
    String(url).includes("oauth.openapi.it") ? json({ token: "t" }) : json({ success: true, data: [{ id: "1", companyName: "Example", activityStatus }] })));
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

  it("the German manifest lists every status and category the tool can return", async () => {
    const { properties } = example("german-company-data").output_schema;
    expect(properties.status.enum.sort()).toEqual(["active", "bankrupt", "inactive", "liquidation", "restructuring", "terminated", "unknown"]);
    const output = await german({ status: "active" });
    for (const field of Object.keys(output).filter((f) => /status|is_active|legal_situation/.test(f))) expect(properties, field).toHaveProperty(field);
  });
});
