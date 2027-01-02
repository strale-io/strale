import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./postal-code-lookup.js";

const exec = getDirectExecutor("postal-code-lookup")!;

describe("postal-code-lookup", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty or whitespace-only postal_code before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'postal_code' is required/);
    await expect(exec({ postal_code: "   " })).rejects.toThrow(/'postal_code' is required/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("parses places and numeric coordinates for a valid postal code", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          "post code": "111 22",
          country: "Sweden",
          "country abbreviation": "SE",
          places: [
            {
              "place name": "Stockholm",
              state: "Stockholm",
              "state abbreviation": "AB",
              latitude: "59.3293",
              longitude: "18.0686",
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const { output, provenance } = await exec({ postal_code: "111 22", country_code: "SE" });

    expect(String(fetchMock.mock.calls[0][0])).toBe("https://api.zippopotam.us/se/111%2022");
    expect(output.valid).toBe(true);
    expect(output.country_code).toBe("SE");
    expect(output.country_name).toBe("Sweden");
    expect(output.places).toEqual([
      {
        name: "Stockholm",
        state: "Stockholm",
        state_abbreviation: "AB",
        latitude: 59.3293,
        longitude: 18.0686,
      },
    ]);
    expect(provenance.source).toBe("zippopotam.us");
  });

  it("returns structured valid=false output on HTTP 404 and throws on upstream 5xx", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Not Found", { status: 404 }));
    const notFound = await exec({ postal_code: "00000", country_code: "US" });
    expect(notFound.output.valid).toBe(false);
    expect(notFound.output.places).toEqual([]);
    expect(notFound.output.error).toBe("Postal code not found");

    fetchMock.mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }));
    await expect(exec({ postal_code: "10001" })).rejects.toThrow(/Zippopotam\.us error: HTTP 503/);
  });
});
