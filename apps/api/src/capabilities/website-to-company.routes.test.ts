import { existsSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COUNTRY_TO_CAPABILITY } from "./website-to-company.js";
import { getDeactivatedCapabilities } from "./auto-register.js";
import { getExecutor, registerCapability } from "./index.js";

// AU used to route to australian-company-data, deactivated on 2026-04-29, so
// every Australian domain silently fell through to WHOIS-only.
describe("website-to-company routing table", () => {
  it("never routes to a deactivated capability", () => {
    const dead = getDeactivatedCapabilities();
    // Lithuania is off only while its register blocks our host (see the
    // reason in auto-register.ts) and is expected back; the route simply finds
    // no executor meanwhile. Anything else on this list must be removed from
    // the table, as Australia was.
    const expectedBack = new Set(["lithuanian-company-data"]);
    const bad = Object.entries(COUNTRY_TO_CAPABILITY)
      .filter(([, v]) => dead.has(v.slug) && !expectedBack.has(v.slug))
      .map(([cc, v]) => `${cc} -> ${v.slug}`);
    expect(bad).toEqual([]);
  });
  it("routes only to capabilities that exist", () => {
    const manifests = new URL("../../../../manifests/", import.meta.url);
    const missing = Object.entries(COUNTRY_TO_CAPABILITY).filter(([, v]) => !existsSync(new URL(`${v.slug}.yaml`, manifests))).map(([cc, v]) => `${cc} -> ${v.slug}`);
    expect(missing).toEqual([]);
  });
  it("does not route Australia to a name search it cannot do", () => {
    expect(COUNTRY_TO_CAPABILITY.AU).toBeUndefined();
  });
});

// brazilian-company-data is paused (2026-12-23, block 0181). It only ever took
// a CNPJ, and this chain has a company name, so the route is gone.
describe("website-to-company on a .br site while brazilian-company-data is paused", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("says no registry was used, and never calls the paused executor even if it is loaded", async () => {
    expect(COUNTRY_TO_CAPABILITY.BR).toBeUndefined();
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const registryCall = vi.fn(async () => ({ output: { company_name: "WRONG" }, provenance: { source: "stub", fetched_at: "" } }));
    registerCapability("brazilian-company-data", registryCall);
    registerCapability("meta-extract", async () => ({ output: { title: "Exemplo Ltda | Home" }, provenance: { source: "stub", fetched_at: "" } }));
    registerCapability("whois-lookup", async () => ({ output: { registrar: "NIC.br" }, provenance: { source: "stub", fetched_at: "" } }));

    const result = await getExecutor("website-to-company")!({ url: "https://www.exemplo.com.br/" });

    expect(registryCall).not.toHaveBeenCalled();
    expect(result.output).toMatchObject({
      domain: "exemplo.com.br",
      company_name_extracted: "Exemplo Ltda",
      country_detected: "BR",
      company: null,
      registry_used: null,
      resolution_method: "whois_only",
      confidence: "low",
    });
    expect(result.provenance.source).toBe("Website meta + WHOIS");
  });
});
