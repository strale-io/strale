/**
 * Every active capability declares its data-access lane and acquisition
 * method (DEC-20261023-A). The block lives in its manifest; auto-register
 * reads it and getExecutor stamps it onto provenance (lib/data-access.ts).
 *
 * Deactivated capabilities are exempt: a capability in the rule's "never"
 * lane is switched off, not labelled.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import yaml from "js-yaml";
import { parseDataAccess } from "./data-access.js";
import { APPROVED_CALLER_PAGE_TOOLS, recordPermitsResale, VENDOR_TERMS_RECORDS } from "./vendor-terms.js";
import { getDeactivatedCapabilities } from "../capabilities/auto-register.js";

const manifestsDir = resolve(import.meta.dirname, "..", "..", "..", "..", "manifests");
const manifests = readdirSync(manifestsDir)
  .filter((f) => f.endsWith(".yaml"))
  .map((f) => yaml.load(readFileSync(resolve(manifestsDir, f), "utf8")) as Record<string, unknown> & { slug: string })
  .filter((m) => m && typeof m.slug === "string");
const deactivated = getDeactivatedCapabilities();
const capabilitiesDir = resolve(import.meta.dirname, "..", "capabilities");

/** The shared fetch path that checks robots.txt and stops at a block (PR #723). */
const CHECKED_FETCH = /fetchRenderedHtml(Fresh)?\(|fetchPage\(|fetchCompanyPage\(|assertRobotsAllowed\(/;
/**
 * safeFetch does the same itself, on every redirect hop, for a call that names
 * the page-read method (safe-fetch.ts). It counts only when every safeFetch
 * call in the file names it, so one unchecked call beside a checked one fails.
 * An availability probe skips the challenge check, and a plain fetch() skips
 * everything, so neither may stand in the same file.
 */
function everySafeFetchIsAPageRead(src: string): boolean {
  const calls = src.split(/\bsafeFetch\(/).slice(1);
  if (/\bavailability_probe\b|(?<![\w$])fetch\(/.test(src)) return false;
  return calls.length > 0 && calls.every((call) => /^[^;]*?\bacquisitionMethod: "customer_directed_fetch"/.test(call));
}

describe("manifest data_access blocks (DEC-20261023-A)", () => {
  it("reads the catalogue", () => {
    expect(manifests.length).toBeGreaterThan(275);
  });

  it("every active manifest declares a valid data_access block", () => {
    const problems: string[] = [];
    for (const m of manifests) {
      if (deactivated.has(m.slug)) continue;
      if (m.data_access === undefined) {
        problems.push(`${m.slug}: missing data_access (add lane and acquisition_method; see lib/data-access.ts)`);
        continue;
      }
      const r = parseDataAccess(m.data_access);
      if (!r.ok) problems.push(`${m.slug}: ${r.errors.join("; ")}`);
    }
    expect(problems).toEqual([]);
  });

  it("only a tool that reads the caller's page is listed by name instead of recorded terms", () => {
    for (const slug of Object.keys(APPROVED_CALLER_PAGE_TOOLS)) {
      if (slug === "search-and-read") continue; // the next test
      const access = parseDataAccess(manifests.find((m) => m.slug === slug)?.data_access);
      expect(access, slug).toMatchObject({ ok: true, value: { acquisition_method: "customer_directed_fetch", checks: "recorded" } });
    }
  });

  it("search-and-read alone may read pages its caller did not name, and its search still needs recorded terms (DEC-20261230-A)", () => {
    expect(APPROVED_CALLER_PAGE_TOOLS["search-and-read"]).toBe("2026-12-30");
    const manifest = manifests.find((m) => m.slug === "search-and-read");
    expect(parseDataAccess(manifest?.data_access)).toMatchObject({
      ok: true,
      value: { acquisition_method: "vendor_api", upstream_vendor: "serper", checks: "recorded", checks_note: expect.stringContaining("DEC-20261230-A") },
    });
    expect(manifest).toMatchObject({ price_cents: 15, processes_personal_data: true });
    // The founder's yes covers the pages, not the search: without the vendor's record the tool is not listed on terms.
    const serper = VENDOR_TERMS_RECORDS.filter((r) => r.capabilities.includes("search-and-read"));
    expect(serper.map((r) => [r.vendor, r.resale])).toEqual([[expect.stringMatching(/serper/i), "permitted"]]);
  });

  it("every block present on a deactivated manifest is still valid", () => {
    const problems = manifests
      .filter((m) => deactivated.has(m.slug) && m.data_access !== undefined)
      .map((m) => ({ slug: m.slug, r: parseDataAccess(m.data_access) }))
      .filter(({ r }) => !r.ok)
      .map(({ slug }) => slug);
    expect(problems).toEqual([]);
  });

  it("names the vendor on every capability whose terms are recorded in vendor-terms.ts", () => {
    // The proposal named this gap: the SERP tools returned only {source, fetched_at}.
    const bySlug = new Map(manifests.map((m) => [m.slug, m]));
    const problems: string[] = [];
    for (const record of VENDOR_TERMS_RECORDS) {
      for (const slug of record.capabilities) {
        const m = bySlug.get(slug);
        if (!m || deactivated.has(slug)) continue;
        const r = parseDataAccess(m.data_access);
        if (!r.ok) continue; // reported above
        if (r.value.lane === "not_applicable") {
          problems.push(`${slug}: calls ${record.vendor} but declares no data access`);
        } else if (!r.value.upstream_vendor) {
          problems.push(`${slug}: calls ${record.vendor} but names no upstream_vendor`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("claims recorded checks for vendor data only where vendor-terms.ts records resale as permitted for that tool", () => {
    // An allowlist, not a denylist: a vendor nobody has recorded cannot back a
    // "recorded" claim, whatever its manifest says.
    const permitted = new Set(
      // Terms that leave resale open stay "pending", also when Petter accepted selling the tool (accepted_in).
      VENDOR_TERMS_RECORDS.filter((rec) => rec.resale !== "unverified" && recordPermitsResale(rec)).flatMap((rec) => [...rec.capabilities]),
    );
    const problems: string[] = [];
    for (const m of manifests) {
      if (deactivated.has(m.slug)) continue;
      const r = parseDataAccess(m.data_access);
      if (!r.ok || r.value.checks !== "recorded" || r.value.acquisition_method === "customer_directed_fetch") continue;
      if (!permitted.has(m.slug)) problems.push(`${m.slug}: checks recorded, but no vendor-terms.ts record permits resale for it`);
    }
    expect(problems).toEqual([]);
  });

  it("claims recorded checks for a customer-directed fetch only on the checked fetch path", () => {
    const problems: string[] = [];
    for (const m of manifests) {
      if (deactivated.has(m.slug)) continue;
      const r = parseDataAccess(m.data_access);
      if (!r.ok || r.value.acquisition_method !== "customer_directed_fetch" || r.value.checks !== "recorded") continue;
      const src = readFileSync(resolve(capabilitiesDir, `${m.slug}.ts`), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
      if (!CHECKED_FETCH.test(src) && !everySafeFetchIsAPageRead(src)) problems.push(`${m.slug}: checks recorded but never fetches through web-provider, assertRobotsAllowed or a safeFetch page read`);
    }
    expect(problems).toEqual([]);
  });

  it("a safeFetch call that does not name the page-read method is not a checked fetch", () => {
    const checked = 'await safeFetch(url, { acquisitionMethod: "customer_directed_fetch", signal });';
    expect(everySafeFetchIsAPageRead(checked)).toBe(true);
    for (const src of ["", "await safeFetch(url, { signal });", `${checked} await safeFetch(other);`, `await safeFetch(other); ${checked}`, checked.replace("customer_directed_fetch", "direct_api"),
      `${checked} await fetch(other);`, `${checked} await globalThis.fetch(other);`, checked.replace("signal }", 'purpose: "availability_probe" }')]) {
      expect(everySafeFetchIsAPageRead(src), src).toBe(false);
    }
  });
});
