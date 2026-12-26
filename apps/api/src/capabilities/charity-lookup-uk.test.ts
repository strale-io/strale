import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./charity-lookup-uk.js";

const exec = getDirectExecutor("charity-lookup-uk")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

const SAMPLE_CHARITY = {
  id: "GB-CHC-202918",
  charityNumber: "202918",
  name: "OXFAM",
  companyNumber: "00612172",
  active: true,
  dateRegistered: "1962-09-25",
  dateRemoved: null,
  description: "Relief of poverty",
  url: "https://www.oxfam.org.uk",
  latestIncome: 400000000,
  latestSpending: 380000000,
  latestEmployees: 2100,
  latestVolunteers: 18000,
  latestFinancialYearEnd: "2025-03-31",
  trusteeCount: 12,
};

describe("charity-lookup-uk", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty or whitespace-only input before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'charity_number' or 'name' is required/);
    await expect(exec({ charity_number: "   " })).rejects.toThrow(/'charity_number' or 'name' is required/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("looks up an England & Wales charity by number and formats output", async () => {
    fetchMock.mockResolvedValueOnce(ok(SAMPLE_CHARITY));

    const { output, provenance } = await exec({ charity_number: "202 918" });

    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "https://findthatcharity.uk/orgid/GB-CHC-202918.json",
    );
    expect(output.charity_name).toBe("OXFAM");
    expect(output.charity_number).toBe("202918");
    expect(output.company_number).toBe("00612172");
    expect(output.status).toBe("registered");
    expect(output.latest_income).toBe(400000000);
    expect(output.trustee_count).toBe(12);
    expect(provenance.source).toBe("findthatcharity.uk");
  });

  it("falls back to the Scottish register when England & Wales returns 404", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
      .mockResolvedValueOnce(ok({ ...SAMPLE_CHARITY, id: "GB-SC-SC012345", charityNumber: "SC012345", active: false }));

    const { output } = await exec({ charity_number: "012345" });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toBe(
      "https://findthatcharity.uk/orgid/GB-SC-SC012345.json",
    );
    expect(output.charity_number).toBe("SC012345");
    expect(output.status).toBe("removed");
  });

  it("searches charities by name when input is not a registration number", async () => {
    fetchMock.mockResolvedValueOnce(
      ok({
        results: [
          { name: "Oxfam", id: "GB-CHC-202918", active: true },
          { name: "Oxfam Removed", charityNumber: "999999", active: false },
        ],
      }),
    );

    const { output, provenance } = await exec({ name: "Oxfam" });

    expect(String(fetchMock.mock.calls[0][0])).toBe(
      "https://findthatcharity.uk/api/v1/organisations/?q=Oxfam&limit=5",
    );
    expect(output.search_term).toBe("Oxfam");
    expect(output.results_count).toBe(2);
    expect(output.charities).toEqual([
      { name: "Oxfam", charity_number: "202918", status: "registered" },
      { name: "Oxfam Removed", charity_number: "999999", status: "removed" },
    ]);
    expect(provenance.source).toBe("findthatcharity.uk");
  });

  it("throws a clear error when charity number is missing in both registers", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }));

    await expect(exec({ charity_number: "999999" })).rejects.toThrow(/Charity not found with number 999999/);
  });

  it("surfaces upstream HTTP errors cleanly", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Unavailable", { status: 503 }));
    await expect(exec({ charity_number: "202918" })).rejects.toThrow(/HTTP 503/);

    fetchMock.mockResolvedValueOnce(new Response("Server Error", { status: 500 }));
    await expect(exec({ name: "Unknown Charity" })).rejects.toThrow(/Name search is not available via free APIs/);
  });
});
