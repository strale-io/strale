/**
 * Every registered tool has a decision on whether a platform may offer it, and the decision agrees
 * with the tool's manifest and with the recorded terms of its sources.
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import yaml from "js-yaml";
import { getDeactivatedCapabilities } from "../capabilities/auto-register.js";
import data from "./platform-resale.data.json" with { type: "json" };
import { PLATFORM_DECISIONS, PLATFORM_LIST_DATE, bundlePlatformResale, listedDecision, platformResale } from "./platform-resale.js";
import { VENDOR_TERMS_RECORDS } from "./vendor-terms.js";

type Access = { lane?: string; acquisition_method?: string };
const dir = new URL("../../../../manifests/", import.meta.url);
const off = getDeactivatedCapabilities();
const registered = new Map<string, Access>();
for (const file of readdirSync(dir).filter((f) => f.endsWith(".yaml"))) {
  const m = yaml.load(readFileSync(new URL(file, dir), "utf8")) as { slug?: string; data_access?: Access };
  if (m?.slug && !off.has(m.slug)) registered.set(m.slug, m.data_access ?? {});
}
const recordsOf = (slug: string) => VENDOR_TERMS_RECORDS.filter((r) => r.capabilities.includes(slug));
const decided = (d: string) => Object.keys(PLATFORM_DECISIONS).filter((s) => PLATFORM_DECISIONS[s] === d);

/**
 * These eight look up only the domain or email address the customer sends, in public DNS or on that
 * domain's own server. Their manifests name a method for the lookup, so the lane alone does not show it.
 */
const DNS_TOOLS = [
  "dns-lookup", "mx-lookup", "email-auth-check", "email-validate", "email-validate-bulk",
  "domain-reputation", "tech-stack-detect", "email-reputation-score",
];

/** Reads our own built-in table of licences and sends no request. */
const OWN_TABLE = ["license-compatibility-check"];

/**
 * The Swiss register's written terms let the data be used further when its origin and any change are
 * named: docs/operations/vendor-permissions/2026-03-20-zefix.md. Every other written permission covers
 * only Strale's own API, so a tool that rests on one stays on the list.
 */
const WRITTEN_TERMS_ALLOW = ["swiss-company-data"];

describe("which tools a platform may offer", () => {
  it("has a decision for every registered tool, and none for a tool that is gone", () => {
    const missing = [...registered.keys()].filter((s) => !Object.hasOwn(PLATFORM_DECISIONS, s)).sort();
    const stale = Object.keys(PLATFORM_DECISIONS).filter((s) => !registered.has(s)).sort();
    expect({ missing, stale }, "Decide each tool in platform-resale.data.json. Unclear terms are \"checking\".").toEqual({ missing: [], stale: [] });
  });

  it("uses only the five decisions", () => {
    const known = ["no_source", "caller_source", "open_terms", "limited", "checking"];
    expect(Object.entries(PLATFORM_DECISIONS).filter(([, d]) => !known.includes(d))).toEqual([]);
  });

  it("says there is no source only for a tool whose manifest names none", () => {
    const wrong = decided("no_source").filter((s) => !OWN_TABLE.includes(s) && (registered.get(s)?.lane !== "not_applicable" || recordsOf(s).length > 0));
    expect(wrong).toEqual([]);
  });

  it("says the source is the customer's only for a tool that fetches what the customer names", () => {
    const wrong = decided("caller_source").filter((s) => !DNS_TOOLS.includes(s) && registered.get(s)?.acquisition_method !== "customer_directed_fetch");
    expect(wrong).toEqual([]);
    expect(decided("caller_source").filter((s) => recordsOf(s).length > 0)).toEqual([]);
  });

  it("calls terms open only when every recorded source permits it in its published terms", () => {
    const wrong = decided("open_terms").filter((s) => {
      const records = recordsOf(s);
      const open = records.every((r) => r.resale === "permitted" && (r.basis === "published_terms" || WRITTEN_TERMS_ALLOW.includes(s)));
      return records.length === 0 || !open;
    });
    expect(wrong).toEqual([]);
  });

  it("gives the list a new date when a tool joins it, leaves it or gets another reason", () => {
    const listed = Object.keys(PLATFORM_DECISIONS).filter((s) => !platformResale(s)).sort();
    const digest = createHash("sha256").update(`${PLATFORM_LIST_DATE}\n${listed.map((s) => `${s} ${listedDecision(s)}`).join("\n")}`).digest("hex").slice(0, 16);
    expect(digest, "The list changed. Put today's date in as_of, and this digest in list_digest.").toBe(data.list_digest);
    expect(PLATFORM_LIST_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("answers no for a tool it does not know, and for a bundled check with one listed step", () => {
    expect(platformResale("no-such-tool")).toBe(false);
    expect(platformResale("constructor")).toBe(false);
    expect(listedDecision("no-such-tool")).toBe("checking");
    expect(platformResale("iban-validate")).toBe(true);
    expect(listedDecision("iban-validate")).toBeNull();
    expect(platformResale("google-search")).toBe(false);
    expect(listedDecision("google-search")).toBe("limited");
    expect(bundlePlatformResale(["iban-validate", "uk-company-data"])).toBe(true);
    expect(bundlePlatformResale(["iban-validate", "google-search"])).toBe(false);
    expect(bundlePlatformResale([])).toBe(false);
  });
});
