import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./ip-geolocation.js";

const exec = getDirectExecutor("ip-geolocation")!;

describe("ip-geolocation", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty or invalid IP formats before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'ip' .* is required/);
    await expect(exec({ ip: "not-an-ip!" })).rejects.toThrow(/Invalid IP address format/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns normalized geolocation fields for a valid IP address", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "success",
          query: "194.47.250.1",
          country: "Sweden",
          countryCode: "SE",
          region: "AB",
          regionName: "Stockholm",
          city: "Stockholm",
          zip: "111 22",
          lat: 59.3293,
          lon: 18.0686,
          timezone: "Europe/Stockholm",
          isp: "SUNET",
          org: "Swedish University Computer Network",
          as: "AS1653 SUNET",
          mobile: false,
          proxy: false,
          hosting: true,
        }),
        { status: 200 },
      ),
    );

    const { output, provenance } = await exec({ ip: "194.47.250.1" });

    expect(String(fetchMock.mock.calls[0][0])).toContain("http://ip-api.com/json/194.47.250.1?fields=");
    expect(output.ip).toBe("194.47.250.1");
    expect(output.country).toBe("Sweden");
    expect(output.country_code).toBe("SE");
    expect(output.city).toBe("Stockholm");
    expect(output.coordinates).toEqual({ latitude: 59.3293, longitude: 18.0686 });
    expect(output.is_hosting).toBe(true);
    expect(provenance.source).toBe("ip-api.com");
  });

  it("surfaces ip-api fail payloads and HTTP errors cleanly", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ status: "fail", message: "reserved range" }), { status: 200 }),
    );
    await expect(exec({ ip: "127.0.0.1" })).rejects.toThrow(/IP lookup failed: reserved range/);

    fetchMock.mockResolvedValueOnce(new Response("Rate Limited", { status: 429 }));
    await expect(exec({ ip: "8.8.8.8" })).rejects.toThrow(/ip-api\.com returned HTTP 429/);
  });
});
