import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import yaml from "js-yaml";
import { beforeAll, describe, expect, it } from "vitest";
import { ACQUISITION_METHODS, registerDataAccess } from "./data-access.js";
import { mayPublishExampleOutput, NO_PUBLIC_EXAMPLE_OUTPUT, registerPersonalDataLabel } from "./example-output-policy.js";

const MANIFESTS = resolve(import.meta.dirname, "../../../../manifests");
const CAPABILITIES = resolve(import.meta.dirname, "../capabilities");

interface Manifest { slug: string; processes_personal_data?: unknown; data_access?: { acquisition_method?: string } }
const manifests = readdirSync(MANIFESTS).filter((f) => f.endsWith(".yaml"))
  .map((f) => yaml.load(readFileSync(resolve(MANIFESTS, f), "utf8")) as Manifest);

beforeAll(async () => {
  process.env.AUDIT_HMAC_SECRET ??= "unit-test-audit-secret-plenty-of-entropy-0123456789";
  process.env.ADMIN_SECRET ??= "unit-test-admin-secret-plenty-of-entropy-0123456789";
  const { autoRegisterCapabilities } = await import("../capabilities/auto-register.js");
  await autoRegisterCapabilities();
});

describe("which tools may show a stored answer in public", () => {
  it("closes every tool named here, each with a reason", () => {
    expect(Object.keys(NO_PUBLIC_EXAMPLE_OUTPUT)).toContain("search-and-read");
    for (const [slug, reason] of Object.entries(NO_PUBLIC_EXAMPLE_OUTPUT)) {
      expect(manifests.some((m) => m.slug === slug), slug).toBe(true);
      expect(reason.length, slug).toBeGreaterThan(20);
      expect(mayPublishExampleOutput(slug)).toBe(false);
    }
  });

  it("covers every tool that reads pages a search picked", () => {
    const readers = manifests.map((m) => m.slug)
      .filter((slug) => existsSync(resolve(CAPABILITIES, `${slug}.ts`)) && readFileSync(resolve(CAPABILITIES, `${slug}.ts`), "utf8").includes("lib/search-page-rules.js"));
    expect(readers).toContain("search-and-read");
    expect(readers.filter((slug) => !Object.hasOwn(NO_PUBLIC_EXAMPLE_OUTPUT, slug))).toEqual([]);
  });

  it.each([
    "hacker-news-search", "job-board-search", "pubmed-search", "clinical-trials-search", "us-product-recall-search",
    "places-search", "url-to-text", "url-to-markdown", "link-extract", "meta-extract", "og-image-check", "page-exists",
    "screenshot-url", "paper-details", "whois-lookup", "document-ocr", "company-news", "web-extract", "google-search",
    "serp-analyze", "brand-mention-search", "keyword-rank-check", "keyword-rank-batch", "product-reviews-extract",
  ])("keeps %s closed", (slug) => {
    expect(manifests.some((m) => m.slug === slug)).toBe(true);
    expect(mayPublishExampleOutput(slug)).toBe(false);
  });

  it("leaves tools that only compute, or read data shipped with the code, open", () => {
    for (const slug of ["json-repair", "csv-to-json", "swift-validate", "public-holiday-lookup"]) {
      expect(mayPublishExampleOutput(slug), slug).toBe(true);
    }
  });

  it("is closed for a name nobody has described, inherited object names included", () => {
    for (const slug of ["", "a-tool-added-tomorrow", "constructor", "toString", "__proto__"]) {
      expect(mayPublishExampleOutput(slug), slug).toBe(false);
    }
  });

  it("needs both facts, and takes only a plain false for the label", () => {
    registerPersonalDataLabel("probe-label-only", false);
    expect(mayPublishExampleOutput("probe-label-only")).toBe(false);
    registerDataAccess("probe", { lane: "not_applicable", acquisition_method: "computed" });
    expect(mayPublishExampleOutput("probe")).toBe(false);
    for (const label of [undefined, null, "false", 0, true]) {
      registerPersonalDataLabel("probe", false);
      expect(mayPublishExampleOutput("probe")).toBe(true);
      registerPersonalDataLabel("probe", label);
      expect(mayPublishExampleOutput("probe"), String(label)).toBe(false);
    }
  });

  it("opens two ways of getting data and no other, so a method added later starts closed", () => {
    const open = ACQUISITION_METHODS.filter((acquisition_method) => {
      registerDataAccess("probe-method", { lane: "preferred", acquisition_method });
      registerPersonalDataLabel("probe-method", false);
      return mayPublishExampleOutput("probe-method");
    });
    expect(open.sort()).toEqual(["computed", "licensed_bulk"]);
  });

  it("agrees with the manifests: none that is open fetches or carries the personal-data label", () => {
    const open = manifests.filter((m) => mayPublishExampleOutput(m.slug));
    expect(open.length).toBeGreaterThan(50);
    expect(open.filter((m) => m.processes_personal_data !== false).map((m) => m.slug)).toEqual([]);
    const fetching = open.filter((m) =>
      /\b(?:safeFetch|fetch|fetchPage|fetchRendered\w*)\(|browserless|serper/i.test(
        readFileSync(resolve(CAPABILITIES, `${m.slug}.ts`), "utf8").replace(/^\s*(?:\/\/|\*).*$/gm, ""),
      )).map((m) => m.slug);
    // http-to-curl writes a fetch() call into its answer; it makes none.
    expect(fetching).toEqual(["http-to-curl"]);
  });
});
