import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./ip-risk-score.js";

const exec = getDirectExecutor("ip-risk-score")!;

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

describe("ip-risk-score", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("rejects empty or invalid IP input before calling upstream", async () => {
    await expect(exec({})).rejects.toThrow(/'ip' is required/);
    await expect(exec({ ip: "example.com" })).rejects.toThrow(/Invalid IP address format/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns zero risk with null is_residential for private RFC1918 IPs without calling upstream", async () => {
    const { output, provenance } = await exec({ ip: "192.168.1.10" });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(output.risk_score).toBe(0);
    expect(output.risk_level).toBe("none");
    expect(output.is_residential).toBeNull();
    expect(provenance.source).toBe("strale-ip-risk");
  });

  it("scores high-risk proxy/VPN/datacenter IPs and recognizes public DNS resolvers", async () => {
    fetchMock.mockResolvedValueOnce(
      ok({
        status: "success",
        countryCode: "DE",
        city: "Frankfurt",
        isp: "M247 Europe SRL",
        org: "M247",
        as: "AS9009 M247 Europe SRL",
        proxy: true,
        hosting: true,
        mobile: false,
      }),
    );

    const { output, provenance } = await exec({ ip: "185.220.100.1" });

    expect(output.risk_score).toBe(85);
    expect(output.risk_level).toBe("high");
    expect(output.is_proxy).toBe(true);
    expect(output.is_vpn).toBe(true);
    expect(output.is_datacenter).toBe(true);
    expect(output.is_residential).toBe(false);
    expect(output.threats).toEqual(["proxy_detected", "vpn_suspected", "datacenter_ip"]);
    expect(provenance.source).toBe("ip-api.com+strale-risk");

    fetchMock.mockResolvedValueOnce(
      ok({
        status: "success",
        countryCode: "US",
        city: "Mountain View",
        isp: "Google LLC",
        org: "Google Public DNS",
        as: "AS15169 Google LLC",
        proxy: false,
        hosting: true,
        mobile: false,
      }),
    );

    const dnsResult = await exec({ ip: "8.8.8.8" });
    expect(dnsResult.output.risk_score).toBe(5);
    expect(dnsResult.output.risk_level).toBe("low");
    expect(dnsResult.output.threats).toEqual(["public_dns_resolver"]);
  });

  it("surfaces upstream HTTP errors and fail status payloads cleanly", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Too Many Requests", { status: 429 }));
    await expect(exec({ ip: "1.2.3.4" })).rejects.toThrow(/IP lookup failed: HTTP 429/);

    fetchMock.mockResolvedValueOnce(ok({ status: "fail", message: "invalid query" }));
    await expect(exec({ ip: "1.2.3.4" })).rejects.toThrow(/IP lookup failed: invalid query/);
  });
});
