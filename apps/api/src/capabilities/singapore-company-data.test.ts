import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./singapore-company-data.js";

const exec = getDirectExecutor("singapore-company-data")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const RECORD = {
  uen: "196800306E",
  issuance_agency_desc: "ACRA",
  uen_status_desc: "Registered",
  entity_name: "DBS BANK LTD.",
  entity_type_desc: "Local Company",
  uen_issue_date: "1968-07-16",
  reg_street_name: "MARINA BOULEVARD",
  reg_postal_code: "018982",
};

describe("singapore-company-data", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty or 1-char input before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'uen' or 'company_name' is required/);
    await expect(exec({ company_name: "A" })).rejects.toThrow(/at least 2 characters/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("looks up by UEN and maps entity fields and Tier 1 canonical aliases", async () => {
    fetchMock.mockResolvedValueOnce(ok({ success: true, result: { records: [RECORD] } }));

    const { output, provenance } = await exec({ uen: "196800306e" });

    const url = decodeURIComponent(String(fetchMock.mock.calls[0][0]));
    expect(url).toContain('filters={"uen":"196800306E"}');
    expect(output.entity_name).toBe("DBS BANK LTD.");
    expect(output.legal_name).toBe("DBS BANK LTD.");
    expect(output.primary_registration_id).toBe("196800306E");
    expect(output.is_active).toBe(true);
    expect(output.registered_address).toBe("MARINA BOULEVARD, Singapore 018982");
    expect(output.jurisdiction).toBe("SG");
    expect(provenance.source).toBe("data.gov.sg");
  });

  it("searches by company name, preferring Registered exact-substring matches", async () => {
    fetchMock.mockResolvedValueOnce(
      ok({
        success: true,
        result: {
          records: [
            { ...RECORD, uen: "190000001A", entity_name: "DBS BANK LTD.", uen_status_desc: "Deregistered" },
            RECORD,
          ],
        },
      }),
    );

    const { output } = await exec({ company_name: "DBS BANK" });

    expect(String(fetchMock.mock.calls[0][0])).toContain("q=DBS+BANK");
    expect(output.uen).toBe("196800306E");
    expect(output.is_active).toBe(true);
  });

  it("surfaces rate-limit 429, HTTP 5xx, success=false, and empty result errors cleanly", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Rate Limited", { status: 429 }));
    await expect(exec({ uen: "196800306E" })).rejects.toThrow(/rate-limited/);

    fetchMock.mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }));
    await expect(exec({ uen: "196800306E" })).rejects.toThrow(/data\.gov\.sg returned HTTP 503/);

    fetchMock.mockResolvedValueOnce(ok({ success: false, result: { records: [] } }));
    await expect(exec({ uen: "196800306E" })).rejects.toThrow(/success=false/);

    fetchMock.mockResolvedValueOnce(ok({ success: true, result: { records: [] } }));
    await expect(exec({ uen: "999999999Z" })).rejects.toThrow(/No Singapore entity found for UEN 999999999Z/);
  });
});
