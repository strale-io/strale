/**
 * website-launch-check (2026-12-22, research #1228 bundle 3): the bundle is
 * built only from active web checks that process no personal data, declares
 * the true component sum, gates on availability so an unreachable site is not
 * billed, and carries a public example its x402 challenge can publish to
 * Bazaar. Pure: reads manifests and the catalogue module, no database.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import yaml from "js-yaml";
import { SOLUTIONS } from "./solution-catalogue.js";
import { getDeactivatedCapabilities } from "../capabilities/auto-register.js";
import { metadataFromSolution } from "../lib/x402-discovery-metadata.js";
import { evaluateGates } from "../lib/solution-executor.js";

const MANIFEST_DIR = resolve(import.meta.dirname, "../../../../manifests");
const manifest = (slug: string) =>
  yaml.load(readFileSync(resolve(MANIFEST_DIR, `${slug}.yaml`), "utf8")) as Record<string, any>;

const bundle = SOLUTIONS.find((s) => s.slug === "website-launch-check")!;

const EXPECTED_STEPS = [
  "uptime-check",
  "redirect-trace",
  "robots-txt-parse",
  "sitemap-parse",
  "header-security-check",
  "og-image-check",
  "page-speed-test",
  "accessibility-audit",
];

describe("website-launch-check", () => {
  it("is defined with the eight web checks, availability first", () => {
    expect(bundle).toBeDefined();
    expect(bundle.steps.map((s) => s.capabilitySlug)).toEqual(EXPECTED_STEPS);
    expect(bundle.steps[0]).toMatchObject({ stepOrder: 1, canParallel: false, parallelGroup: null });
    for (const step of bundle.steps.slice(1)) {
      expect(step).toMatchObject({ canParallel: true, parallelGroup: 1, inputMap: { url: "$input.url" } });
    }
  });

  it("uses only active components that process no personal data", () => {
    const deactivated = getDeactivatedCapabilities();
    for (const slug of EXPECTED_STEPS) {
      const m = manifest(slug);
      expect(deactivated.has(slug), `${slug} is deactivated`).toBe(false);
      expect(m.processes_personal_data, `${slug} processes personal data`).toBe(false);
      expect(m.is_free_tier ?? false, `${slug} is free tier`).toBe(false);
    }
  });

  it("declares the real manifest price sum and a price inside the band above it", () => {
    const sum = EXPECTED_STEPS.reduce((acc, slug) => acc + Number(manifest(slug).price_cents), 0);
    expect(sum).toBe(59);
    expect(bundle.componentSumCents).toBe(sum);
    expect(bundle.priceCents).toBe(75);
    expect(bundle.priceCents).toBeGreaterThanOrEqual(2);
    expect(bundle.priceCents).toBeLessThanOrEqual(100);
  });

  it("stops (and refunds) when uptime-check reports the site down, and only then", () => {
    const gate = bundle.steps[0].gateCondition;
    // uptime-check's manifest guarantees `status`, the field the gate reads.
    expect(manifest("uptime-check").output_field_reliability.status).toBe("guaranteed");

    const down = evaluateGates([
      { capabilitySlug: "uptime-check", gateCondition: gate, output: { status: "down", status_code: null } },
    ]);
    expect(down).toMatchObject({ capabilitySlug: "uptime-check", field: "status", observed: "down" });
    expect(down?.reason).toMatch(/not charged/);

    for (const output of [{ status: "up", status_code: 200 }, { status: "up", status_code: 503 }, null]) {
      expect(evaluateGates([{ capabilitySlug: "uptime-check", gateCondition: gate, output }])).toBeNull();
    }
  });

  it("publishes its example input to Bazaar discovery (no omission)", () => {
    const components = EXPECTED_STEPS.map((slug) => {
      const m = manifest(slug);
      return { slug, name: m.name as string, category: m.category as string, processesPersonalData: m.processes_personal_data as boolean };
    });
    const metadata = metadataFromSolution(
      {
        slug: bundle.slug,
        name: bundle.name,
        description: bundle.description,
        category: bundle.category,
        inputSchema: bundle.inputSchema,
        exampleInput: bundle.exampleInput,
      },
      components,
    );
    expect(metadata.inputOmission).toBeUndefined();
    expect(metadata.inputExample).toEqual({ url: "https://strale.io" });
  });
});
