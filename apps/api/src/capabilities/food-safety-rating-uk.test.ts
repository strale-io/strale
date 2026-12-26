import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./food-safety-rating-uk.js";

const exec = getDirectExecutor("food-safety-rating-uk")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

describe("food-safety-rating-uk", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty or whitespace-only name before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'name' .* is required/);
    await expect(exec({ name: "   " })).rejects.toThrow(/'name' .* is required/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("queries FSA API with x-api-version: 2, caps max_results, and aggregates rating distribution", async () => {
    fetchMock.mockResolvedValueOnce(
      ok({
        meta: { totalCount: 12 },
        establishments: [
          {
            BusinessName: "Dishoom Shoreditch",
            BusinessType: "Restaurant/Cafe/Canteen",
            RatingValue: "5",
            RatingDate: "2026-06-15T00:00:00",
            AddressLine1: "7 Boundary Street",
            AddressLine2: "",
            AddressLine3: "London",
            PostCode: "E2 7JE",
            LocalAuthorityName: "Hackney",
            scores: { Hygiene: 0, Structural: 5, ConfidenceInManagement: 0 },
            FHRSID: 551234,
          },
          {
            BusinessName: "Dishoom Soho",
            BusinessType: "Restaurant/Cafe/Canteen",
            RatingValue: "5",
            RatingDate: "2026-05-01T00:00:00",
            AddressLine1: "22 Kingly Street",
            PostCode: "W1B 5QB",
            LocalAuthorityName: "Westminster",
            scores: null,
            FHRSID: 551235,
          },
        ],
      }),
    );

    const { output, provenance } = await exec({
      business_name: "Dishoom",
      location: "London",
      max_results: 200,
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(
      "https://api.ratings.food.gov.uk/Establishments?name=Dishoom&pageSize=50&address=London",
    );
    expect(init.headers["x-api-version"]).toBe("2");
    expect(output.search_term).toBe("Dishoom");
    expect(output.location).toBe("London");
    expect(output.total_results).toBe(12);
    expect(output.returned_count).toBe(2);
    expect(output.rating_distribution).toEqual({ "5": 2 });
    const first = (output.establishments as Array<Record<string, unknown>>)[0];
    expect(first.address).toBe("7 Boundary Street, London, E2 7JE");
    expect(first.scores).toEqual({ hygiene: 0, structural: 5, confidence_in_management: 0 });
    expect(provenance.source).toBe("api.ratings.food.gov.uk");
  });

  it("throws when no matching establishments are returned", async () => {
    fetchMock.mockResolvedValueOnce(ok({ establishments: [] }));

    await expect(exec({ name: "Nonexistent Cafe", location: "Bath" })).rejects.toThrow(
      /No food businesses found matching "Nonexistent Cafe" in Bath/,
    );
  });

  it("surfaces FSA upstream HTTP errors cleanly", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Internal Server Error", { status: 500 }));

    await expect(exec({ name: "Dishoom" })).rejects.toThrow(/FSA API returned HTTP 500/);
  });
});
