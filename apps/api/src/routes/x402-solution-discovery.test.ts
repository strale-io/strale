/**
 * Bazaar discovery metadata for x402 solutions (Google x402-conformance
 * report, finding 2, verified on main 2026-12-22).
 *
 * `getDiscoveryMetadata` read manifests only, so every solution's POST 402
 * challenge had no input example and `buildBazaarDiscovery` returned
 * `extensions: {}` — Bazaar cannot index a challenge without
 * `extensions.bazaar`. The fix builds solution metadata from the solution's
 * own `example_input` at catalogue refresh, behind a screen that is never
 * laxer than the one its components' examples pass.
 *
 * The route tests drive the real catalogue refresh and the real solution
 * handler; the database is the only stand-in (rows keyed by the select shape).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { encodePaymentRequiredHeader } from "@x402/core/http";
import { validateDiscoveryExtension } from "@x402/extensions/bazaar";

process.env.EUR_USD_RATE = "1.08";

const state = vi.hoisted(() => ({
  solRows: [] as Record<string, unknown>[],
  stepRows: [] as Record<string, unknown>[],
  failSteps: false,
  throwFor: new Set<string>(),
  logError: vi.fn(),
}));

function chain(rows: unknown[] | (() => unknown[])) {
  const thenable = {
    then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve().then(() => (typeof rows === "function" ? rows() : rows)).then(resolve, reject),
  } as Record<string, unknown>;
  for (const key of ["where", "from", "limit", "orderBy", "innerJoin", "leftJoin"]) thenable[key] = () => thenable;
  return thenable;
}

vi.mock("../db/index.js", () => ({
  getDb: () => ({
    execute: () => Promise.resolve([]),
    select: (shape: Record<string, unknown> = {}) => {
      const has = (key: string) => Object.prototype.hasOwnProperty.call(shape, key);
      if (has("outputSchema")) return chain([]);
      if (has("exampleInput")) return chain(state.solRows);
      if (has("solutionId") && has("capabilitySlug")) return chain(() => {
        if (state.failSteps) throw new Error("solution_steps unavailable");
        return state.stepRows.map((row) => ({ solutionId: row.solutionId, capabilitySlug: row.stepSlug }));
      });
      if (has("processesPersonalData")) return chain(() => state.stepRows
        .filter((row) => !row.missing)
        .map((row) => ({ slug: row.stepSlug, name: row.stepName, category: row.stepCategory, processesPersonalData: row.stepProcessesPersonalData })));
      // The live is_active / x402_enabled re-check before a challenge.
      if (has("x402Enabled")) return chain([{ isActive: true, x402Enabled: true }]);
      return chain([]);
    },
  }),
}));
vi.mock("../lib/x402-discovery-metadata.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/x402-discovery-metadata.js")>();
  return {
    ...real,
    metadataFromSolution: (...args: Parameters<typeof real.metadataFromSolution>) => {
      if (state.throwFor.has(args[0].slug)) throw new Error(`metadata exploded for ${args[0].slug}`);
      return real.metadataFromSolution(...args);
    },
  };
});
vi.mock("../lib/log.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/log.js")>(),
  logError: (...args: unknown[]) => state.logError(...args),
}));
vi.mock("../lib/x402-gateway.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../lib/x402-gateway.js")>(),
  isX402Configured: () => true,
}));

const { x402GatewayV2, __resetX402CacheForTests, build402 } = await import("./x402-gateway-v2.js");
const { metadataFromSolution, getDiscoveryMetadata, metadataFromManifest } = await import("../lib/x402-discovery-metadata.js");
const { validateOfflineDiscovery } = await import("../test-helpers/x402-discovery-validator.js");

const SOLUTION = {
  id: "sol-site-check",
  slug: "site-check",
  name: "Site check",
  description: "DNS and TLS check for a public website.",
  category: "security-risk",
  priceCents: 20,
  inputSchema: { type: "object", required: ["domain"], properties: { domain: { type: "string" } } },
  exampleInput: { domain: "example.com" },
};
const COMPONENTS = [
  { solutionId: SOLUTION.id, stepSlug: "dns-lookup", stepName: "DNS lookup", stepCategory: "developer-tools", stepProcessesPersonalData: false },
  { solutionId: SOLUTION.id, stepSlug: "ssl-check", stepName: "SSL check", stepCategory: "developer-tools", stepProcessesPersonalData: false },
];

async function challenge(slug = SOLUTION.slug) {
  __resetX402CacheForTests();
  const res = await new Hono().route("/x402", x402GatewayV2).request(`/x402/v2/solutions/${slug}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: "{}",
  });
  return { res, body: (await res.json()) as any };
}

beforeEach(() => {
  state.solRows = [{ ...SOLUTION }];
  state.stepRows = COMPONENTS.map((row) => ({ ...row }));
  state.failSteps = false;
  state.throwFor = new Set();
  state.logError.mockClear();
});
afterEach(() => { __resetX402CacheForTests(); });

describe("x402 solution challenge carries Bazaar discovery", () => {
  it("sends a non-empty extensions.bazaar with the solution's example, valid for @x402/extensions", async () => {
    const { res, body } = await challenge();
    expect(res.status).toBe(402);
    expect(body.extensions).not.toEqual({});
    const bazaar = body.extensions.bazaar;
    expect(bazaar.info.input).toMatchObject({ type: "http", method: "POST", bodyType: "json", body: SOLUTION.exampleInput });
    expect(validateDiscoveryExtension(bazaar)).toEqual({ valid: true });
    expect(validateOfflineDiscovery(body)).toEqual([]);
    expect(body.resource.tags).toEqual(["security-risk"]);
    // The header a v2 client reads first carries the same extension.
    const header = JSON.parse(Buffer.from(res.headers.get("PAYMENT-REQUIRED")!, "base64").toString());
    expect(header.extensions.bazaar.info.input.body).toEqual(SOLUTION.exampleInput);
    // And the v1 discovery mirror is no longer empty.
    expect(body.accepts[0].outputSchema.input).toMatchObject({ type: "http", method: "POST", bodyType: "json" });
  });

  it("withholds the example (and so the extension) when a component processes personal data", async () => {
    state.stepRows[1] = { ...state.stepRows[1], stepProcessesPersonalData: true };
    const { res, body } = await challenge();
    expect(res.status).toBe(402);
    expect(body.extensions).toEqual({});
    expect(getDiscoveryMetadata("solution", SOLUTION.slug)?.inputOmission).toBe("component ssl-check: processes_personal_data");
    // The field list holds no sample, so it still goes out. A solution has no output schema to name.
    expect(body.accepts[0].outputSchema).toEqual({
      input: { type: "http", method: "POST", discoverable: true, bodyType: "json", bodyFields: { domain: { type: "string", required: true } } },
    });
  });

  it("withholds the example when a step's capability row is missing", async () => {
    state.stepRows[0] = { ...state.stepRows[0], missing: true };
    const { body } = await challenge();
    expect(body.extensions).toEqual({});
    expect(getDiscoveryMetadata("solution", SOLUTION.slug)?.inputOmission).toBe("component dns-lookup: not found");
  });

  it("fails closed when the components cannot be read, and still answers the payment challenge", async () => {
    state.failSteps = true;
    const { res, body } = await challenge();
    expect(res.status).toBe(402);
    expect(body.accepts[0].amount).toBeDefined();
    expect(body.extensions).toEqual({});
    expect(getDiscoveryMetadata("solution", SOLUTION.slug)?.inputOmission).toBe("solution components unknown");
  });
});

describe("a solution withheld only for a missing example (2026-12-22 discovery-examples batch)", () => {
  it("sends extensions: {} while it has no example, and extensions.bazaar with info.input.body once it has one", async () => {
    state.solRows = [{ ...SOLUTION, exampleInput: null }];
    let { res, body } = await challenge();
    expect(res.status).toBe(402);
    expect(body.extensions).toEqual({});
    expect(getDiscoveryMetadata("solution", SOLUTION.slug)?.inputOmission).toBe("missing example");

    state.solRows = [{ ...SOLUTION, exampleInput: { domain: "strale.io" } }];
    ({ res, body } = await challenge());
    expect(res.status).toBe(402);
    expect(body.extensions.bazaar.info.input).toMatchObject({ method: "POST", bodyType: "json", body: { domain: "strale.io" } });
    expect(validateDiscoveryExtension(body.extensions.bazaar)).toEqual({ valid: true });
    expect(validateOfflineDiscovery(body)).toEqual([]);
  });

  it("a personal-data component still withholds a supplied example", async () => {
    state.solRows = [{ ...SOLUTION, exampleInput: { domain: "strale.io" } }];
    state.stepRows[0] = { ...state.stepRows[0], stepSlug: "whois-lookup", stepName: "WHOIS lookup", stepProcessesPersonalData: true };
    const { body } = await challenge();
    expect(body.extensions).toEqual({});
    expect(getDiscoveryMetadata("solution", SOLUTION.slug)?.inputOmission).toBe("component whois-lookup: processes_personal_data");
  });

  it("no listed catalogue solution lacks an example its own input schema accepts (so none is withheld for that reason)", async () => {
    const { SOLUTIONS, DELISTED_SOLUTIONS } = await import("../db/solution-catalogue.js");
    const { buildAllKybSolutions } = await import("../db/kyb-solution-builders.js");
    const { exampleFailure } = await import("../lib/x402-discovery-metadata.js");
    const listed = [...SOLUTIONS, ...buildAllKybSolutions()].filter((solution) => !DELISTED_SOLUTIONS[solution.slug]);
    expect(listed.length).toBeGreaterThan(80);
    const failures = listed
      .map((solution) => [solution.slug, exampleFailure(solution.inputSchema, solution.exampleInput)] as const)
      .filter(([, failure]) => failure !== undefined);
    expect(failures).toEqual([]);
  });
});

describe("a discovery build that throws never stops the payment catalogue", () => {
  it("withholds only the failing solutions, logs once, and still refreshes payments", async () => {
    const second = { ...SOLUTION, id: "sol-two", slug: "site-check-two" };
    const third = { ...SOLUTION, id: "sol-three", slug: "site-check-three" };
    state.solRows = [{ ...SOLUTION }, second, third];
    state.stepRows = [...COMPONENTS, ...COMPONENTS.map((row) => ({ ...row, solutionId: second.id })), ...COMPONENTS.map((row) => ({ ...row, solutionId: third.id }))];
    state.throwFor = new Set([second.slug, third.slug]);

    // The failing solutions are still in the payment catalogue (402, not 404)...
    for (const slug of [second.slug, third.slug]) {
      const { res, body } = await challenge(slug);
      expect(res.status).toBe(402);
      expect(body.accepts[0].amount).toBeDefined();
      expect(body.extensions).toEqual({});
      expect(getDiscoveryMetadata("solution", slug)?.inputOmission).toBe("discovery metadata failed");
    }
    // ...and the healthy one still publishes.
    const { body } = await challenge();
    expect(validateDiscoveryExtension(body.extensions.bazaar)).toEqual({ valid: true });
    // One log line per refresh, not one per failing solution.
    __resetX402CacheForTests();
    state.logError.mockClear();
    await challenge();
    const labels = state.logError.mock.calls.map(([label]) => label);
    expect(labels.filter((label) => label === "x402-solution-discovery-metadata-failed")).toHaveLength(1);
    expect(labels).not.toContain("x402-cache-refresh-failed");
  });
});

describe("metadataFromSolution screen", () => {
  const components = COMPONENTS.map((row) => ({ slug: row.stepSlug, name: row.stepName, category: row.stepCategory, processesPersonalData: row.stepProcessesPersonalData }));
  const base = { slug: SOLUTION.slug, name: SOLUTION.name, description: SOLUTION.description, category: SOLUTION.category, inputSchema: SOLUTION.inputSchema, exampleInput: SOLUTION.exampleInput };

  it("publishes a public example from clean components", () => {
    expect(metadataFromSolution(base, components)).toMatchObject({ inputExample: SOLUTION.exampleInput, tags: ["security-risk"] });
  });
  it.each([
    ["a compliance solution category", { ...base, category: "compliance-verification" }, components, "compliance or screening category"],
    ["a screening component", base, [...components, { slug: "sanctions-check", name: "Sanctions check", category: "compliance", processesPersonalData: false }], "component sanctions-check: compliance or screening category"],
    ["a component row that was not found", base, [...components, { slug: "gone", name: null, category: null, processesPersonalData: null }], "component gone: not found"],
    ["no components", base, [], "solution components unknown"],
    ["an email example", { ...base, inputSchema: { type: "object", properties: { email: { type: "string" } } }, exampleInput: { email: "jane@acme.com" } }, components, "email address"],
    ["a placeholder example", { ...base, exampleInput: { domain: "test" } }, components, "placeholder example"],
    ["an example the schema rejects", { ...base, exampleInput: { host: "example.com" } }, components, "data must have required property 'domain'"],
    ["no example", { ...base, exampleInput: undefined }, components, "missing example"],
  ])("withholds the example for %s", (_label, solution, comps, reason) => {
    const metadata = metadataFromSolution(solution, comps);
    expect(metadata.inputExample).toBeUndefined();
    expect(metadata.inputOmission).toBe(reason);
  });
  it("never publishes an output example (solutions have no output schema)", () => {
    expect(metadataFromSolution(base, components).outputExample).toBeUndefined();
  });
});

// POST tools whose example the value screen withheld until 2026-12-22 (a CVE id
// read as a phone number, `address` read as a street address, placeholder
// health inputs). Without an example a POST challenge sends `extensions: {}`.
const NEWLY_PUBLISHED_POST_TOOLS = ["cve-details", "eth-address-validate", "prompt-optimize", "code-convert", "structured-scrape"];
// Deliberate exclusions that must stay withheld: personal data, compliance.
const WITHHELD_POST_TOOLS = { "pubmed-search": "processes_personal_data", "breach-exposure-check": "compliance or screening category" };
const loadManifest = (slug: string) => yaml.load(readFileSync(new URL(`../../../../manifests/${slug}.yaml`, import.meta.url), "utf8")) as any;
const postChallenge = (manifest: any) => build402(manifest.name, manifest.description, 0.054, `https://api.strale.io/x402/v2/${manifest.slug}`, manifest.input_schema, "POST", manifest.output_schema, 2, { kind: "capability", slug: manifest.slug }).body as any;

describe("x402 POST tools with a public example are indexable by Bazaar", () => {
  it.each(NEWLY_PUBLISHED_POST_TOOLS)("%s sends extensions.bazaar with info.input.body", (slug) => {
    const manifest = loadManifest(slug);
    expect((manifest.input_schema.required as string[]).length).toBeGreaterThan(0);
    const example = getDiscoveryMetadata("capability", slug)?.inputExample;
    expect(example).toEqual(manifest.test_fixtures.health_check_input);
    const body = postChallenge(manifest);
    expect(body.extensions.bazaar.info.input).toMatchObject({ method: "POST", bodyType: "json", body: example });
    expect(validateDiscoveryExtension(body.extensions.bazaar)).toEqual({ valid: true });
    expect(validateOfflineDiscovery(body)).toEqual([]);
  });

  it.each(Object.entries(WITHHELD_POST_TOOLS))("%s stays withheld (%s)", (slug, reason) => {
    const manifest = loadManifest(slug);
    expect(getDiscoveryMetadata("capability", slug)?.inputOmission).toBe(reason);
    expect(postChallenge(manifest).extensions).toEqual({});
  });

  it.each(Object.keys(WITHHELD_POST_TOOLS))("%s still names its input and output fields, without a sample value", (slug) => {
    const manifest = loadManifest(slug);
    const body = postChallenge(manifest);
    const { input, output } = body.accepts[0].outputSchema;
    expect(input).toMatchObject({ type: "http", method: "POST", bodyType: "json" });
    expect(Object.keys(input.bodyFields)).toEqual(Object.keys(manifest.input_schema.properties));
    for (const field of manifest.input_schema.required) expect(input.bodyFields[field].required).toBe(true);
    expect(Object.keys(output)).toEqual(Object.keys(manifest.output_schema.properties));
    for (const field of [...Object.values(input.bodyFields), ...Object.values(output)]) expect(field).not.toHaveProperty("example");
    expect(Buffer.byteLength(encodePaymentRequiredHeader(body))).toBeLessThanOrEqual(8192);
  });
});

describe("the x402 SDK keeps the provider metadata Bazaar indexes", () => {
  it("PaymentRequiredV2Schema and PaymentPayloadV2Schema keep serviceName, tags and iconUrl (2.10 stripped them)", async () => {
    const { PaymentRequiredV2Schema, PaymentPayloadV2Schema } = await import("@x402/core/schemas");
    const manifest = loadManifest("cve-details");
    const body = postChallenge(manifest);
    const parsed = PaymentRequiredV2Schema.parse(body);
    expect(parsed.resource).toMatchObject({ serviceName: "CVE Details by Strale", tags: body.resource.tags, iconUrl: "https://strale.io/favicon-32x32.png" });
    expect(parsed.resource.tags.length).toBeGreaterThan(0);
    // A v2 client echoes the resource in its payment payload, which is what the facilitator receives.
    const payload = PaymentPayloadV2Schema.parse({ x402Version: 2, resource: body.resource, accepted: body.accepts[0], payload: { signature: "0x" }, extensions: body.extensions });
    expect(payload.resource).toMatchObject({ serviceName: "CVE Details by Strale", iconUrl: "https://strale.io/favicon-32x32.png" });
    expect(payload.extensions?.bazaar).toBeDefined();
  });
});

describe("x402 POST capability challenge carries Bazaar discovery (guard)", () => {
  it("a POST tool with required inputs and a screened manifest example sends a valid extension", () => {
    const manifest = yaml.load(readFileSync(new URL("../../../../manifests/dns-lookup.yaml", import.meta.url), "utf8")) as any;
    expect((manifest.input_schema.required as string[]).length).toBeGreaterThan(0);
    const example = metadataFromManifest(manifest).inputExample;
    expect(example).toBeDefined();
    const { body } = build402(manifest.name, manifest.description, 0.054, `https://api.strale.io/x402/v2/${manifest.slug}`, manifest.input_schema, "POST", manifest.output_schema, 2, { kind: "capability", slug: manifest.slug });
    expect(body.extensions).not.toEqual({});
    const bazaar = (body.extensions as any).bazaar;
    expect(bazaar.info.input).toMatchObject({ method: "POST", bodyType: "json", body: example });
    expect(validateDiscoveryExtension(bazaar)).toEqual({ valid: true });
    expect(validateOfflineDiscovery(body)).toEqual([]);
  });
});
