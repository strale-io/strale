import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { getExecutor, registerCapability } from "../capabilities/index.js";
import { registerDataAccess } from "./data-access.js";
import { recordVendorCost, snapshotCallCost, withCallCost } from "./call-cost.js";
import { FREE_UPSTREAMS } from "./free-upstreams.js";
import { FAMILIES_DIR, familyNames, loadSource } from "../families/registry.js";

const repo = fileURLToPath(new URL("../../../../", import.meta.url));
const capDir = fileURLToPath(new URL("../capabilities/", import.meta.url));

// Clients for upstreams that bill Strale per call without going through a
// metered wrapper. A listed slug that imports one could hide a real cost.
const PAID_UNMETERED_MODULES = ["paid-call-guard", "openapi-resolver", "alchemy-client", "eth-rpc-endpoints"];
const PAID_VENDOR_KEYS = [
  "COBALT_API_KEY", "SEC_API_IO_TOKEN", "EINSEARCH_API_KEY", "CBEAPI_KEY", "AVIATIONSTACK_API_KEY",
  "COURTLISTENER_API_TOKEN", "DILISENSE_API_KEY", "SERPER_API_KEY", "ESORTCODE_API_KEY", "OPENREGISTER_API_KEY",
  "JUSTIZONLINE_API_KEY",
];

function executorSources(slug: string): string {
  return [`${capDir}${slug}.ts`, `${capDir}providers/${slug}.ts`]
    .filter((p) => existsSync(p)).map((p) => readFileSync(p, "utf8")).join("\n");
}

/** Reasons a slug may not be listed as free; empty when it may. */
function paidUpstreamFindings(slug: string): string[] {
  return sourceFindings(executorSources(slug));
}

function sourceFindings(src: string): string[] {
  const findings: string[] = [];
  if (!src) findings.push("no executor source");
  for (const mod of PAID_UNMETERED_MODULES) if (src.includes(`/${mod}.js"`)) findings.push(`imports ${mod}`);
  for (const key of PAID_VENDOR_KEYS) if (src.includes(key)) findings.push(`reads ${key}`);
  if (src.includes("buildBrowserlessRequestUrl") && !src.includes("browserlessFetch")) findings.push("calls Browserless without browserlessFetch");
  return findings;
}

describe("FREE_UPSTREAMS", () => {
  const slugs = Object.keys(FREE_UPSTREAMS);

  it("lists only capabilities that would otherwise record an unmetered upstream", () => {
    const problems: string[] = [];
    for (const slug of slugs) {
      const path = `${repo}manifests/${slug}.yaml`;
      if (!existsSync(path)) { problems.push(`${slug}: no manifest`); continue; }
      const method = (parse(readFileSync(path, "utf8")) as { data_access?: { acquisition_method?: string } }).data_access?.acquisition_method;
      if (!method) problems.push(`${slug}: manifest has no data_access block`);
      else if (method === "computed") problems.push(`${slug}: computed already records a zero`);
    }
    expect(problems).toEqual([]);
  });

  it("lists no slug whose executor reaches a paid, unmetered upstream", () => {
    const problems = slugs.flatMap((slug) => paidUpstreamFindings(slug).map((f) => `${slug}: ${f}`));
    expect(problems).toEqual([]);
  });

  it("holds family tools, whose cost is declared once per source, to the same guard", () => {
    const shared = readFileSync(`${FAMILIES_DIR}/source-fetch.ts`, "utf8");
    for (const family of familyNames()) {
      if (loadSource(family).manifest.external_cost_cents !== 0) continue;
      expect(sourceFindings(`${shared}\n${readFileSync(`${FAMILIES_DIR}/${family}/engine.ts`, "utf8")}`), family).toEqual([]);
    }
  });

  it("the guard catches known paid upstreams (so the check above is not hollow)", () => {
    for (const slug of ["us-company-data-cobalt", "us-sec-filings-extended", "italian-company-data", "wallet-balance-lookup", "austrian-company-data"]) {
      expect(paidUpstreamFindings(slug), slug).not.toEqual([]);
      expect(FREE_UPSTREAMS[slug], slug).toBeUndefined();
    }
    const rawBrowserless = 'const url = buildBrowserlessRequestUrl(base, "/content", key); await fetch(url);';
    expect(sourceFindings(rawBrowserless)).toEqual(["calls Browserless without browserlessFetch"]);
  });
});

describe("getExecutor cost for a free upstream", () => {
  const stub = async () => ({ output: { ok: true }, provenance: { source: "test", fetched_at: "2026-12-20T00:00:00Z" } });

  it("records a known zero with the source named", async () => {
    registerDataAccess("dns-lookup", { lane: "preferred", acquisition_method: "primary_source" });
    registerCapability("dns-lookup", stub);
    await withCallCost(async () => {
      await getExecutor("dns-lookup")!({ domain: "example.com" });
      const snap = snapshotCallCost();
      expect(snap.cost_cents).toBe("0.000000000");
      expect(snap.cost_breakdown.unknowns).toEqual([]);
      expect(snap.cost_breakdown.vendors).toEqual([
        expect.objectContaining({ provider: "free_upstream:dns-lookup", cost_cents: 0, source: "DNS" }),
      ]);
    }, 1);
  });

  it("keeps an unlisted upstream unknown", async () => {
    registerDataAccess("paid-upstream-fixture", { lane: "preferred", acquisition_method: "direct_api" });
    registerCapability("paid-upstream-fixture", stub);
    await withCallCost(async () => {
      await getExecutor("paid-upstream-fixture")!({});
      const snap = snapshotCallCost();
      expect(snap.cost_cents).toBeNull();
      expect(snap.cost_breakdown.unknowns).toContain("unmetered_upstream:paid-upstream-fixture");
    }, 1);
  });

  it("a metered step with an unknown price still makes the call unknown", async () => {
    registerDataAccess("screenshot-url", { lane: "allowed_with_checks", acquisition_method: "customer_directed_fetch", checks: "pending" });
    registerCapability("screenshot-url", async () => { recordVendorCost("browserless", 1, "success"); return stub(); });
    await withCallCost(async () => {
      await getExecutor("screenshot-url")!({ url: "https://example.com" });
      const snap = snapshotCallCost();
      expect(snap.cost_cents).toBeNull();
      expect(snap.cost_breakdown.unknowns).toContain("browserless:allowance_or_plan_unit_price_unknown");
    }, 1);
  });
});
