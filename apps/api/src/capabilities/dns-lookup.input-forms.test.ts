import { beforeEach, describe, expect, it, vi } from "vitest";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";

const dns = vi.hoisted(() => ({ names: [] as string[] }));

vi.mock("node:dns/promises", () => {
  const rec = (value: unknown) => async (name: string) => {
    dns.names.push(name);
    return value;
  };
  const api = {
    resolve4: rec(["93.184.216.34"]),
    resolve6: rec([]),
    resolveMx: rec([]),
    resolveNs: rec(["a.iana-servers.net"]),
    resolveTxt: rec([]),
    resolveCname: rec([]),
  };
  class Resolver {
    constructor() { Object.assign(this, api); }
    cancel() {}
  }
  return { ...api, Resolver };
});

import { getExecutor } from "./index.js";
import "./dns-lookup.js";

const execute = getExecutor("dns-lookup")!;

beforeEach(() => {
  dns.names.length = 0;
});

describe("dns-lookup input forms", () => {
  it.each([
    ["https://example.com/path", "example.com"],
    ["HTTPS://WWW.Example.COM.:443/x?y=1#z", "example.com"],
    ["www.Example.COM.", "example.com"],
    ["example.com/", "example.com"],
    ["example.com:8080", "example.com"],
  ])("resolves %s as %s", async (raw, expected) => {
    const result = await execute({ domain: raw });
    expect((result.output as { domain: string }).domain).toBe(expected);
    expect(dns.names).toContain(expected);
    expect(dns.names.every((n) => !n.includes("/") && !n.includes(":"))).toBe(true);
  });

  it("reads 'hostname' when 'domain' is an empty string", async () => {
    const result = await execute({ domain: "", hostname: "example.com" });
    expect((result.output as { domain: string }).domain).toBe("example.com");
  });

  it("refuses an unusable hostname as caller input, not an internal error", async () => {
    const err = await execute({ domain: "not a host!" }).catch((e) => e);
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(dns.names).toHaveLength(0);
  });
});
