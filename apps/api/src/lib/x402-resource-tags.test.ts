/**
 * `resource.tags` must pass the x402 SDK's own ResourceInfoSchema.
 *
 * From @x402/core 2.11 the schema keeps `serviceName`, `tags` and `iconUrl`
 * and validates them: `serviceName` 1 to 32 printable ASCII characters, at most
 * 5 tags, each 1 to 32 printable ASCII characters. A client echoes the resource
 * block of our 402 challenge in its payment, and verifyX402Payment parses that
 * payload with the same schema, so one bad tag would make a tool impossible to
 * pay. `discoveryTags` drops any tag outside the rule; these tests pin that, and
 * run every manifest's and every catalogue solution's tags through the schema.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import yaml from "js-yaml";
import { ResourceInfoSchema, PaymentPayloadV2Schema } from "@x402/core/schemas";
import { LISTING_NAMES, listingName, listingServiceName, VOCABULARY } from "./x402-listing-words.js";
import { discoveryTags, MAX_DISCOVERY_TAGS, MAX_DISCOVERY_TAG_LENGTH } from "./x402-discovery-metadata.js";
import { getDeactivatedCapabilities } from "../capabilities/auto-register.js";
import { SOLUTIONS, DELISTED_SOLUTIONS } from "../db/solution-catalogue.js";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";

const MANIFESTS_DIR = join(__dirname, "../../../../manifests");

/** The resource block exactly as build402 (routes/x402-gateway-v2.ts) writes it. */
function resource(tags: string[], serviceName = "Strale") {
  return {
    url: "https://api.strale.io/x402/v2/example",
    mimeType: "application/json",
    serviceName,
    tags,
    iconUrl: "https://strale.io/favicon-32x32.png",
    description: "Example: an example tool",
  };
}

function schemaErrors(tags: string[]): string | undefined {
  const parsed = ResourceInfoSchema.safeParse(resource(tags));
  return parsed.success ? undefined : parsed.error.message;
}

/** The tags discoveryTags would emit if it filtered nothing. */
function rawTags(slug: string, category?: string): string[] {
  return [...new Set([...(category ? [category] : []), ...(VOCABULARY[slug] ?? [])])];
}

