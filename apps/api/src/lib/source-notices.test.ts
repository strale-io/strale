import { describe, expect, it } from "vitest";
import { bundleProvenance, storedBundleProvenance } from "./source-notices.js";

const T1 = "2026-12-24T10:00:01.000Z";
const T2 = "2026-12-24T10:00:02.000Z";

describe("bundleProvenance", () => {
  it("returns a step's notice with its licence", () => {
    expect(bundleProvenance(["se"], {
      se: { source: "register", fetched_at: T1, attribution: "Source: Register", license: "CC BY 4.0", license_url: "https://example.com/by" },
    })).toEqual({
      source: "register", fetched_at: T1,
      attributions: [{ tool: "se", attribution: "Source: Register", license: "CC BY 4.0", license_url: "https://example.com/by" }],
    });
  });

  it("keeps the bundle's step order, whatever order the steps finished in", () => {
    const p = bundleProvenance(["a", "b"], {
      b: { source: "B", fetched_at: T1, attribution: "b" },
      a: { source: "A", fetched_at: T2, attribution: "a" },
    })!;
    expect(p.attributions.map((n) => n.tool)).toEqual(["a", "b"]);
    expect(p).toMatchObject({ source: "A; B", fetched_at: T1 });
  });

  it("lists every notice of a tool that has several, and each only once", () => {
    const p = bundleProvenance(["places", "places"], { places: { attribution: ["one", "two", "one"] } })!;
    expect(p.attributions).toEqual([{ tool: "places", attribution: "one" }, { tool: "places", attribution: "two" }]);
  });

  it("names both tools when two steps owe the same notice", () => {
    const p = bundleProvenance(["a", "b"], { a: { attribution: "same" }, b: { attribution: "same" } })!;
    expect(p.attributions.map((n) => n.tool)).toEqual(["a", "b"]);
  });

  it("reads the Swiss and Cypriot registers' keys, each notice with its own licence", () => {
    const p = bundleProvenance(["ch", "cy"], {
      ch: { data_attribution: "Zefix" },
      cy: { attribution: "first source", license: "L1", tier_2_attribution: "second source", tier_2_license: "L2", tier_2_license_url: "https://example.com/l2" },
    })!;
    expect(p.attributions).toEqual([
      { tool: "ch", attribution: "Zefix" },
      { tool: "cy", attribution: "first source", license: "L1" },
      { tool: "cy", attribution: "second source", license: "L2", license_url: "https://example.com/l2" },
    ]);
  });

  it("reads a notice that stands in `license` alone, as breach-exposure-check's does", () => {
    const p = bundleProvenance(["breach"], { breach: { source: "B", license: "CC BY 4.0, data from Example (https://example.com)" } })!;
    expect(p.attributions).toEqual([{ tool: "breach", attribution: "CC BY 4.0, data from Example (https://example.com)" }]);
  });

  it("reads the notices of the tools a composed tool ran, as invoice-counterparty-check keeps them", () => {
    const p = bundleProvenance(["counterparty"], { counterparty: { source: "A; B; C", fetched_at: T1, signals: [
      { check: "registry_status", provenance: { source: "A", attribution: "a", license: "CC BY 4.0" } },
      { check: "sanctions", provenance: { source: "B" } },
      { check: "tax_id" }, null,
    ] } })!;
    expect(p.attributions).toEqual([{ tool: "counterparty", attribution: "a", license: "CC BY 4.0" }]);
  });

  it("is absent when no step owes a notice", () => {
    expect(bundleProvenance(["a", "b", "skipped"], { a: { source: "A", fetched_at: T1 }, b: undefined })).toBeUndefined();
    expect(bundleProvenance(["a"], { a: { attribution: " " } })).toBeUndefined();
    expect(bundleProvenance(["a"], { a: { attribution: null } })).toBeUndefined();
  });

  it("always has a source and a readable fetched_at, which published clients read", () => {
    const p = bundleProvenance(["a"], { a: { attribution: "a", fetched_at: "not a date" } })!;
    expect(p.source).toBe("bundle steps");
    expect(Number.isNaN(Date.parse(p.fetched_at))).toBe(false);
  });
});

describe("storedBundleProvenance", () => {
  it("returns a stored notice list and nothing for older rows", () => {
    const p = bundleProvenance(["a"], { a: { attribution: "a" } });
    expect(storedBundleProvenance(p)).toEqual(p);
    expect(storedBundleProvenance(null)).toBeUndefined();
    expect(storedBundleProvenance({ source: "x", fetched_at: T1 })).toBeUndefined();
  });
});
