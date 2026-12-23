import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { cvss3BaseScore, extractSeverity } from "./cve-lookup.js";

import "./insolvency-check.js";
import "./fr-bodacc-lookup.js";
import "./license-compatibility-check.js";
import "./data-protection-authority-lookup.js";
import "./work-permit-requirements.js";
import "./eu-ai-act-classify.js";

const run = (slug: string, input: Record<string, unknown>) => getDirectExecutor(slug)!(input as any) as Promise<{ output: any }>;

describe("cve-lookup severity from CVSS vector", () => {
  it("scores the CVSS 3.1 vector, not the version number", () => {
    expect(cvss3BaseScore("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H")).toBe(9.8);
    expect(cvss3BaseScore("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H")).toBe(10);
    expect(cvss3BaseScore("CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:U/C:L/I:N/A:N")).toBe(3.3);
  });
  it("critical vector without database_specific is critical, not low", () => {
    expect(extractSeverity({ severity: [{ type: "CVSS_V3", score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H" }] })).toBe("critical");
  });
  it("unscorable vectors are unknown, never guessed", () => {
    expect(extractSeverity({ severity: [{ type: "CVSS_V4", score: "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N" }] })).toBe("unknown");
    expect(extractSeverity({ severity: [{ type: "CVSS_V3", score: "garbage" }] })).toBe("unknown");
  });
});

describe("insolvency-check 404 handling", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => { process.env.COMPANIES_HOUSE_API_KEY = "x"; fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const res = (status: number, body: unknown = {}) => ({ status, ok: status < 400, json: async () => body });

  it("unknown company number is found:false, not 'no insolvency'", async () => {
    fetchMock.mockResolvedValueOnce(res(404)).mockResolvedValueOnce(res(404));
    const { output } = await run("insolvency-check", { company_name: "X", country_code: "GB", company_number: "99999999" });
    expect((output as any).found).toBe(false);
    expect((output as any).has_insolvency_proceedings).toBeUndefined();
  });
  it("a network error on the company-profile call is an upstream outage, not a raw error", async () => {
    fetchMock.mockResolvedValueOnce(res(404)).mockRejectedValueOnce(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }));
    await expect(run("insolvency-check", { company_name: "T", country_code: "GB", company_number: "00445790" })).rejects.toThrow(/^Upstream unavailable/);
  });
  it("existing company with no insolvency record is still a clean no-insolvency answer", async () => {
    fetchMock.mockResolvedValueOnce(res(404)).mockResolvedValueOnce(res(200, { company_number: "00445790" }));
    const { output } = await run("insolvency-check", { company_name: "T", country_code: "GB", company_number: "00445790" });
    expect((output as any).has_insolvency_proceedings).toBe(false);
  });
});

describe("fr-bodacc-lookup insolvency not capped by limit", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it("finds a collective procedure older than the newest `limit` records", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const where = decodeURIComponent(String(url));
      const collective = where.includes('familleavis="collective"');
      const body = collective
        ? { total_count: 1, results: [{ id: "c1", dateparution: "2019-01-01", familleavis: "collective", registre: ["123456789"] }] }
        : { total_count: 40, results: [{ id: "m1", dateparution: "2026-01-01", familleavis: "modification", registre: ["123456789"] }] };
      return { ok: true, status: 200, json: async () => body };
    });
    vi.stubGlobal("fetch", fetchMock);
    const { output } = await run("fr-bodacc-lookup", { siren: "123456789", limit: 1 });
    expect((output as any).has_insolvency_filing).toBe(true);
    expect((output as any).insolvency_count).toBe(1);
    expect((output as any).most_recent_insolvency.date).toBe("2019-01-01");
  });
});

describe("license-compatibility-check unknown licences", () => {
  it.each(["commercial", "internal", "saas", "open-source"])("unknown licence is not compatible (%s)", async (use_case) => {
    const { output } = await run("license-compatibility-check", { licenses: ["MIT", "Totally-Made-Up-1.0"], use_case });
    expect((output as any).compatible).toBe(false);
  });
  it("uses the real SPDX id BUSL-1.1, and BlueOak is OSI approved", async () => {
    const { output } = await run("license-compatibility-check", { licenses: ["busl-1.1", "BlueOak-1.0.0"] });
    const l = (output as any).licenses_analyzed;
    expect(l[0].spdx_id).toBe("BUSL-1.1");
    expect(l[1].osi_approved).toBe(true);
  });
});

describe("data-protection-authority-lookup exact matching", () => {
  it("'US' does not resolve to Austria", async () => {
    await expect(run("data-protection-authority-lookup", { country_code: "US" })).rejects.toThrow(/No DPA found/);
  });
  it("exact code and exact name still work", async () => {
    expect(((await run("data-protection-authority-lookup", { country_code: "se" })).output as any).country_code).toBe("SE");
    expect(((await run("data-protection-authority-lookup", { country: "Austria" })).output as any).country_code).toBe("AT");
  });
});

describe("work-permit-requirements Schengen waiver scope", () => {
  it("US citizen to Ireland (not Schengen) is not told visa-free via the Schengen list", async () => {
    const { output } = await run("work-permit-requirements", { nationality: "US", destination: "IE", purpose: "visit" });
    expect((output as any).permit_type).toBe("national_rules_check");
    expect((output as any).requirements_summary).not.toMatch(/visa-free/);
  });
  it("US citizen to a non-Schengen, non-EU destination gets no waiver claim", async () => {
    const { output } = await run("work-permit-requirements", { nationality: "US", destination: "BR", purpose: "visit" });
    expect((output as any).permit_type).toBe("national_rules_check");
  });
  it("US citizen to Germany still visa-free", async () => {
    const { output } = await run("work-permit-requirements", { nationality: "US", destination: "DE", purpose: "visit" });
    expect((output as any).visa_required).toBe(false);
  });
});

describe("eu-ai-act-classify predictive policing", () => {
  it("predictive policing together with profiling is still unacceptable, not high-risk", async () => {
    const { output } = await run("eu-ai-act-classify", { description: "Predictive policing tool that uses profiling of individuals" });
    expect(output.risk_level).toBe("unacceptable");
  });
  it("is prohibited under Article 5(1)(d), not merely high-risk", async () => {
    const { output } = await run("eu-ai-act-classify", { description: "A predictive policing system that scores individuals' likelihood of committing a crime" });
    expect((output as any).risk_level).toBe("unacceptable");
    expect((output as any).prohibited).toBe(true);
    expect((output as any).applicable_articles).toContain("Article 5(1)(d)");
  });
});