describe("discoveryTags keeps only tags the SDK accepts", () => {
  it("the SDK refuses the shapes discoveryTags drops (so the filter is load-bearing)", () => {
    expect(schemaErrors(["x".repeat(MAX_DISCOVERY_TAG_LENGTH + 1)])).toBeDefined();
    expect(schemaErrors(["företagsdata"])).toBeDefined();
    expect(schemaErrors([""])).toBeDefined();
    expect(schemaErrors(["a", "b", "c", "d", "e", "f"])).toBeDefined();
    expect(schemaErrors(["a", "b", "c", "d", "e"])).toBeUndefined();
  });

  it("drops a tag longer than 32 characters, a non-ASCII tag and an empty one; trims whitespace; collapses case duplicates", () => {
    const slug = "__tag-filter-test__";
    VOCABULARY[slug] = [
      "  sanctions screening  ",
      "x".repeat(MAX_DISCOVERY_TAG_LENGTH + 1),
      "företagsdata",
      "   ",
      "tab\there",
      "Compliance",
      "x".repeat(MAX_DISCOVERY_TAG_LENGTH),
    ];
    try {
      const tags = discoveryTags(slug, "compliance");
      expect(tags).toEqual(["compliance", "sanctions screening", "x".repeat(MAX_DISCOVERY_TAG_LENGTH)]);
      expect(schemaErrors(tags)).toBeUndefined();
    } finally {
      delete VOCABULARY[slug];
    }
  });

  it("drops a category the SDK would refuse and keeps the vocabulary", () => {
    expect(discoveryTags("sanctions-check", "a category name that is far longer than thirty-two")).toEqual(["sanctions screening"]);
  });

  it("has no words for a tool that is switched off", () => {
    expect(Object.keys(VOCABULARY).filter(slug => getDeactivatedCapabilities().has(slug))).toEqual([]);
  });

  it("emits at most 5 tags", () => {
    const slug = "__tag-cap-test__";
    VOCABULARY[slug] = ["one", "two", "three", "four", "five", "six"];
    try {
      const tags = discoveryTags(slug, "category");
      expect(tags).toHaveLength(MAX_DISCOVERY_TAGS);
      expect(schemaErrors(tags)).toBeUndefined();
    } finally {
      delete VOCABULARY[slug];
    }
  });

  it("an echoed payment whose resource carries the filtered tags parses", () => {
    const tags = discoveryTags("sanctions-check", "compliance");
    const payload = PaymentPayloadV2Schema.safeParse({
      x402Version: 2,
      resource: resource(tags),
      accepted: { scheme: "exact", network: "eip155:8453", amount: "10000", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", payTo: "0x0000000000000000000000000000000000000001", maxTimeoutSeconds: 300, extra: {} },
      payload: { signature: "0x" },
    });
    expect(payload.success).toBe(true);
  });
});

describe("every current tag passes the SDK schema, and none is dropped (guard)", () => {
  const manifests = readdirSync(MANIFESTS_DIR)
    .filter((file) => file.endsWith(".yaml"))
    .map((file) => yaml.load(readFileSync(join(MANIFESTS_DIR, file), "utf8")) as { slug?: string; name: string; category?: string })
    .filter((manifest): manifest is { slug: string; name: string; category?: string } => typeof manifest?.slug === "string");
  const solutions = [...SOLUTIONS, ...buildAllKybSolutions()].filter((solution) => !DELISTED_SOLUTIONS[solution.slug]);

  it("reads the whole catalogue", () => {
    expect(manifests.length).toBeGreaterThan(250);
    expect(solutions.length).toBeGreaterThan(80);
  });

  it("every manifest's tags pass ResourceInfoSchema and lose nothing to the filter", () => {
    const failures: string[] = [];
    for (const manifest of manifests) {
      const tags = discoveryTags(manifest.slug, manifest.category);
      const error = schemaErrors(tags);
      if (error) failures.push(`${manifest.slug}: ${error}`);
      const dropped = rawTags(manifest.slug, manifest.category).filter((tag) => !tags.includes(tag));
      if (dropped.length) failures.push(`${manifest.slug}: dropped ${JSON.stringify(dropped)}`);
    }
    expect(failures).toEqual([]);
  });

  it("every catalogue solution's tags (category plus vocabulary) pass ResourceInfoSchema and lose nothing", () => {
    const failures: string[] = [];
    for (const solution of solutions) {
      const tags = discoveryTags(solution.slug, solution.category);
      const error = schemaErrors(tags);
      if (error) failures.push(`${solution.slug}: ${error}`);
      const dropped = rawTags(solution.slug, solution.category).filter((tag) => !tags.includes(tag));
      if (dropped.length) failures.push(`${solution.slug}: dropped ${JSON.stringify(dropped)}`);
    }
    expect(failures).toEqual([]);
  });

  it("every tool's and every solution's listing name passes ResourceInfoSchema", () => {
    const names = [...manifests.map((m) => listingName(m.slug, m.name)), ...solutions.map((s) => s.name)];
    const failures = names.filter((name) => !ResourceInfoSchema.safeParse(resource([], listingServiceName(name))).success);
    expect(failures).toEqual([]);
  });

  it("no tool is left with only the provider's name", () => {
    expect(manifests.filter((m) => listingServiceName(listingName(m.slug, m.name)) === "Strale").map((m) => m.slug)).toEqual([]);
  });

  it("every listing word belongs to a tool that exists", () => {
    const slugs = new Set(manifests.map((manifest) => manifest.slug));
    // Two rows name tools kept in the database without a manifest.
    const gone = [...Object.keys(VOCABULARY), ...Object.keys(LISTING_NAMES)].filter((slug) => !slugs.has(slug));
    expect(gone).toEqual(["screenshot", "translate-text"]);
  });

  it("every vocabulary entry is a tag the SDK accepts", () => {
    const bad = Object.entries(VOCABULARY).flatMap(([slug, tags]) => tags.filter((tag) => schemaErrors([tag])).map((tag) => `${slug}: ${tag}`));
    expect(bad).toEqual([]);
  });
});

describe("listingServiceName says what the tool does, within the SDK's rule", () => {
  it.each([
    ["Weather Forecast", "Weather Forecast by Strale"],
    ["x".repeat(22), `${"x".repeat(22)} by Strale`],
    ["x".repeat(23), "x".repeat(23)],
    ["x".repeat(32), "x".repeat(32)],
    ["x".repeat(33), "Strale"],
    ["Czech I\u010cO Validation", "Strale"],
    [" ", "Strale"],
  ])("%s", (name, expected) => expect(listingServiceName(name)).toBe(expected));
});
