import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./us-product-recall-search.js";

const exec = getDirectExecutor("us-product-recall-search")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

describe("us-product-recall-search", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty input and invalid dates before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'query' .* or 'manufacturer' is required/);
    await expect(exec({ query: "battery", date_from: "20260101" })).rejects.toThrow(
      /'date_from' must be an ISO date/,
    );
    await expect(exec({ manufacturer: "Acme", date_to: "2026-1-1" })).rejects.toThrow(
      /'date_to' must be an ISO date/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("queries CPSC saferproducts.gov API with filters and maps recall details", async () => {
    fetchMock.mockResolvedValueOnce(
      ok([
        {
          RecallID: 10123,
          RecallNumber: "26-042",
          RecallDate: "2026-02-15T00:00:00",
          Title: "Acme Recalls Portable Power Banks Due to Fire Hazard",
          Description: "The lithium-ion battery can overheat.",
          URL: "https://www.cpsc.gov/Recalls/2026/acme-power-bank",
          Hazards: [{ Name: "Fire and burn hazards." }],
          Manufacturers: [{ Name: "Acme Corp." }],
          Products: [{ Name: "Power Bank", Model: "PB-100", NumberOfUnits: "About 15,000" }],
        },
      ]),
    );

    const { output, provenance } = await exec({
      query: "power bank",
      manufacturer: "Acme",
      date_from: "2026-01-01",
      date_to: "2026-12-31",
    });

    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("https://www.saferproducts.gov/RestWebServices/Recall?");
    expect(url).toContain("format=json");
    expect(url).toContain("RecallTitle=power+bank");
    expect(url).toContain("Manufacturer=Acme");
    expect(url).toContain("RecallDateStart=2026-01-01");
    expect(url).toContain("RecallDateEnd=2026-12-31");
    expect(output.result_count).toBe(1);
    const recall = (output.recalls as Array<Record<string, unknown>>)[0];
    expect(recall.recall_number).toBe("26-042");
    expect(recall.hazard).toBe("Fire and burn hazards.");
    expect(recall.manufacturers).toEqual(["Acme Corp."]);
    expect(recall.products).toEqual([{ name: "Power Bank", model: "PB-100", units: "About 15,000" }]);
    expect(provenance.source).toBe("saferproducts.gov");
  });

  it("surfaces CPSC upstream HTTP errors cleanly", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Bad Gateway", { status: 502 }));
    await expect(exec({ query: "stroller" })).rejects.toThrow(/CPSC recalls API returned HTTP 502/);
  });
});
